begin;
create index if not exists open_match_cursor on public.matches(region_slug,start_at,id)
  where status='open' and listing_type='mercenary' and not on_hold and remaining_slots>0;
-- Daily totals only. No identifiers, IPs, paths, query strings or match IDs.
create table footlink_private.discovery(
  day date not null, step text not null, hits int not null default 1,
  primary key(day,step)
);
alter table footlink_private.discovery enable row level security;
revoke all on footlink_private.discovery from public,anon,authenticated,service_role;
create function public.count_discovery(p_step text) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if p_step is null or p_step not in ('entry','closed','detail','shared','start','blocked') then return false; end if;
  insert into footlink_private.discovery as d(day,step) values((now() at time zone 'Asia/Seoul')::date,p_step)
    on conflict(day,step) do update set hits=d.hits+1 where d.hits<10000;
  return found;
end $$;
revoke all on function public.count_discovery(text) from public,anon,authenticated,service_role;
grant execute on function public.count_discovery(text) to anon,authenticated;
create or replace function footlink_private.beta_event(p_event text,p_match_id uuid,p_reason text) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare tag uuid;
begin
  select metric_id into tag from footlink_private.members where user_id=auth.uid() and not suspended;
  if tag is null or footlink_private.is_operator() then return false; end if;
  if p_event is null or p_event not in ('feed_ok','feed_empty','feed_error','card_click','detail_open','create_start','feedback','visit','filter') then return false; end if;
  if (p_event='feedback' and coalesce(p_reason,'') not in ('time','distance','fee','level','trust','delay','absence','longer','group'))
    or (p_event='feed_empty' and coalesce(p_reason,'') not in ('filters','no_supply'))
    or (p_event not in ('feed_empty','feedback') and p_reason is not null)
    or (p_event='detail_open' and (p_match_id is null or not footlink_private.match_visible(p_match_id)))
    or (p_event<>'detail_open' and p_match_id is not null) then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended(tag::text,2));
  if (select count(*) from footlink_private.events where member_id=tag and occurred_at>now()-interval '1 hour')>=300
    or exists(select from footlink_private.events where member_id=tag and event=p_event
      and match_id is not distinct from p_match_id and reason is not distinct from p_reason
      and occurred_at>now()-interval '5 seconds') then return false; end if;
  insert into footlink_private.events(member_id,event,match_id,reason) values(tag,p_event,p_match_id,p_reason);
  return true;
end $$;

