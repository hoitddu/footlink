-- No initial allowance. Pause all venue callers, check account-wide usage and
-- provider-side hard stops, then connect directly as the DB owner. For each
-- verified kind ('search', 'address') call, once, with bound integer balances:
-- select footlink_private.seed_venue_budget($1, $2, $3);
-- $2 = remaining today (0..100), $3 = remaining this month (0..1000), KST.
-- Leave a kind unseeded if unknown. Use a dedicated allocation: later calendar
-- periods renew automatically. Never re-seed on restart or retry a failed HTTP
-- request without a new reservation. The app must commit 'ok' before HTTP.
begin;
create table footlink_private.venue_budget(
  kind text primary key check(kind in ('search','address')),
  kst_day date not null,
  day_used integer not null check(day_used between 0 and 100),
  month_used integer not null check(month_used between 0 and 1000)
);
alter table footlink_private.venue_budget enable row level security;
revoke all on footlink_private.venue_budget from public,anon,authenticated,service_role;

create function footlink_private.seed_venue_budget(p_kind text,p_day_remaining int,p_month_remaining int)
returns void language plpgsql security invoker set search_path=pg_catalog as $$
begin
  if current_user<>session_user or auth.uid() is not null then raise exception 'DIRECT_DB_SESSION_REQUIRED'; end if;
  if p_kind is null or p_kind not in ('search','address')
    or p_day_remaining is null or p_day_remaining not between 0 and 100
    or p_month_remaining is null or p_month_remaining not between 0 and 1000
    then raise exception 'INVALID_BUDGET'; end if;
  insert into footlink_private.venue_budget values
    (p_kind,(clock_timestamp() at time zone 'Asia/Seoul')::date,100-p_day_remaining,1000-p_month_remaining);
end $$;
revoke all on function footlink_private.seed_venue_budget(text,int,int) from public,anon,authenticated,service_role;

create function public.beta_reserve_venue(p_kind text) returns text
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
  if budget.kst_day>today then return 'limit'; end if;
  if budget.kst_day<today then budget.day_used:=0; end if;
  if budget.kst_day<date_trunc('month',today::timestamp)::date then budget.month_used:=0; end if;
  if budget.day_used>=100 or budget.month_used>=1000 then return 'limit'; end if;
  update footlink_private.venue_budget set kst_day=today,
    day_used=budget.day_used+1,month_used=budget.month_used+1 where kind=p_kind;
  return 'ok';
end $$;

create function public.beta_venue_budget() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare today date:=(statement_timestamp() at time zone 'Asia/Seoul')::date;
begin
  if footlink_private.is_operator() is not true then raise exception 'OPERATOR_REQUIRED'; end if;
  return (select jsonb_object_agg(k.kind,jsonb_build_object(
    'ready',coalesce(b.kst_day<=today,false),
    'day',case when b.kst_day=today then b.day_used else 0 end,
    'month',case when b.kst_day between date_trunc('month',today::timestamp)::date and today
      then b.month_used else 0 end))
    from (values('search'),('address')) k(kind)
    left join footlink_private.venue_budget b on b.kind=k.kind);
end $$;
revoke all on function public.beta_reserve_venue(text),public.beta_venue_budget()
  from public,anon,authenticated,service_role;
grant execute on function public.beta_reserve_venue(text),public.beta_venue_budget() to authenticated;
commit;
