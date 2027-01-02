-- General signup follows direct_open and pause. Installing these RPCs does
-- not change the launch decision, issue codes, or consume reserved seats.
begin;

create function footlink_private.open_signup_status() returns text
language sql stable security definer set search_path=pg_catalog as $$
  select case
    when not exists(select from footlink_private.control c
      where c.singleton and c.direct_release and c.recruiting and not c.pilot
        and c.stage=100 and c.seats=100 and footlink_private.gate_error(100) is null)
      then 'closed'
    when footlink_private.active_members()>=100 then 'full'
    when footlink_private.active_members()+footlink_private.reserved_invites()>=100 then 'reserved'
    else 'open'
  end;
$$;

create function footlink_private.open_signup(
  p_adult boolean,p_consent_version text,p_consent boolean,p_sharing boolean,
  p_nickname text,p_age integer,p_skill text
) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare
  actor uuid:=auth.uid();
  nick text:=btrim(p_nickname);
  state text;
  existing public.profiles%rowtype;
  membership footlink_private.members%rowtype;
begin
  if actor is null or not footlink_private.group_session_ok()
    or not exists(select from auth.identities where user_id=actor and provider in ('kakao','google'))
    then return '{"status":"identity"}'; end if;
  if p_adult is not true or p_consent is not true or p_sharing is not true
    or p_consent_version is distinct from '2027-01-01.v2'
    then return '{"status":"consent"}'; end if;

  -- Share the attempt limit and capacity lock with invitation redemption.
  -- Reread membership, the launch gates and all reservations after waiting.
  perform footlink_private.record_action('enroll_attempt',null,15);
  perform from footlink_private.control where singleton for update;
  if not found then return '{"status":"closed"}'; end if;
  if not footlink_private.group_session_ok()
    or not exists(select from auth.identities where user_id=actor and provider in ('kakao','google'))
    then return '{"status":"identity"}'; end if;
  if exists(select from footlink_private.operators where user_id=actor)
    then return '{"status":"forbidden"}'; end if;
  select * into membership from footlink_private.members where user_id=actor;
  if found then
    if membership.suspended or membership.retired_at is not null
      or membership.consent_version is distinct from p_consent_version
      then return '{"status":"forbidden"}'; end if;
    return '{"status":"member"}';
  end if;
  state:=footlink_private.open_signup_status();
  if state is distinct from 'open'
    then return jsonb_build_object('status',coalesce(state,'closed')); end if;

  if coalesce(p_age,0) not in (19,20,30,40,50)
    or coalesce(p_skill,'') not in ('beginner','low','mid','high')
    or coalesce(length(nick),0) not between 1 and 30 or nick ~ '[[:cntrl:]]'
    or normalize(nick,NFKC) !~ '[^[:space:]]' or not footlink_private.public_text(nick)
    then raise exception 'INVALID_PROFILE'; end if;

  -- Membership, consent and first profile commit together. Existing profiles
  -- and contacts are never overwritten and applying to a game stays separate.
  insert into footlink_private.members(user_id,consent_version) values(actor,p_consent_version);
  insert into footlink_private.consent_receipts(user_id,flow,version,adult,collection,sharing)
    values(actor,'enroll',p_consent_version,p_adult,p_consent,p_sharing);
  select * into existing from public.profiles where auth_user_id=actor;
  if not found then
    insert into public.profiles(auth_user_id,nickname,age,skill_level,preferred_regions,preferred_mode)
      values(actor,nick,p_age,p_skill,array['수원'],'solo');
  elsif not footlink_private.can_join(existing.id)
    or coalesce(length(btrim(existing.nickname)),0) not between 1 and 30
    or not footlink_private.public_text(existing.nickname)
    then raise exception 'INVALID_PROFILE'; end if;
  perform footlink_private.record_action('consent_'||p_consent_version,null);
  perform footlink_private.record_action('enrolled',null);
  return '{"status":"joined"}';
end $$;

create function public.open_signup_status() returns text
language sql stable security invoker set search_path=pg_catalog as $$
  select footlink_private.open_signup_status();
$$;
create function public.open_signup(
  p_adult boolean,p_consent_version text,p_consent boolean,p_sharing boolean,
  p_nickname text,p_age integer,p_skill text
) returns jsonb
language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.open_signup(
    p_adult,p_consent_version,p_consent,p_sharing,p_nickname,p_age,p_skill);
$$;
revoke all on function
  public.open_signup_status(),footlink_private.open_signup_status(),
  public.open_signup(boolean,text,boolean,boolean,text,integer,text),
  footlink_private.open_signup(boolean,text,boolean,boolean,text,integer,text)
  from public,anon,authenticated,service_role;
grant execute on function public.open_signup_status(),footlink_private.open_signup_status()
  to anon,authenticated;
grant execute on function public.open_signup(boolean,text,boolean,boolean,text,integer,text),
  footlink_private.open_signup(boolean,text,boolean,boolean,text,integer,text)
  to authenticated;

-- Keep the existing launch checks and fail closed on a missing or incorrectly
-- granted signup RPC. Check the public entry points and their private targets.
alter function footlink_private.launch_permissions_ok() rename to launch_permissions_before_open_signup;
create function footlink_private.launch_permissions_ok() returns boolean
language sql stable security invoker set search_path=pg_catalog as $$
  with required as (
    select to_regprocedure(schema_name||'.'||signature) as proc,preview
    from (values ('public'),('footlink_private')) schemas(schema_name)
    cross join (values
      ('open_signup_status()',true),
      ('open_signup(boolean,text,boolean,boolean,text,integer,text)',false)
    ) api(signature,preview)
  )
  select footlink_private.launch_permissions_before_open_signup()
    and not exists(select from required
      where has_function_privilege('authenticated',proc,'EXECUTE') is not true
         or has_function_privilege('anon',proc,'EXECUTE') is distinct from preview);
$$;
revoke all on function footlink_private.launch_permissions_ok(),
  footlink_private.launch_permissions_before_open_signup()
  from public,anon,authenticated,service_role;
commit;
