-- Existing match and payment records are preserved. No invitations are opened here.
begin;

alter function public.set_updated_at() set search_path = pg_catalog;
alter policy profiles_insert_self on public.profiles with check (auth_user_id=(select auth.uid()));
alter policy profiles_update_self on public.profiles
  using (auth_user_id=(select auth.uid())) with check (auth_user_id=(select auth.uid()));
alter policy match_requests_select_owner_or_host on public.match_requests
  using (exists(select from public.profiles p where p.id in (requester_profile_id,host_profile_id)
    and p.auth_user_id=(select auth.uid())));
alter policy notification_reads_select_own on public.notification_reads
  using (exists(select from public.profiles p where p.id=profile_id and p.auth_user_id=(select auth.uid())));
alter policy notification_reads_insert_own on public.notification_reads
  with check (exists(select from public.profiles p where p.id=profile_id and p.auth_user_id=(select auth.uid())));
alter policy notification_reads_update_own on public.notification_reads
  using (exists(select from public.profiles p where p.id=profile_id and p.auth_user_id=(select auth.uid())))
  with check (exists(select from public.profiles p where p.id=profile_id and p.auth_user_id=(select auth.uid())));
alter policy request_activity_dismissals_select_own on public.request_activity_dismissals
  using (exists(select from public.profiles p where p.id=profile_id and p.auth_user_id=(select auth.uid())));
create index if not exists dismissals_request_fk on public.request_activity_dismissals(request_id);
create index if not exists cases_target_fk on footlink_private.cases(target_id);
create index if not exists cases_match_fk on footlink_private.cases(match_id);

-- One source for supply counts and the readiness gate. The five-host preparation
-- stage is intentionally independent of supply so that hosts can seed the pool.
create view footlink_private.supply with (security_invoker=true) as
with upcoming as (
  select g.creator_profile_id,(g.start_at at time zone 'Asia/Seoul')::date as game_day
  from public.matches g join public.profiles h on h.id=g.creator_profile_id
  where g.venue_confirmed and g.status='open' and g.start_at>now()
    and g.region_slug='suwon' and g.listing_type='mercenary' and g.mode='solo'
    and g.start_at<((now() at time zone 'Asia/Seoul')::date+7)::timestamp at time zone 'Asia/Seoul'
    and g.remaining_slots>0 and footlink_private.can_join(g.creator_profile_id)
    and not exists(select from footlink_private.holds where match_id=g.id)
    and not exists(select from footlink_private.operators where user_id=h.auth_user_id)
), counts as (
  select count(*) active_games,count(distinct creator_profile_id) active_hosts,
    count(distinct game_day) days_covered,
    (select coalesce(max(n),0) from (select count(*) n from upcoming group by creator_profile_id) t) largest_host
  from upcoming
)
select *,active_games>=10 and active_hosts>=5 and days_covered>=3 and largest_host*5<=active_games*2 as supply_ready
from counts;
revoke all on footlink_private.supply from public,anon,authenticated,service_role;

create function footlink_private.gate_error(cap integer) returns text
language sql stable security invoker set search_path=pg_catalog as $$
  select case
    when cap not in (5,10,30) or (select count(*) from footlink_private.checklist where code like 'P%' or code='M01')<>16
      or (cap>5 and (select count(*) from footlink_private.checklist where code in ('S01','S02','G01'))<>3)
      or exists(select from footlink_private.cases where status<>'resolved'
        and kind in ('money','privacy','safety','harassment','fraud')) then 'GATE_INCOMPLETE'
    when cap>5 and not (select supply_ready from footlink_private.supply) then 'SUPPLY_INCOMPLETE'
  end;
$$;
revoke all on function footlink_private.gate_error(integer) from public,anon,authenticated,service_role;

-- Issued codes reserve capacity for issuance but must remain usable for redemption.
create function footlink_private.reserved_invites() returns bigint
language sql stable security invoker set search_path=pg_catalog as $$
  select count(*) from footlink_private.invites where consumed_by is null and expires_at>now();
$$;
revoke all on function footlink_private.reserved_invites() from public,anon,authenticated,service_role;

create or replace function footlink_private.beta_invites_open() returns boolean
language sql stable security definer set search_path=pg_catalog as $$
  select exists (
    select 1 from footlink_private.control c
    where c.singleton and c.recruiting and footlink_private.gate_error(c.seats) is null
      and (select count(*) from footlink_private.members)<c.seats
  );
