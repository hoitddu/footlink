-- Reports protect the relevant participants and game. Only an operator can
-- intentionally pause all new invitations. No prior pause is lifted here.
begin;

alter table footlink_private.cases add column requires_game_hold boolean not null default false;
create index unresolved_game_reports on footlink_private.cases(match_id,target_id,reporter)
  where status<>'resolved' and kind in ('money','privacy','safety','harassment','fraud');

-- Preserve existing restrictions, including manually held games. Never infer a
-- relationship from a later application, or remove a hold when a game ends.
update footlink_private.cases c set requires_game_hold=true
  where c.status<>'resolved' and c.kind in ('money','privacy','safety','harassment','fraud')
    and exists(select from footlink_private.holds h where h.match_id=c.match_id);

-- In both directions, a pending critical report hides this particular public
-- listing from the reporter and prevents new interaction between this pair.
-- The reporting user's identity, note and case ID are never returned.
create function footlink_private.report_restriction(game uuid,a uuid,b uuid) returns boolean
language sql stable security invoker set search_path=pg_catalog as $$
  select exists(select from footlink_private.cases c
    join public.profiles p on p.auth_user_id=c.reporter
    where c.match_id=game and c.status<>'resolved'
    and c.kind in ('money','privacy','safety','harassment','fraud')
    and ((p.id=a and c.target_id=b) or (p.id=b and c.target_id=a)));
$$;
revoke all on function footlink_private.report_restriction(uuid,uuid,uuid)
  from public,anon,authenticated,service_role;

create or replace function footlink_private.match_visible(p_id uuid) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
  select exists(select from public.matches m where m.id=p_id and (
    (m.status in ('open','matched') and m.start_at>now() and m.venue_confirmed
      and footlink_private.can_join(m.creator_profile_id)
      and not exists(select from footlink_private.holds h where h.match_id=m.id)
      and not exists(select from public.profiles v where v.auth_user_id=auth.uid()
        and (footlink_private.blocked(m.creator_profile_id,v.id)
          or footlink_private.report_restriction(m.id,m.creator_profile_id,v.id))))
    -- Parties retain access to their existing records for withdrawal and help.
    or exists(select from public.profiles v where v.auth_user_id=auth.uid()
      and (v.id=m.creator_profile_id or exists(select from public.match_requests r
        where r.match_id=m.id and r.requester_profile_id=v.id)))
  ));
$$;

create or replace function footlink_private.can_report(g uuid,t uuid) returns boolean
language sql security definer stable set search_path=pg_catalog as $$
  select exists(select from public.profiles p join public.matches m on m.id=g
    where p.auth_user_id=auth.uid() and p.id<>t and (
      (m.creator_profile_id=t and (footlink_private.match_visible(g) or
        exists(select from footlink_private.blocks where actor=p.id and target=t) or
        exists(select from footlink_private.cases c where c.match_id=g and c.reporter=auth.uid()
          and c.target_id=t and c.status<>'resolved')))
      or (m.creator_profile_id=p.id and exists(select from public.match_requests r
        where r.match_id=g and r.requester_profile_id=t))));
$$;

create function footlink_private.protect_report_parties() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if new.status in ('pending','accepted','confirmed')
    and (tg_op='INSERT' or new.status is distinct from old.status)
    and footlink_private.report_restriction(new.match_id,new.host_profile_id,new.requester_profile_id)
    then raise exception 'NOT_ELIGIBLE'; end if;
  return new;
end $$;
revoke all on function footlink_private.protect_report_parties() from public,anon,authenticated,service_role;
create trigger scope_request_protection before insert or update of status on public.match_requests
  for each row execute function footlink_private.protect_report_parties();

