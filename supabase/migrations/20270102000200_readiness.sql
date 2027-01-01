-- Staged rollout only. Do not automatically reopen, erase personal data or promote an operator.
begin;

alter table footlink_private.members
  add column roster_id uuid not null unique default gen_random_uuid(),
  add column retired_at timestamptz,
  add constraint retired_members_disabled check(retired_at is null or suspended);
alter table footlink_private.control
  add column pilot boolean not null default false,
  add column stage integer not null default 0 check(stage in (0,5,10,30)),
  add column stage_at timestamptz;
alter table footlink_private.invites add column pilot_match uuid;
-- Previous evidence remains available for audit but does not approve a changed workflow.
alter table footlink_private.checklist add column current_review boolean not null default false;
alter table footlink_private.checklist alter column current_review set default true;
update footlink_private.control set recruiting=false;
update footlink_private.invites set expires_at=now() where consumed_by is null and expires_at>now();

create table footlink_private.stage_history(
  id bigint generated always as identity primary key,
  at timestamptz not null default clock_timestamp(), actor uuid not null,
  decision text not null, seats integer not null, pilot boolean not null,
  roster_id uuid, evidence text
);
alter table footlink_private.stage_history enable row level security;
revoke all on footlink_private.stage_history from public,anon,authenticated,service_role;

-- Keep existing confirmations, cancellations and historical contacts on their original
-- eligibility rules. Re-consent and recovery are mandatory for new activity below.
create or replace function footlink_private.can_join(p_id uuid) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
  select exists(select from public.profiles p join footlink_private.members m on p.auth_user_id=m.user_id
    where p.id=p_id and p.age>=19 and not m.suspended and m.retired_at is null
      and m.consent_version in ('2027-01-01','2027-01-01.v2'));
$$;

create or replace function footlink_private.beta_status() returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
  with identity as (
    select m.*,exists(select from auth.users u where u.id=m.user_id and u.email_confirmed_at is not null
      and nullif(trim(u.email),'') is not null and u.is_anonymous is false) as recovered
    from footlink_private.members m where m.user_id=auth.uid()
  )
  select jsonb_build_object(
    'enrolled',exists(select from identity where not suspended and consent_version='2027-01-01.v2' and recovered),
    'suspended',exists(select from identity where suspended),
    'operator',footlink_private.is_operator())
    || case when exists(select from identity where not suspended and consent_version<>'2027-01-01.v2')
         then '{"renew":true}'::jsonb
       when exists(select from identity where not suspended and not recovered)
         then '{"recovery":true}'::jsonb
       else '{}'::jsonb end;
$$;

-- A receipt is written in the same transaction as a successful action only.
-- Never infer agreement from old version strings or store invite codes / email here.
create table footlink_private.consent_receipts(
  id bigint generated always as identity primary key,
  user_id uuid not null references footlink_private.members(user_id) on delete cascade,
  accepted_at timestamptz not null default clock_timestamp(),
  flow text not null check(flow in ('enroll','renew')),
  version text not null,
  adult boolean not null check(adult),
  collection boolean not null check(collection),
  sharing boolean not null check(sharing)
);
create index consent_receipts_member on footlink_private.consent_receipts(user_id,accepted_at);
alter table footlink_private.consent_receipts enable row level security;
revoke all on footlink_private.consent_receipts from public,anon,authenticated,service_role;

create function footlink_private.beta_renew(p_adult boolean,p_version text,p_consent boolean,p_sharing boolean) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if p_adult is not true or p_consent is not true or p_sharing is not true
    or p_version is distinct from '2027-01-01.v2' then return false; end if;
  update footlink_private.members set consent_version=p_version,adult_at=now()
    where user_id=auth.uid() and not suspended and consent_version='2027-01-01';
  if not found then return false; end if;
  insert into footlink_private.consent_receipts(user_id,flow,version,adult,collection,sharing)
    values(auth.uid(),'renew',p_version,p_adult,p_consent,p_sharing);
  perform footlink_private.record_action('consent_'||p_version,null);
  return true;
end $$;
create function public.beta_renew(p_adult boolean,p_version text,p_consent boolean,p_sharing boolean) returns boolean
language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.beta_renew(p_adult,p_version,p_consent,p_sharing);
$$;
revoke all on function footlink_private.beta_renew(boolean,text,boolean,boolean),public.beta_renew(boolean,text,boolean,boolean)
  from public,anon,authenticated,service_role;
grant execute on function footlink_private.beta_renew(boolean,text,boolean,boolean),public.beta_renew(boolean,text,boolean,boolean) to authenticated;