$$;

create or replace function footlink_private.beta_enroll(p_code text,p_adult boolean,p_consent_version text) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare c footlink_private.control%rowtype;
begin
  if auth.uid() is null or p_adult is not true or p_consent_version is distinct from '2027-01-01'
    or coalesce(btrim(p_code),'') !~ '^[a-zA-Z0-9]{16}$' then return false; end if;
  perform footlink_private.record_action('enroll_attempt',null,15);
  select * into c from footlink_private.control for update;
  if exists(select from footlink_private.members where user_id=auth.uid()) then
    return (footlink_private.beta_status()->>'enrolled')::boolean;
  end if;
  if c.recruiting is not true or footlink_private.gate_error(c.seats) is not null or (select count(*) from footlink_private.members)>=c.seats then return false; end if;
  update footlink_private.invites set consumed_by=auth.uid()
    where token_hash=sha256(convert_to(upper(btrim(p_code)),'UTF8')) and consumed_by is null and expires_at>clock_timestamp();
  if not found then return false; end if;
  insert into footlink_private.members(user_id,consent_version) values(auth.uid(),p_consent_version);
  perform footlink_private.record_action('enrolled',null);
  return true;
end $$;

create or replace function footlink_private.beta_control(p_action text,p_value text,p_evidence text) returns text
language plpgsql security definer set search_path=pg_catalog as $$
declare cfg footlink_private.control%rowtype; issued_token text; reason text; evidence text:=trim(p_evidence);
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
    reason:=footlink_private.gate_error(p_value::integer);
    if reason is not null then raise exception '%',reason; end if;
    if (select count(*) from footlink_private.members)+footlink_private.reserved_invites()>p_value::integer
      then raise exception 'CAPACITY_IN_USE'; end if;
    update footlink_private.control set recruiting=true,seats=p_value::integer;
  elsif p_action='invite' and cfg.recruiting then
    reason:=footlink_private.gate_error(cfg.seats);
    if reason is not null then raise exception '%',reason; end if;
    if (select count(*) from footlink_private.members)+footlink_private.reserved_invites()>=cfg.seats
      then raise exception 'CAPACITY'; end if;
    issued_token:=upper(substr(replace(gen_random_uuid()::text,'-',''),1,16));
    insert into footlink_private.invites(token_hash,issued_by) values(sha256(convert_to(issued_token,'UTF8')),auth.uid());
  else raise exception 'INVALID_ACTION'; end if;
  perform footlink_private.record_action('control_'||p_action,null);
  return coalesce(issued_token,'ok');
end $$;

-- A full account-rights or absence queue must never consume the safety quota.

create or replace function footlink_private.beta_case(p_kind text,p_match_id uuid,p_target_id uuid,p_note text) returns uuid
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
  perform footlink_private.record_action(
    case when p_kind in ('money','privacy','safety','harassment','fraud') then 'safety_case' else 'case' end,
    id_new,10);
  insert into footlink_private.cases(id,reporter,kind,match_id,target_id,note)
    values(id_new,auth.uid(),p_kind,p_match_id,p_target_id,trim(p_note));
  if p_kind in ('money','privacy','safety','harassment','fraud') then
    update footlink_private.control set recruiting=false;
    update footlink_private.invites set expires_at=now() where consumed_by is null and expires_at>now();
  end if;
  return id_new;
end $$;

-- Keep legacy settlements readable. Do not allow new prepaid listings.

