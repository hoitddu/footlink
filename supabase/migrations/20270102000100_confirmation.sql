-- Pause application writes for this cutover. Existing requests retain their
-- original workflow deadline but no unconfirmed row grants contact access.
begin;
alter table public.match_requests add column single_step boolean not null default false;
alter table public.match_requests alter column single_step set default true;
grant select(single_step) on public.match_requests to authenticated;
alter table public.matches add column terms_version integer not null default 1,
  add column on_hold boolean not null default false;
grant select(terms_version,on_hold) on public.matches to anon,authenticated;
update public.matches m set on_hold=true where exists (
  select from footlink_private.holds h where h.match_id=m.id);

-- Serialize acceptance of listing terms with any edit. Old clients must reload.
revoke execute on function public.submit_match_request(uuid,integer,text),
  footlink_private.submit_match_request(uuid,integer,text) from public,anon,authenticated,service_role;
create function footlink_private.apply_to_match(p_match_id uuid,p_terms_version integer,p_requested_count integer,p_message text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare item record;
begin
  select terms_version,on_hold into item from public.matches where id=p_match_id for update;
  if not found then raise exception 'MATCH_NOT_OPEN'; end if;
  if item.on_hold then raise exception 'MATCH_ON_HOLD'; end if;
  if item.terms_version is distinct from p_terms_version then raise exception 'TERMS_CHANGED'; end if;
  return footlink_private.submit_match_request(p_match_id,p_requested_count,p_message);
end $$;
create function public.apply_to_match(p_match_id uuid,p_terms_version integer,p_requested_count integer default 1,p_message text default null)
returns uuid language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.apply_to_match(p_match_id,p_terms_version,p_requested_count,p_message);
$$;
revoke all on function public.apply_to_match(uuid,integer,integer,text),
  footlink_private.apply_to_match(uuid,integer,integer,text) from public,anon,authenticated,service_role;
grant execute on function public.apply_to_match(uuid,integer,integer,text),
  footlink_private.apply_to_match(uuid,integer,integer,text) to authenticated;

create or replace function footlink_private.contact_access(p_ids uuid[]) returns table(request_id uuid, link text)
language sql security invoker set search_path=pg_catalog as $$
  select r.id,r.accepted_contact_link
    from public.match_requests r join public.profiles p on p.id=r.requester_profile_id
    join public.matches m on m.id=r.match_id and m.creator_profile_id=r.host_profile_id
    where p.auth_user_id=auth.uid() and r.id=any(p_ids[1:100]) and m.start_at>clock_timestamp()
      and m.venue_confirmed and m.status in ('open','matched') and r.accepted_contact_link is not null
      and r.status='confirmed'
      and footlink_private.can_join(p.id) and footlink_private.can_join(m.creator_profile_id)
      and not footlink_private.blocked(p.id,m.creator_profile_id)
      and not exists(select from footlink_private.holds h where h.match_id=m.id);
$$;

-- Remove stale copies; on confirmation the current locked listing supplies
-- the contact. Old accepted deadlines are derived from shared_at as before.
update public.match_requests set accepted_contact_link=null
  where status<>'confirmed' and accepted_contact_link is not null;
create or replace function footlink_private.expire_for_match(p_match uuid, p_start timestamptz, p_now timestamptz)
returns void language plpgsql security invoker set search_path = pg_catalog as $$
begin
  update public.match_requests
  set status = 'expired', accepted_contact_link = null, shared_at = null, decided_at = p_now,
      host_note = case when p_start <= p_now then '경기가 시작되어 신청이 종료됐어요.'
                       else '검토 시작 후 60분 안에 자리가 확정되지 않아 신청이 종료됐어요.' end
  where match_id = p_match and status in ('pending','accepted')
    and (p_start <= p_now or (status = 'accepted'
         and coalesce(shared_at, decided_at, created_at) + interval '60 minutes' <= p_now));
  if p_start <= p_now then
    update public.match_requests set accepted_contact_link = null, shared_at = null
      where match_id = p_match and (accepted_contact_link is not null or shared_at is not null);
    update public.matches set status = 'closed' where id = p_match and status in ('open','matched');
  end if;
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
    if m.on_hold then raise exception 'MATCH_ON_HOLD'; end if;
    if nullif(btrim(m.contact_link),'') is null or m.contact_type not in ('phone','openchat') then
      raise exception 'CONTACT_LINK_REQUIRED';
    end if;
    if p_action = 'accept' then
      -- Only pending applications from before deployment can enter this state.
      if r.single_step then raise exception 'USE_SINGLE_CONFIRMATION'; end if;
      if r.status <> 'pending' then raise exception 'REQUEST_NOT_PENDING'; end if;
      update public.match_requests set status = 'accepted', shared_at = at_time, decided_at = at_time,
        accepted_contact_link = null, entry_channel = m.contact_type, host_note = note where id = r.id;
    else
      if not ((r.single_step and r.status='pending') or (not r.single_step and r.status='accepted'))
        then raise exception 'REQUEST_NOT_ACCEPTED'; end if;
      slots := m.remaining_slots - r.requested_count;
      update public.match_requests set status='confirmed', decided_at=at_time,
        accepted_contact_link=m.contact_link, entry_channel=m.contact_type, shared_at=at_time,
        host_note=coalesce(note,host_note) where id=r.id;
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

-- Holds can be manually applied by the operator or triggered automatically.
-- Only the flag, never the case or the reporter, reaches game participants.
create function footlink_private.project_hold() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if tg_op='INSERT' then
    update public.matches set on_hold=true where id=new.match_id;
  else
    update public.matches set on_hold=false where id=old.match_id;
  end if;
  return null;
end $$;
create trigger beta_project_hold after insert or delete on footlink_private.holds
  for each row execute function footlink_private.project_hold();

-- Require an actual applicant/organizer relationship for automatic game holds.
-- Public listing reports still reach the operator and use the global safety stop.
create function footlink_private.protect_reported_game() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if new.match_id is not null and new.kind in ('fraud','harassment','safety','money','privacy') then
    perform from public.matches where id=new.match_id for update;
    if exists(select from public.match_requests r join public.profiles p
      on p.auth_user_id=new.reporter where r.match_id=new.match_id and
      ((r.requester_profile_id=p.id and r.host_profile_id=new.target_id) or
       (r.host_profile_id=p.id and r.requester_profile_id=new.target_id))) then
      insert into footlink_private.holds(match_id) values(new.match_id) on conflict do nothing;
      perform footlink_private.record_action('safety_game_hold',new.id);
    end if;
  end if;
  return null;
end $$;
create trigger beta_protect_reported_game after insert on footlink_private.cases
  for each row execute function footlink_private.protect_reported_game();
revoke all on function footlink_private.project_hold(),footlink_private.protect_reported_game()
  from public,anon,authenticated,service_role;

create or replace function footlink_private.beta_moderate(p_case uuid,p_action text,p_reply text) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare item footlink_private.cases%rowtype;
begin
  if not footlink_private.is_operator() then raise exception 'OPERATOR_REQUIRED'; end if;
  select * into item from footlink_private.cases where id=p_case for update;
  if not found or coalesce(length(trim(p_reply)),0) not between 2 and 500
     or not footlink_private.public_text(p_reply) then raise exception 'INVALID_CASE'; end if;
  if p_action='hold' and item.match_id is not null then
    perform from public.matches where id=item.match_id for update;
    insert into footlink_private.holds(match_id) values(item.match_id) on conflict do nothing;
  elsif p_action='release' and item.match_id is not null then
    perform from public.matches where id=item.match_id for update;
    if exists(select from footlink_private.cases c where c.match_id=item.match_id
        and c.kind in ('money','privacy','safety','harassment','fraud') and c.status<>'resolved')
      then raise exception 'SAFETY_REVIEW_PENDING'; end if;
    delete from footlink_private.holds where match_id=item.match_id;
  elsif p_action in ('suspend','restore') and (item.target_id is not null or item.kind='appeal') then
    update footlink_private.members set suspended=(p_action='suspend') where user_id=
      case when item.kind='appeal' then item.reporter else (select auth_user_id from public.profiles where id=item.target_id) end;
    if not found then raise exception 'TARGET_UNAVAILABLE'; end if;
  elsif p_action is null or p_action not in ('review','resolve') then raise exception 'INVALID_ACTION';
  end if;
  update footlink_private.cases set status=case when p_action='resolve' or (p_action='release' and item.status='resolved') then 'resolved' else 'reviewing' end,
    reply=btrim(p_reply),updated_at=now() where id=item.id;
  perform footlink_private.record_action('moderate_'||p_action,item.id);
  return true;
end $$;

-- A version covers BOTH attendance and settlement fields, even for old games.
-- Every writer locks the request first, then the attendance row.
alter table footlink_private.attendance add column version integer not null default 1,
  add column disputed boolean not null default false;
alter table footlink_private.cases add column attendance_request uuid references public.match_requests on delete set null;
create unique index one_active_correction on footlink_private.cases(attendance_request)
  where attendance_request is not null and status<>'resolved';
create function footlink_private.bump_attendance() returns trigger
language plpgsql set search_path=pg_catalog as $$
begin
  new.version:=old.version+1;
  new.updated_at:=clock_timestamp();
  return new;
end $$;
create trigger beta_bump_attendance before update on footlink_private.attendance
  for each row execute function footlink_private.bump_attendance();
revoke all on function footlink_private.bump_attendance() from public,anon,authenticated,service_role;

create or replace view footlink_private.settlement_rows with (security_invoker=true) as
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
  end as refund_status, a.version, a.disputed
from footlink_private.attendance a join public.match_requests r on r.id=a.request_id
join public.matches m on m.id=r.match_id
join public.profiles h on h.id=m.creator_profile_id
join public.profiles p on p.id=r.requester_profile_id;
revoke all on footlink_private.settlement_rows from public,anon,authenticated,service_role;

create or replace function footlink_private.beta_attendance_list() returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
  select coalesce(jsonb_agg(jsonb_build_object('match_id',s.match_id,'title',s.title,'start_at',s.start_at,
    'request_id',s.request_id,'confirmed',s.confirmed,'nickname',s.nickname,'outcome',s.outcome,
    'refunded',s.refunded,'cancellation_requested_at',s.cancellation_requested_at,
    'can_edit_attendance',s.confirmed and s.cancellation_requested_at is null
      and s.start_at>now()-interval '60 days'
      and not exists(select from footlink_private.members where user_id=auth.uid() and suspended),
    'version',s.version,'disputed',s.disputed,'prepaid',s.prepaid,'refund_status',s.refund_status) order by s.start_at desc,s.request_id),'[]'::jsonb)
  from footlink_private.settlement_rows s
  where s.host_user=auth.uid() and s.start_at<now() and
    (s.start_at>now()-interval '60 days' or s.cancellation_requested_at is not null
      or s.refund_status in ('unknown','pending'));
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
      'nickname',p.nickname,'start',g.start_at,
      'escalate', r.cancellation_requested_at <= now()-interval '30 minutes' or g.start_at <= now()+interval '2 hours')
      order by least(r.cancellation_requested_at+interval '30 minutes',g.start_at-interval '2 hours'))
      from public.match_requests r join public.matches g on g.id=r.match_id
      join public.profiles p on p.id=r.requester_profile_id where r.status='confirmed'
      and r.cancellation_requested_at is not null),'[]'::jsonb),
    'refunds',coalesce((select jsonb_agg(jsonb_build_object('id',s.request_id,'title',s.title,
      'nickname',s.nickname,'start',s.start_at,'version',s.version,'prepaid',s.prepaid,'refund_status',s.refund_status)
      order by s.start_at,s.request_id)
      from footlink_private.settlement_rows s where s.refund_status in ('pending','unknown')
        and s.cancellation_requested_at is null),'[]'::jsonb));