create function footlink_private.activity_readiness() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  -- Offline migration/restore has no user identity. Client roles have no direct INSERT grants.
  if auth.uid() is not null then
    perform 1 from footlink_private.members where user_id=auth.uid() and not suspended for share;
    if not found or (footlink_private.beta_status()->>'enrolled')::boolean is not true then
      raise exception 'RECOVERY_REQUIRED';
    end if;
  end if;
  return new;
end $$;
revoke all on function footlink_private.activity_readiness() from public,anon,authenticated,service_role;
create trigger new_match_readiness before insert or update of terms_version on public.matches
  for each row execute function footlink_private.activity_readiness();
create trigger new_request_readiness before insert on public.match_requests
  for each row execute function footlink_private.activity_readiness();

create function footlink_private.active_members() returns bigint
language sql stable security invoker set search_path=pg_catalog as $$
  select count(*) from footlink_private.members where retired_at is null;
$$;
revoke all on function footlink_private.active_members() from public,anon,authenticated,service_role;

-- An empty or not-yet-installed venue review column fails closed. Deleting a game
-- must never silently turn a player invitation into a general one.
create view footlink_private.pilot_games with (security_invoker=true) as
select g.id,g.title,g.start_at,g.remaining_slots from public.matches g
  join public.profiles p on p.id=g.creator_profile_id
  where g.venue_confirmed and to_jsonb(g)->>'venue_verified'='true'
    and g.region_slug='suwon' and g.mode='solo' and g.listing_type='mercenary'
    and g.status='open' and g.start_at>now() and g.remaining_slots>0
    and g.start_at<((now() at time zone 'Asia/Seoul')::date+7)::timestamp at time zone 'Asia/Seoul'
    and footlink_private.can_join(g.creator_profile_id)
    and not exists(select from footlink_private.operators where user_id=p.auth_user_id)
    and not exists(select from footlink_private.holds where match_id=g.id);
revoke all on footlink_private.pilot_games from public,anon,authenticated,service_role;

-- Re-evaluate at opening, issuing and redemption. A checkbox cannot replace a backup account.
create function footlink_private.staff_count() returns integer
language sql stable security invoker set search_path=pg_catalog as $$
  select count(distinct lower(btrim(u.email)))::integer
    from footlink_private.operators o join auth.users u on u.id=o.user_id
    where u.is_anonymous is false and u.email_confirmed_at is not null and nullif(btrim(u.email),'') is not null
      and not exists(select from footlink_private.members m where m.user_id=o.user_id and m.suspended);
$$;
revoke all on function footlink_private.staff_count() from public,anon,authenticated,service_role;

create or replace function footlink_private.gate_error(cap integer) returns text
language sql stable security invoker set search_path=pg_catalog as $$
  with checked as (select code from footlink_private.checklist where current_review)
  select case
    when cap is null or cap not in (5,10,30)
      or (select count(*) from checked where code ~ '^P(0[1-9]|1[0-5])$' or code='M01')<>16
      or (cap>5 and (select count(*) from checked where code in ('S01','S02','G01'))<>3)
      or exists(select from footlink_private.cases where status<>'resolved'
        and kind in ('money','privacy','safety','harassment','fraud')) then 'GATE_INCOMPLETE'
    when footlink_private.staff_count()<2 then 'BACKUP_REQUIRED'
    when cap>5 and not c.pilot and not (select supply_ready from footlink_private.supply) then 'SUPPLY_INCOMPLETE'
    when cap=30 and not exists(select from checked where code='G02') then 'STAGE_INCOMPLETE'
  end from footlink_private.control c;
$$;

create or replace function footlink_private.beta_invites_open() returns boolean
language sql stable security definer set search_path=pg_catalog as $$
  select exists(select from footlink_private.control c where c.recruiting
    and c.stage=c.seats and footlink_private.gate_error(c.seats) is null
    and footlink_private.active_members()<c.seats and (
      not c.pilot or footlink_private.active_members()=0 or exists(select from footlink_private.pilot_games)));
$$;

