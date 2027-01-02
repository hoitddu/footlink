-- Browser push is optional. No network calls on migration, no polling, no
-- service key or subscription material in the outgoing webhook or its logs.
begin;
do $$
begin
  if exists (select from pg_available_extensions where name='pg_net' and installed_version is null) then
    create extension pg_net with schema extensions;
    revoke all on schema net from public,anon,authenticated;
    revoke all on all tables in schema net from public,anon,authenticated;
    revoke all on all functions in schema net from public,anon,authenticated;
  end if;
end $$;

create table footlink_private.push_config (
  singleton boolean primary key default true check(singleton),
  hook text not null, public_key text, secret_id uuid,
  budget_date date, sent_day int not null default 0, sent_month int not null default 0,
  accepted bigint not null default 0, failed bigint not null default 0
);
create table footlink_private.push_devices (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null references auth.sessions(id) on delete cascade,
  endpoint text unique not null, p256dh text not null, auth_key text not null,
  granted_at timestamptz not null default now()
);
create index push_owner on footlink_private.push_devices(owner_id);
create index push_session on footlink_private.push_devices(session_id);
create table footlink_private.push_jobs (
  token uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('init','test','alert')),
  device uuid references footlink_private.push_devices on delete cascade,
  event_id uuid references footlink_private.alerts on delete cascade,
  issued timestamptz not null default clock_timestamp(), claimed boolean not null default false
);
create index push_jobs_device on footlink_private.push_jobs(device);
create index push_jobs_event on footlink_private.push_jobs(event_id);
alter table footlink_private.push_config enable row level security;
alter table footlink_private.push_devices enable row level security;
alter table footlink_private.push_jobs enable row level security;
revoke all on table footlink_private.push_config,footlink_private.push_devices,footlink_private.push_jobs
  from public,anon,authenticated,service_role;

-- The one-use token expires in two minutes. A row lock bounds total calls
-- across concurrent matches. The count includes failures and device tests.
create function footlink_private.push_schedule(k text, d uuid, e uuid) returns boolean
language plpgsql security invoker set search_path=pg_catalog as $$
declare cfg footlink_private.push_config%rowtype; today date:=(clock_timestamp() at time zone 'Asia/Seoul')::date;
  t uuid; per_day integer; per_month integer;
begin
  select * into cfg from footlink_private.push_config for update;
  if not found or (k<>'init' and cfg.secret_id is null) then return false; end if;
  per_day:=case when cfg.budget_date=today then cfg.sent_day else 0 end;
  per_month:=case when date_trunc('month',cfg.budget_date::timestamp)=date_trunc('month',today::timestamp)
    then cfg.sent_month else 0 end;
  if per_day>=1000 or per_month>=10000 or cfg.budget_date>today then return false; end if;
  delete from footlink_private.push_jobs where issued<clock_timestamp()-interval '2 minutes';
  insert into footlink_private.push_jobs(kind,device,event_id) values(k,d,e) returning token into t;
  perform net.http_post(url:=cfg.hook,body:=jsonb_build_object('ticket',t),
    headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=14000);
  update footlink_private.push_config set budget_date=today,sent_day=per_day+1,sent_month=per_month+1;
  return true;
end $$;
revoke all on function footlink_private.push_schedule(text,uuid,uuid) from public,anon,authenticated,service_role;

-- Run as database owner once, after deploying the Edge Function. A failed
-- initialization may be retried without rotating an existing signing key.
create function footlink_private.start_push(project_ref text) returns boolean
language plpgsql security invoker set search_path=pg_catalog as $$
begin
  if project_ref is null or project_ref !~ '^[a-z]{20}$' then raise exception 'INVALID_PROJECT'; end if;
  insert into footlink_private.push_config(hook)
    values('https://'||project_ref||'.supabase.co/functions/v1/footlink-push') on conflict do nothing;
  if exists(select from footlink_private.push_config where secret_id is not null)
    then return false; end if;
  delete from footlink_private.push_jobs where kind='init';
  return footlink_private.push_schedule('init',null,null);