end $$;

revoke all on function public.beta_resolve_refund(uuid,text),footlink_private.beta_resolve_refund(uuid,text)
  from public,anon,authenticated,service_role;
create function footlink_private.beta_resolve_refund(p_request_id uuid,p_resolution text,p_version integer)
returns boolean language plpgsql security definer set search_path=pg_catalog as $$
begin
  -- Pre-authorize before disclosing a stale version to a caller.
  perform from public.match_requests r join public.profiles h on h.id=r.host_profile_id
    where r.id=p_request_id and (h.auth_user_id=auth.uid() or footlink_private.is_operator())
    and not exists(select from footlink_private.members where user_id=auth.uid() and suspended)
    for update of r;
  if not found then raise exception 'NOT_HOST_OR_NOT_DUE'; end if;
  perform from footlink_private.attendance where request_id=p_request_id and version=p_version for update;
  if not found then
    if exists(select from footlink_private.attendance where request_id=p_request_id)
      then raise exception 'SETTLEMENT_CHANGED'; end if;
    raise exception 'NOT_HOST_OR_NOT_DUE';
  end if;
  return footlink_private.beta_resolve_refund(p_request_id,p_resolution);
end $$;
create function public.beta_resolve_refund(p_request_id uuid,p_resolution text,p_version integer)
returns boolean language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.beta_resolve_refund(p_request_id,p_resolution,p_version);
$$;
revoke all on function public.beta_resolve_refund(uuid,text,integer),footlink_private.beta_resolve_refund(uuid,text,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.beta_resolve_refund(uuid,text,integer),footlink_private.beta_resolve_refund(uuid,text,integer)
  to authenticated;

revoke all on function public.beta_record_attendance(uuid,text,boolean),footlink_private.beta_record_attendance(uuid,text,boolean)
  from public,anon,authenticated,service_role;
create function footlink_private.beta_record_attendance(p_request_id uuid,p_outcome text,p_refunded boolean,p_version integer)
returns boolean language plpgsql security definer set search_path=pg_catalog as $$
begin
  -- Pre-authorize before disclosing a stale version to a caller.
  perform from public.match_requests r join public.profiles h on h.id=r.host_profile_id
    where r.id=p_request_id and (h.auth_user_id=auth.uid())
    and not exists(select from footlink_private.members where user_id=auth.uid() and suspended)
    for update of r;
  if not found then raise exception 'NOT_HOST_OR_NOT_DUE'; end if;
  perform from footlink_private.attendance where request_id=p_request_id and version=p_version for update;
  if not found then
    if exists(select from footlink_private.attendance where request_id=p_request_id)
      then raise exception 'SETTLEMENT_CHANGED'; end if;
    raise exception 'NOT_HOST_OR_NOT_DUE';
  end if;
  return footlink_private.beta_record_attendance(p_request_id,p_outcome,p_refunded);
end $$;
create function public.beta_record_attendance(p_request_id uuid,p_outcome text,p_refunded boolean,p_version integer)
returns boolean language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.beta_record_attendance(p_request_id,p_outcome,p_refunded,p_version);
$$;
revoke all on function public.beta_record_attendance(uuid,text,boolean,integer),footlink_private.beta_record_attendance(uuid,text,boolean,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.beta_record_attendance(uuid,text,boolean,integer),footlink_private.beta_record_attendance(uuid,text,boolean,integer)
  to authenticated;

-- The participant can view and dispute their own record, never another
-- player's history. A correction stays out of attendance rates until resolved.
create function footlink_private.my_attendance() returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
  select coalesce(jsonb_agg(jsonb_build_object('request_id',s.request_id,'title',s.title,
    'start_at',s.start_at,'outcome',s.outcome,'disputed',s.disputed) order by s.start_at desc),'[]'::jsonb)
    from footlink_private.settlement_rows s join public.profiles p on p.id=s.requester_profile_id
    where p.auth_user_id=auth.uid() and s.start_at<now() and (s.start_at>now()-interval '60 days' or s.disputed)
      and s.cancellation_requested_at is null;
$$;
create function footlink_private.dispute_attendance(p_request_id uuid,p_note text) returns uuid
language plpgsql security definer set search_path=pg_catalog as $$
declare item record; ticket uuid;
begin
  select r.match_id,r.host_profile_id into item from public.match_requests r
    join public.profiles p on p.id=r.requester_profile_id
    join public.matches m on m.id=r.match_id
    where r.id=p_request_id and p.auth_user_id=auth.uid()
      and m.start_at<now() and m.start_at>now()-interval '60 days'
      and (r.status<>'confirmed' or r.cancellation_requested_at is null) for update of r;
  if not found then raise exception 'NOT_REQUESTER_OR_NOT_DUE'; end if;
  update footlink_private.attendance set disputed=true where request_id=p_request_id and not disputed;
  if not found then raise exception 'NOT_REQUESTER_OR_NOT_DUE'; end if;
  ticket:=footlink_private.beta_case('absence',item.match_id,item.host_profile_id,p_note);
  update footlink_private.cases set kind='attendance_correction',attendance_request=p_request_id where id=ticket;
  return ticket;
end $$;
create function footlink_private.sync_dispute() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if new.attendance_request is not null and (new.status='resolved') is distinct from (old.status='resolved') then
    update footlink_private.attendance set disputed=(new.status<>'resolved') where request_id=new.attendance_request;
  end if;
  return null;
end $$;
create trigger beta_sync_dispute after update of status on footlink_private.cases
  for each row execute function footlink_private.sync_dispute();
create function public.my_attendance() returns jsonb
language sql stable security invoker set search_path=pg_catalog as $$
  select footlink_private.my_attendance();
$$;
create function public.dispute_attendance(p_request_id uuid,p_note text) returns uuid
language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.dispute_attendance(p_request_id,p_note);
$$;
revoke all on function public.my_attendance(),footlink_private.my_attendance(),
  public.dispute_attendance(uuid,text),footlink_private.dispute_attendance(uuid,text),footlink_private.sync_dispute()
  from public,anon,authenticated,service_role;
grant execute on function public.my_attendance(),footlink_private.my_attendance(),
  public.dispute_attendance(uuid,text),footlink_private.dispute_attendance(uuid,text) to authenticated;
commit;
