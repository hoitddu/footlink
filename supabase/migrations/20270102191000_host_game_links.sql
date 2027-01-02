-- Host invitations grant membership only. A host cannot reserve membership seats,
-- attest to venue verification, open recruitment, apply for anyone or confirm a player here.
begin;

create table footlink_private.host_game_links (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references public.profiles(id) on delete cascade,
  match_id uuid not null,
  token_hash bytea not null unique check(octet_length(token_hash)=32),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null check(expires_at>created_at),
  revoked_at timestamptz
);
-- One current secret per listing. Rotation cannot reset either signup allowance.
create unique index host_game_current on footlink_private.host_game_links(match_id) where revoked_at is null;
create index host_game_history on footlink_private.host_game_links(match_id);
create index host_link_owner on footlink_private.host_game_links(host_id);
create table footlink_private.host_game_joins (
  link_id uuid not null references footlink_private.host_game_links(id) on delete cascade,
  joined_at timestamptz not null default clock_timestamp()
);
create index host_game_counts on footlink_private.host_game_joins(link_id,joined_at);
alter table footlink_private.host_game_links enable row level security;
alter table footlink_private.host_game_joins enable row level security;
revoke all on table footlink_private.host_game_links,footlink_private.host_game_joins
  from public,anon,authenticated,service_role;

-- Never revive a previously shared bearer after a hold, pause, change of terms,
-- cancellation, deletion, or reopening of a full game.
create function footlink_private.expire_host_game_links() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare target uuid;
begin
  if tg_table_name='control' then
    update footlink_private.host_game_links set revoked_at=clock_timestamp() where revoked_at is null;
  else
    if tg_table_name='holds' then target:=new.match_id; else target:=old.id; end if;
    update footlink_private.host_game_links set revoked_at=clock_timestamp()
      where match_id=target and revoked_at is null;
  end if;
  return null;
end $$;
revoke all on function footlink_private.expire_host_game_links() from public,anon,authenticated,service_role;
create trigger stop_host_links after update on footlink_private.control
  for each row when (old.direct_release and (not new.direct_release or not new.recruiting))
  execute function footlink_private.expire_host_game_links();
create trigger scope_host_links after insert on footlink_private.holds
  for each row execute function footlink_private.expire_host_game_links();
create trigger stop_edited_host_links after update on public.matches
  for each row when (new.status<>'open' or new.remaining_slots<=0 or not new.venue_confirmed
    or new.creator_profile_id is distinct from old.creator_profile_id
    or new.terms_version is distinct from old.terms_version
    or new.start_at is distinct from old.start_at or new.total_slots is distinct from old.total_slots)
  execute function footlink_private.expire_host_game_links();
create trigger stop_deleted_host_links after delete on public.matches
  for each row execute function footlink_private.expire_host_game_links();

-- Admission for a particular game is independent of the verified pilot list.
-- Require an actual active host; do not change venue_verified or any launch gate.
create function footlink_private.host_game_window(p_match uuid,p_host uuid) returns jsonb
language plpgsql security invoker set search_path=pg_catalog as $$
declare cap integer; used integer; recent integer; outcome text;
begin
  select least(10,2*m.total_slots) into cap
    from public.matches m join public.profiles p on p.id=m.creator_profile_id
    join footlink_private.members b on b.user_id=p.auth_user_id
    join auth.users u on u.id=p.auth_user_id
    where m.id=p_match and p.id=p_host and m.status='open' and m.remaining_slots>0
      and m.start_at>clock_timestamp() and m.venue_confirmed and not m.on_hold and m.region_slug='suwon'
      and m.listing_type='mercenary' and m.mode='solo'
      and footlink_private.can_join(p.id) and b.consent_version='2027-01-01.v2'
      and not u.is_anonymous and u.email_confirmed_at is not null and nullif(trim(u.email),'') is not null
      and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp())
      and not exists(select from footlink_private.holds h where h.match_id=m.id);
  if not found then return '{"status":"unavailable"}'; end if;
  if not exists(select from footlink_private.control where direct_release and recruiting
    and stage=100 and seats=100 and not pilot) or footlink_private.gate_error(100) is not null
    then return '{"status":"closed"}'; end if;
  select count(*) filter(where l.match_id=p_match),
    count(*) filter(where j.joined_at>clock_timestamp()-interval '24 hours')
    into used,recent
    from footlink_private.host_game_links l join footlink_private.host_game_joins j on j.link_id=l.id
    where l.host_id=p_host;
  outcome:=case
    when footlink_private.active_members()+footlink_private.reserved_invites()>=100 then 'full'
    when recent>=10 or used>=cap then 'limit'
    else 'open' end;
  return jsonb_build_object('status',outcome,'capacity',cap,'joined',used);