-- Remove both legacy entry points. A caller must attest to each purpose independently.
drop function public.beta_enroll(text,boolean,text);
drop function footlink_private.beta_enroll(text,boolean,text);
create function footlink_private.beta_enroll(p_code text,p_adult boolean,p_consent_version text,p_consent boolean,p_sharing boolean) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare c footlink_private.control%rowtype; token footlink_private.invites%rowtype; linked uuid; digest bytea;
begin
  if auth.uid() is null or p_adult is not true or p_consent is not true or p_sharing is not true
    or p_consent_version is distinct from '2027-01-01.v2'
    or coalesce(btrim(p_code),'') !~ '^[a-zA-Z0-9]{16}$' then return false; end if;
  perform footlink_private.record_action('enroll_attempt',null,15);
  -- Use the same lock order as a critical report: game before control before invitation.
  digest:=sha256(convert_to(upper(btrim(p_code)),'UTF8'));
  select pilot_match into linked from footlink_private.invites
    where token_hash=digest and consumed_by is null and expires_at>clock_timestamp();
  if not found then return false; end if;
  if linked is not null then perform 1 from public.matches where id=linked for share; end if;
  select * into c from footlink_private.control for update;
  if exists(select from footlink_private.members where user_id=auth.uid()) then return false; end if;
  if not c.recruiting or c.stage<>c.seats or footlink_private.gate_error(c.seats) is not null
    or footlink_private.active_members()>=c.seats then return false; end if;
  select * into token from footlink_private.invites
    where token_hash=digest and pilot_match is not distinct from linked
      and consumed_by is null and expires_at>clock_timestamp() for update;
  if not found then return false; end if;
  if c.pilot then
    if token.pilot_match is null then
      if footlink_private.active_members()<>0 then return false; end if;
    else
      if not exists(select from footlink_private.pilot_games where id=token.pilot_match) then return false; end if;
    end if;
  end if;
  update footlink_private.invites set consumed_by=auth.uid() where token_hash=token.token_hash
    and consumed_by is null and expires_at>clock_timestamp();
  if not found then return false; end if;
  insert into footlink_private.members(user_id,consent_version) values(auth.uid(),p_consent_version);
  insert into footlink_private.consent_receipts(user_id,flow,version,adult,collection,sharing)
    values(auth.uid(),'enroll',p_consent_version,p_adult,p_consent,p_sharing);
  perform footlink_private.record_action('consent_'||p_consent_version,null);
  perform footlink_private.record_action('enrolled',null);
  return true;
end $$;