end $$;
revoke all on function footlink_private.start_push(text) from public,anon,authenticated,service_role;

-- Validate the current login, including an operator who has not enrolled as a host.
create function footlink_private.push_allowed(u uuid, sid uuid) returns boolean
language sql stable security invoker set search_path=pg_catalog as $$
  select exists(select from auth.sessions s join auth.users a on a.id=s.user_id
    where s.id=sid and a.id=u and (s.not_after is null or s.not_after>statement_timestamp())
      and a.is_anonymous is false and a.deleted_at is null and a.email_confirmed_at is not null
      and (a.banned_until is null or a.banned_until<=statement_timestamp()))
    and not exists(select from footlink_private.members where user_id=u and (suspended or retired_at is not null))
    and (exists(select from footlink_private.members where user_id=u and consent_version='2027-01-01.v2')
      or exists(select from footlink_private.active_beta_operators where user_id=u));
$$;
revoke all on function footlink_private.push_allowed(uuid,uuid) from public,anon,authenticated,service_role;

create function footlink_private.push_settings(p_action text,p_endpoint text,p_key text,p_auth text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare actor uuid:=auth.uid(); sid uuid:=(auth.jwt()->>'session_id')::uuid;
  device_id uuid; pk text;
begin
  if actor is null or not footlink_private.group_session_ok() then raise exception 'LOGIN_REQUIRED'; end if;
  if p_action is null or p_action not in ('key','status','subscribe','unsubscribe','test')
    then raise exception 'INVALID_ACTION'; end if;
  if p_action<>'unsubscribe' and not footlink_private.push_allowed(actor,sid)
    then raise exception 'LOGIN_REQUIRED'; end if;
  select public_key into pk from footlink_private.push_config where secret_id is not null;
  if p_action='key' then return jsonb_build_object('publicKey',pk); end if;
  if p_endpoint is null or length(p_endpoint)>2048 or p_endpoint !~
    '^https://(web\.push\.apple\.com/|fcm\.googleapis\.com/(fcm/send|wp)/|updates\.push\.services\.mozilla\.com/wpush/v[12]/|[a-z0-9-]+\.notify\.windows\.com/w/)[a-zA-Z0-9_./:=?%&+-]{8,}$'
    or p_key is null or p_key !~ '^B[A-Za-z0-9_-]{86}$' or p_auth is null or p_auth !~ '^[A-Za-z0-9_-]{22}$'
    then raise exception 'INVALID_DEVICE'; end if;

  perform pg_advisory_xact_lock(hashtextextended(actor::text,881));
  select id into device_id from footlink_private.push_devices where owner_id=actor and session_id=sid
    and endpoint=p_endpoint and auth_key=p_auth and p256dh=p_key;
  if p_action='unsubscribe' then
    delete from footlink_private.push_devices where id=device_id;
    return '{"subscribed":false}';
  end if;
  if pk is null then raise exception 'PUSH_UNAVAILABLE'; end if;
  if p_action='subscribe' and device_id is null then
    if (select count(*) from footlink_private.push_devices where owner_id=actor)>=3
      then raise exception 'DEVICE_LIMIT'; end if;
    insert into footlink_private.push_devices(owner_id,session_id,endpoint,p256dh,auth_key)
      values(actor,sid,p_endpoint,p_key,p_auth) on conflict (endpoint) do nothing returning id into device_id;
    if device_id is null then raise exception 'DEVICE_CONFLICT'; end if;
    perform footlink_private.record_action('push_subscribe',null,8);
  elsif p_action='test' and device_id is not null then
    if not footlink_private.push_schedule('test',device_id,null) then raise exception 'PUSH_UNAVAILABLE'; end if;
    perform footlink_private.record_action('push_test',null,3);
  end if;
  return jsonb_build_object('subscribed',device_id is not null);
end $$;
create function public.push_settings(p_action text,p_endpoint text,p_key text,p_auth text) returns jsonb
language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.push_settings(p_action,p_endpoint,p_key,p_auth);
$$;
revoke all on function public.push_settings(text,text,text,text),footlink_private.push_settings(text,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.push_settings(text,text,text,text),footlink_private.push_settings(text,text,text,text)
  to authenticated;

-- No private address, alert content, recipient ID or access key is placed in pg_net.
-- Push outages cannot roll back a match, an application or the in-app alert.
create function footlink_private.push_event() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare d record;
begin
  for d in select id from footlink_private.push_devices
    where owner_id=new.recipient and footlink_private.push_allowed(owner_id,session_id)
  loop
    perform footlink_private.push_schedule('alert',d.id,new.id);
  end loop;
  return new;
exception when others then
  return new;
end $$;
revoke all on function footlink_private.push_event() from public,anon,authenticated,service_role;
create trigger push_new_event after insert on footlink_private.alerts
  for each row when (new.kind not in ('receipt','cancel_received') and new.state<>'obsolete')
  execute function footlink_private.push_event();

-- Service only. The worker accepts no client destination. It exchanges a
-- single-use database ticket for one subscription, rechecking authorization.
create function public.footlink_push_worker(p_action text,p_ticket uuid,p_result jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare job footlink_private.push_jobs%rowtype; device footlink_private.push_devices%rowtype;
  cfg footlink_private.push_config%rowtype; signing text;
begin
  select * into job from footlink_private.push_jobs where token=p_ticket
    and issued>clock_timestamp()-interval '2 minutes' for update;
  if not found then return null; end if;
  if p_action='claim' and not job.claimed then
    update footlink_private.push_jobs set claimed=true where token=p_ticket;
    if job.kind='init' then return '{"kind":"init"}'; end if;
    select * into device from footlink_private.push_devices where id=job.device;
    if not found or not footlink_private.push_allowed(device.owner_id,device.session_id)
       or (job.kind='alert' and not exists(select from footlink_private.alerts a
         where a.id=job.event_id and a.recipient=device.owner_id and a.state<>'obsolete'
           and a.acknowledged_at is null))
      then delete from footlink_private.push_jobs where token=p_ticket; return null; end if;
    select * into strict cfg from footlink_private.push_config;
    select decrypted_secret into strict signing from vault.decrypted_secrets where id=cfg.secret_id;
    return jsonb_build_object('kind',job.kind,'publicKey',cfg.public_key,'privateKey',signing,
      'subscription',jsonb_build_object('endpoint',device.endpoint,'expirationTime',null,
        'keys',jsonb_build_object('p256dh',device.p256dh,'auth',device.auth_key)));
  end if;
  if not job.claimed or p_action is distinct from 'finish' then return null; end if;
  if job.kind='init' then
    if coalesce(p_result->>'publicKey','') !~ '^B[A-Za-z0-9_-]{86}$'
        or coalesce(p_result->>'privateKey','') !~ '^[A-Za-z0-9_-]{43}$' then return null; end if;
    update footlink_private.push_config set public_key=p_result->>'publicKey',
      secret_id=vault.create_secret(p_result->>'privateKey','footlink_webpush_v1','FootLink Web Push')
      where secret_id is null;
    if not found then return null; end if;
  else
    if p_result->>'status'='gone' then
      delete from footlink_private.push_devices where id=job.device;
    end if;
    update footlink_private.push_config set
      accepted=accepted+case when p_result->>'status'='accepted' then 1 else 0 end,
      failed=failed+case when p_result->>'status'='accepted' then 0 else 1 end;
  end if;
  delete from footlink_private.push_jobs where token=p_ticket;
  return '{"ok":true}';
end $$;
revoke all on function public.footlink_push_worker(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.footlink_push_worker(text,uuid,jsonb) to service_role;
commit;