create or replace function footlink_private.beta_publish(p_listing jsonb) returns uuid
language plpgsql security definer set search_path=pg_catalog as $$
declare m public.matches%rowtype; existing uuid; owner_id uuid;
begin
  select id into owner_id from public.profiles where auth_user_id=auth.uid();
  if not footlink_private.can_join(owner_id) then raise exception 'INVITE_REQUIRED'; end if;
  m:=jsonb_populate_record(null::public.matches,p_listing);
  if m.venue_confirmed is not true or m.setting is null or m.settlement is distinct from 'onsite'
     or coalesce(length(trim(m.venue_rules)),0) not between 1 and 200
     or coalesce(length(trim(m.cancel_policy)),0) not between 1 and 200
     or length(btrim(m.title)) not between 1 and 120 or length(m.address)>255
     or m.address !~ '^(대한민국 *)?(경기(도)? *)?수원(시| |$)'
     or m.lat not between 37 and 37.55 or m.lng not between 126.7 and 127.39
     or 12742*asin(sqrt(sin(radians(m.lat-37.2636)/2)^2+
       cos(radians(m.lat))*cos(radians(37.2636))*sin(radians(m.lng-127.0286)/2)^2))>18
     or length(m.note)>500 or not footlink_private.public_text(concat_ws(' ',m.title,m.address,m.note,m.venue_rules,m.cancel_policy))
     or m.total_slots not between 1 and 9 or m.duration_minutes is null
     or m.duration_minutes not between 30 and 330 or m.duration_minutes%30<>0
     or m.start_at<=clock_timestamp() or m.start_at>=((now() at time zone 'Asia/Seoul')::date+7)::timestamp at time zone 'Asia/Seoul'
     or m.sport_type not in ('soccer','futsal')
     or (m.sport_type='futsal' and (coalesce(m.futsal_format,'') not in ('4vs4','5vs5','6vs6')
         or not(m.position_targets <@ array['goalkeeper'])))
     or (m.sport_type='soccer' and m.futsal_format is not null)
     or cardinality(m.position_targets)<>(select count(distinct pos) from unnest(m.position_targets) pos)
     or m.contact_link is null or m.contact_type not in ('phone','openchat')
     or (m.contact_type='phone' and m.contact_link !~ '^010[0-9]{8}$')
     or (m.contact_type='openchat' and (length(m.contact_link)>2048
         or m.contact_link !~ '^https://open[.]kakao[.]com/o/[A-Za-z0-9_-]+/?([?#][^[:space:]]*)?$'))
  then raise exception 'INVALID_LISTING'; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text,1));
  select id into existing from public.matches where creator_profile_id=owner_id
    and start_at=m.start_at and sport_type=m.sport_type and lower(btrim(title))=lower(btrim(m.title))
    and venue_confirmed and status in ('open','matched') limit 1;
  if found then return existing; end if;
  m.id:=gen_random_uuid();
  perform footlink_private.record_action('publish',m.id,6);
  insert into public.matches(id,creator_profile_id,mode,listing_type,title,region_slug,address,lat,lng,
    start_at,fee,total_slots,remaining_slots,min_group_size,max_group_size,skill_level,contact_type,
    contact_link,note,status,sport_type,duration_minutes,futsal_format,position_targets,setting,settlement,
    cancel_policy,venue_rules,venue_confirmed)
  values(m.id,owner_id,'solo','mercenary',btrim(m.title),'suwon',m.address,m.lat,m.lng,
    m.start_at,m.fee,m.total_slots,m.total_slots,1,1,m.skill_level,m.contact_type,
    m.contact_link,m.note,'open',m.sport_type,m.duration_minutes,m.futsal_format,m.position_targets,
    m.setting,m.settlement,m.cancel_policy,m.venue_rules,true);
  return m.id;
end $$;

-- Distinguish an explicit 'no refund required' decision from an old null.
-- Do not change existing attendance outcomes or infer a payment from the fee.
alter table footlink_private.attendance add column refund_not_required boolean not null default false,
  add constraint attendance_refund_consistent check (not refund_not_required or refunded is null);
insert into footlink_private.attendance(request_id,outcome)
  select r.id,case when r.status='confirmed' then null else 'cancelled' end
  from public.match_requests r join public.matches m on m.id=r.match_id
  where m.venue_confirmed and (r.status='confirmed' or
    (r.status in ('expired','withdrawn') and (r.cancellation_requested_at is not null or
      exists(select from footlink_private.audit a where a.subject=r.id and a.action='request_confirmed'))))
  on conflict(request_id) do nothing;

create view footlink_private.settlement_rows with (security_invoker=true) as
select a.request_id,r.match_id,r.requester_profile_id,r.status='confirmed' as confirmed,
  case when r.status='confirmed' then r.cancellation_requested_at end as cancellation_requested_at,
  h.auth_user_id as host_user, m.title,m.start_at,p.nickname,
  coalesce(m.settlement='advance' and m.fee>0,false) as prepaid,
  a.outcome,a.refunded,
  case when a.outcome in ('cancelled','no_show') then
    case when a.refunded then 'refunded'
         when a.refunded is false then 'pending'
         when a.refund_not_required then 'not_required'
         when m.settlement='advance' and m.fee>0 then 'unknown'
    end
  end as refund_status
