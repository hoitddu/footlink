-- An opponent is one application by its representative, never a player slot.
-- No existing listing is converted to team recruitment. Preserve its workflow,
-- contact gates, terms, holds and confirmations.
begin;

create function footlink_private.valid_role_slots(
  sport text, seats int, available int, slots jsonb, remaining jsonb
) returns boolean
language plpgsql immutable strict security invoker set search_path=pg_catalog as $$
declare item record; capacity int:=0; free int:=0;
begin
  if jsonb_typeof(slots)<>'object' or jsonb_typeof(remaining)<>'object' then return false; end if;
  if slots='{}'::jsonb then return remaining='{}'::jsonb; end if;
  if seats not between 1 and 9 or remaining - array(select jsonb_object_keys(slots)) <> '{}'::jsonb then
    return false;
  end if;
  for item in select key,value from jsonb_each(slots) loop
    if not (item.key='goalkeeper' or (sport='futsal' and item.key='field')
        or (sport='soccer' and item.key in ('attack','midfielder','defense')))
      or jsonb_typeof(item.value)<>'number' or item.value::text !~ '^[1-9]$'
      or not (remaining ? item.key) or jsonb_typeof(remaining->item.key)<>'number'
      or remaining->>item.key !~ '^[0-9]$' then return false; end if;
    if (remaining->>item.key)::int>item.value::int then return false; end if;
    capacity:=capacity+item.value::int;
    free:=free+(remaining->>item.key)::int;
  end loop;
  return capacity=seats and free=available;
end $$;
revoke all on function footlink_private.valid_role_slots(text,int,int,jsonb,jsonb)
  from public,anon,authenticated,service_role;

alter table public.matches
  add column position_slots jsonb not null default '{}',
  add column position_remaining jsonb not null default '{}',
  add column team_fee integer check (team_fee>=0),
  add column team_remaining boolean not null default false,
  drop constraint matches_total_slots_check,
  -- Existing unrestricted legacy rows may have more than nine player seats.
  -- New listings are limited to nine in validate_listing.
  add constraint matches_total_slots_check check (total_slots>0 or
    (total_slots=0 and team_fee is not null and fee=0)),
  add constraint matches_team_capacity check (not team_remaining or team_fee is not null),
  add constraint matches_role_capacity check (footlink_private.valid_role_slots(
    sport_type,total_slots,remaining_slots,position_slots,position_remaining));
alter table public.match_requests add column request_role text
  check (request_role in ('field','goalkeeper','attack','midfielder','defense','team'));
grant select(position_slots,position_remaining,team_fee,team_remaining) on public.matches to anon,authenticated;
grant select(request_role) on public.match_requests to authenticated;
create index regional_open_games on public.matches(region_slug,start_at,id)
  where status='open' and listing_type='mercenary' and not on_hold;

-- The address prefix and coordinates must agree with the selected city.
-- Bounding boxes are conservative filters, not booking verification. The
-- existing check_known_ground trigger still verifies curated venues.
create function footlink_private.region_place(slug text, address text, lat float8, lng float8)
returns boolean language sql immutable strict security invoker set search_path=pg_catalog as $$
  select exists(select from (values
    ('suwon','수원시?',37.18,37.36,126.90,127.16),
    ('hwaseong','(화성시?|동탄구?)',37.00,37.33,126.52,127.21),
    ('osan','오산시?',37.10,37.22,126.99,127.13),
    ('pyeongtaek','평택시?',36.88,37.17,126.73,127.25),
    ('anyang','안양시?',37.33,37.47,126.84,127.00),
    ('yongin','용인시?',37.07,37.40,127.03,127.50),
    ('ansan','안산시?',37.15,37.40,126.38,126.96)
  ) as city(code,prefix,south,north,west,east)
    where slug=city.code and lat between south and north and lng between west and east
      and not (lat=37.2636 and lng=127.0286) and address !~ '[[:cntrl:]]'
      and address ~ ('^(대한민국[[:space:]]*)?(경기도?[[:space:]]*)?'||
        city.prefix||'[[:space:]]+[^[:space:]]'));
$$;
create function footlink_private.supported_region(slug text)
returns boolean language sql immutable strict security invoker set search_path=pg_catalog as $$
  select slug in ('suwon','hwaseong','osan','pyeongtaek','anyang','yongin','ansan');
