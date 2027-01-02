-- One reservation ledger for operator and game-owner invitations. No change to
-- existing operator reservations, release state, venue approvals or memberships.
begin;

-- NULL denotes the existing operator channel. This UUID is never client input.
alter table footlink_private.group_links add column issuer uuid,
  add constraint match_invite_binding check(issuer is null or (match_id is not null and capacity<=10));
create unique index one_member_invite_per_match on footlink_private.group_links(match_id)
  where issuer is not null and revoked_at is null and joined<capacity;
create index live_member_invites on footlink_private.group_links(issuer,expires_at)
  where issuer is not null and revoked_at is null and joined<capacity;

-- The existing pilot view and operator invitation RPC retain their original
-- eligibility rules. A verified operator may also host their own reviewed
-- game. Only that exclusion is lifted, and only in this separate channel.
create function footlink_private.member_invite_game(game uuid,owner_id uuid) returns text
language sql stable security invoker set search_path=pg_catalog as $$
  select coalesce((select case
    when not footlink_private.can_join(p.id) or b.consent_version is distinct from '2027-01-01.v2'
      or u.is_anonymous is not false or u.email_confirmed_at is null or nullif(btrim(u.email),'') is null
      or u.deleted_at is not null or u.banned_until>statement_timestamp() then 'forbidden'
    when m.status<>'open' or m.remaining_slots<=0 or m.start_at<=clock_timestamp()
      or m.start_at>=((now() at time zone 'Asia/Seoul')::date+7)::timestamp at time zone 'Asia/Seoul'
      or m.region_slug<>'suwon' or m.mode<>'solo' or m.listing_type<>'mercenary'
      or not m.venue_confirmed or m.on_hold
      or exists(select from footlink_private.holds h where h.match_id=m.id) then 'unavailable'
    when not m.venue_verified then 'unverified'
    when exists(select from footlink_private.pilot_games g where g.id=m.id)
      or exists(select from footlink_private.active_beta_operators o where o.user_id=owner_id) then 'open'
    else 'unavailable' end
    from public.matches m join public.profiles p on p.id=m.creator_profile_id
    join footlink_private.members b on b.user_id=p.auth_user_id
    join auth.users u on u.id=b.user_id
    where m.id=game and p.auth_user_id=owner_id),'unavailable');
$$;
revoke all on function footlink_private.member_invite_game(uuid,uuid) from public,anon,authenticated,service_role;

-- Caller already holds the control lock. Never touch operator-issued groups
-- sharing this match, or an individual code. Keep all consumed rows intact.
create function footlink_private.release_member_invites(game uuid,owner_id uuid) returns boolean
language plpgsql security invoker set search_path=pg_catalog as $$
declare affected uuid[];
begin
  if game is null and owner_id is null then return false; end if;
  with revoked as (
    update footlink_private.group_links set revoked_at=clock_timestamp()
      where issuer is not null and revoked_at is null
        and (game is null or match_id=game) and (owner_id is null or issuer=owner_id)
      returning id)
    select array_agg(id) into affected from revoked;
  if affected is null then return false; end if;
  update footlink_private.invites set expires_at=now()
    where group_id=any(affected) and consumed_by is null and expires_at>now();
  return true;
end $$;
revoke all on function footlink_private.release_member_invites(uuid,uuid) from public,anon,authenticated,service_role;

create function footlink_private.stop_member_invites() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if tg_level='STATEMENT' then
    -- Serialise suspension and retirement before locking individual member
    -- rows. beta_control already takes this same lock before retirement.
    perform from footlink_private.control for update;
  elsif tg_table_name='matches' then
    -- The match is locked first by the mutation that fired this trigger.
    perform from footlink_private.control for update;
    perform footlink_private.release_member_invites(old.id,null);
  else
    perform footlink_private.release_member_invites(null,old.user_id);
  end if;
  return null;
end $$;
revoke all on function footlink_private.stop_member_invites() from public,anon,authenticated,service_role;
create trigger stop_member_match_link after update on public.matches
  for each row when (new.status<>'open' or new.remaining_slots<=0 or not new.venue_confirmed
    or not new.venue_verified or new.on_hold
    or new.creator_profile_id is distinct from old.creator_profile_id
    or new.terms_version is distinct from old.terms_version
    or new.start_at is distinct from old.start_at or new.total_slots is distinct from old.total_slots)
  execute function footlink_private.stop_member_invites();