end $$;
revoke all on function footlink_private.host_game_window(uuid,uuid) from public,anon,authenticated,service_role;

create function footlink_private.host_game_link(p_action text,p_match uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare owner_id uuid; kickoff timestamptz; result jsonb; secret text; deadline timestamptz;
begin
  if p_action is null or p_action not in ('status','create','revoke') or p_match is null
    then return '{"status":"invalid"}'; end if;
  if auth.uid() is null or not footlink_private.group_session_ok() then return '{"status":"forbidden"}'; end if;
  select m.creator_profile_id,m.start_at into owner_id,kickoff
    from public.matches m join public.profiles p on p.id=m.creator_profile_id
    where m.id=p_match and (p.auth_user_id=auth.uid() or (p_action='revoke' and footlink_private.is_operator()))
    for share of m;
  if not found then return '{"status":"forbidden"}'; end if;
  if p_action<>'status' then perform from footlink_private.control for update; end if;
  if not footlink_private.group_session_ok() then return '{"status":"forbidden"}'; end if;
  if p_action='revoke' then
    update footlink_private.host_game_links set revoked_at=clock_timestamp()
      where match_id=p_match and revoked_at is null;
    if found then perform footlink_private.record_action('host_link_revoke',p_match); end if;
    return jsonb_build_object('status','revoked','matchId',p_match);
  end if;
  result:=footlink_private.host_game_window(p_match,owner_id)||jsonb_build_object('matchId',p_match);
  if result->>'status'<>'open' then return result; end if;
  if p_action='status' then
    select expires_at into deadline from footlink_private.host_game_links
      where match_id=p_match and host_id=owner_id and revoked_at is null and expires_at>clock_timestamp();
    if not found then return result||'{"status":"inactive"}'::jsonb; end if;
    return result||jsonb_build_object('status','active','expiresAt',deadline);
  end if;
  perform footlink_private.record_action('host_link_create',p_match,6);
  update footlink_private.host_game_links set revoked_at=clock_timestamp()
    where match_id=p_match and revoked_at is null;
  secret:=encode(uuid_send(gen_random_uuid())||uuid_send(gen_random_uuid()),'hex');
  deadline:=least(kickoff,clock_timestamp()+interval '48 hours');
  insert into footlink_private.host_game_links(host_id,match_id,token_hash,expires_at)
    values(owner_id,p_match,sha256(convert_to(secret,'UTF8')),deadline);
  return result||jsonb_build_object('status','created','expiresAt',deadline,'token',secret);
end $$;
create function public.host_game_link(p_action text,p_match uuid) returns jsonb
language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.host_game_link(p_action,p_match);
$$;
revoke all on function public.host_game_link(text,uuid),footlink_private.host_game_link(text,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.host_game_link(text,uuid),footlink_private.host_game_link(text,uuid)
  to authenticated;

-- Keep operator-issued reservations and host links in separate tables, behind the
-- same public preview and profile/consent transaction. Do not disclose host counters.
alter function footlink_private.group_invite_info(text) rename to reserved_group_info;
alter function footlink_private.group_invite_join(text,boolean,text,boolean,boolean) rename to reserved_group_join;
revoke all on function footlink_private.reserved_group_info(text),
  footlink_private.reserved_group_join(text,boolean,text,boolean,boolean)
  from public,anon,authenticated,service_role;

create function footlink_private.group_invite_info(p_token text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare link footlink_private.host_game_links%rowtype; outcome text;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return '{"status":"invalid"}'; end if;
  select * into link from footlink_private.host_game_links where token_hash=sha256(convert_to(p_token,'UTF8'));
  if not found then return footlink_private.reserved_group_info(p_token); end if;
  if link.revoked_at is not null then return '{"status":"revoked"}'; end if;
  if link.expires_at<=clock_timestamp() then return '{"status":"expired"}'; end if;
  outcome:=footlink_private.host_game_window(link.match_id,link.host_id)->>'status';
  if outcome in ('full','limit') then return jsonb_build_object('status','full','matchId',link.match_id); end if;
  if outcome is distinct from 'open' then return '{"status":"closed"}'; end if;
  return jsonb_build_object('status','open','matchId',link.match_id,'expiresAt',link.expires_at);
end $$;
revoke all on function footlink_private.group_invite_info(text) from public,anon,authenticated,service_role;
grant execute on function footlink_private.group_invite_info(text) to anon,authenticated;

create function footlink_private.group_invite_join(
  p_token text,p_adult boolean,p_consent_version text,p_consent boolean,p_sharing boolean
) returns jsonb
language plpgsql security invoker set search_path=pg_catalog as $$
declare actor uuid:=auth.uid(); link footlink_private.host_game_links%rowtype; result jsonb;
begin
  if p_token ~ '^[0-9a-f]{64}$' then
    select * into link from footlink_private.host_game_links where token_hash=sha256(convert_to(p_token,'UTF8'));
  end if;
  if link.id is null then
    return footlink_private.reserved_group_join(p_token,p_adult,p_consent_version,p_consent,p_sharing);
  end if;
  if actor is null or not footlink_private.group_session_ok()
    or not exists(select from auth.identities where user_id=actor and provider in ('kakao','google'))
    then return '{"status":"identity"}'; end if;
  if p_adult is not true or p_consent is not true or p_sharing is not true
    or p_consent_version is distinct from '2027-01-01.v2' then return '{"status":"consent"}'; end if;
  perform footlink_private.record_action('enroll_attempt',null,15);
  -- Lock in the same order as holds, operator invitations and legacy enrollment.
  perform from public.matches where id=link.match_id for share;
  perform from footlink_private.control for update;
  select * into link from footlink_private.host_game_links where id=link.id for update;
  if not found then return '{"status":"invalid"}'; end if;
  if not footlink_private.group_session_ok() then return '{"status":"identity"}'; end if;
  if exists(select from footlink_private.operators where user_id=actor)
    or exists(select from public.profiles p where p.auth_user_id=actor and (
      footlink_private.blocked(p.id,link.host_id)
      or footlink_private.report_restriction(link.match_id,p.id,link.host_id)))
    then return '{"status":"forbidden"}'; end if;
  result:=footlink_private.group_invite_info(p_token);
  if result->>'status' not in ('open','full') then return result; end if;
  if exists(select from footlink_private.members where user_id=actor) then
    if (footlink_private.beta_status()->>'enrolled')::boolean is not true
      then return '{"status":"forbidden"}'; end if;
    return jsonb_build_object('status','member','matchId',link.match_id);
  end if;
  if result->>'status' is distinct from 'open' then return result; end if;
  insert into footlink_private.members(user_id,consent_version) values(actor,p_consent_version);
  insert into footlink_private.consent_receipts(user_id,flow,version,adult,collection,sharing)
    values(actor,'enroll',p_consent_version,p_adult,p_consent,p_sharing);
  insert into footlink_private.host_game_joins(link_id) values(link.id);
  perform footlink_private.record_action('consent_'||p_consent_version,null);
  perform footlink_private.record_action('enrolled',null);
  return jsonb_build_object('status','joined','matchId',link.match_id);
end $$;
revoke all on function footlink_private.group_invite_join(text,boolean,text,boolean,boolean)
  from public,anon,authenticated,service_role;
commit;