$$;
revoke all on function footlink_private.region_place(text,text,float8,float8),
  footlink_private.supported_region(text) from public,anon,authenticated,service_role;

-- Ignore request-supplied balances. Legacy listings can still specify only
-- position_targets, without a numeric breakdown.
create function footlink_private.listing_input(p_listing jsonb) returns public.matches
language plpgsql security invoker set search_path=pg_catalog as $$
declare m public.matches%rowtype;
begin
  if jsonb_typeof(p_listing) is distinct from 'object'
     or (p_listing ? 'position_slots' and jsonb_typeof(p_listing->'position_slots')<>'object')
     or (p_listing ? 'team_fee' and jsonb_typeof(p_listing->'team_fee') not in ('null','number'))
  then raise exception 'INVALID_LISTING'; end if;
  m:=jsonb_populate_record(null::public.matches,p_listing);
  m.region_slug:=coalesce(m.region_slug,'suwon');
  m.position_slots:=coalesce(m.position_slots,'{}');
  m.position_remaining:=m.position_slots;
  m.remaining_slots:=m.total_slots;
  m.team_remaining:=m.team_fee is not null;
  if m.position_slots<>'{}'::jsonb then
    m.position_targets:=array(select k from jsonb_object_keys(m.position_slots) as k
      where k<>'field' order by array_position(array['attack','midfielder','defense','goalkeeper'],k));
  elsif m.total_slots=0 then
    m.position_targets:='{}';
  end if;
  return m;
exception when invalid_text_representation or numeric_value_out_of_range then
  raise exception 'INVALID_LISTING';
end $$;
revoke all on function footlink_private.listing_input(jsonb) from public,anon,authenticated,service_role;

create or replace function footlink_private.validate_listing(m public.matches) returns void
language plpgsql set search_path=pg_catalog as $$
begin
  if m.venue_confirmed is not true or m.setting is null or m.settlement is distinct from 'onsite'
     or coalesce(length(trim(m.venue_rules)),0) not between 1 and 200
     or coalesce(length(trim(m.cancel_policy)),0) not between 1 and 200
     or length(btrim(m.title)) not between 1 and 120 or length(m.address)>255
     or footlink_private.region_place(m.region_slug,m.address,m.lat,m.lng) is not true
     or m.fee is null or m.fee<0 or m.team_fee<0 or m.total_slots is null
     or (m.total_slots=0 and (m.team_fee is null or m.fee<>0))
     or footlink_private.valid_role_slots(m.sport_type,m.total_slots,m.remaining_slots,
         m.position_slots,m.position_remaining) is not true
     or length(m.note)>500 or not footlink_private.public_text(concat_ws(' ',m.title,m.address,m.note,m.venue_rules,m.cancel_policy))
     or m.total_slots not between 0 and 9 or m.duration_minutes is null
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
end $$;
revoke all on function footlink_private.validate_listing(public.matches) from public,anon,authenticated,service_role;

create or replace function footlink_private.beta_publish(p_listing jsonb) returns uuid
language plpgsql security definer set search_path=pg_catalog as $$
declare m public.matches%rowtype; existing uuid; owner_id uuid;
begin
  select id into owner_id from public.profiles where auth_user_id=auth.uid();
  if not footlink_private.can_join(owner_id) then raise exception 'INVITE_REQUIRED'; end if;
  m:=footlink_private.listing_input(p_listing);
  perform footlink_private.validate_listing(m);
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
    cancel_policy,venue_rules,venue_confirmed,position_slots,position_remaining,team_fee,team_remaining)
  values(m.id,owner_id,'solo','mercenary',btrim(m.title),m.region_slug,m.address,m.lat,m.lng,
    m.start_at,m.fee,m.total_slots,m.total_slots,1,1,m.skill_level,m.contact_type,
    m.contact_link,m.note,'open',m.sport_type,m.duration_minutes,m.futsal_format,m.position_targets,
    m.setting,m.settlement,m.cancel_policy,m.venue_rules,true,
    m.position_slots,m.position_remaining,m.team_fee,m.team_remaining);
  return m.id;
end $$;

