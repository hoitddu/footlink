-- Keep staged recruitment, legacy reviews and all existing settings intact.
-- A new direct release always needs a fresh decision under these rules.
begin;
lock table footlink_private.control in access exclusive mode;
do $$
begin
  if exists(select from footlink_private.control where direct_release) then
    raise exception 'PAUSE_REQUIRED';
  end if;
end $$;

create table footlink_private.launch_checks (
  user_id uuid primary key references footlink_private.operators(user_id) on delete cascade,
  account boolean not null,
  game boolean not null,
  contact boolean not null,
  safety boolean not null,
  checked_at timestamptz not null
);
alter table footlink_private.launch_checks enable row level security;
revoke all on table footlink_private.launch_checks from public,anon,authenticated,service_role;

-- Effective privileges include grants inherited through PUBLIC and other roles.
-- Check both table and column privileges. A single-column grant bypasses a
-- check that looks only for table-level SELECT.
create function footlink_private.launch_permissions_ok() returns boolean
language sql stable security invoker set search_path=pg_catalog as $$
  with clients as (select unnest(array['anon','authenticated']::name[]) as role_name),
  protected as (
    select c.oid,c.relrowsecurity,n.nspname='footlink_private' as private_table
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where c.relkind in ('r','p') and (n.nspname='footlink_private'
      or (n.nspname='public' and c.relname in
        ('profiles','matches','match_requests','notification_reads','request_activity_dismissals')))
  ), required as (
    select to_regprocedure(schema_name||'.'||signature) as proc,
      signature in ('beta_invites_open()','group_invite_info(text)') as public_preview
    from (values ('public'),('footlink_private')) schemas(schema_name)
    cross join (values
      ('beta_status()'),('beta_contact_status(uuid[])'),('beta_contacts(uuid[])'),
      ('beta_publish(jsonb)'),('apply_to_match(uuid,integer,integer,text)'),
      ('beta_invites_open()'),('beta_enroll(text,boolean,text,boolean,boolean)'),
      ('group_invite_info(text)'),
      ('beta_dashboard()'),('beta_control(text,text,text)'),
      ('group_signup(text,boolean,text,boolean,boolean,text,integer,text)'),
      ('group_invite_control(text,integer,integer,uuid,uuid)'),
      ('launch_snapshot()'),('direct_open(text)'),('launch_readiness()'),
      ('save_launch_checks(boolean,boolean,boolean,boolean)')
    ) api(signature)
  )
  select (select count(*) from protected where not private_table)=5
    and not exists(select from protected p cross join clients c
      where not p.relrowsecurity or (p.private_table and (
        has_table_privilege(c.role_name,p.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        or has_any_column_privilege(c.role_name,p.oid,'SELECT,INSERT,UPDATE,REFERENCES'))))
    and not exists(select from clients c
      where has_column_privilege(c.role_name,'public.matches','contact_link','SELECT')
         or has_column_privilege(c.role_name,'public.match_requests','accepted_contact_link','SELECT')
         or has_any_column_privilege(c.role_name,'public.matches','INSERT,UPDATE')
         or has_any_column_privilege(c.role_name,'public.match_requests','INSERT,UPDATE')
         or has_table_privilege(c.role_name,'public.matches','DELETE,TRUNCATE')
         or has_table_privilege(c.role_name,'public.match_requests','DELETE,TRUNCATE'))
    and not has_any_column_privilege('anon','public.profiles','SELECT')
    and not has_any_column_privilege('anon','public.match_requests','SELECT')
    and not exists(select from required
      where has_function_privilege('authenticated',proc,'EXECUTE') is not true
         or has_function_privilege('anon',proc,'EXECUTE') is distinct from public_preview);
$$;
revoke all on function footlink_private.launch_permissions_ok() from public,anon,authenticated,service_role;

-- Reconcile the live link counters on every gate check. Read the full 14-day
-- dashboard only on operator review/opening, never on public link previews.
create function footlink_private.launch_metrics_ok(full_review boolean) returns boolean
language plpgsql stable security invoker set search_path=pg_catalog as $$
declare m jsonb;
begin
  if exists(select from footlink_private.group_links g
    where g.revoked_at is null and g.expires_at>now() and g.capacity-g.joined<>(
      select count(*) from footlink_private.invites i where i.group_id=g.id
        and i.consumed_by is null and i.expires_at>now()))
    then return false; end if;
  if not full_review then return true; end if;
  m:=footlink_private.metrics();
  return coalesce(
    (m->>'invited')::bigint=(select count(*) from footlink_private.members)
    and (m->>'reserved')::bigint=footlink_private.reserved_invites()
    and (m->>'responded')::bigint between 0 and (m->>'decidable')::bigint
    and (m->>'decidable')::bigint<=(m->>'requests')::bigint
    and (m->>'known')::bigint between 0 and (m->>'due')::bigint
    and (m->>'attended')::bigint>=0 and (m->>'no_show')::bigint>=0
    and (m->>'known')::bigint=(m->>'attended')::bigint+(m->>'no_show')::bigint
    and (m->>'unresolved_safety')::bigint=(select count(*) from footlink_private.cases
      where status<>'resolved' and kind in ('money','privacy','safety','harassment','fraud')),false);
exception when data_exception or undefined_function or undefined_column or undefined_table then
  return false;
end $$;
revoke all on function footlink_private.launch_metrics_ok(boolean) from public,anon,authenticated,service_role;

create function footlink_private.launch_automatic(authorizer uuid,full_review boolean) returns jsonb
language sql stable security invoker set search_path=pg_catalog as $$
  select jsonb_build_object(
    'permissions',footlink_private.launch_permissions_ok(),
    -- A valid reservation for the last seat must still be redeemable.
    'capacity',footlink_private.active_members()+footlink_private.reserved_invites()<=100
      and exists(select from footlink_private.control c where not c.direct_release
        or (c.seats=100 and c.stage=100 and c.recruiting and not c.pilot)),
    'metrics',footlink_private.launch_metrics_ok(full_review),
    'staff',exists(select from footlink_private.active_beta_operators where user_id=authorizer),
    'incidents',not exists(select from footlink_private.cases where status<>'resolved'
       and kind in ('money','privacy','safety','harassment','fraud')));
$$;
revoke all on function footlink_private.launch_automatic(uuid,boolean) from public,anon,authenticated,service_role;

-- direct_open already locks control, checks the operator's session, disallows
-- outstanding reservations, and records its actor in stage_history atomically.
-- Subsequent callers include invitees. Validate the operator who actually
-- opened the release, even when a different verified operator remains.
create or replace function footlink_private.direct_gate_error() returns text
language plpgsql stable security invoker set search_path=pg_catalog as $$
declare live boolean; authorizer uuid; checks jsonb;
begin
  select direct_release into strict live from footlink_private.control;
  -- Anonymous preview is public. Every signed-in caller, including legacy
  -- individual invite issuance/redemption, needs a live verified session.
  if (not live or auth.uid() is not null) and not footlink_private.group_session_ok()
    then return 'OPERATOR_REQUIRED'; end if;
  if live then
    select actor into authorizer from footlink_private.stage_history
      where decision='direct_open' order by id desc limit 1;
  else
    authorizer:=auth.uid();
  end if;
  checks:=footlink_private.launch_automatic(authorizer,not live);
  if (checks->>'staff')::boolean is not true then return 'OPERATOR_REQUIRED'; end if;
  if not exists(select from footlink_private.launch_checks where user_id=authorizer
    and account and game and contact and safety)
    or not (checks @> '{"permissions":true,"capacity":true,"metrics":true,"incidents":true}'::jsonb)
    then return 'GATE_INCOMPLETE'; end if;
  return null;
end $$;
revoke all on function footlink_private.direct_gate_error() from public,anon,authenticated,service_role;

create function footlink_private.launch_readiness() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare saved footlink_private.launch_checks%rowtype; authorizer uuid;
begin
  if auth.uid() is null or not footlink_private.is_operator() or not footlink_private.group_session_ok()
    then raise exception 'OPERATOR_REQUIRED'; end if;
  select * into saved from footlink_private.launch_checks where user_id=auth.uid();
  select case when direct_release then (select actor from footlink_private.stage_history
    where decision='direct_open' order by id desc limit 1) else auth.uid() end
    into strict authorizer from footlink_private.control;
  return jsonb_build_object(
    'manual',jsonb_build_object('account',saved.account is true,'game',saved.game is true,
      'contact',saved.contact is true,'safety',saved.safety is true),
    'automatic',footlink_private.launch_automatic(authorizer,true),
    'checked_at',saved.checked_at);
end $$;

create function footlink_private.save_launch_checks(
  p_account boolean,p_game boolean,p_contact boolean,p_safety boolean
) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare cfg footlink_private.control%rowtype; actor_id uuid:=auth.uid();
begin
  if actor_id is null or not footlink_private.is_operator() or not footlink_private.group_session_ok()
    then raise exception 'OPERATOR_REQUIRED'; end if;
  if p_account is null or p_game is null or p_contact is null or p_safety is null
    then raise exception 'BAD_EVIDENCE'; end if;
  select * into strict cfg from footlink_private.control for update;
  if not footlink_private.is_operator() or not footlink_private.group_session_ok()
    then raise exception 'OPERATOR_REQUIRED'; end if;
  insert into footlink_private.launch_checks(user_id,account,game,contact,safety,checked_at)
    values(actor_id,p_account,p_game,p_contact,p_safety,clock_timestamp())
    on conflict(user_id) do update set account=excluded.account,game=excluded.game,
      contact=excluded.contact,safety=excluded.safety,checked_at=excluded.checked_at;
  insert into footlink_private.stage_history(actor,decision,seats,pilot,evidence)
    values(actor_id,'launch_checks',cfg.seats,cfg.pilot,
      jsonb_build_object('account',p_account,'game',p_game,'contact',p_contact,'safety',p_safety)::text);
  if cfg.direct_release and not (p_account and p_game and p_contact and p_safety) then
    -- The existing pause expires individual invites, revokes shared links and
    -- restores the previous stage. Saving all four again never resumes it.
    perform footlink_private.beta_control('pause',null,null);
  end if;
  return true;
end $$;

create function public.launch_readiness() returns jsonb
language sql stable security invoker set search_path=pg_catalog as $$
  select footlink_private.launch_readiness();
$$;
create function public.save_launch_checks(
  p_account boolean,p_game boolean,p_contact boolean,p_safety boolean
) returns boolean
language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.save_launch_checks(p_account,p_game,p_contact,p_safety);
$$;
revoke all on function public.launch_readiness(),footlink_private.launch_readiness(),
  public.save_launch_checks(boolean,boolean,boolean,boolean),
  footlink_private.save_launch_checks(boolean,boolean,boolean,boolean)
  from public,anon,authenticated,service_role;
grant execute on function public.launch_readiness(),footlink_private.launch_readiness(),
  public.save_launch_checks(boolean,boolean,boolean,boolean),
  footlink_private.save_launch_checks(boolean,boolean,boolean,boolean)
  to authenticated;
commit;
