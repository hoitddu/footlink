-- One shared link reserves real invitation seats. No operator or gate is enabled here.
begin;
create table footlink_private.group_links (
  id uuid primary key default gen_random_uuid(),
  token_hash bytea not null unique check (octet_length(token_hash)=32),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null check (expires_at>created_at),
  revoked_at timestamptz,
  -- Keep the target even if the match disappears. Never downgrade to a generic invitation.
  match_id uuid,
  capacity integer not null check (capacity between 1 and 30),
  joined integer not null default 0 check (joined between 0 and capacity)
);
alter table footlink_private.group_links enable row level security;
revoke all on footlink_private.group_links from public,anon,authenticated,service_role;

-- The legacy code RPC always compares SHA-256 (32 bytes). A 16-byte reservation
-- can never be redeemed there, even if its internal key were known.
alter table footlink_private.invites
  add column group_id uuid references footlink_private.group_links,
  add constraint separate_shared_keys check (group_id is null or octet_length(token_hash)=16);
create index invites_group_id on footlink_private.invites(group_id) where group_id is not null;

-- Also follows automatic pauses from serious reports and checklist withdrawals.
create function footlink_private.revoke_shared_on_pause() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $$
begin
  update footlink_private.group_links set revoked_at=clock_timestamp()
    where revoked_at is null and expires_at>clock_timestamp() and joined<capacity;
  return new;
end $$;
revoke all on function footlink_private.revoke_shared_on_pause() from public,anon,authenticated,service_role;
create trigger revoke_shared_after_pause after update of recruiting on footlink_private.control
  for each row when (not new.recruiting) execute function footlink_private.revoke_shared_on_pause();

-- A signed but revoked access token must not authorize a new membership or invitation.
create function footlink_private.group_session_ok() returns boolean
language sql stable security invoker set search_path=pg_catalog as $$
  select exists(
    select from auth.users u join auth.sessions s on s.user_id=u.id
    where u.id=auth.uid() and s.id=(auth.jwt()->>'session_id')::uuid
      and (s.not_after is null or s.not_after>statement_timestamp())
      and u.is_anonymous is false and u.email_confirmed_at is not null
      and nullif(btrim(u.email),'') is not null and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=statement_timestamp())
  );
$$;
revoke all on function footlink_private.group_session_ok() from public,anon,authenticated,service_role;

create function footlink_private.group_invite_control(
  p_action text,p_limit integer,p_days integer,p_match uuid,p_id uuid
) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare cfg footlink_private.control%rowtype; reason text; secret text; link uuid; deadline timestamptz; result jsonb;
begin
  if not footlink_private.is_operator() or not footlink_private.group_session_ok() then
    raise exception 'OPERATOR_REQUIRED';
  end if;
  if p_action='create' then
    if coalesce(p_limit,0) not between 1 and 30 or coalesce(p_days,0) not between 1 and 7 or p_id is not null
      then raise exception 'INVALID_ACTION'; end if;
    -- Same lock order as reports and individual enrollment.
    if p_match is not null then perform from public.matches where id=p_match for share; end if;
    select * into cfg from footlink_private.control for update;
    if not cfg.recruiting or cfg.stage<>cfg.seats then raise exception 'GATE_INCOMPLETE'; end if;
    reason:=footlink_private.gate_error(cfg.seats);
    if reason is not null then raise exception '%',reason; end if;
    if (cfg.pilot and (p_match is null or footlink_private.active_members()=0))
      or (p_match is not null and not exists(select from footlink_private.pilot_games where id=p_match))
      then raise exception 'PILOT_MATCH_REQUIRED'; end if;
    if footlink_private.active_members()+footlink_private.reserved_invites()+p_limit>cfg.seats
      then raise exception 'CAPACITY'; end if;
    secret:=encode(uuid_send(gen_random_uuid())||uuid_send(gen_random_uuid()),'hex');
    deadline:=clock_timestamp()+p_days*interval '24 hours';
    insert into footlink_private.group_links(token_hash,expires_at,match_id,capacity)
      values(sha256(convert_to(secret,'UTF8')),deadline,p_match,p_limit) returning id into link;
    insert into footlink_private.invites(token_hash,issued_by,pilot_match,expires_at,group_id)
      select uuid_send(gen_random_uuid()),auth.uid(),p_match,deadline,link from generate_series(1,p_limit);
    perform footlink_private.record_action('group_create',link,30);
  elsif p_action='revoke' then
    perform from footlink_private.control for update;
    update footlink_private.group_links set revoked_at=coalesce(revoked_at,clock_timestamp()) where id=p_id;
    if not found then raise exception 'INVALID_ACTION'; end if;
    update footlink_private.invites set expires_at=clock_timestamp()
      where group_id=p_id and consumed_by is null and expires_at>clock_timestamp();
    perform footlink_private.record_action('group_revoke',p_id);
  elsif p_action is distinct from 'list' then raise exception 'INVALID_ACTION'; end if;

  -- Include every live link (at most 30). No token, digest or user identifiers in the history.
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',g.id,'matchId',g.match_id,'createdAt',g.created_at,'expiresAt',g.expires_at,
    'revoked',g.revoked_at is not null,'capacity',g.capacity,'joined',g.joined,
    'remaining',(select count(*) from footlink_private.invites i where i.group_id=g.id
      and i.consumed_by is null and i.expires_at>clock_timestamp() and g.revoked_at is null)
  ) order by g.fresh desc,g.live desc,g.created_at desc,g.id),'[]'::jsonb) into result
  from (select *,id=link as fresh,revoked_at is null and expires_at>statement_timestamp() and joined<capacity as live
    from footlink_private.group_links order by fresh desc,live desc,created_at desc,id limit 50) g;
  return jsonb_build_object('links',result)
    || case when secret is not null then jsonb_build_object('token',secret) else '{}'::jsonb end;