create trigger stop_deleted_member_match after delete on public.matches
  for each row execute function footlink_private.stop_member_invites();
create trigger serialize_invite_suspension before update of suspended,retired_at or delete
  on footlink_private.members for each statement execute function footlink_private.stop_member_invites();
create trigger stop_suspended_member_links after update of suspended,retired_at on footlink_private.members
  for each row when (new.suspended or new.retired_at is not null)
  execute function footlink_private.stop_member_invites();
create trigger stop_removed_member_links after delete on footlink_private.members
  for each row execute function footlink_private.stop_member_invites();

-- Moderation may both suspend a member and update the case's game hold.
-- Lock that game before the suspension trigger takes the capacity lock.
create or replace function footlink_private.beta_moderate(p_case uuid,p_action text,p_reply text) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare game uuid;
begin
  if not footlink_private.is_operator() then raise exception 'OPERATOR_REQUIRED'; end if;
  select c.match_id into game from footlink_private.cases c
    where c.id=p_case and not footlink_private.case_conflict(c) for update;
  if not found then raise exception 'INVALID_CASE'; end if;
  if game is not null and p_action in ('suspend','restore') then
    perform from public.matches where id=game for update;
  end if;
  return footlink_private.moderate_before_operator_host(p_case,p_action,p_reply);
end $$;

create function footlink_private.match_invite_link(
  p_action text,p_match uuid,p_limit integer default 5,p_revision uuid default null
) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare
  actor uuid:=auth.uid(); host uuid; kickoff timestamptz; cfg footlink_private.control%rowtype;
  current_link footlink_private.group_links%rowtype; response jsonb:=jsonb_build_object('matchId',p_match);
  state text; spare bigint; deadline timestamptz; secret text; revision uuid;
begin
  if p_match is null or p_action is null or p_action not in ('status','create','rotate','revoke')
    or (p_action in ('create','rotate') and coalesce(p_limit,0) not between 1 and 10)
    then return response||'{"status":"invalid"}'; end if;
  if actor is null or not footlink_private.group_session_ok() then return response||'{"status":"forbidden"}'; end if;
  select p.auth_user_id,m.start_at into host,kickoff
    from public.matches m join public.profiles p on p.id=m.creator_profile_id
    where m.id=p_match and (p.auth_user_id=actor or (p_action='revoke' and footlink_private.is_operator()))
    for share of m;
  if not found then return response||'{"status":"forbidden"}'; end if;
  if p_action='status' then
    select * into strict cfg from footlink_private.control;
  else
    select * into strict cfg from footlink_private.control for update;
  end if;
  if not footlink_private.group_session_ok() or (host<>actor and not footlink_private.is_operator())
    then return response||'{"status":"forbidden"}'; end if;
  if p_action='revoke' then
    if footlink_private.release_member_invites(p_match,host) then
      perform footlink_private.record_action('match_invite_revoke',p_match);
    end if;
    return response||'{"status":"revoked"}';
  end if;
  state:=footlink_private.member_invite_game(p_match,actor);
  if state<>'open' then return response||jsonb_build_object('status',state); end if;
  if not cfg.recruiting or cfg.stage<>cfg.seats or footlink_private.gate_error(cfg.seats) is not null
    -- The operator exception is only for ownership of this game. Never
    -- reserve seats that the global pilot gate will reject at redemption.
    or (cfg.pilot and (footlink_private.active_members()=0 or not footlink_private.beta_invites_open()))
    then return response||'{"status":"closed"}'; end if;
  -- active_members and reserved_invites already span ALL invitation channels.
  select * into current_link from footlink_private.group_links
    where issuer=actor and match_id=p_match and revoked_at is null
      and expires_at>clock_timestamp() and joined<capacity;
  spare:=greatest(0,cfg.seats-footlink_private.active_members()-footlink_private.reserved_invites()
    +coalesce(current_link.capacity-current_link.joined,0));
  if current_link.id is not null then
    if p_action='status' then
      return response||jsonb_build_object('status','active','revision',current_link.id,
        'capacity',current_link.capacity,'joined',current_link.joined,
        'expiresAt',current_link.expires_at,'available',spare);
    end if;
    if p_action='create' or p_revision is distinct from current_link.id then
      return response||'{"status":"exists"}';
    end if;
  elsif p_action='rotate' then
    return response||jsonb_build_object('status','inactive','available',spare);
  end if;
  response:=response||jsonb_build_object('available',spare);
  if spare=0 or (p_action<>'status' and p_limit>spare) then return response||'{"status":"full"}'; end if;
  if current_link.id is null and (select count(*) from footlink_private.group_links
      where issuer=actor and revoked_at is null and expires_at>clock_timestamp() and joined<capacity)>=2
    then return response||'{"status":"limit"}'; end if;
  if p_action='status' then return response||'{"status":"inactive"}'; end if;

  -- Count successful issuance and rotation together; rejection leaves the old
  -- reservation in place. Only the creating response contains the raw token.
  perform footlink_private.record_action('match_invite_create',p_match,5);
  perform footlink_private.release_member_invites(p_match,actor);
  secret:=encode(uuid_send(gen_random_uuid())||uuid_send(gen_random_uuid()),'hex');
  deadline:=least(kickoff,clock_timestamp()+interval '72 hours');
  insert into footlink_private.group_links(issuer,match_id,token_hash,expires_at,capacity)
    values(actor,p_match,sha256(convert_to(secret,'UTF8')),deadline,p_limit) returning id into revision;
  insert into footlink_private.invites(token_hash,issued_by,pilot_match,expires_at,group_id)
    select uuid_send(gen_random_uuid()),actor,p_match,deadline,revision from generate_series(1,p_limit);
  return response||jsonb_build_object('status','created','revision',revision,
    'capacity',p_limit,'joined',0,'expiresAt',deadline,'token',secret);