-- An unverified listing report or a unilateral pending request must not shut
-- down a game. Record the accepted/confirmed relationship while the game is
-- locked, so withdrawal, cancellation and reopening review cannot bypass it.
drop trigger beta_protect_reported_game on footlink_private.cases;
create or replace function footlink_private.protect_reported_game() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if new.match_id is null or new.kind not in ('fraud','harassment','safety','money','privacy')
    or new.status='resolved' then return new; end if;
  perform from public.matches where id=new.match_id for update;
  if tg_op='INSERT' then
    new.requires_game_hold:=exists(select from public.match_requests r join public.profiles p
      on p.auth_user_id=new.reporter where r.match_id=new.match_id
      and r.status in ('accepted','confirmed') and
      ((r.requester_profile_id=p.id and r.host_profile_id=new.target_id) or
       (r.host_profile_id=p.id and r.requester_profile_id=new.target_id)));
  end if;
  if new.requires_game_hold then
    insert into footlink_private.holds(match_id) values(new.match_id) on conflict do nothing;
    if auth.uid() is not null then perform footlink_private.record_action('safety_game_hold',new.id); end if;
  end if;
  return new;
end $$;
create trigger beta_protect_reported_game before insert or update of status on footlink_private.cases
  for each row execute function footlink_private.protect_reported_game();

-- Match lock before the ordinary shared capacity lock. Releasing this match
-- never resurrects invitations that were issued before the safety review.
create function footlink_private.expire_held_game_invitations() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  perform from footlink_private.control for update;
  update footlink_private.group_links set revoked_at=clock_timestamp()
    where match_id=new.match_id and revoked_at is null and expires_at>now() and joined<capacity;
  update footlink_private.invites set expires_at=now()
    where pilot_match=new.match_id and consumed_by is null and expires_at>now();
  return new;
end $$;
revoke all on function footlink_private.expire_held_game_invitations() from public,anon,authenticated,service_role;
create trigger scope_game_invitations after insert on footlink_private.holds
  for each row execute function footlink_private.expire_held_game_invitations();

-- Account access, appeals, correction and deletion remain available even
-- when a membership is suspended. Match reports require a real member.
create or replace function footlink_private.beta_case(p_kind text,p_match_id uuid,p_target_id uuid,p_note text) returns uuid
language plpgsql security definer set search_path=pg_catalog as $$
declare id_new uuid:=gen_random_uuid();
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  if coalesce(length(trim(p_note)),0) not between 2 and 500 or not footlink_private.public_text(p_note) then
    raise exception 'INVALID_CASE';
  end if;
  if p_kind in ('access','correction','appeal','deletion') then
    if p_match_id is not null or p_target_id is not null then raise exception 'INVALID_CASE'; end if;
  elsif p_kind in ('fraud','harassment','money','privacy','absence','safety') then
    if (footlink_private.beta_status()->>'enrolled')::boolean is not true
      or not exists(select from public.profiles p where p.auth_user_id=auth.uid()
        and footlink_private.can_join(p.id))
      or not footlink_private.can_report(p_match_id,p_target_id)
      then raise exception 'NO_RELATION'; end if;
  else raise exception 'INVALID_KIND'; end if;
  perform footlink_private.record_action(
    case when p_kind in ('money','privacy','safety','harassment','fraud') then 'safety_case' else 'case' end,
    id_new,10);
  insert into footlink_private.cases(id,reporter,kind,match_id,target_id,note)
    values(id_new,auth.uid(),p_kind,p_match_id,p_target_id,trim(p_note));
  return id_new;
end $$;

-- A report is not a site-wide failure. Stop issuance/redemption only on
-- broken protections or unscoped critical data that cannot come from beta_case.
create function footlink_private.report_safeguards_ok() returns boolean
language sql stable security invoker set search_path=pg_catalog as $$
  select not exists(select from (values
      ('footlink_private.cases'::regclass,'beta_protect_reported_game'),
      ('footlink_private.holds'::regclass,'beta_project_hold'),
      ('footlink_private.holds'::regclass,'scope_game_invitations'),
      ('public.match_requests'::regclass,'scope_request_protection')
    ) required(tbl,hook) where not exists(select from pg_trigger t
      where t.tgrelid=required.tbl and t.tgname=required.hook and t.tgenabled in ('O','A')))
    and not exists(select from footlink_private.cases c
      where c.status<>'resolved' and c.kind in ('money','privacy','safety','harassment','fraud')
        and (c.match_id is null or (c.requires_game_hold and not exists(
          select from footlink_private.holds h join public.matches m on m.id=h.match_id
            where h.match_id=c.match_id and m.on_hold))));
$$;
revoke all on function footlink_private.report_safeguards_ok() from public,anon,authenticated,service_role;