create or replace function footlink_private.edit_listing(p_match_id uuid, p_version integer, p_listing jsonb) returns uuid
language plpgsql security definer set search_path=pg_catalog as $$
declare m public.matches%rowtype; prior public.matches%rowtype; owner_id uuid;
begin
  select id into owner_id from public.profiles where auth_user_id=auth.uid();
  if not footlink_private.can_join(owner_id) then raise exception 'INVITE_REQUIRED'; end if;
  m:=footlink_private.listing_input(p_listing);
  perform footlink_private.validate_listing(m);
  perform 1 from footlink_private.members where user_id=auth.uid() and not suspended for share;
  if not found or (footlink_private.beta_status()->>'enrolled')::boolean is not true then
    raise exception 'RECOVERY_REQUIRED';
  end if;
  -- Publication and edits use the same per-owner lock. Applications and edits
  -- lock the same match and compare the version reviewed by the applicant.
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text,1));
  select * into prior from public.matches
    where id=p_match_id and creator_profile_id=owner_id for update;
  if not found or not prior.venue_confirmed or prior.settlement is distinct from 'onsite'
    or prior.status<>'open' or prior.start_at<=clock_timestamp()
    or prior.terms_version is distinct from p_version
    or prior.remaining_slots<>prior.total_slots or (prior.team_fee is not null and not prior.team_remaining)
    or exists(select from footlink_private.holds where match_id=p_match_id)
    or exists(select from public.match_requests where match_id=p_match_id)
  then raise exception 'LISTING_LOCKED'; end if;
  if exists(select from public.matches where creator_profile_id=owner_id and id<>p_match_id
    and start_at=m.start_at and sport_type=m.sport_type and lower(btrim(title))=lower(btrim(m.title))
    and venue_confirmed and status in ('open','matched'))
  then raise exception 'LISTING_DUPLICATE'; end if;
  perform footlink_private.record_action('edit_listing',p_match_id,12);
  update public.matches set
    region_slug=m.region_slug,position_slots=m.position_slots,position_remaining=m.position_remaining,
    team_fee=m.team_fee,team_remaining=m.team_remaining,
    title=btrim(m.title),address=m.address,lat=m.lat,lng=m.lng,start_at=m.start_at,
    fee=m.fee,total_slots=m.total_slots,remaining_slots=m.total_slots,skill_level=m.skill_level,
    contact_type=m.contact_type,contact_link=m.contact_link,note=m.note,
    sport_type=m.sport_type,duration_minutes=m.duration_minutes,futsal_format=m.futsal_format,
    position_targets=m.position_targets,setting=m.setting,cancel_policy=m.cancel_policy,
    venue_rules=m.venue_rules,venue_verified=false,terms_version=prior.terms_version+1
  where id=p_match_id;
  return p_match_id;
end $$;

-- All application paths lock the game before reading its terms or opening a
-- request. A captain uses the same per-person active-request uniqueness rule.
create function footlink_private.role_available(m public.matches,role_name text)
returns boolean language sql immutable security invoker set search_path=pg_catalog as $$
  select case
    when role_name='team' then m.team_fee is not null and m.team_remaining
    when role_name is null then m.remaining_slots>0 and m.position_slots='{}'::jsonb
    else m.remaining_slots>0 and coalesce((m.position_remaining->>role_name)::int,0)>0
  end;
$$;
revoke all on function footlink_private.role_available(public.matches,text)
  from public,anon,authenticated,service_role;

create function footlink_private.apply_to_match_role(
  p_match_id uuid,p_terms_version integer,p_request_role text,p_requested_count integer,p_message text
) returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare
  actor uuid;
  m public.matches%rowtype;
  prior public.match_requests%rowtype;
  rid uuid;
  at_time timestamptz;