create function public.beta_enroll(p_code text,p_adult boolean,p_consent_version text,p_consent boolean,p_sharing boolean)
returns boolean language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.beta_enroll(p_code,p_adult,p_consent_version,p_consent,p_sharing);
$$;
revoke all on function footlink_private.beta_enroll(text,boolean,text,boolean,boolean),
  public.beta_enroll(text,boolean,text,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function footlink_private.beta_enroll(text,boolean,text,boolean,boolean),
  public.beta_enroll(text,boolean,text,boolean,boolean) to authenticated;

create function footlink_private.retire_member(p_roster uuid) returns void
language plpgsql security invoker set search_path=pg_catalog as $$
declare u uuid; pid uuid;
begin
  select user_id into u from footlink_private.members where roster_id=p_roster and retired_at is null for update;
  if u is null or exists(select from footlink_private.operators where user_id=u) then raise exception 'MEMBER_UNAVAILABLE'; end if;
  select id into pid from public.profiles where auth_user_id=u;
  if exists(select from public.matches where creator_profile_id=pid and status in ('open','matched') and start_at>=now())
    or exists(select from public.match_requests r join public.matches g on g.id=r.match_id where r.requester_profile_id=pid
      and r.status in ('pending','accepted','confirmed') and g.status in ('open','matched') and g.start_at>=now())
    or exists(select from footlink_private.settlement_rows where (host_user=u or requester_profile_id=pid)
      and (refund_status in ('unknown','pending') or cancellation_requested_at is not null
        or (host_user=u and confirmed and outcome is null)))
    then raise exception 'OPEN_OBLIGATIONS'; end if;
  update footlink_private.members set retired_at=now(),suspended=true where user_id=u;
end $$;
revoke all on function footlink_private.retire_member(uuid) from public,anon,authenticated,service_role;

create or replace function footlink_private.beta_control(p_action text,p_value text,p_evidence text) returns text
language plpgsql security definer set search_path=pg_catalog as $$
declare cfg footlink_private.control%rowtype; issued_token text; reason text; proof text:=trim(p_evidence);
  active bigint; reserved bigint; target uuid; cap integer; close_gate boolean:=false;
begin
  if not footlink_private.is_operator() then raise exception 'OPERATOR_REQUIRED'; end if;
  select * into cfg from footlink_private.control for update;
  active:=footlink_private.active_members();
  reserved:=footlink_private.reserved_invites();
  if p_action='pause' then
    close_gate:=true;
  elsif p_action='check' and p_value ~ '^(P(0[1-9]|1[0-5])|S0[1-3]|M0[12]|G0[12])$' then
    if coalesce(length(proof),0)=0 then
      delete from footlink_private.checklist where code=p_value;
      close_gate:=p_value not in ('S03','M02') and (p_value<>'G02' or cfg.stage=30);
    else
      if length(proof) not between 2 and 200 or not footlink_private.public_text(proof) then raise exception 'BAD_EVIDENCE'; end if;
      if p_value='G01' and (cfg.stage=0 or active<5) then raise exception 'STAGE_INCOMPLETE'; end if;
      if p_value='G02' and (cfg.stage not in (10,30) or active<10) then raise exception 'STAGE_INCOMPLETE'; end if;
      insert into footlink_private.checklist(code,checked_by,evidence,checked_at) values(p_value,auth.uid(),proof,clock_timestamp())
        on conflict(code) do update set checked_by=auth.uid(),evidence=excluded.evidence,checked_at=excluded.checked_at,current_review=true;
    end if;
  elsif p_action in ('mode','retire') then
    if coalesce(length(proof),0) not between 2 and 200 or not footlink_private.public_text(proof) then raise exception 'BAD_EVIDENCE'; end if;
    if p_action='mode' then
      if p_value is null or p_value not in ('pilot','listed') or cfg.recruiting then raise exception 'PAUSE_REQUIRED'; end if;
      update footlink_private.control set pilot=p_value='pilot';
      update footlink_private.checklist set current_review=false where code in ('S01','S02','G01','G02');
      close_gate:=true;
    else
      target:=p_value::uuid;
      perform footlink_private.retire_member(target);
    end if;
  elsif p_action='start' and p_value in ('5','10','30') then
    cap:=p_value::integer;
    reason:=footlink_private.gate_error(cap);
    if reason is not null then raise exception '%',reason; end if;
    if active+reserved>cap then raise exception 'CAPACITY_IN_USE'; end if;
    if (cap=10 and (cfg.stage=0 or (cfg.stage=5 and active<5)))
      or (cap=30 and (cfg.stage not in (10,30) or (cfg.stage=10 and active<10)))
      then raise exception 'STAGE_INCOMPLETE'; end if;
    if cap>5 and cfg.pilot and not exists(select from footlink_private.pilot_games) then raise exception 'PILOT_MATCH_REQUIRED'; end if;
    if cap=10 and cfg.stage<>10 then update footlink_private.checklist set current_review=false where code='G02'; end if;
    update footlink_private.control set recruiting=true,seats=cap,stage=cap,
      stage_at=case when cfg.stage<>cap then clock_timestamp() else cfg.stage_at end;
  elsif p_action='invite' and cfg.recruiting and cfg.stage=cfg.seats then
    reason:=footlink_private.gate_error(cfg.seats);
    if reason is not null then raise exception '%',reason; end if;
    if active+reserved>=cfg.seats then raise exception 'CAPACITY'; end if;
    if cfg.pilot then
      if active=0 then
        if reserved>0 then raise exception 'PILOT_MATCH_REQUIRED'; end if;
      else
        target:=nullif(p_value,'')::uuid;
        if not exists(select from footlink_private.pilot_games where id=target) then raise exception 'PILOT_MATCH_REQUIRED'; end if;
      end if;
    end if;
    issued_token:=upper(substr(replace(gen_random_uuid()::text,'-',''),1,16));
    insert into footlink_private.invites(token_hash,issued_by,pilot_match)
      values(sha256(convert_to(issued_token,'UTF8')),auth.uid(),target);
  else raise exception 'INVALID_ACTION'; end if;
  if close_gate then
    update footlink_private.control set recruiting=false;
    update footlink_private.invites set expires_at=now() where consumed_by is null and expires_at>now();
  end if;
  if p_action<>'invite' then
    insert into footlink_private.stage_history(actor,decision,seats,pilot,roster_id,evidence)
      select auth.uid(),case when p_action='check' then p_action||'_'||p_value else p_action end,seats,pilot,target,
        case when p_action in ('mode','retire','check') then proof end from footlink_private.control;
  end if;
  perform footlink_private.record_action('control_'||p_action,null);
  return coalesce(issued_token,'ok');
end $$;

-- A reply is not erasure. Operators can acknowledge or defer a deletion, but a
-- final resolution requires a separate, restricted check after manual cleanup.
create table footlink_private.erasure_review(
  case_id uuid primary key references footlink_private.cases on delete cascade,
  metric_id uuid, profile_id uuid, verified_at timestamptz, receipt text
);
alter table footlink_private.erasure_review enable row level security;
revoke all on footlink_private.erasure_review from public,anon,authenticated,service_role;

create function footlink_private.erasure_guard() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if new.kind='deletion' then
    if tg_op='INSERT' then
      insert into footlink_private.erasure_review(case_id,metric_id,profile_id)
        values(new.id,(select metric_id from footlink_private.members where user_id=new.reporter),
          (select id from public.profiles where auth_user_id=new.reporter));
    elsif new.status='resolved' and old.status<>'resolved' and not exists(
      select from footlink_private.erasure_review where case_id=new.id and verified_at is not null)
      then raise exception 'ERASURE_UNVERIFIED';
    end if;
  end if;
  return new;
end $$;
revoke all on function footlink_private.erasure_guard() from public,anon,authenticated,service_role;
create trigger guard_deletion after insert or update of status on footlink_private.cases
  for each row execute function footlink_private.erasure_guard();
insert into footlink_private.erasure_review(case_id,metric_id,profile_id)
  select c.id,m.metric_id,p.id from footlink_private.cases c
    left join footlink_private.members m on m.user_id=c.reporter
    left join public.profiles p on p.auth_user_id=c.reporter
  where c.kind='deletion' and c.status<>'resolved';

-- No automatic destructive action, not an RPC. A trusted maintainer signs off
-- after checking the provider, backup exclusions, legal holds and recipient queues.
create function footlink_private.verify_erasure(p_case uuid,p_receipt text) returns void
language plpgsql security invoker set search_path=pg_catalog as $$
declare u uuid; review footlink_private.erasure_review%rowtype;
begin
  select reporter into u from footlink_private.cases
    where id=p_case and kind='deletion' and status='reviewing' for update;
  select * into review from footlink_private.erasure_review where case_id=p_case for update;
  if u is null or not found or review.verified_at is not null
    or coalesce(length(trim(p_receipt)),0) not between 2 and 200 or not footlink_private.public_text(p_receipt)
    then raise exception 'INVALID_CASE'; end if;
  if exists(select from auth.users where id=u)
    or exists(select from public.profiles where id=review.profile_id or auth_user_id=u)
    or exists(select from public.matches where creator_profile_id=review.profile_id and contact_link is not null)
    or exists(select from public.match_requests where review.profile_id in (host_profile_id,requester_profile_id) and accepted_contact_link is not null)
    or exists(select from footlink_private.members where user_id=u)
    or exists(select from footlink_private.events where member_id=review.metric_id)
    or exists(select from footlink_private.invites where consumed_by=u)
    or exists(select from footlink_private.operators where user_id=u)
    then raise exception 'ERASURE_INCOMPLETE'; end if;
  -- This migration precedes the optional delivery subsystem.
  if to_regclass('footlink_private.alerts') is not null then
    if exists(select from footlink_private.alerts where recipient=u or verified_by=u)
      or exists(select from footlink_private.alert_preferences where user_id=u)
      then raise exception 'ERASURE_INCOMPLETE'; end if;
  end if;
  update footlink_private.erasure_review set verified_at=clock_timestamp(),receipt=trim(p_receipt),
    metric_id=null,profile_id=null where case_id=p_case;
end $$;
revoke all on function footlink_private.verify_erasure(uuid,text) from public,anon,authenticated,service_role;

-- Layer the new operator-only data over the previous dashboard without widening
-- its public grants or duplicating its moderation, refund and analytics queries.
alter function footlink_private.beta_dashboard() rename to dashboard_before_readiness;
revoke all on function footlink_private.dashboard_before_readiness() from public,anon,authenticated,service_role;
create function footlink_private.beta_dashboard() returns jsonb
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
    'checks',coalesce((select jsonb_object_agg(code,evidence) from footlink_private.checklist where current_review),'{}'::jsonb),
    'games',coalesce((select jsonb_agg(to_jsonb(g) order by g.start_at) from footlink_private.pilot_games g),'[]'::jsonb),
    'roster',coalesce((select jsonb_agg(jsonb_build_object('id',m.roster_id,'nickname',p.nickname,'since',m.adult_at) order by m.adult_at)
      from footlink_private.members m left join public.profiles p on p.auth_user_id=m.user_id
      where m.retired_at is null and not exists(select from footlink_private.operators where user_id=m.user_id)),'[]'::jsonb),
    'erased',coalesce((select jsonb_agg(case_id) from footlink_private.erasure_review where verified_at is not null),'[]'::jsonb)
  );
end $$;
create or replace function public.beta_dashboard() returns jsonb
language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.beta_dashboard();
$$;
revoke all on function footlink_private.beta_dashboard() from public,anon,authenticated,service_role;
grant execute on function footlink_private.beta_dashboard() to authenticated;

commit;