create or replace function footlink_private.metrics() returns jsonb
language sql stable security invoker set search_path=pg_catalog as $$
with members as (
  select b.metric_id,p.id from footlink_private.members b left join public.profiles p on p.auth_user_id=b.user_id
    where not exists(select from footlink_private.operators o where o.user_id=b.user_id)
), games as (
  select m.* from public.matches m join members on members.id=m.creator_profile_id where m.venue_confirmed
), req as (
  select r.* from public.match_requests r join games g on g.id=r.match_id join members on members.id=r.requester_profile_id
    where r.created_at>=now()-interval '14 days'
), visits as (
  select e.*,members.id player,lag(occurred_at) over(partition by member_id order by occurred_at,e.id) prev
    from footlink_private.events e join members on members.metric_id=member_id
    where occurred_at>=now()-interval '14 days'
), activity as (
  select *,sum(case when prev is null or occurred_at-prev>interval '30 minutes' then 1 else 0 end)
    over(partition by member_id order by occurred_at,id) sess from visits
), session_stats as (
  select member_id,sess,player,min(occurred_at) first_seen,max(occurred_at) last_seen,
    min(occurred_at) filter(where event in ('filter','card_click','detail_open','create_start')) first_action,
    min(occurred_at) filter(where event='feed_ok') feed,
    max(occurred_at) filter(where event='card_click') clicked,
    min(occurred_at) filter(where event='create_start') started
    from activity group by member_id,sess,player
), session_posts as (
  select s.*,(select min(created_at) from games g where g.creator_profile_id=s.player
    and g.created_at between s.started and s.last_seen+interval '30 minutes') posted from session_stats s
), cohort as (
  select e.member_id,min(e.occurred_at) first_seen from footlink_private.events e join members on members.metric_id=e.member_id
    group by e.member_id having min(e.occurred_at) between now()-interval '14 days' and now()-interval '7 days'
), details as (
  select v.player,g.id,min(v.occurred_at) seen from visits v join games g on g.id=v.match_id
    where v.event='detail_open' and v.player<>g.creator_profile_id and v.occurred_at<g.start_at
    group by v.player,g.id
), posts as (
  select * from games where created_at between now()-interval '14 days' and now()-interval '24 hours'
    and status<>'cancelled' and start_at-created_at>=interval '24 hours'
), hosts as (
  select creator_profile_id,min(start_at) first_game from games where status<>'cancelled'
    group by creator_profile_id having min(start_at) between now()-interval '14 days' and now()-interval '7 days'
), mature as (
  select creator_profile_id,min(start_at) as first_game from games where status<>'cancelled'
    group by creator_profile_id having min(start_at)>=now()-interval '28 days' and min(start_at)<=now()-interval '14 days'
), played as (
  select g.*, (select min(created_at) from public.match_requests r join members b on b.id=r.requester_profile_id
       where r.match_id=g.id and r.created_at<g.start_at) as first_at,
    exists(select from footlink_private.settlement_rows x where x.match_id=g.id and not x.disputed and x.outcome='attended') played
  from games g where g.start_at>=now()-interval '14 days' and g.start_at<now() and g.status<>'cancelled'
), results as (
  -- Attendance belongs to the game date, not the day the player applied.
  select s.outcome from footlink_private.settlement_rows s
    join games g on g.id=s.match_id join members p on p.id=s.requester_profile_id
    where g.start_at>=now()-interval '14 days' and g.start_at<now() and s.cancellation_requested_at is null and not s.disputed
)
select (select to_jsonb(s) from footlink_private.supply s) || jsonb_build_object(
  'invited',(select count(*) from footlink_private.members),
  'reserved',footlink_private.reserved_invites(),
  'feed_sessions',(select count(*) from session_posts where feed is not null),
  'card_opens',(select count(*) from session_posts where clicked>=feed),
  'eligible_details',(select count(*) from details),
  'applications_from_details',(select count(*) from details d where exists(select from req r
    where r.requester_profile_id=d.player and r.match_id=d.id and r.created_at>=d.seen)),
  'create_sessions',(select count(started) from session_posts),
  'created_sessions',(select count(posted) from session_posts),
  'first_action_seconds',(select round(percentile_cont(0.5) within group (order by extract(epoch from first_action-first_seen))) from session_posts),
  'create_seconds',(select round(percentile_cont(0.5) within group (order by extract(epoch from posted-started))) from session_posts),
  'eligible_posts',(select count(*) from posts),
  'first_reply',(select count(*) from posts where exists(select from req r where r.match_id=posts.id and r.created_at<=posts.created_at+interval '24h')),
  'eligible_visitors',(select count(*) from cohort),
  'returned_visitors',(select count(*) from cohort c where exists(select from visits v where v.member_id=c.member_id
    and (v.occurred_at at time zone 'Asia/Seoul')::date-(c.first_seen at time zone 'Asia/Seoul')::date between 1 and 7)),
  'requests',(select count(*) from req),
  'decidable',(select count(*) from req where created_at<=now()-interval '2h'),
  'responded',(select count(*) from req r where created_at<=now()-interval '2h'
    and exists(select from footlink_private.audit a where a.subject=r.id and a.action in ('request_confirmed','request_accepted','request_rejected')
      and a.at<=r.created_at+interval '2h')),
  'attended',(select count(*) from results where outcome='attended'),
  'no_show',(select count(*) from results where outcome='no_show'),
  'cancelled',(select count(*) from results where outcome='cancelled'),
  'due',(select count(*) from results where outcome is distinct from 'cancelled'),
  'known',(select count(*) from results where outcome in ('attended','no_show')),
  -- The live refund queue must not age out of a rolling KPI window.
  'pending_refunds',(select count(*) from footlink_private.settlement_rows where refund_status='pending' and cancellation_requested_at is null),
  'unknown_refunds',(select count(*) from footlink_private.settlement_rows where refund_status='unknown' and cancellation_requested_at is null),
  'eligible_hosts',(select count(*) from hosts),
  'reposted',(select count(*) from hosts h where exists(select from games g where g.creator_profile_id=h.creator_profile_id
    and g.created_at between h.first_game and h.first_game+interval '7 days' and g.status<>'cancelled')),
  'week_recent',(select count(*) from games where status<>'cancelled' and start_at>=now()-interval '7 days' and start_at<now()),
  'week_previous',(select count(*) from games where status<>'cancelled' and start_at>=now()-interval '14 days' and start_at<now()-interval '7 days'),
  'unresolved_safety',(select count(*) from footlink_private.cases where status<>'resolved' and kind in ('money','privacy','safety','harassment','fraud')),
  'no_supply',(select count(*) from visits where reason='no_supply'),
  'filtered_empty',(select count(*) from visits where reason='filters'),
  'feed_error',(select count(*) from visits where event='feed_error')
) || jsonb_build_object(
  'eligible_hosts14',(select count(*) from mature),
  'reposted14',(select count(*) from mature h where exists(select from games g where g.creator_profile_id=h.creator_profile_id
    and g.created_at between h.first_game and h.first_game+interval '14 days' and g.status<>'cancelled')),
  'scheduled14',(select count(*) from played),
  'no_request',(select count(*) from played where first_at is null),
  'filled14',(select count(*) from played where remaining_slots=0),
  'reply_seconds',(select round(percentile_cont(0.5) within group (order by extract(epoch from first_at-created_at))) from played where first_at>=created_at),
  'played_current',(select count(*) from played where played and start_at>=now()-interval '7 days'),
  'played_previous',(select count(*) from played where played and start_at<now()-interval '7 days'),
  'incidents14',(select count(*) from footlink_private.cases where created_at>=now()-interval '14 days'
      and kind in ('money','privacy','safety','harassment','fraud')),
  'disputed14',(select count(*) from footlink_private.settlement_rows where disputed and start_at between now()-interval '14 days' and now())
) || coalesce((select jsonb_object_agg('discovery_'||step,n) from
  (select step,sum(hits) n from footlink_private.discovery where day>=(now() at time zone 'Asia/Seoul')::date-13 group by step) totals),'{}'::jsonb)
  || coalesce((select jsonb_object_agg('feedback_'||reason,n) from
  (select reason,count(*) n from visits where event='feedback' group by reason) reasons),'{}'::jsonb);
$$;

commit;