begin
  select * into m from public.matches where id=p_match_id for update;
  if not found then raise exception 'MATCH_NOT_OPEN'; end if;
  if m.on_hold then raise exception 'MATCH_ON_HOLD'; end if;
  if m.terms_version is distinct from p_terms_version then raise exception 'TERMS_CHANGED'; end if;
  select id into actor from public.profiles where auth_user_id=auth.uid();
  if actor is null then raise exception 'PROFILE_REQUIRED'; end if;
  if p_requested_count is distinct from 1 or char_length(coalesce(p_message,''))>500
    or p_request_role not in ('field','attack','midfielder','defense','goalkeeper','team')
    then raise exception 'INVALID_REQUEST'; end if;
  at_time:=clock_timestamp();
  if not m.venue_confirmed or m.start_at<=at_time or not footlink_private.supported_region(m.region_slug)
    or m.mode<>'solo' or m.listing_type<>'mercenary' then raise exception 'MATCH_NOT_OPEN'; end if;
  if m.creator_profile_id=actor then raise exception 'OWN_MATCH_REQUEST_FORBIDDEN'; end if;
  if footlink_private.can_join(actor) is not true or footlink_private.can_join(m.creator_profile_id) is not true
    or footlink_private.blocked(actor,m.creator_profile_id) is not false then raise exception 'NOT_ELIGIBLE'; end if;
  perform footlink_private.expire_for_match(m.id,m.start_at,at_time);
  select * into prior from public.match_requests where match_id=m.id and requester_profile_id=actor
    and status in ('pending','accepted','confirmed');
  if found then
    if prior.request_role is distinct from p_request_role then raise exception 'INVALID_REQUEST'; end if;
    return prior.id;
  end if;
  if m.status<>'open' or not footlink_private.role_available(m,p_request_role)
    then raise exception 'MATCH_NOT_OPEN'; end if;
  insert into public.match_requests(match_id,requester_profile_id,host_profile_id,requested_count,
    message,entry_channel,status,request_role)
    values(m.id,actor,m.creator_profile_id,1,nullif(btrim(p_message),''),m.contact_type,'pending',p_request_role)
    returning id into rid;
  return rid;
end $$;

create function public.apply_to_match_role(p_match_id uuid,p_terms_version integer,p_request_role text,
  p_requested_count integer default 1,p_message text default null)
returns uuid language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.apply_to_match_role(p_match_id,p_terms_version,p_request_role,p_requested_count,p_message);
$$;

-- The old RPC remains valid only for an unrestricted individual seat.
create or replace function footlink_private.apply_to_match(
  p_match_id uuid,p_terms_version integer,p_requested_count integer,p_message text
) returns uuid language sql security definer set search_path=pg_catalog as $$
  select footlink_private.apply_to_match_role(p_match_id,p_terms_version,null,p_requested_count,p_message);
$$;
revoke all on function public.apply_to_match_role(uuid,integer,text,integer,text),
  footlink_private.apply_to_match_role(uuid,integer,text,integer,text)
  from public,anon,authenticated,service_role;
grant execute on function public.apply_to_match_role(uuid,integer,text,integer,text),
  footlink_private.apply_to_match_role(uuid,integer,text,integer,text) to authenticated;

-- Keep the operator conflict wrapper intact. Its private target performs
-- role-specific confirmation and restoration under the original game lock.
create or replace function footlink_private.transition_before_operator_host(p_action text, p_request_id uuid, p_host_note text)
returns uuid language plpgsql security definer set search_path = pg_catalog as $$
declare
  actor uuid;
  m public.matches%rowtype;
  r public.match_requests%rowtype;
  at_time timestamptz;
  note text := nullif(btrim(p_host_note),'');
  was_manually_closed boolean;
  role_count integer;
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
    was_manually_closed:=m.status='matched' and (m.remaining_slots>0 or m.team_remaining);
    if r.request_role='team' then
      if m.team_remaining or m.team_fee is null then raise exception 'CAPACITY_INCONSISTENT'; end if;
      m.team_remaining:=true;
    else
      m.remaining_slots:=m.remaining_slots+r.requested_count;
      if m.remaining_slots>m.total_slots then raise exception 'CAPACITY_INCONSISTENT'; end if;
      if r.request_role is not null then
        role_count:=(m.position_remaining->>r.request_role)::integer+1;
        if role_count is null or role_count>(m.position_slots->>r.request_role)::integer
          then raise exception 'CAPACITY_INCONSISTENT'; end if;
        m.position_remaining:=jsonb_set(m.position_remaining,array[r.request_role],to_jsonb(role_count),false);
      end if;
    end if;
    update public.matches set remaining_slots=m.remaining_slots,team_remaining=m.team_remaining,
      position_remaining=m.position_remaining,status=case when was_manually_closed then 'matched' else 'open' end
      where id=m.id;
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
    if r.requested_count <> 1 or not footlink_private.role_available(m,r.request_role) then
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
      if r.request_role='team' then
        m.team_remaining:=false;
      else
        m.remaining_slots:=m.remaining_slots-r.requested_count;
        if r.request_role is not null then
          role_count:=(m.position_remaining->>r.request_role)::int-1;
          m.position_remaining:=jsonb_set(m.position_remaining,array[r.request_role],to_jsonb(role_count),false);
        end if;
      end if;
      update public.match_requests set status='confirmed', decided_at=at_time,
        accepted_contact_link=m.contact_link, entry_channel=m.contact_type, shared_at=at_time,
        host_note=coalesce(note,host_note) where id=r.id;
      update public.matches set remaining_slots=m.remaining_slots,team_remaining=m.team_remaining,
        position_remaining=m.position_remaining,
        status=case when m.remaining_slots=0 and not m.team_remaining then 'matched' else 'open' end
        where id=m.id;
      -- Filling the goalkeeper slot must not expel field players or opponents.
      if not footlink_private.role_available(m,r.request_role) then
        update public.match_requests set status='expired',decided_at=at_time,
          host_note=case when m.remaining_slots=0 and not m.team_remaining then '정원이 모두 마감됐어요.'
            else '신청한 자리가 마감됐어요.' end,accepted_contact_link=null,shared_at=null
          where match_id=m.id and status in ('pending','accepted')
            and (request_role is not distinct from r.request_role or (m.remaining_slots=0 and not m.team_remaining));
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