from footlink_private.attendance a join public.match_requests r on r.id=a.request_id
join public.matches m on m.id=r.match_id
join public.profiles h on h.id=m.creator_profile_id
join public.profiles p on p.id=r.requester_profile_id;
revoke all on footlink_private.settlement_rows from public,anon,authenticated,service_role;

create or replace function footlink_private.track_decision() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if old.status is distinct from new.status then
    insert into footlink_private.audit(actor,action,subject) values(auth.uid(),'request_'||new.status,new.id);
    if new.status='confirmed' or old.status='confirmed' then
      insert into footlink_private.attendance(request_id,outcome)
        values(new.id,case when new.status='confirmed' then null else 'cancelled' end)
        on conflict(request_id) do update set outcome=excluded.outcome,updated_at=now();
    end if;
  end if;
  return new;
end $$;

create or replace function footlink_private.transition_request(p_action text, p_request_id uuid, p_host_note text)
returns uuid language plpgsql security definer set search_path = pg_catalog as $$
declare
  actor uuid;
  m public.matches%rowtype;
  r public.match_requests%rowtype;
  at_time timestamptz;
  note text := nullif(btrim(p_host_note),'');
  slots integer;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  if char_length(note) > 500 or not footlink_private.public_text(note) then raise exception 'INVALID_REQUEST'; end if;
  select id into actor from public.profiles where auth_user_id = auth.uid();
  select g.* into m from public.matches g join public.match_requests q on q.match_id = g.id
    where q.id = p_request_id for update of g;
  select * into r from public.match_requests where id = p_request_id and match_id = m.id for update;
  if r.id is null or m.creator_profile_id is distinct from r.host_profile_id then raise exception 'REQUEST_NOT_FOUND'; end if;
  if p_action in ('withdraw','request_cancel') then
    if actor is distinct from r.requester_profile_id then raise exception 'REQUESTER_FORBIDDEN'; end if;
  elsif actor is distinct from m.creator_profile_id then
    if p_action is distinct from 'approve_cancel' or footlink_private.is_operator() is not true then
      raise exception 'HOST_FORBIDDEN';
    end if;
  end if;

  at_time := clock_timestamp();
  -- Approval may outlive kickoff, but a new cancellation request never may.
  if m.start_at<=at_time then
    if p_action is distinct from 'approve_cancel' or m.status not in ('open','matched','closed')
      then raise exception 'MATCH_NOT_OPEN'; end if;
    if r.status<>'confirmed' or r.cancellation_requested_at is null or r.cancellation_requested_at>=m.start_at
      then raise exception 'CANCELLATION_NOT_REQUESTED'; end if;
    perform footlink_private.expire_for_match(m.id,m.start_at,at_time);
  elsif m.status not in ('open','matched') then raise exception 'MATCH_NOT_OPEN'; end if;
  if p_action = 'request_cancel' then
    if r.status <> 'confirmed' then raise exception 'REQUEST_NOT_CONFIRMED'; end if;
    update public.match_requests set cancellation_requested_at = at_time
      where id = r.id and cancellation_requested_at is null;
    return r.id;
  elsif p_action = 'approve_cancel' then
    if r.status <> 'confirmed' or r.cancellation_requested_at is null then
      raise exception 'CANCELLATION_NOT_REQUESTED';
    end if;
    if actor is distinct from m.creator_profile_id then
      perform footlink_private.record_action('operator_approve_cancel',r.id);
    end if;
    update public.match_requests set status = 'withdrawn', decided_at = at_time,
      host_note = '참가 취소가 승인됐어요.', accepted_contact_link = null, shared_at = null where id = r.id;
    if m.start_at<=at_time then return r.id; end if;
    slots := m.remaining_slots + r.requested_count;
    if slots > m.total_slots then raise exception 'CAPACITY_INCONSISTENT'; end if;
    -- A manually closed listing with unfilled spots must stay closed.
    update public.matches set remaining_slots = slots,
      status = case when m.status = 'matched' and m.remaining_slots > 0 then 'matched' else 'open' end
      where id = m.id;
    return r.id;
  end if;

  if m.status <> 'open' then raise exception 'MATCH_NOT_OPEN'; end if;
  if r.status = 'accepted' and coalesce(r.shared_at,r.decided_at,r.created_at)
       + interval '60 minutes' <= at_time then raise exception 'REQUEST_EXPIRED'; end if;
  if p_action in ('accept','confirm') then
    if m.venue_confirmed is not true or footlink_private.can_join(m.creator_profile_id) is not true
       or footlink_private.can_join(r.requester_profile_id) is not true
       or footlink_private.blocked(r.requester_profile_id,m.creator_profile_id) is not false
       or r.requester_profile_id = m.creator_profile_id then raise exception 'NOT_ELIGIBLE'; end if;
    if r.requested_count <> 1 or m.remaining_slots < r.requested_count then
      raise exception 'INSUFFICIENT_REMAINING_SLOTS';
    end if;
    if p_action = 'accept' then
      if r.status <> 'pending' then raise exception 'REQUEST_NOT_PENDING'; end if;
      if nullif(btrim(m.contact_link),'') is null or m.contact_type not in ('phone','openchat') then
        raise exception 'CONTACT_LINK_REQUIRED';
      end if;
      update public.match_requests set status = 'accepted', shared_at = at_time, decided_at = at_time,
        accepted_contact_link = m.contact_link, entry_channel = m.contact_type, host_note = note where id = r.id;
    else
      if r.status <> 'accepted' then raise exception 'REQUEST_NOT_ACCEPTED'; end if;
      slots := m.remaining_slots - r.requested_count;
      update public.match_requests set status = 'confirmed', decided_at = at_time,
        host_note = coalesce(note,host_note) where id = r.id;
      update public.matches set remaining_slots = slots, status = case when slots = 0 then 'matched' else 'open' end
        where id = m.id;
      if slots = 0 then
        update public.match_requests set status = 'expired', decided_at = at_time, host_note = '정원이 모두 마감됐어요.',
          accepted_contact_link = null, shared_at = null
          where match_id = m.id and status in ('pending','accepted');
      end if;
    end if;
  elsif p_action in ('reject','withdraw') then
    if r.status not in ('pending','accepted') then raise exception 'REQUEST_STATE_CHANGED'; end if;
    update public.match_requests set status = case when p_action = 'reject' then 'rejected' else 'withdrawn' end,
      decided_at = at_time, accepted_contact_link = null, shared_at = null,
      host_note = case when p_action = 'reject' then note else null end where id = r.id;
  else
    raise exception 'INVALID_ACTION';
  end if;
  return r.id;
