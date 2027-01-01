-- All mutations lock the parent match before any of its requests, including
-- expiry and the final-slot sweep. Evaluate deadlines AFTER acquiring locks.
begin;

create index if not exists match_requests_open_deadline_idx
  on public.match_requests(match_id, (coalesce(shared_at, decided_at, created_at)))
  where status = 'accepted';

-- Called only with a locked match. The time predicate also handles old accepted rows.
create or replace function footlink_private.expire_for_match(p_match uuid, p_start timestamptz, p_now timestamptz)
returns void language plpgsql security invoker set search_path = pg_catalog as $$
begin
  update public.match_requests
  set status = 'expired', accepted_contact_link = null, shared_at = null, decided_at = p_now,
      host_note = case when p_start <= p_now then '경기가 시작되어 신청이 종료됐어요.'
                       else '연락처 공유 후 60분 안에 자리가 확정되지 않아 신청이 종료됐어요.' end
  where match_id = p_match and status in ('pending','accepted')
    and (p_start <= p_now or (status = 'accepted'
         and coalesce(shared_at, decided_at, created_at) + interval '60 minutes' <= p_now));
  if p_start <= p_now then
    update public.match_requests set accepted_contact_link = null, shared_at = null
      where match_id = p_match and (accepted_contact_link is not null or shared_at is not null);
    update public.matches set status = 'closed' where id = p_match and status in ('open','matched');
  end if;
end $$;
revoke all on function footlink_private.expire_for_match(uuid,timestamptz,timestamptz) from public, anon, authenticated;

create or replace function footlink_private.sweep_lifecycle()
returns integer language plpgsql security definer set search_path = pg_catalog as $$
declare
  m record;
  closed_count integer := 0;
  at_time timestamptz;
begin
  for m in select g.id, g.start_at from public.matches g
      where g.status in ('open','matched') and (g.start_at <= statement_timestamp() or exists (
        select 1 from public.match_requests r where r.match_id = g.id and r.status = 'accepted'
        and coalesce(r.shared_at, r.decided_at, r.created_at) + interval '60 minutes' <= statement_timestamp()
      )) order by g.id for update of g skip locked
  loop
    at_time := clock_timestamp();
    perform footlink_private.expire_for_match(m.id, m.start_at, at_time);
    if m.start_at <= at_time then closed_count := closed_count + 1; end if;
  end loop;
  return closed_count;
end $$;

create or replace function footlink_private.submit_match_request(p_match_id uuid, p_requested_count integer, p_message text)
returns uuid language plpgsql security definer set search_path = pg_catalog as $$
declare
  actor uuid;
  m public.matches%rowtype;
  rid uuid;
  at_time timestamptz;
begin
  select id into actor from public.profiles where auth_user_id = auth.uid();
  if actor is null then raise exception 'PROFILE_REQUIRED'; end if;
  if p_requested_count is distinct from 1 or char_length(coalesce(p_message,'')) > 500 then
    raise exception 'INVALID_REQUEST';
  end if;
  select * into m from public.matches where id = p_match_id for update;
  at_time := clock_timestamp();
  if m.id is null or m.venue_confirmed is not true or m.start_at <= at_time or m.region_slug <> 'suwon'
    or m.mode <> 'solo' or m.listing_type <> 'mercenary' then raise exception 'MATCH_NOT_OPEN'; end if;
  if m.creator_profile_id = actor then raise exception 'OWN_MATCH_REQUEST_FORBIDDEN'; end if;
  if footlink_private.can_join(actor) is not true or footlink_private.can_join(m.creator_profile_id) is not true
     or footlink_private.blocked(actor,m.creator_profile_id) is not false then raise exception 'NOT_ELIGIBLE'; end if;
  perform footlink_private.expire_for_match(m.id,m.start_at,at_time);
  select id into rid from public.match_requests where match_id = m.id and requester_profile_id = actor
    and status in ('pending','accepted','confirmed');
  if rid is not null then return rid; end if;
  if m.status <> 'open' or m.remaining_slots < 1 then raise exception 'MATCH_NOT_OPEN'; end if;
  insert into public.match_requests(match_id, requester_profile_id, host_profile_id, requested_count,
    message, entry_channel, status)
    values (m.id,actor,m.creator_profile_id,1,nullif(btrim(p_message),''),m.contact_type,'pending')
    returning id into rid;
  return rid;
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
  if m.start_at <= at_time or m.status not in ('open','matched') then raise exception 'MATCH_NOT_OPEN'; end if;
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
    slots := m.remaining_slots + r.requested_count;
    if slots > m.total_slots then raise exception 'CAPACITY_INCONSISTENT'; end if;
    update public.match_requests set status = 'withdrawn', decided_at = at_time,
      host_note = '참가 취소가 승인됐어요.', accepted_contact_link = null, shared_at = null where id = r.id;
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

create or replace function footlink_private.finish_match(p_match_id uuid, p_cancel boolean)
returns uuid language plpgsql security definer set search_path = pg_catalog as $$
declare
  m public.matches%rowtype;
  at_time timestamptz;