revoke all on function footlink_private.transition_before_operator_host(text,uuid,text)
  from public,anon,authenticated,service_role;

-- A manual stop is reversible even with zero confirmed participants. Only
-- explicit cancellation is terminal. Older cancelled games stay cancelled.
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
    update public.matches set status='matched' where id=m.id;
    update public.match_requests set status='rejected', decided_at=at_time,
      host_note='모집자가 모집을 마감했어요.', accepted_contact_link=null, shared_at=null
      where match_id=m.id and status='pending';
  end if;
  return m.id;
end $$;

create function footlink_private.reopen_match(p_match_id uuid)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare m public.matches%rowtype;
begin
  select g.* into m from public.matches g join public.profiles p on p.id=g.creator_profile_id
    where g.id=p_match_id and p.auth_user_id=auth.uid() for update of g;
  if not found then raise exception 'MATCH_FORBIDDEN'; end if;
  perform from footlink_private.members where user_id=auth.uid() and not suspended for share;
  if not found or (footlink_private.beta_status()->>'enrolled')::boolean is not true
    or footlink_private.can_join(m.creator_profile_id) is not true then raise exception 'NOT_ELIGIBLE'; end if;
  if m.on_hold or exists(select from footlink_private.holds where match_id=m.id)
    then raise exception 'MATCH_ON_HOLD'; end if;
  if m.status<>'matched' or m.start_at<=clock_timestamp() or not m.venue_confirmed
    or (m.remaining_slots=0 and not m.team_remaining) or m.mode<>'solo' or m.listing_type<>'mercenary'
    or not footlink_private.supported_region(m.region_slug) or m.settlement is distinct from 'onsite'
    or nullif(btrim(m.contact_link),'') is null then raise exception 'MATCH_NOT_OPEN'; end if;
  perform footlink_private.record_action('reopen_match',m.id,12);
  -- Keep the same match ID, terms, review and balances. Neither rejected
  -- requests nor previously revoked enrolment tokens are reactivated.
  update public.matches set status='open' where id=m.id and start_at>clock_timestamp();
  if not found then raise exception 'MATCH_NOT_OPEN'; end if;
  return m.id;