create or replace function footlink_private.contact_access(p_ids uuid[]) returns table(request_id uuid, link text)
language sql security invoker set search_path=pg_catalog as $$
  select r.id,r.accepted_contact_link
    from public.match_requests r join public.profiles p on p.id=r.requester_profile_id
    join public.matches m on m.id=r.match_id and m.creator_profile_id=r.host_profile_id
    where p.auth_user_id=auth.uid() and r.id=any(p_ids[1:100]) and m.start_at>clock_timestamp()
      and m.venue_confirmed and m.status in ('open','matched') and r.accepted_contact_link is not null
      and r.status='confirmed'
      and footlink_private.can_join(p.id) and footlink_private.can_join(m.creator_profile_id)
      and not footlink_private.blocked(p.id,m.creator_profile_id)
      and not footlink_private.report_restriction(m.id,p.id,m.creator_profile_id)
      and not exists(select from footlink_private.holds h where h.match_id=m.id);
$$;

create or replace function footlink_private.staged_gate_error(cap integer) returns text
language sql stable security invoker set search_path=pg_catalog as $$
  with checked as (select code from footlink_private.checklist where current_review)
  select case
    when cap is null or cap not in (5,10,30)
      or (select count(*) from checked where code ~ '^P(0[1-9]|1[0-5])$' or code='M01')<>16
      or (cap>5 and (select count(*) from checked where code in ('S01','S02','G01'))<>3)
      or not footlink_private.report_safeguards_ok() then 'GATE_INCOMPLETE'
    when footlink_private.staff_count()<2 then 'BACKUP_REQUIRED'
    when cap>5 and not c.pilot and not (select supply_ready from footlink_private.supply) then 'SUPPLY_INCOMPLETE'
    when cap=30 and not exists(select from checked where code='G02') then 'STAGE_INCOMPLETE'
  end from footlink_private.control c;
$$;

create or replace function footlink_private.launch_automatic(authorizer uuid,full_review boolean) returns jsonb
language sql stable security invoker set search_path=pg_catalog as $$
  select jsonb_build_object(
    'permissions',footlink_private.launch_permissions_ok(),
    -- A valid reservation for the last seat must still be redeemable.
    'capacity',footlink_private.active_members()+footlink_private.reserved_invites()<=100
      and exists(select from footlink_private.control c where not c.direct_release
        or (c.seats=100 and c.stage=100 and c.recruiting and not c.pilot)),
    'metrics',footlink_private.launch_metrics_ok(full_review),
    'staff',exists(select from footlink_private.active_beta_operators where user_id=authorizer),
    'incidents',footlink_private.report_safeguards_ok());
$$;

create or replace function footlink_private.beta_dashboard() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare base jsonb;
begin
  if not footlink_private.is_operator() then raise exception 'OPERATOR_REQUIRED'; end if;
  base:=footlink_private.dashboard_before_readiness();
  base:=jsonb_set(base,'{stats,invited}',to_jsonb(footlink_private.active_members()));
  return base || jsonb_build_object(
    'verified_operators',footlink_private.staff_count(),
    'open_critical',(select count(*) from footlink_private.cases where status<>'resolved'
      and kind in ('money','privacy','safety','harassment','fraud')),
    'independent_review_count',(select count(*) from footlink_private.cases c
      where c.status<>'resolved' and footlink_private.case_conflict(c)),
    'held_games',(select count(*) from footlink_private.holds),
    'safeguards_ok',footlink_private.report_safeguards_ok(),
    'checks',coalesce((select jsonb_object_agg(code,evidence) from footlink_private.checklist where current_review),'{}'::jsonb),
    'games',coalesce((select jsonb_agg(to_jsonb(g) order by g.start_at) from footlink_private.pilot_games g),'[]'::jsonb),
    'roster',coalesce((select jsonb_agg(jsonb_build_object('id',m.roster_id,'nickname',p.nickname,'since',m.adult_at) order by m.adult_at)
      from footlink_private.members m left join public.profiles p on p.auth_user_id=m.user_id
      where m.retired_at is null and not exists(select from footlink_private.operators where user_id=m.user_id)),'[]'::jsonb),
    'erased',coalesce((select jsonb_agg(case_id) from footlink_private.erasure_review where verified_at is not null),'[]'::jsonb)
  );
end $$;

commit;