begin
  select * into m from public.matches where id = p_match_id for update;
  if not exists (select 1 from public.profiles where id = m.creator_profile_id and auth_user_id = auth.uid())
    then raise exception 'MATCH_FORBIDDEN'; end if;
  at_time := clock_timestamp();
  if m.start_at <= at_time or m.status not in ('open','matched') then raise exception 'MATCH_NOT_OPEN'; end if;
  perform footlink_private.expire_for_match(m.id,m.start_at,at_time);
  if p_cancel then
    update public.matches set status = 'cancelled' where id = m.id;
    update public.match_requests set status = 'expired', decided_at = at_time,
      host_note = '모집자가 경기 전체를 취소했습니다.', accepted_contact_link = null, shared_at = null
      where match_id = m.id and status in ('pending','accepted','confirmed');
  else
    if m.status <> 'open' then raise exception 'MATCH_NOT_OPEN'; end if;
    if exists(select 1 from public.match_requests where match_id=m.id and status='accepted') then
      raise exception 'MATCH_DELETE_HAS_ACCEPTED_REQUESTS';
    end if;
    update public.matches set status = case when exists (
      select 1 from public.match_requests where match_id=m.id and status='confirmed'
    ) then 'matched' else 'cancelled' end where id=m.id;
    update public.match_requests set status='rejected', decided_at=at_time,
      host_note='모집자가 모집을 마감했어요.', accepted_contact_link=null, shared_at=null
      where match_id=m.id and status='pending';
  end if;
  return m.id;
end $$;

-- Data API entry points. The underlying routines enforce the same checks even
-- when invoked directly from a database session under the authenticated role.
create or replace function public.close_expired_matches()
returns integer language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.sweep_lifecycle();
$$;
create or replace function public.submit_match_request(p_match_id uuid, p_requested_count integer default 1, p_message text default null)
returns uuid language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.submit_match_request(p_match_id,p_requested_count,p_message);
$$;
create or replace function public.accept_match_request(p_request_id uuid, p_host_note text default null)
returns uuid language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.transition_request('accept',p_request_id,p_host_note);
$$;
create or replace function public.confirm_match_request(p_request_id uuid, p_host_note text default null)
returns uuid language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.transition_request('confirm',p_request_id,p_host_note);
$$;
create or replace function public.reject_match_request(p_request_id uuid, p_host_note text default null)
returns uuid language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.transition_request('reject',p_request_id,p_host_note);
$$;
create or replace function public.cancel_match_request_confirmation(p_request_id uuid, p_host_note text default null)
returns uuid language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.transition_request('approve_cancel',p_request_id,p_host_note);
$$;
create or replace function public.request_match_cancellation(p_request_id uuid)
returns uuid language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.transition_request('request_cancel',p_request_id,null);
$$;
create or replace function public.withdraw_match_request(p_request_id uuid)
returns uuid language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.transition_request('withdraw',p_request_id,null);
$$;
create or replace function public.cancel_host_match(p_match_id uuid)
returns uuid language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.finish_match(p_match_id,false);
$$;
create or replace function public.cancel_entire_match(p_match_id uuid)
returns uuid language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.finish_match(p_match_id,true);
$$;

grant usage on schema footlink_private to authenticated;
revoke all on function footlink_private.submit_match_request(uuid,integer,text) from public, anon, authenticated;
grant execute on function footlink_private.submit_match_request(uuid,integer,text) to authenticated;
revoke all on function footlink_private.transition_request(text,uuid,text) from public, anon, authenticated;
grant execute on function footlink_private.transition_request(text,uuid,text) to authenticated;
revoke all on function footlink_private.finish_match(uuid,boolean) from public, anon, authenticated;
grant execute on function footlink_private.finish_match(uuid,boolean) to authenticated;
revoke all on function footlink_private.sweep_lifecycle() from public, anon, authenticated;
grant execute on function footlink_private.sweep_lifecycle() to authenticated;
revoke all on function public.close_expired_matches() from public, anon, authenticated;
grant execute on function public.close_expired_matches() to authenticated;
revoke all on function public.submit_match_request(uuid,integer,text) from public, anon, authenticated;
grant execute on function public.submit_match_request(uuid,integer,text) to authenticated;
revoke all on function public.accept_match_request(uuid,text) from public, anon, authenticated;
grant execute on function public.accept_match_request(uuid,text) to authenticated;
revoke all on function public.confirm_match_request(uuid,text) from public, anon, authenticated;
grant execute on function public.confirm_match_request(uuid,text) to authenticated;
revoke all on function public.reject_match_request(uuid,text) from public, anon, authenticated;
grant execute on function public.reject_match_request(uuid,text) to authenticated;
revoke all on function public.cancel_match_request_confirmation(uuid,text) from public, anon, authenticated;
grant execute on function public.cancel_match_request_confirmation(uuid,text) to authenticated;
revoke all on function public.request_match_cancellation(uuid) from public, anon, authenticated;
grant execute on function public.request_match_cancellation(uuid) to authenticated;
revoke all on function public.withdraw_match_request(uuid) from public, anon, authenticated;
grant execute on function public.withdraw_match_request(uuid) to authenticated;
revoke all on function public.cancel_host_match(uuid) from public, anon, authenticated;
grant execute on function public.cancel_host_match(uuid) to authenticated;
revoke all on function public.cancel_entire_match(uuid) from public, anon, authenticated;
grant execute on function public.cancel_entire_match(uuid) to authenticated;
commit;