end $$;

-- Read-only bearer check for the logged-out landing page. No membership, account,
-- invitation, visit event, or other write on a KakaoTalk preview or initial load.
create function footlink_private.group_invite_info(p_token text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare g footlink_private.group_links%rowtype;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return '{"status":"invalid"}'; end if;
  select * into g from footlink_private.group_links where token_hash=sha256(convert_to(p_token,'UTF8'));
  if not found then return '{"status":"invalid"}'; end if;
  if g.revoked_at is not null then return '{"status":"revoked"}'; end if;
  if g.expires_at<=clock_timestamp() then return '{"status":"expired"}'; end if;
  -- A member may reopen the original link after the last seat is taken, e.g.
  -- after a lost signup response. Never offer signup or reveal a withdrawn game.
  if g.joined>=g.capacity then
    if g.match_id is not null and exists(select from footlink_private.pilot_games where id=g.match_id) then
      return jsonb_build_object('status','full','matchId',g.match_id);
    end if;
    return '{"status":"full"}';
  end if;
  if not footlink_private.beta_invites_open()
    or (g.match_id is not null and not exists(select from footlink_private.pilot_games where id=g.match_id))
    or not exists(select from footlink_private.invites where group_id=g.id
      and consumed_by is null and expires_at>clock_timestamp())
    then return '{"status":"closed"}'; end if;
  return jsonb_build_object('status','open','matchId',g.match_id,'expiresAt',g.expires_at);
end $$;

create function footlink_private.group_invite_join(
  p_token text,p_adult boolean,p_consent_version text,p_consent boolean,p_sharing boolean
) returns jsonb
language plpgsql security invoker set search_path=pg_catalog as $$
declare g footlink_private.group_links%rowtype; state jsonb; seat bytea; actor uuid:=auth.uid();
begin
  if actor is null or not footlink_private.group_session_ok()
    or not exists(select from auth.identities where user_id=actor and provider in ('kakao','google'))
    then return '{"status":"identity"}'; end if;
  if p_adult is not true or p_consent is not true or p_sharing is not true
    or p_consent_version is distinct from '2027-01-01.v2'
    then return '{"status":"consent"}'; end if;
  perform footlink_private.record_action('enroll_attempt',null,15);
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return '{"status":"invalid"}'; end if;
  select * into g from footlink_private.group_links where token_hash=sha256(convert_to(p_token,'UTF8'));
  if not found then return '{"status":"invalid"}'; end if;
  if g.match_id is not null then perform from public.matches where id=g.match_id for share; end if;
  perform from footlink_private.control for update;
  select * into g from footlink_private.group_links where id=g.id for update;
  if exists(select from footlink_private.operators where user_id=actor)
    then return '{"status":"forbidden"}'; end if;
  if exists(select from footlink_private.members where user_id=actor) then
    if (footlink_private.beta_status()->>'enrolled')::boolean is not true
      then return '{"status":"forbidden"}'; end if;
    return jsonb_build_object('status','member','matchId',g.match_id);
  end if;
  -- Recheck under the shared capacity lock, including the target game and live gate.
  state:=footlink_private.group_invite_info(p_token);
  if state->>'status' is distinct from 'open' then return state; end if;
  select token_hash into seat from footlink_private.invites
    where group_id=g.id and consumed_by is null and expires_at>clock_timestamp()
    order by token_hash limit 1 for update;
  update footlink_private.invites set consumed_by=actor where token_hash=seat
    and consumed_by is null and expires_at>clock_timestamp();
  if not found then return '{"status":"closed"}'; end if;
  update footlink_private.group_links set joined=joined+1 where id=g.id;
  insert into footlink_private.members(user_id,consent_version) values(actor,p_consent_version);
  insert into footlink_private.consent_receipts(user_id,flow,version,adult,collection,sharing)
    values(actor,'enroll',p_consent_version,p_adult,p_consent,p_sharing);
  perform footlink_private.record_action('consent_'||p_consent_version,null);
  perform footlink_private.record_action('enrolled',null);
  return jsonb_build_object('status','joined','matchId',g.match_id);
end $$;
revoke all on function footlink_private.group_invite_join(text,boolean,text,boolean,boolean)
  from public,anon,authenticated,service_role;

-- The reservation, consent receipt, membership and first profile succeed together.
-- An invalid profile or trigger failure must roll back the entire statement.
create function footlink_private.group_signup(
  p_token text,p_adult boolean,p_consent_version text,p_consent boolean,p_sharing boolean,
  p_nickname text,p_age integer,p_skill text
) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid(); result jsonb; nick text:=btrim(p_nickname);
begin
  if actor is null then return '{"status":"identity"}'; end if;
  result:=footlink_private.group_invite_join(p_token,p_adult,p_consent_version,p_consent,p_sharing);
  if result->>'status'='joined' and not exists(select from public.profiles where auth_user_id=actor) then
    if coalesce(p_age,0) not in (19,20,30,40,50)
      or coalesce(p_skill,'') not in ('beginner','low','mid','high')
      or coalesce(length(nick),0) not between 1 and 30 or nick ~ '[[:cntrl:]]'
      or normalize(nick,NFKC) !~ '[^[:space:]]'
      then raise exception 'INVALID_PROFILE'; end if;
    -- The existing profile_guard also checks ownership, active membership and public text.
    insert into public.profiles(auth_user_id,nickname,age,skill_level,preferred_regions,preferred_mode)
      values(actor,nick,p_age,p_skill,array['수원'],'solo')
      on conflict (auth_user_id) do nothing;
  end if;
  return result;
end $$;

create function public.group_invite_control(p_action text,p_limit integer,p_days integer,p_match uuid,p_id uuid)
returns jsonb language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.group_invite_control(p_action,p_limit,p_days,p_match,p_id);
$$;
create function public.group_invite_info(p_token text)
returns jsonb language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.group_invite_info(p_token);
$$;
create function public.group_signup(
  p_token text,p_adult boolean,p_consent_version text,p_consent boolean,p_sharing boolean,
  p_nickname text,p_age integer,p_skill text
) returns jsonb language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.group_signup(p_token,p_adult,p_consent_version,p_consent,p_sharing,p_nickname,p_age,p_skill);
$$;
revoke all on function
  public.group_invite_control(text,integer,integer,uuid,uuid),
  footlink_private.group_invite_control(text,integer,integer,uuid,uuid),
  public.group_signup(text,boolean,text,boolean,boolean,text,integer,text),
  footlink_private.group_signup(text,boolean,text,boolean,boolean,text,integer,text),
  public.group_invite_info(text),footlink_private.group_invite_info(text)
  from public,anon,authenticated,service_role;
grant execute on function
  public.group_invite_control(text,integer,integer,uuid,uuid),
  footlink_private.group_invite_control(text,integer,integer,uuid,uuid),
  public.group_signup(text,boolean,text,boolean,boolean,text,integer,text),
  footlink_private.group_signup(text,boolean,text,boolean,boolean,text,integer,text)
  to authenticated;
grant execute on function public.group_invite_info(text),footlink_private.group_invite_info(text)
  to anon,authenticated;
commit;
