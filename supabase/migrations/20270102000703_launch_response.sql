-- Fixed, anonymous counters for a live operator watch. Client signals are advisory only.
begin;
create table footlink_private.launch_counts (
  slot smallint not null check(slot between 0 and 14), step text not null,
  minute bigint not null, hits integer not null check(hits between 1 and 120),
  primary key (step,slot)
);
alter table footlink_private.launch_counts enable row level security;
revoke all on footlink_private.launch_counts from public,anon,authenticated,service_role;
create function footlink_private.launch_signal(p_step text) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare tick bigint:=floor(extract(epoch from statement_timestamp())/60)::bigint;
begin
  if p_step is null or p_step not in ('link','login','form','closed','lookup_error','login_error',
      'signup_error','screen_error','request_error','publish_error','feedback_join','feedback_account','feedback_screen') then return false; end if;
  insert into footlink_private.launch_counts as c(slot,step,minute,hits)
    values((tick%15)::smallint,p_step,tick,1)
    on conflict(step,slot) do update set minute=tick,hits=case when c.minute=tick then c.hits+1 else 1 end
      where c.minute<tick or (c.minute=tick and c.hits<120);
  return found;
end $$;
create function public.launch_signal(p_step text) returns boolean
language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.launch_signal(p_step);
$$;

create function footlink_private.launch_snapshot() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare tick bigint:=floor(extract(epoch from statement_timestamp())/60)::bigint;
begin
  if not footlink_private.is_operator() or not footlink_private.group_session_ok() then
    raise exception 'OPERATOR_REQUIRED';
  end if;
  return jsonb_build_object(
    'signals',coalesce((select jsonb_object_agg(step,n) from (
      select step,sum(hits) n from footlink_private.launch_counts
      where minute between tick-14 and tick group by step
    ) summary),'{}'::jsonb),
    'signups',(select count(*) from footlink_private.members m join footlink_private.invites i
      on i.consumed_by=m.user_id and i.group_id is not null
      where m.adult_at >= to_timestamp((tick-14)*60)),
    'critical',(select count(*) from footlink_private.cases where status<>'resolved'
      and kind in ('money','privacy','safety','harassment','fraud')),
    'open',footlink_private.beta_invites_open(),
    'recruiting',(select recruiting from footlink_private.control),
    'at',statement_timestamp()
  );
end $$;
create function public.launch_snapshot() returns jsonb
language sql stable security invoker set search_path=pg_catalog as $$
  select footlink_private.launch_snapshot();
$$;
revoke all on function public.launch_signal(text),footlink_private.launch_signal(text),
  public.launch_snapshot(),footlink_private.launch_snapshot() from public,anon,authenticated,service_role;
grant execute on function public.launch_signal(text),footlink_private.launch_signal(text) to anon,authenticated;
grant execute on function public.launch_snapshot(),footlink_private.launch_snapshot() to authenticated;
commit;
