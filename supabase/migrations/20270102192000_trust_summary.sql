-- Optional, role-specific summaries only. No historical consents are inferred.
-- No persistent score, rankings, player directory or enrollment decisions.
begin;
create table footlink_private.trust_opt_ins (
  user_id uuid primary key references auth.users(id) on delete cascade
    references footlink_private.members(user_id) on delete cascade,
  enabled_at timestamptz not null default clock_timestamp()
);
alter table footlink_private.trust_opt_ins enable row level security;
revoke all on footlink_private.trust_opt_ins from public,anon,authenticated,service_role;
create index trust_decision_history on footlink_private.audit(subject,actor,action,at desc)
  where action in ('request_confirmed','request_expired','attendance','moderate_hold','safety_game_hold');
create index trust_case_game on footlink_private.cases(match_id) where match_id is not null;

create function footlink_private.trust_sharing(p_enabled boolean) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid();
begin
  if actor is null or not footlink_private.group_session_ok() then raise exception 'LOGIN_REQUIRED'; end if;
  if p_enabled is true then
    if (footlink_private.beta_status()->>'enrolled')::boolean is not true then raise exception 'MEMBER_REQUIRED'; end if;
    insert into footlink_private.trust_opt_ins(user_id) values(actor) on conflict do nothing;
    if found then perform footlink_private.record_action('trust_opt_in_v1',null); end if;
  elsif p_enabled is false then
    -- Withdrawal does not depend on continued eligibility to play.
    delete from footlink_private.trust_opt_ins where user_id=actor;
    if found then perform footlink_private.record_action('trust_opt_out',null); end if;
  end if;
  return exists(select from footlink_private.trust_opt_ins where user_id=actor);
end $$;

