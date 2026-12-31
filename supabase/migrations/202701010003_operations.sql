begin;
create table footlink_private.cases (
  id uuid primary key default gen_random_uuid(), reporter uuid not null, kind text not null,
  target_id uuid references public.profiles on delete set null, match_id uuid references public.matches on delete set null,
  note text not null check (length(btrim(note)) between 1 and 500), reply text,
  status text not null default 'open' check (status in ('open','reviewing','resolved')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index cases_reporter on footlink_private.cases(reporter,created_at desc);
create index cases_queue on footlink_private.cases(status,created_at);
create table footlink_private.attendance (
  request_id uuid primary key references public.match_requests on delete cascade,
  outcome text check(outcome in ('attended','no_show','cancelled')), refunded boolean, updated_at timestamptz not null default now()
);
create table footlink_private.checklist (
  code text primary key, checked_by uuid not null, evidence text not null check(length(btrim(evidence)) between 2 and 200),
  checked_at timestamptz not null default now()
);
create table footlink_private.events (
  id bigint generated always as identity primary key, occurred_at timestamptz not null default now(),
  member_id uuid not null, event text not null, match_id uuid, reason text
);
alter table footlink_private.members add column metric_id uuid not null default gen_random_uuid() unique;
create index events_occurrence on footlink_private.events(occurred_at,member_id);
create index events_member_type on footlink_private.events(member_id,event,occurred_at desc);
alter table footlink_private.cases enable row level security;
alter table footlink_private.attendance enable row level security;
alter table footlink_private.checklist enable row level security;
alter table footlink_private.events enable row level security;
revoke all on all tables in schema footlink_private from public,anon,authenticated;

-- Blocking removes interaction in either direction; unblocking is a decision by the blocker alone.
create function footlink_private.beta_hidden_hosts() returns jsonb
language sql security definer stable set search_path=pg_catalog as $$
  select coalesce(jsonb_agg(case when b.actor=p.id then b.target else b.actor end),'[]'::jsonb)
  from footlink_private.blocks b join public.profiles p on p.id in (b.actor,b.target) where p.auth_user_id=auth.uid();
$$;
create function footlink_private.can_report(g uuid,t uuid) returns boolean
language sql security definer stable set search_path=pg_catalog as $$
  select exists(select from public.profiles p join public.matches m on m.id=g
    where p.auth_user_id=auth.uid() and p.id<>t and (
      (m.creator_profile_id=t and (footlink_private.match_visible(g) or
        exists(select from footlink_private.blocks where actor=p.id and target=t)))
      or (m.creator_profile_id=p.id and exists(select from public.match_requests r
        where r.match_id=g and r.requester_profile_id=t))));
$$;
create function footlink_private.beta_block(p_match_id uuid,p_target_id uuid,p_block boolean) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare me uuid;
begin
  select id into me from public.profiles where auth_user_id=auth.uid();
  if me is null or p_block is null then raise exception 'PROFILE_REQUIRED'; end if;
  if p_block then
    if not footlink_private.can_report(p_match_id,p_target_id) then raise exception 'NO_RELATION'; end if;
    insert into footlink_private.blocks(actor,target) values(me,p_target_id) on conflict do nothing;
  else
    delete from footlink_private.blocks where actor=me and target=p_target_id;
  end if;
  perform footlink_private.record_action(case when p_block then 'block' else 'unblock' end,p_target_id,30);
  return true;
end $$;
create function footlink_private.beta_case(p_kind text,p_match_id uuid,p_target_id uuid,p_note text) returns uuid
language plpgsql security definer set search_path=pg_catalog as $$
declare id_new uuid:=gen_random_uuid();
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  if coalesce(length(trim(p_note)),0) not between 2 and 500 or not footlink_private.public_text(p_note) then
    raise exception 'INVALID_CASE';
  end if;
  if p_kind in ('access','correction','appeal','deletion') then
    if p_match_id is not null or p_target_id is not null then raise exception 'INVALID_CASE'; end if;
  elsif p_kind in ('fraud','harassment','money','privacy','absence','safety') then
    if not footlink_private.can_report(p_match_id,p_target_id) then raise exception 'NO_RELATION'; end if;
  else raise exception 'INVALID_KIND'; end if;
  perform footlink_private.record_action('case',id_new,10);
  insert into footlink_private.cases(id,reporter,kind,match_id,target_id,note)
    values(id_new,auth.uid(),p_kind,p_match_id,p_target_id,trim(p_note));
  if p_kind in ('money','privacy','safety','harassment','fraud') then
    update footlink_private.control set recruiting=false;
    update footlink_private.invites set expires_at=now() where consumed_by is null and expires_at>now();
  end if;
  return id_new;
end $$;
create function footlink_private.beta_inbox() returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
  select jsonb_build_object(
    'cases',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'kind',c.kind,'status',c.status,
      'created',c.created_at,'reply',c.reply) order by c.created_at desc) from footlink_private.cases c
      where c.reporter=auth.uid()),'[]'::jsonb),
    'blocks',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'nickname',t.nickname))
      from footlink_private.blocks b join public.profiles p on p.id=b.actor
      join public.profiles t on t.id=b.target where p.auth_user_id=auth.uid()),'[]'::jsonb));
