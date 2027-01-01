-- Keep the existing invitation checklist, permissions, occupancy and audit data.
begin;
-- All access uses the same verified identity predicate, including direct RPC calls.
create view footlink_private.active_beta_operators with (security_invoker=true) as
  select o.user_id,lower(btrim(u.email)) as mailbox
    from footlink_private.operators o join auth.users u on u.id=o.user_id
    where u.is_anonymous is false and u.email_confirmed_at is not null
      and nullif(btrim(u.email),'') is not null and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=statement_timestamp())
      and not exists(select from footlink_private.members m where m.user_id=o.user_id
        and (m.suspended or m.retired_at is not null));
revoke all on footlink_private.active_beta_operators from public,anon,authenticated,service_role;

create or replace function footlink_private.is_operator() returns boolean
language sql stable security definer set search_path=pg_catalog as $$
  select exists(select from footlink_private.active_beta_operators where user_id=auth.uid());
$$;

create or replace function footlink_private.staff_count() returns integer
language sql stable security invoker set search_path=pg_catalog as $$
  select count(distinct mailbox)::integer from footlink_private.active_beta_operators;
$$;

create or replace function footlink_private.beta_enroll(p_code text,p_adult boolean,p_consent_version text,p_consent boolean,p_sharing boolean) returns boolean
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
  -- An operator cannot host a pilot game and cannot retire a consumed slot.
  -- Check the raw assignment so a temporarily locked operator cannot redeem either.
  if exists(select from footlink_private.operators where user_id=auth.uid())
    or exists(select from footlink_private.members where user_id=auth.uid()) then return false; end if;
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

-- API Hub is temporarily free. Only a DB owner can set a reviewed KST end date.
-- A missing/expired date blocks search even after a restart or month rollover.
alter table footlink_private.venue_budget add column free_until date;
alter table footlink_private.venue_budget add constraint venue_budget_review
  check (free_until is null or (kind='search' and isfinite(free_until)));

create or replace function public.beta_reserve_venue(p_kind text) returns text
language plpgsql security definer set search_path=pg_catalog as $$
declare budget footlink_private.venue_budget; today date;
begin
  if p_kind is null or p_kind not in ('search','address') then return 'forbidden'; end if;
  perform from footlink_private.members where user_id=auth.uid() and not suspended and retired_at is null for share;
  if not found or (footlink_private.beta_status()->>'enrolled')::boolean is not true then return 'forbidden'; end if;
  -- All Next instances serialize per kind. Sample KST after acquiring the lock.
  select * into budget from footlink_private.venue_budget where kind=p_kind for update;
  if not found then return 'limit'; end if;
  today:=(clock_timestamp() at time zone 'Asia/Seoul')::date;
  if p_kind='search' and (budget.free_until is null or today>=budget.free_until) then return 'limit'; end if;
  if budget.kst_day>today then return 'limit'; end if;
  if budget.kst_day<today then budget.day_used:=0; end if;
  if budget.kst_day<date_trunc('month',today::timestamp)::date then budget.month_used:=0; end if;
  if budget.day_used>=100 or budget.month_used>=1000 then return 'limit'; end if;
  update footlink_private.venue_budget set kst_day=today,
    day_used=budget.day_used+1,month_used=budget.month_used+1 where kind=p_kind;
  return 'ok';
end $$;

create or replace function public.beta_venue_budget() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare today date:=(statement_timestamp() at time zone 'Asia/Seoul')::date;
begin
  if footlink_private.is_operator() is not true then raise exception 'OPERATOR_REQUIRED'; end if;
  return (select jsonb_object_agg(k.kind,jsonb_build_object(
    'ready',coalesce(b.kst_day<=today and (k.kind='address' or today<b.free_until),false),
    'day',case when b.kst_day=today then b.day_used else 0 end,
    'month',case when b.kst_day between date_trunc('month',today::timestamp)::date and today
      then b.month_used else 0 end))
    from (values('search'),('address')) k(kind)
    left join footlink_private.venue_budget b on b.kind=k.kind);
end $$;
commit;