-- Requests identify a relationship, never an arbitrary profile. No result
-- distinguishes withheld permission, a missing relationship or a small sample.
create function footlink_private.trust_summary(p_match uuid,p_request uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare
  viewer uuid; organizer uuid; subject_profile uuid; completed integer; sample_size integer;
begin
  if auth.uid() is null or not footlink_private.group_session_ok()
     or (footlink_private.beta_status()->>'enrolled')::boolean is not true then return null; end if;
  select id into viewer from public.profiles where auth_user_id=auth.uid();
  if not footlink_private.can_join(viewer) then return null; end if;
  select g.creator_profile_id into organizer from public.matches g
    where g.id=p_match and g.start_at>statement_timestamp() and g.status='open'
      and g.remaining_slots>0 and g.venue_confirmed and not g.on_hold
      and g.mode='solo' and g.listing_type='mercenary' and g.region_slug='suwon'
      and not exists(select from footlink_private.holds h where h.match_id=g.id);
  if not found then return null; end if;
  if p_request is null then
    -- A signed-in prospective participant may inspect the open match's host.
    subject_profile:=organizer;
  else
    select r.requester_profile_id into subject_profile from public.match_requests r
      where viewer=organizer and r.host_profile_id=viewer and r.match_id=p_match and r.id=p_request
        and (r.status='pending' or (r.status='accepted' and
          coalesce(r.shared_at,r.decided_at,r.created_at)+interval '60 minutes'>statement_timestamp()));
  end if;
  if subject_profile is null or subject_profile=viewer or footlink_private.blocked(subject_profile,viewer)
    or footlink_private.report_restriction(p_match,subject_profile,viewer)
    or not footlink_private.can_join(subject_profile)
    or not exists(select from public.profiles p join footlink_private.trust_opt_ins opt on opt.user_id=p.auth_user_id
        join footlink_private.members b on b.user_id=opt.user_id join auth.users u on u.id=opt.user_id
        where p.id=subject_profile and b.consent_version='2027-01-01.v2' and u.email_confirmed_at is not null
          and u.is_anonymous is false and u.deleted_at is null
          and (u.banned_until is null or u.banned_until<=statement_timestamp()))
    then return null; end if;

  -- One observation per match. A host needs at least one actual attendee to
  -- count a played game. A whole-game cancellation needs a previously confirmed
  -- place and the host's own cancellation decision, not a closed empty listing.
  with eligible as (
    select g.id, g.status='cancelled' as cancelled, a.outcome
    from public.matches g join public.match_requests r on r.match_id=g.id and r.host_profile_id=g.creator_profile_id
    join public.profiles h on h.id=g.creator_profile_id
    join footlink_private.attendance a on a.request_id=r.id
    where (case when p_request is null then g.creator_profile_id else r.requester_profile_id end)=subject_profile
      and r.host_profile_id<>r.requester_profile_id and r.requested_count=1
      and g.venue_confirmed and not g.on_hold and g.mode='solo' and g.listing_type='mercenary'
      and g.start_at>statement_timestamp()-interval '90 days'
      and g.start_at+g.duration_minutes*interval '1 minute'+interval '24 hours'<=statement_timestamp()
      and not a.disputed and r.cancellation_requested_at is null
      and a.refunded is not false
      and not (coalesce(g.settlement='advance' and g.fee>0,false) and a.outcome in ('no_show','cancelled')
        and a.refunded is null and not a.refund_not_required)
      and not exists(select from footlink_private.holds x where x.match_id=g.id)
      and not exists(select from footlink_private.cases c where c.match_id=g.id and (
        (c.status<>'resolved' and (c.attendance_request=r.id or c.requires_game_hold))
        or (g.status='cancelled' and (c.requires_game_hold or exists(select from footlink_private.audit x
          where x.subject=c.id and x.action in ('moderate_hold','safety_game_hold'))))))
      and exists(select from footlink_private.audit x where x.subject=r.id and x.actor=h.auth_user_id
        and x.action='request_confirmed' and x.at<g.start_at)
      and (
        (g.status<>'cancelled' and r.status='confirmed' and a.outcome in ('attended','no_show')
          and (select max(x.at) from footlink_private.audit x where x.subject=r.id
            and x.actor=h.auth_user_id and x.action='attendance')
              between g.start_at and statement_timestamp()-interval '24 hours')
        or (p_request is null and g.status='cancelled' and r.status='expired' and a.outcome='cancelled'
          and exists(select from footlink_private.audit x where x.subject=r.id and x.actor=h.auth_user_id
            and x.action='request_expired' and x.at<g.start_at))
      )
  ), games as (
    select id,bool_or(outcome='attended') as played from eligible
    where p_request is not null or cancelled or outcome='attended' group by id
  )
  select count(*) filter(where played),count(*) into completed,sample_size from games;
  if sample_size<5 then return null; end if;
  return jsonb_build_object('completed',completed,
    'rate',round(100.0*(sample_size-completed)/sample_size)::integer);
end $$;

create function public.trust_sharing(p_enabled boolean default null) returns boolean
language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.trust_sharing(p_enabled);
$$;
create function public.trust_summary(p_match uuid,p_request uuid default null) returns jsonb
language sql stable security invoker set search_path=pg_catalog as $$
  select footlink_private.trust_summary(p_match,p_request);
$$;
revoke all on function public.trust_sharing(boolean),footlink_private.trust_sharing(boolean),
  public.trust_summary(uuid,uuid),footlink_private.trust_summary(uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.trust_sharing(boolean),footlink_private.trust_sharing(boolean),
  public.trust_summary(uuid,uuid),footlink_private.trust_summary(uuid,uuid) to authenticated;

-- Every observation must be reviewable for the full summary window.
create or replace function footlink_private.my_attendance() returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
  select coalesce(jsonb_agg(jsonb_build_object('request_id',s.request_id,'title',s.title,
    'start_at',s.start_at,'outcome',s.outcome,'disputed',s.disputed) order by s.start_at desc),'[]'::jsonb)
    from footlink_private.settlement_rows s join public.profiles p on p.id=s.requester_profile_id
    where p.auth_user_id=auth.uid() and s.start_at<now() and (s.start_at>now()-interval '90 days' or s.disputed)
      and s.cancellation_requested_at is null;
$$;
create or replace function footlink_private.dispute_attendance(p_request_id uuid,p_note text) returns uuid
language plpgsql security definer set search_path=pg_catalog as $$
declare item record; ticket uuid;
begin
  select r.match_id,r.host_profile_id into item from public.match_requests r
    join public.profiles p on p.id=r.requester_profile_id
    join public.matches m on m.id=r.match_id
    where r.id=p_request_id and p.auth_user_id=auth.uid()
      and m.start_at<now() and m.start_at>now()-interval '90 days'
      and (r.status<>'confirmed' or r.cancellation_requested_at is null) for update of r;
  if not found then raise exception 'NOT_REQUESTER_OR_NOT_DUE'; end if;
  update footlink_private.attendance set disputed=true where request_id=p_request_id and not disputed;
  if not found then raise exception 'NOT_REQUESTER_OR_NOT_DUE'; end if;
  ticket:=footlink_private.beta_case('absence',item.match_id,item.host_profile_id,p_note);
  update footlink_private.cases set kind='attendance_correction',attendance_request=p_request_id where id=ticket;
  return ticket;
end $$;

-- Host edits still expire at day 60 unless the participant has a pending correction.
create or replace function footlink_private.beta_attendance_list() returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
  select coalesce(jsonb_agg(jsonb_build_object('match_id',s.match_id,'title',s.title,'start_at',s.start_at,
    'request_id',s.request_id,'confirmed',s.confirmed,'nickname',s.nickname,'outcome',s.outcome,
    'refunded',s.refunded,'cancellation_requested_at',s.cancellation_requested_at,
    'can_edit_attendance',s.confirmed and s.cancellation_requested_at is null
      and (s.start_at>now()-interval '60 days' or (s.disputed and s.start_at>now()-interval '90 days'))
      and not exists(select from footlink_private.members where user_id=auth.uid() and suspended),
    'version',s.version,'disputed',s.disputed,'prepaid',s.prepaid,'refund_status',s.refund_status) order by s.start_at desc,s.request_id),'[]'::jsonb)
  from footlink_private.settlement_rows s
  where s.host_user=auth.uid() and s.start_at<now() and
    ((s.start_at>now()-interval '60 days' or (s.disputed and s.start_at>now()-interval '90 days')) or s.cancellation_requested_at is not null
      or s.refund_status in ('unknown','pending'));
$$;
create or replace function footlink_private.beta_record_attendance(p_request_id uuid,p_outcome text,p_refunded boolean) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare item record;
begin
  if p_outcome is null or p_outcome not in ('attended','no_show','cancelled')
    or (p_outcome='attended' and p_refunded is not null) then raise exception 'INVALID_OUTCOME'; end if;
  select r.status,r.cancellation_requested_at,m.start_at into item
    from public.match_requests r join public.matches m on m.id=r.match_id
    join public.profiles h on h.id=m.creator_profile_id
    where r.id=p_request_id and h.auth_user_id=auth.uid() and m.start_at<now()
      and not exists(select from footlink_private.members where user_id=auth.uid() and suspended)
    for update of r;
  if not found then raise exception 'NOT_HOST_OR_NOT_DUE'; end if;
  if item.status='confirmed' and item.cancellation_requested_at is not null then
    raise exception 'CANCELLATION_PENDING';
  end if;
  if (item.start_at<=now()-interval '60 days' and (
       item.start_at<=now()-interval '90 days' or not exists(
         select from footlink_private.attendance where request_id=p_request_id and disputed)))
    or (item.status<>'confirmed' and p_outcome<>'cancelled')
    then raise exception 'NOT_HOST_OR_NOT_DUE'; end if;
  update footlink_private.attendance set outcome=p_outcome,refunded=p_refunded,
    refund_not_required=(p_outcome in ('cancelled','no_show') and p_refunded is null),
    updated_at=now() where request_id=p_request_id;
  if not found then raise exception 'NOT_HOST_OR_NOT_DUE'; end if;
  perform footlink_private.record_action('attendance',p_request_id);
  return true;
end $$;
commit;