$$;

-- Keep a record of previously confirmed seats even when a whole game is cancelled.
create function footlink_private.track_decision() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if old.status is distinct from new.status then
    insert into footlink_private.audit(actor,action,subject) values(auth.uid(),'request_'||new.status,new.id);
    if new.status='confirmed' or old.status='confirmed' then
      insert into footlink_private.attendance(request_id,outcome)
        values(new.id,case when new.status='confirmed' then null else 'cancelled' end)
        on conflict(request_id) do update set outcome=excluded.outcome,refunded=null,updated_at=now();
    end if;
  end if;
  return new;
end $$;
create trigger beta_decision after update of status on public.match_requests
  for each row execute function footlink_private.track_decision();
create function footlink_private.beta_attendance_list() returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
  select coalesce(jsonb_agg(jsonb_build_object('match_id',m.id,'title',m.title,'start_at',m.start_at,
    'request_id',r.id,'confirmed',r.status='confirmed','nickname',p.nickname,'outcome',a.outcome,'refunded',a.refunded)
    order by m.start_at desc,r.created_at),'[]'::jsonb)
  from footlink_private.attendance a join public.match_requests r on r.id=a.request_id
  join public.matches m on m.id=r.match_id join public.profiles h on m.creator_profile_id=h.id
  join public.profiles p on p.id=r.requester_profile_id
  where h.auth_user_id=auth.uid() and m.start_at<now() and m.start_at>now()-interval '60 days';
$$;
create function footlink_private.beta_record_attendance(p_request_id uuid,p_outcome text,p_refunded boolean) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if p_outcome is null or p_outcome not in ('attended','no_show','cancelled')
    or (p_outcome='attended' and p_refunded is not null) then raise exception 'INVALID_OUTCOME'; end if;
  update footlink_private.attendance a set outcome=p_outcome,refunded=p_refunded,updated_at=now()
    from public.match_requests r join public.matches m on m.id=r.match_id
      join public.profiles h on h.id=m.creator_profile_id
    where a.request_id=r.id and r.id=p_request_id and h.auth_user_id=auth.uid()
      and m.start_at<now() and m.start_at>now()-interval '60 days'
      and (r.status='confirmed' or p_outcome='cancelled');
  if not found then raise exception 'NOT_HOST_OR_NOT_DUE'; end if;
  perform footlink_private.record_action('attendance',p_request_id);
  return true;
end $$;

-- No client-supplied user ID, contact, coordinates, text, or transaction status.
create function footlink_private.beta_event(p_event text,p_match_id uuid,p_reason text) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare tag uuid;
begin
  select metric_id into tag from footlink_private.members where user_id=auth.uid() and not suspended;
  if tag is null or footlink_private.is_operator() then return false; end if;
  if p_event is null or p_event not in ('feed_ok','feed_empty','feed_error','card_click','detail_open','create_start','feedback','visit','filter') then return false; end if;
  if (p_event='feedback' and coalesce(p_reason,'') not in ('time','distance','fee','level','trust','delay','absence'))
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