end $$;

create or replace function footlink_private.beta_attendance_list() returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
  select coalesce(jsonb_agg(jsonb_build_object('match_id',s.match_id,'title',s.title,'start_at',s.start_at,
    'request_id',s.request_id,'confirmed',s.confirmed,'nickname',s.nickname,'outcome',s.outcome,
    'refunded',s.refunded,'cancellation_requested_at',s.cancellation_requested_at,
    'can_edit_attendance',s.confirmed and s.cancellation_requested_at is null
      and s.start_at>now()-interval '60 days'
      and not exists(select from footlink_private.members where user_id=auth.uid() and suspended),
    'prepaid',s.prepaid,'refund_status',s.refund_status) order by s.start_at desc,s.request_id),'[]'::jsonb)
  from footlink_private.settlement_rows s
  where s.host_user=auth.uid() and s.start_at<now() and
    (s.start_at>now()-interval '60 days' or s.cancellation_requested_at is not null
      or s.refund_status in ('unknown','pending'));
$$;

create or replace function footlink_private.beta_record_attendance(p_request_id uuid,p_outcome text,p_refunded boolean) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare item record;
begin
  if p_outcome is null or p_outcome not in ('attended','no_show','cancelled')
    or (p_outcome='attended' and p_refunded is not null) then raise exception 'INVALID_OUTCOME'; end if;
  select r.status,r.cancellation_requested_at,m.start_at into item
    from public.match_requests r join public.matches m on m.id=r.match_id
    join public.profiles h on h.id=m.creator_profile_id
    where r.id=p_request_id and h.auth_user_id=auth.uid() and m.start_at<now()
      and not exists(select from footlink_private.members where user_id=auth.uid() and suspended)
    for update of r;
  if not found then raise exception 'NOT_HOST_OR_NOT_DUE'; end if;
  if item.status='confirmed' and item.cancellation_requested_at is not null then
    raise exception 'CANCELLATION_PENDING';
  end if;
  if item.start_at<=now()-interval '60 days' or (item.status<>'confirmed' and p_outcome<>'cancelled')
    then raise exception 'NOT_HOST_OR_NOT_DUE'; end if;
  update footlink_private.attendance set outcome=p_outcome,refunded=p_refunded,
    refund_not_required=(p_outcome in ('cancelled','no_show') and p_refunded is null),
    updated_at=now() where request_id=p_request_id;
  if not found then raise exception 'NOT_HOST_OR_NOT_DUE'; end if;
  perform footlink_private.record_action('attendance',p_request_id);
  return true;
