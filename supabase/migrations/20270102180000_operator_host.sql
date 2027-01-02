-- Operators can explicitly enrol as adult members on their own account.
-- No promotion, invitation, automatic approval or membership on migration.
begin;

create function footlink_private.operator_host_signup(
  p_adult boolean,p_consent_version text,p_consent boolean,p_sharing boolean,
  p_nickname text,p_age integer,p_skill text
) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare
  actor uuid:=auth.uid();
  nick text:=btrim(p_nickname);
  cfg footlink_private.control%rowtype;
  existing public.profiles%rowtype;
begin
  if actor is null or not footlink_private.group_session_ok()
    or not exists(select from auth.identities where user_id=actor and provider in ('kakao','google'))
    then return '{"status":"identity"}'; end if;
  if not footlink_private.is_operator() then return '{"status":"forbidden"}'; end if;
  if p_adult is not true or p_consent is not true or p_sharing is not true
    or p_consent_version is distinct from '2027-01-01.v2'
    then return '{"status":"consent"}'; end if;
  if coalesce(p_age,0) not in (19,20,30,40,50)
    or coalesce(p_skill,'') not in ('beginner','low','mid','high')
    or coalesce(length(nick),0) not between 1 and 30 or nick ~ '[[:cntrl:]]'
    or normalize(nick,NFKC) !~ '[^[:space:]]' or not footlink_private.public_text(nick)
    then raise exception 'INVALID_PROFILE'; end if;

  -- Serialize with invitation issuance and every other enrollment. One real
  -- member counts once, even if the operator role is removed in the future.
  select * into strict cfg from footlink_private.control for update;
  perform from footlink_private.operators where user_id=actor for key share;
  if not found or not footlink_private.is_operator() then return '{"status":"forbidden"}'; end if;
  if not footlink_private.group_session_ok() then return '{"status":"identity"}'; end if;
  if exists(select from footlink_private.members where user_id=actor) then
    if (footlink_private.beta_status()->>'enrolled')::boolean is not true
      then return '{"status":"forbidden"}'; end if;
    return '{"status":"member"}';
  end if;
  if footlink_private.active_members()+footlink_private.reserved_invites()
       >= (case when cfg.recruiting then cfg.seats else 100 end)
    then return '{"status":"capacity"}'; end if;

  insert into footlink_private.members(user_id,consent_version) values(actor,p_consent_version);
  insert into footlink_private.consent_receipts(user_id,flow,version,adult,collection,sharing)
    values(actor,'enroll',p_consent_version,p_adult,p_consent,p_sharing);
  -- Never overwrite an existing user's profile or contact information.
  select * into existing from public.profiles where auth_user_id=actor;
  if not found then
    insert into public.profiles(auth_user_id,nickname,age,skill_level,preferred_regions,preferred_mode)
      values(actor,nick,p_age,p_skill,array['수원'],'solo');
  elsif not footlink_private.can_join(existing.id)
    or coalesce(length(btrim(existing.nickname)),0) not between 1 and 30
    or not footlink_private.public_text(existing.nickname)
    then raise exception 'INVALID_PROFILE'; end if;
  perform footlink_private.record_action('consent_'||p_consent_version,null);
  perform footlink_private.record_action('operator_host_signup',null);
  return '{"status":"joined"}';
end $$;

create function public.operator_host_signup(
  p_adult boolean,p_consent_version text,p_consent boolean,p_sharing boolean,
  p_nickname text,p_age integer,p_skill text
) returns jsonb
language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.operator_host_signup(
    p_adult,p_consent_version,p_consent,p_sharing,p_nickname,p_age,p_skill);
$$;
revoke all on function public.operator_host_signup(boolean,text,boolean,boolean,text,integer,text),
  footlink_private.operator_host_signup(boolean,text,boolean,boolean,text,integer,text)
  from public,anon,authenticated,service_role;
grant execute on function public.operator_host_signup(boolean,text,boolean,boolean,text,integer,text),
  footlink_private.operator_host_signup(boolean,text,boolean,boolean,text,integer,text) to authenticated;

-- A report involving this operator is for an independent reviewer. This
-- includes reports against the host, reports filed by the operator, and
-- corrections concerning their own attendance. Counts still stop recruitment.
create function footlink_private.case_conflict(c footlink_private.cases) returns boolean
language sql stable security invoker set search_path=pg_catalog as $$
  select c.reporter=auth.uid() or exists(select from public.profiles p
    where p.auth_user_id=auth.uid() and (
      p.id=c.target_id
      or exists(select from public.matches g where g.id=c.match_id and g.creator_profile_id=p.id)
      or exists(select from public.match_requests r where r.id=c.attendance_request
        and p.id in (r.host_profile_id,r.requester_profile_id))));