-- First-party, rolling 14-day cohort. Transaction outcomes come only from DB records.
-- A new session starts after 30 minutes without a measured action.
create function footlink_private.metrics() returns jsonb
language sql stable security invoker set search_path=pg_catalog as $$
with members as (
  select b.metric_id,p.id from footlink_private.members b left join public.profiles p on p.auth_user_id=b.user_id
    where not exists(select from footlink_private.operators o where o.user_id=b.user_id)
), games as (
  select m.* from public.matches m join members on members.id=m.creator_profile_id where m.venue_confirmed
), upcoming as (
  select * from games where status='open' and start_at>now()
    and start_at<((now() at time zone 'Asia/Seoul')::date+7)::timestamp at time zone 'Asia/Seoul'
    and remaining_slots>0 and footlink_private.can_join(creator_profile_id)
    and not exists(select from footlink_private.holds h where h.match_id=games.id)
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
), results as (
  select a.* from footlink_private.attendance a join req r on r.id=a.request_id
    join games g on r.match_id=g.id where g.start_at<now()
)
select jsonb_build_object(
  'invited',(select count(*) from members),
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
    and exists(select from footlink_private.audit a where a.subject=r.id and a.action in ('request_accepted','request_rejected')
      and a.at<=r.created_at+interval '2h')),
  'attended',(select count(*) from results where outcome='attended'),
  'no_show',(select count(*) from results where outcome='no_show'),
  'cancelled',(select count(*) from results where outcome='cancelled'),
  'due',(select count(*) from results where outcome is distinct from 'cancelled'),
  'known',(select count(*) from results where outcome in ('attended','no_show')),
  'pending_refunds',(select count(*) from results where refunded=false),
  'eligible_hosts',(select count(*) from hosts),
  'reposted',(select count(*) from hosts h where exists(select from games g where g.creator_profile_id=h.creator_profile_id
    and g.created_at between h.first_game and h.first_game+interval '7 days' and g.status<>'cancelled')),
  'week_recent',(select count(*) from games where status<>'cancelled' and start_at>=now()-interval '7 days' and start_at<now()),
  'week_previous',(select count(*) from games where status<>'cancelled' and start_at>=now()-interval '14 days' and start_at<now()-interval '7 days'),
  'active_games',(select count(*) from upcoming),
  'active_hosts',(select count(distinct creator_profile_id) from upcoming),
  'days_covered',(select count(distinct (start_at at time zone 'Asia/Seoul')::date) from upcoming),
  'largest_host',(select coalesce(max(n),0) from (select count(*) n from upcoming group by creator_profile_id) t),
  'unresolved_safety',(select count(*) from footlink_private.cases where status<>'resolved' and kind in ('money','privacy','safety','harassment','fraud')),
  'no_supply',(select count(*) from visits where reason='no_supply'),
  'filtered_empty',(select count(*) from visits where reason='filters'),
  'feed_error',(select count(*) from visits where event='feed_error')
) || coalesce((select jsonb_object_agg('feedback_'||reason,n) from
  (select reason,count(*) n from visits where event='feedback' group by reason) reasons),'{}'::jsonb);
$$;

create function footlink_private.beta_dashboard() returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if not footlink_private.is_operator() then raise exception 'OPERATOR_REQUIRED'; end if;
  return jsonb_build_object(
    'stats',footlink_private.metrics(),
    'control',(select to_jsonb(c) from footlink_private.control c),
    'checks',coalesce((select jsonb_object_agg(code,evidence) from footlink_private.checklist),'{}'::jsonb),
    'cases',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'kind',c.kind,'note',c.note,'reply',c.reply,
      'status',c.status,'created',c.created_at,'match_id',c.match_id,'title',g.title,'nickname',p.nickname,
      'target_id',c.target_id,'held',h.match_id is not null,'suspended',coalesce(b.suspended,false))
      order by c.status='resolved',c.created_at) from footlink_private.cases c left join public.matches g on g.id=c.match_id
      left join public.profiles p on p.id=c.target_id left join footlink_private.members b on b.user_id=p.auth_user_id
      left join footlink_private.holds h on h.match_id=c.match_id
      where c.status<>'resolved' or c.updated_at>now()-interval '30 days'),'[]'::jsonb),
    'cancellations',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'title',g.title,'created',r.cancellation_requested_at,
      'nickname',p.nickname,'start',g.start_at)) from public.match_requests r join public.matches g on g.id=r.match_id
      join public.profiles p on p.id=r.requester_profile_id where r.status='confirmed'
      and r.cancellation_requested_at is not null and g.start_at>now()),'[]'::jsonb));