end $$;

-- This records the real-world resolution only. No transfer or change to attendance.
-- It also covers prepaid cancellations before kickoff and cases older than 60 days.
create function footlink_private.beta_resolve_refund(p_request_id uuid,p_resolution text) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare item record;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_resolution is null or p_resolution not in ('pending','refunded','not_required')
    then raise exception 'INVALID_REFUND'; end if;
  select s.cancellation_requested_at,s.outcome into item
    from footlink_private.settlement_rows s join public.match_requests r on r.id=s.request_id
    where s.request_id=p_request_id and (s.host_user=auth.uid() or footlink_private.is_operator())
      and not exists(select from footlink_private.members where user_id=auth.uid() and suspended)
    for update of r;
  if not found then raise exception 'NOT_HOST_OR_NOT_DUE'; end if;
  if item.cancellation_requested_at is not null then raise exception 'CANCELLATION_PENDING'; end if;
  update footlink_private.attendance set refunded=case when p_resolution='not_required' then null
      else p_resolution='refunded' end,refund_not_required=p_resolution='not_required',updated_at=now()
    where request_id=p_request_id and outcome in ('cancelled','no_show');
  if not found then raise exception 'NOT_HOST_OR_NOT_DUE'; end if;
  perform footlink_private.record_action('refund_'||p_resolution,p_request_id);
  return true;
end $$;
create function public.beta_resolve_refund(p_request_id uuid,p_resolution text) returns boolean
language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.beta_resolve_refund(p_request_id,p_resolution);
$$;
revoke all on function public.beta_resolve_refund(uuid,text),footlink_private.beta_resolve_refund(uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function public.beta_resolve_refund(uuid,text),footlink_private.beta_resolve_refund(uuid,text)
  to authenticated;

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
), results as (
  -- Attendance belongs to the game date, not the day the player applied.
  select s.outcome from footlink_private.settlement_rows s
    join games g on g.id=s.match_id join members p on p.id=s.requester_profile_id
    where g.start_at>=now()-interval '14 days' and g.start_at<now() and s.cancellation_requested_at is null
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
    and exists(select from footlink_private.audit a where a.subject=r.id and a.action in ('request_accepted','request_rejected')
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
) || coalesce((select jsonb_object_agg('feedback_'||reason,n) from
  (select reason,count(*) n from visits where event='feedback' group by reason) reasons),'{}'::jsonb);
$$;

create or replace function footlink_private.beta_dashboard() returns jsonb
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
      where c.status<>'resolved' or c.updated_at>now()-interval '30 days'
        or h.match_id is not null or b.suspended),'[]'::jsonb),
    'cancellations',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'title',g.title,'created',r.cancellation_requested_at,
      'nickname',p.nickname,'start',g.start_at)) from public.match_requests r join public.matches g on g.id=r.match_id
      join public.profiles p on p.id=r.requester_profile_id where r.status='confirmed'
      and r.cancellation_requested_at is not null),'[]'::jsonb),
    'refunds',coalesce((select jsonb_agg(jsonb_build_object('id',s.request_id,'title',s.title,
      'nickname',s.nickname,'start',s.start_at,'prepaid',s.prepaid,'refund_status',s.refund_status)
      order by s.start_at,s.request_id)
      from footlink_private.settlement_rows s where s.refund_status in ('pending','unknown')
        and s.cancellation_requested_at is null),'[]'::jsonb));
end $$;

commit;