$$;
revoke all on function footlink_private.case_conflict(footlink_private.cases)
  from public,anon,authenticated,service_role;

-- The private predecessor never has a client grant. Filter on the server so
-- a conflicted operator cannot read a reporter's note through the dashboard.
alter function footlink_private.dashboard_before_readiness() rename to dashboard_before_operator_host;
revoke all on function footlink_private.dashboard_before_operator_host() from public,anon,authenticated,service_role;
create function footlink_private.dashboard_before_readiness() returns jsonb
language plpgsql stable security invoker set search_path=pg_catalog as $$
declare result jsonb; key_name text;
begin
  result:=footlink_private.dashboard_before_operator_host();
  result:=jsonb_set(result,'{cases}',coalesce((
    select jsonb_agg(item order by pos)
    from jsonb_array_elements(result->'cases') with ordinality e(item,pos)
    join footlink_private.cases c on c.id=(item->>'id')::uuid
    where not footlink_private.case_conflict(c)
  ),'[]'::jsonb));
  foreach key_name in array array['cancellations','refunds'] loop
    result:=jsonb_set(result,array[key_name],coalesce((
      select jsonb_agg(item order by pos)
      from jsonb_array_elements(result->key_name) with ordinality e(item,pos)
      join public.match_requests r on r.id=(item->>'id')::uuid
      join public.profiles p on p.id=r.requester_profile_id
      where p.auth_user_id is distinct from auth.uid()
    ),'[]'::jsonb));
  end loop;
  return result;
end $$;
revoke all on function footlink_private.dashboard_before_readiness() from public,anon,authenticated,service_role;

-- Keep existing eligibility, escalation, hold, cancellation, evidence and
-- version checks. The guarded entry points are the only client-callable paths.
alter function footlink_private.beta_moderate(uuid,text,text) rename to moderate_before_operator_host;
alter function footlink_private.transition_request(text,uuid,text) rename to transition_before_operator_host;
alter function footlink_private.beta_resolve_refund(uuid,text,integer) rename to refund_before_operator_host;
revoke all on function footlink_private.moderate_before_operator_host(uuid,text,text),
  footlink_private.transition_before_operator_host(text,uuid,text),
  footlink_private.refund_before_operator_host(uuid,text,integer)
  from public,anon,authenticated,service_role;

create function footlink_private.beta_moderate(p_case uuid,p_action text,p_reply text) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if not footlink_private.is_operator() then raise exception 'OPERATOR_REQUIRED'; end if;
  perform from footlink_private.cases c where c.id=p_case and not footlink_private.case_conflict(c)
    for update;
  if not found then raise exception 'INVALID_CASE'; end if;
  return footlink_private.moderate_before_operator_host(p_case,p_action,p_reply);
end $$;

create function footlink_private.transition_request(p_action text,p_request_id uuid,p_host_note text) returns uuid
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if p_action='approve_cancel' and exists(select from public.match_requests r
      join public.profiles p on p.id=r.requester_profile_id
      where r.id=p_request_id and p.auth_user_id=auth.uid())
    then raise exception 'HOST_FORBIDDEN'; end if;
  return footlink_private.transition_before_operator_host(p_action,p_request_id,p_host_note);
end $$;

create function footlink_private.beta_resolve_refund(p_request_id uuid,p_resolution text,p_version integer) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if exists(select from public.match_requests r join public.profiles p on p.id=r.requester_profile_id
    where r.id=p_request_id and p.auth_user_id=auth.uid())
    then raise exception 'NOT_HOST_OR_NOT_DUE'; end if;
  return footlink_private.refund_before_operator_host(p_request_id,p_resolution,p_version);
end $$;
revoke all on function footlink_private.beta_moderate(uuid,text,text),
  footlink_private.transition_request(text,uuid,text),
  footlink_private.beta_resolve_refund(uuid,text,integer)
  from public,anon,authenticated,service_role;
grant execute on function footlink_private.beta_moderate(uuid,text,text),
  footlink_private.transition_request(text,uuid,text),
  footlink_private.beta_resolve_refund(uuid,text,integer) to authenticated;
commit;