end $$;

create function footlink_private.beta_moderate(p_case uuid,p_action text,p_reply text) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare item footlink_private.cases%rowtype;
begin
  if not footlink_private.is_operator() then raise exception 'OPERATOR_REQUIRED'; end if;
  select * into item from footlink_private.cases where id=p_case for update;
  if not found or coalesce(length(trim(p_reply)),0) not between 2 and 500
     or not footlink_private.public_text(p_reply) then raise exception 'INVALID_CASE'; end if;
  if p_action='hold' and item.match_id is not null then
    insert into footlink_private.holds(match_id) values(item.match_id) on conflict do nothing;
  elsif p_action='release' and item.match_id is not null then
    delete from footlink_private.holds where match_id=item.match_id;
  elsif p_action in ('suspend','restore') and (item.target_id is not null or item.kind='appeal') then
    update footlink_private.members set suspended=(p_action='suspend') where user_id=
      case when item.kind='appeal' then item.reporter else (select auth_user_id from public.profiles where id=item.target_id) end;
    if not found then raise exception 'TARGET_UNAVAILABLE'; end if;
  elsif p_action is null or p_action not in ('review','resolve') then raise exception 'INVALID_ACTION';
  end if;
  update footlink_private.cases set status=case when p_action='resolve' then 'resolved' else 'reviewing' end,
    reply=btrim(p_reply),updated_at=now() where id=item.id;
  perform footlink_private.record_action('moderate_'||p_action,item.id);
  return true;
end $$;

create function footlink_private.beta_control(p_action text,p_value text,p_evidence text) returns text
language plpgsql security definer set search_path=pg_catalog as $$
declare cfg footlink_private.control%rowtype; issued_token text; stats jsonb; evidence text:=trim(p_evidence);
begin
  if not footlink_private.is_operator() then raise exception 'OPERATOR_REQUIRED'; end if;
  select * into cfg from footlink_private.control for update;
  if p_action='pause' then
    update footlink_private.control set recruiting=false;
    update footlink_private.invites set expires_at=now() where consumed_by is null and expires_at>now();
  elsif p_action='check' and p_value ~ '^(P(0[1-9]|1[0-5])|S0[1-3]|M0[12]|G0[12])$' then
    if coalesce(length(evidence),0)=0 then
      delete from footlink_private.checklist where code=p_value;
      if p_value not in ('S03','M02','G02') then
        update footlink_private.control set recruiting=false;
        update footlink_private.invites set expires_at=now() where consumed_by is null and expires_at>now();
      end if;
    else
      if length(evidence) not between 2 and 200 or not footlink_private.public_text(evidence) then raise exception 'BAD_EVIDENCE'; end if;
      insert into footlink_private.checklist values(p_value,auth.uid(),evidence,now())
      on conflict(code) do update set checked_by=auth.uid(),evidence=excluded.evidence,checked_at=now();
    end if;
  elsif p_action='start' and p_value in ('5','10','30') then
    if (select count(*) from footlink_private.checklist where code like 'P%' or code='M01')<>16
       or (p_value<>'5' and (select count(*) from footlink_private.checklist where code in ('S01','S02','G01'))<>3)
       or exists(select from footlink_private.cases where status<>'resolved' and kind in ('money','privacy','safety','harassment','fraud'))
       then raise exception 'GATE_INCOMPLETE'; end if;
    if p_value<>'5' then
      stats:=footlink_private.metrics();
      if (stats->>'active_hosts')::int<5 or (stats->>'active_games')::int<10
        or (stats->>'days_covered')::int<3 or (stats->>'largest_host')::int*5>(stats->>'active_games')::int*2
        then raise exception 'SUPPLY_INCOMPLETE'; end if;
    end if;
    update footlink_private.control set recruiting=true,seats=p_value::integer;
  elsif p_action='invite' and cfg.recruiting then
    if (select count(*) from footlink_private.members)+(select count(*) from footlink_private.invites
         where consumed_by is null and expires_at>now()) >= cfg.seats then raise exception 'CAPACITY'; end if;
    issued_token:=upper(substr(replace(gen_random_uuid()::text,'-',''),1,16));
    insert into footlink_private.invites(token_hash,issued_by) values(sha256(convert_to(issued_token,'UTF8')),auth.uid());
  else raise exception 'INVALID_ACTION'; end if;
  perform footlink_private.record_action('control_'||p_action,null);
  return coalesce(issued_token,'ok');