end $$;
create function public.reopen_match(p_match_id uuid)
returns uuid language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.reopen_match(p_match_id);
$$;
revoke all on function public.reopen_match(uuid),footlink_private.reopen_match(uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.reopen_match(uuid),footlink_private.reopen_match(uuid) to authenticated;

-- Apply the same eligibility to the feed, operator review, private
-- invitations and opt-in summaries. Capacity for a game invitation counts
-- each team's representative once. Existing enrollment ceilings remain.

create or replace view footlink_private.supply with (security_invoker=true) as
with upcoming as (
  select g.creator_profile_id,(g.start_at at time zone 'Asia/Seoul')::date as game_day
  from public.matches g join public.profiles h on h.id=g.creator_profile_id
  where g.venue_confirmed and g.status='open' and g.start_at>now()
    and footlink_private.supported_region(g.region_slug) and g.listing_type='mercenary' and g.mode='solo'
    and g.start_at<((now() at time zone 'Asia/Seoul')::date+7)::timestamp at time zone 'Asia/Seoul'
    and (g.remaining_slots>0 or g.team_remaining) and footlink_private.can_join(g.creator_profile_id)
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

create or replace view footlink_private.pilot_games with (security_invoker=true) as
select g.id,g.title,g.start_at,g.remaining_slots from public.matches g
  join public.profiles p on p.id=g.creator_profile_id
  where g.venue_confirmed and to_jsonb(g)->>'venue_verified'='true'
    and footlink_private.supported_region(g.region_slug) and g.mode='solo' and g.listing_type='mercenary'
    and g.status='open' and g.start_at>now() and (g.remaining_slots>0 or g.team_remaining)
    and g.start_at<((now() at time zone 'Asia/Seoul')::date+7)::timestamp at time zone 'Asia/Seoul'
    and footlink_private.can_join(g.creator_profile_id)
    and not exists(select from footlink_private.operators where user_id=p.auth_user_id)
    and not exists(select from footlink_private.holds where match_id=g.id);

drop trigger stop_edited_host_links on public.matches;
create trigger stop_edited_host_links after update on public.matches
  for each row when (new.status<>'open' or (new.remaining_slots<=0 and not new.team_remaining) or not new.venue_confirmed
    or new.creator_profile_id is distinct from old.creator_profile_id
    or new.terms_version is distinct from old.terms_version
    or new.start_at is distinct from old.start_at or new.total_slots is distinct from old.total_slots)
  execute function footlink_private.expire_host_game_links();

drop trigger stop_member_match_link on public.matches;
create trigger stop_member_match_link after update on public.matches
  for each row when (new.status<>'open' or (new.remaining_slots<=0 and not new.team_remaining) or not new.venue_confirmed
    or not new.venue_verified or new.on_hold
    or new.creator_profile_id is distinct from old.creator_profile_id
    or new.terms_version is distinct from old.terms_version
    or new.start_at is distinct from old.start_at or new.total_slots is distinct from old.total_slots)
  execute function footlink_private.stop_member_invites();

create or replace function footlink_private.host_game_window(p_match uuid,p_host uuid) returns jsonb
language plpgsql security invoker set search_path=pg_catalog as $$
declare cap integer; used integer; recent integer; outcome text;
begin
  select least(10,2*(m.total_slots+(m.team_fee is not null)::int)) into cap
    from public.matches m join public.profiles p on p.id=m.creator_profile_id
    join footlink_private.members b on b.user_id=p.auth_user_id
    join auth.users u on u.id=p.auth_user_id
    where m.id=p_match and p.id=p_host and m.status='open' and (m.remaining_slots>0 or m.team_remaining)
      and m.start_at>clock_timestamp() and m.venue_confirmed and not m.on_hold and footlink_private.supported_region(m.region_slug)
      and m.listing_type='mercenary' and m.mode='solo'
      and footlink_private.can_join(p.id) and b.consent_version='2027-01-01.v2'
      and not u.is_anonymous and u.email_confirmed_at is not null and nullif(trim(u.email),'') is not null
      and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp())
      and not exists(select from footlink_private.holds h where h.match_id=m.id);
  if not found then return '{"status":"unavailable"}'; end if;
  if not exists(select from footlink_private.control where direct_release and recruiting
    and stage=100 and seats=100 and not pilot) or footlink_private.gate_error(100) is not null
    then return '{"status":"closed"}'; end if;
  select count(*) filter(where l.match_id=p_match),
    count(*) filter(where j.joined_at>clock_timestamp()-interval '24 hours')
    into used,recent
    from footlink_private.host_game_links l join footlink_private.host_game_joins j on j.link_id=l.id
    where l.host_id=p_host;
  outcome:=case
    when footlink_private.active_members()+footlink_private.reserved_invites()>=100 then 'full'
    when recent>=10 or used>=cap then 'limit'
    else 'open' end;
  return jsonb_build_object('status',outcome,'capacity',cap,'joined',used);
end $$;

create or replace function footlink_private.member_invite_game(game uuid,owner_id uuid) returns text
language sql stable security invoker set search_path=pg_catalog as $$
  select coalesce((select case
    when not footlink_private.can_join(p.id) or b.consent_version is distinct from '2027-01-01.v2'
      or u.is_anonymous is not false or u.email_confirmed_at is null or nullif(btrim(u.email),'') is null
      or u.deleted_at is not null or u.banned_until>statement_timestamp() then 'forbidden'
    when m.status<>'open' or (m.remaining_slots<=0 and not m.team_remaining) or m.start_at<=clock_timestamp()
      or m.start_at>=((now() at time zone 'Asia/Seoul')::date+7)::timestamp at time zone 'Asia/Seoul'
      or not footlink_private.supported_region(m.region_slug) or m.mode<>'solo' or m.listing_type<>'mercenary'
      or not m.venue_confirmed or m.on_hold
      or exists(select from footlink_private.holds h where h.match_id=m.id) then 'unavailable'
    when not m.venue_verified then 'unverified'
    when exists(select from footlink_private.pilot_games g where g.id=m.id)
      or exists(select from footlink_private.active_beta_operators o where o.user_id=owner_id) then 'open'
    else 'unavailable' end
    from public.matches m join public.profiles p on p.id=m.creator_profile_id
    join footlink_private.members b on b.user_id=p.auth_user_id
    join auth.users u on u.id=b.user_id
    where m.id=game and p.auth_user_id=owner_id),'unavailable');
$$;

create or replace function footlink_private.review_venue(p_match_id uuid,p_version integer,p_verified boolean)
returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare own_game boolean;
begin
  if not footlink_private.is_operator() then raise exception 'OPERATOR_REQUIRED'; end if;
  select exists(select from public.profiles p
    where p.id=m.creator_profile_id and p.auth_user_id=auth.uid()) into own_game
    from public.matches m where m.id=p_match_id for update;
  if not found then raise exception 'REVIEW_UNAVAILABLE'; end if;

  update public.matches m set venue_verified=p_verified,venue_self_verified=own_game and p_verified
  where m.id=p_match_id and m.terms_version=p_version and m.venue_confirmed
    and m.status in ('open','matched') and m.start_at>clock_timestamp()
    and m.venue_verified<>p_verified and footlink_private.is_operator()
    and (not own_game or (footlink_private.solo_venue_review_available()
      and m.status='open' and (m.remaining_slots>0 or m.team_remaining) and not m.on_hold))
    and ((not own_game and not p_verified) or (footlink_private.can_join(m.creator_profile_id)
      and not exists(select from footlink_private.holds h where h.match_id=m.id)));
  if not found then raise exception 'REVIEW_UNAVAILABLE'; end if;
  perform footlink_private.record_action(case
    when own_game and p_verified then 'verify_own_venue'
    when own_game then 'unverify_own_venue'
    when p_verified then 'verify_venue' else 'unverify_venue' end,p_match_id);
  return true;
end $$;

create or replace function footlink_private.trust_summary(p_match uuid,p_request uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare
  viewer uuid; organizer uuid; subject_profile uuid; completed integer; sample_size integer;
begin
  if auth.uid() is null or not footlink_private.group_session_ok()
     or (footlink_private.beta_status()->>'enrolled')::boolean is not true then return null; end if;
  select id into viewer from public.profiles where auth_user_id=auth.uid();
  if not footlink_private.can_join(viewer) then return null; end if;
  select g.creator_profile_id into organizer from public.matches g
    where g.id=p_match and g.start_at>statement_timestamp() and g.status='open'
      and (g.remaining_slots>0 or g.team_remaining) and g.venue_confirmed and not g.on_hold
      and g.mode='solo' and g.listing_type='mercenary' and footlink_private.supported_region(g.region_slug)
      and not exists(select from footlink_private.holds h where h.match_id=g.id);
  if not found then return null; end if;
  if p_request is null then
    -- A signed-in prospective participant may inspect the open match's host.
    subject_profile:=organizer;
  else
    select r.requester_profile_id into subject_profile from public.match_requests r
      where viewer=organizer and r.host_profile_id=viewer and r.match_id=p_match and r.id=p_request
        and (r.status='pending' or (r.status='accepted' and
          coalesce(r.shared_at,r.decided_at,r.created_at)+interval '60 minutes'>statement_timestamp()));
  end if;
  if subject_profile is null or subject_profile=viewer or footlink_private.blocked(subject_profile,viewer)
    or footlink_private.report_restriction(p_match,subject_profile,viewer)
    or not footlink_private.can_join(subject_profile)
    or not exists(select from public.profiles p join footlink_private.trust_opt_ins opt on opt.user_id=p.auth_user_id
        join footlink_private.members b on b.user_id=opt.user_id join auth.users u on u.id=opt.user_id
        where p.id=subject_profile and b.consent_version='2027-01-01.v2' and u.email_confirmed_at is not null
          and u.is_anonymous is false and u.deleted_at is null
          and (u.banned_until is null or u.banned_until<=statement_timestamp()))
    then return null; end if;

  -- One observation per match. A host needs at least one actual attendee to
  -- count a played game. A whole-game cancellation needs a previously confirmed
  -- place and the host's own cancellation decision, not a closed empty listing.
  with eligible as (
    select g.id, g.status='cancelled' as cancelled, a.outcome
    from public.matches g join public.match_requests r on r.match_id=g.id and r.host_profile_id=g.creator_profile_id
    join public.profiles h on h.id=g.creator_profile_id
    join footlink_private.attendance a on a.request_id=r.id
    where (case when p_request is null then g.creator_profile_id else r.requester_profile_id end)=subject_profile
      and r.host_profile_id<>r.requester_profile_id and r.requested_count=1
      and g.venue_confirmed and not g.on_hold and g.mode='solo' and g.listing_type='mercenary'
      and g.start_at>statement_timestamp()-interval '90 days'
      and g.start_at+g.duration_minutes*interval '1 minute'+interval '24 hours'<=statement_timestamp()
      and not a.disputed and r.cancellation_requested_at is null
      and a.refunded is not false
      and not (coalesce(g.settlement='advance' and g.fee>0,false) and a.outcome in ('no_show','cancelled')
        and a.refunded is null and not a.refund_not_required)
      and not exists(select from footlink_private.holds x where x.match_id=g.id)
      and not exists(select from footlink_private.cases c where c.match_id=g.id and (
        (c.status<>'resolved' and (c.attendance_request=r.id or c.requires_game_hold))
        or (g.status='cancelled' and (c.requires_game_hold or exists(select from footlink_private.audit x
          where x.subject=c.id and x.action in ('moderate_hold','safety_game_hold'))))))
      and exists(select from footlink_private.audit x where x.subject=r.id and x.actor=h.auth_user_id
        and x.action='request_confirmed' and x.at<g.start_at)
      and (
        (g.status<>'cancelled' and r.status='confirmed' and a.outcome in ('attended','no_show')
          and (select max(x.at) from footlink_private.audit x where x.subject=r.id
            and x.actor=h.auth_user_id and x.action='attendance')
              between g.start_at and statement_timestamp()-interval '24 hours')
        or (p_request is null and g.status='cancelled' and r.status='expired' and a.outcome='cancelled'
          and exists(select from footlink_private.audit x where x.subject=r.id and x.actor=h.auth_user_id
            and x.action='request_expired' and x.at<g.start_at))
      )
  ), games as (
    select id,bool_or(outcome='attended') as played from eligible
    where p_request is not null or cancelled or outcome='attended' group by id
  )
  select count(*) filter(where played),count(*) into completed,sample_size from games;
  if sample_size<5 then return null; end if;
  return jsonb_build_object('completed',completed,
    'rate',round(100.0*(sample_size-completed)/sample_size)::integer);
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
  'filled14',(select count(*) from played where remaining_slots=0 and not team_remaining),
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

create or replace function footlink_private.launch_permissions_ok() returns boolean
language sql stable security invoker set search_path=pg_catalog as $$
  with required as (
    select to_regprocedure(schema_name||'.'||signature) as proc,preview
    from (values ('public'),('footlink_private')) schemas(schema_name)
    cross join (values
      ('reopen_match(uuid)',false),
      ('apply_to_match_role(uuid,integer,text,integer,text)',false),
      ('open_signup_status()',true),
      ('open_signup(boolean,text,boolean,boolean,text,integer,text)',false)
    ) api(signature,preview)
  )
  select footlink_private.launch_permissions_before_open_signup()
    and not exists(select from required
      where has_function_privilege('authenticated',proc,'EXECUTE') is not true
         or has_function_privilege('anon',proc,'EXECUTE') is distinct from preview);
$$;

commit;