end $$;
create function public.match_invite_link(
  p_action text,p_match uuid,p_limit integer default 5,p_revision uuid default null
) returns jsonb
language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.match_invite_link(p_action,p_match,p_limit,p_revision);
$$;
revoke all on function public.match_invite_link(text,uuid,integer,uuid),
  footlink_private.match_invite_link(text,uuid,integer,uuid) from public,anon,authenticated,service_role;
grant execute on function public.match_invite_link(text,uuid,integer,uuid),
  footlink_private.match_invite_link(text,uuid,integer,uuid) to authenticated;

-- Only reservation-backed bearers are accepted. Reuse the original operator
-- preview for issuer=NULL; never expose the issuer, capacity, digest or revision.
create or replace function footlink_private.group_invite_info(p_token text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare g footlink_private.group_links%rowtype;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return '{"status":"invalid"}'; end if;
  select * into g from footlink_private.group_links where token_hash=sha256(convert_to(p_token,'UTF8'));
  if not found then return '{"status":"invalid"}'; end if;
  if g.issuer is null then return footlink_private.reserved_group_info(p_token); end if;
  if g.revoked_at is not null then return '{"status":"revoked"}'; end if;
  if g.expires_at<=clock_timestamp() then return '{"status":"expired"}'; end if;
  if footlink_private.member_invite_game(g.match_id,g.issuer)<>'open'
    or exists(select from footlink_private.invites i where i.group_id=g.id
      and (i.pilot_match is distinct from g.match_id or i.issued_by is distinct from g.issuer))
    or not exists(select from footlink_private.control c where c.recruiting and c.stage=c.seats
      and footlink_private.gate_error(c.seats) is null)
    then return '{"status":"closed"}'; end if;
  if g.joined>=g.capacity then return jsonb_build_object('status','full','matchId',g.match_id); end if;
  if not footlink_private.beta_invites_open()
    or (select count(*) from footlink_private.invites i where i.group_id=g.id
        and i.consumed_by is null and i.expires_at>clock_timestamp())<>g.capacity-g.joined
    then return '{"status":"closed"}'; end if;
  return jsonb_build_object('status','open','matchId',g.match_id,'expiresAt',g.expires_at);
end $$;

-- Keep the existing public group_signup transaction and profile guard.
-- Revalidate under game -> control -> link -> seat locks, including the host
-- binding and the reporter/target restrictions. Joining never applies to play.
create or replace function footlink_private.group_invite_join(
  p_token text,p_adult boolean,p_consent_version text,p_consent boolean,p_sharing boolean
) returns jsonb
language plpgsql security invoker set search_path=pg_catalog as $$
declare g footlink_private.group_links%rowtype; actor uuid:=auth.uid();
  digest bytea; target uuid; creator uuid; result jsonb; seat bytea;
begin
  if p_token ~ '^[0-9a-f]{64}$' then
    digest:=sha256(convert_to(p_token,'UTF8'));
    select * into g from footlink_private.group_links where token_hash=digest;
  end if;
  if g.issuer is null then
    return footlink_private.reserved_group_join(p_token,p_adult,p_consent_version,p_consent,p_sharing);
  end if;
  if actor is null or not footlink_private.group_session_ok()
    or not exists(select from auth.identities where user_id=actor and provider in ('kakao','google'))
    then return '{"status":"identity"}'; end if;
  if p_adult is not true or p_consent is not true or p_sharing is not true
    or p_consent_version is distinct from '2027-01-01.v2' then return '{"status":"consent"}'; end if;
  perform footlink_private.record_action('enroll_attempt',null,15);
  target:=g.match_id;
  select creator_profile_id into creator from public.matches where id=target for share;
  perform from footlink_private.control for update;
  select * into g from footlink_private.group_links
    where token_hash=digest and issuer is not null and match_id=target for update;
  if not found then return '{"status":"invalid"}'; end if;
  if not footlink_private.group_session_ok() then return '{"status":"identity"}'; end if;
  if exists(select from footlink_private.operators where user_id=actor)
    or exists(select from public.profiles p where p.auth_user_id=actor and (
      footlink_private.blocked(p.id,creator)
      or footlink_private.report_restriction(target,p.id,creator)))
    then return '{"status":"forbidden"}'; end if;
  result:=footlink_private.group_invite_info(p_token);
  if result->>'status' not in ('open','full') then return result; end if;
  if exists(select from footlink_private.members where user_id=actor) then
    if (footlink_private.beta_status()->>'enrolled')::boolean is not true
      then return '{"status":"forbidden"}'; end if;
    return jsonb_build_object('status','member','matchId',target);
  end if;
  if result->>'status' is distinct from 'open' then return result; end if;
  select i.token_hash into seat from footlink_private.invites i
    where i.group_id=g.id and i.pilot_match=target and i.issued_by=g.issuer
      and i.consumed_by is null and i.expires_at>clock_timestamp()
    order by i.token_hash limit 1 for update;
  update footlink_private.invites set consumed_by=actor
    where token_hash=seat and consumed_by is null and expires_at>clock_timestamp();
  if not found then return '{"status":"closed"}'; end if;
  update footlink_private.group_links set joined=joined+1 where id=g.id;
  insert into footlink_private.members(user_id,consent_version) values(actor,p_consent_version);
  insert into footlink_private.consent_receipts(user_id,flow,version,adult,collection,sharing)
    values(actor,'enroll',p_consent_version,p_adult,p_consent,p_sharing);
  perform footlink_private.record_action('consent_'||p_consent_version,null);
  perform footlink_private.record_action('enrolled',null);
  return jsonb_build_object('status','joined','matchId',target);
end $$;

-- Older clients cannot issue non-reserving links or read a bearer. Keep an
-- authenticated revocation path, with the same owner/operator check.
create or replace function footlink_private.host_game_link(p_action text,p_match uuid) returns jsonb
language sql security invoker set search_path=pg_catalog as $$
  select case when p_action='revoke'
    then footlink_private.match_invite_link('revoke',p_match,5,null)
    else jsonb_build_object('status','forbidden','matchId',p_match) end;
$$;
revoke all on function footlink_private.group_invite_join(text,boolean,text,boolean,boolean)
  from public,anon,authenticated,service_role;
commit;