end $$;
revoke all on function footlink_private.track_decision(), footlink_private.can_report(uuid,uuid),
  footlink_private.metrics() from public,anon,authenticated;

-- PostgREST entry points expose only the explicitly reviewed operations.

create or replace function public.beta_hidden_hosts() returns jsonb
language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.beta_hidden_hosts();
$$;
revoke all on function footlink_private.beta_hidden_hosts(), public.beta_hidden_hosts() from public, anon, authenticated;
grant execute on function footlink_private.beta_hidden_hosts(), public.beta_hidden_hosts() to authenticated;

create or replace function public.beta_block(p_match_id uuid,p_target_id uuid,p_block boolean) returns boolean
language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.beta_block(p_match_id, p_target_id, p_block);
$$;
revoke all on function footlink_private.beta_block(uuid, uuid, boolean), public.beta_block(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function footlink_private.beta_block(uuid, uuid, boolean), public.beta_block(uuid, uuid, boolean) to authenticated;

create or replace function public.beta_case(p_kind text,p_match_id uuid,p_target_id uuid,p_note text) returns uuid
language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.beta_case(p_kind, p_match_id, p_target_id, p_note);
$$;
revoke all on function footlink_private.beta_case(text, uuid, uuid, text), public.beta_case(text, uuid, uuid, text) from public, anon, authenticated;
grant execute on function footlink_private.beta_case(text, uuid, uuid, text), public.beta_case(text, uuid, uuid, text) to authenticated;

create or replace function public.beta_inbox() returns jsonb
language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.beta_inbox();
$$;
revoke all on function footlink_private.beta_inbox(), public.beta_inbox() from public, anon, authenticated;
grant execute on function footlink_private.beta_inbox(), public.beta_inbox() to authenticated;

create or replace function public.beta_attendance_list() returns jsonb
language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.beta_attendance_list();
$$;
revoke all on function footlink_private.beta_attendance_list(), public.beta_attendance_list() from public, anon, authenticated;
grant execute on function footlink_private.beta_attendance_list(), public.beta_attendance_list() to authenticated;

create or replace function public.beta_record_attendance(p_request_id uuid,p_outcome text,p_refunded boolean) returns boolean
language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.beta_record_attendance(p_request_id, p_outcome, p_refunded);
$$;
revoke all on function footlink_private.beta_record_attendance(uuid, text, boolean), public.beta_record_attendance(uuid, text, boolean) from public, anon, authenticated;
grant execute on function footlink_private.beta_record_attendance(uuid, text, boolean), public.beta_record_attendance(uuid, text, boolean) to authenticated;

create or replace function public.beta_event(p_event text,p_match_id uuid,p_reason text) returns boolean
language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.beta_event(p_event, p_match_id, p_reason);
$$;
revoke all on function footlink_private.beta_event(text, uuid, text), public.beta_event(text, uuid, text) from public, anon, authenticated;
grant execute on function footlink_private.beta_event(text, uuid, text), public.beta_event(text, uuid, text) to authenticated;

create or replace function public.beta_dashboard() returns jsonb
language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.beta_dashboard();
$$;
revoke all on function footlink_private.beta_dashboard(), public.beta_dashboard() from public, anon, authenticated;
grant execute on function footlink_private.beta_dashboard(), public.beta_dashboard() to authenticated;

create or replace function public.beta_moderate(p_case uuid,p_action text,p_reply text) returns boolean
language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.beta_moderate(p_case, p_action, p_reply);
$$;
revoke all on function footlink_private.beta_moderate(uuid, text, text), public.beta_moderate(uuid, text, text) from public, anon, authenticated;
grant execute on function footlink_private.beta_moderate(uuid, text, text), public.beta_moderate(uuid, text, text) to authenticated;

create or replace function public.beta_control(p_action text,p_value text,p_evidence text) returns text
language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.beta_control(p_action, p_value, p_evidence);
$$;
revoke all on function footlink_private.beta_control(text, text, text), public.beta_control(text, text, text) from public, anon, authenticated;
grant execute on function footlink_private.beta_control(text, text, text), public.beta_control(text, text, text) to authenticated;

commit;
