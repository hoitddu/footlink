-- Apply the three beta migrations in order, with public writes paused until validation.
begin;
create schema if not exists footlink_private;
revoke all on schema footlink_private from public, anon, authenticated;
grant usage on schema footlink_private to anon, authenticated;
alter default privileges in schema footlink_private revoke execute on functions from public;

create table footlink_private.operators (user_id uuid primary key);
create table footlink_private.control (
  singleton boolean primary key default true check(singleton),
  recruiting boolean not null default false,
  seats integer not null default 10 check(seats between 1 and 30)
);
insert into footlink_private.control default values;
create table footlink_private.members (
  user_id uuid primary key,
  adult_at timestamptz not null default now(),
  consent_version text not null, suspended boolean not null default false
);
create table footlink_private.invites (
  token_hash bytea primary key, issued_at timestamptz not null default now(),
  expires_at timestamptz not null default now()+interval '7 days',
  consumed_by uuid unique, issued_by uuid not null
);
create table footlink_private.blocks (
  actor uuid references public.profiles on delete cascade,
  target uuid references public.profiles on delete cascade,
  created_at timestamptz not null default now(), primary key (actor,target), check(actor <> target)
);
create index blocks_reverse on footlink_private.blocks(target,actor);
create table footlink_private.audit (
  id bigint generated always as identity primary key, at timestamptz not null default clock_timestamp(),
  actor uuid, action text not null, subject uuid
);
create index audit_actor_idx on footlink_private.audit(actor,action,at);
create table footlink_private.holds (
  match_id uuid primary key references public.matches on delete cascade,
  held_at timestamptz not null default now()
);
alter table public.matches add column venue_confirmed boolean not null default false,
  add column setting text check (setting in ('indoor','outdoor')),
  add column settlement text check (settlement in ('onsite','advance')),
  add column venue_rules text, add column cancel_policy text;
alter table public.match_requests add column shared_at timestamptz, add column cancellation_requested_at timestamptz;

create function footlink_private.is_operator() returns boolean
language sql stable security definer set search_path=pg_catalog as $$
  select exists(select from footlink_private.operators where user_id=auth.uid())
    and not exists(select from footlink_private.members where user_id=auth.uid() and suspended);
$$;
create function footlink_private.can_join(p_id uuid) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
  select exists(select from public.profiles p join footlink_private.members m on p.auth_user_id=m.user_id
    where p.id=p_id and p.age>=19 and not m.suspended and m.consent_version='2027-01-01');
$$;
create function footlink_private.blocked(a uuid,b uuid) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
  select exists(select from footlink_private.blocks where (actor=a and target=b) or (actor=b and target=a));
$$;
create function footlink_private.public_text(t text) returns boolean
language sql immutable set search_path=pg_catalog as $$
  select normalize(coalesce(t,''),NFKC) !~* '(https?://|www[.]|kakao[.]com|[^ ]+@[^ ]+[.][a-z]{2,}|(01[016789]|[+]82[ .()-]*1[016789])([ .()-]*[0-9]){7,8})';
$$;
create function footlink_private.record_action(kind text, target uuid, max_per_hour integer default null) returns void
language plpgsql security definer set search_path=pg_catalog as $$
declare u uuid:=auth.uid();
begin
  if u is null then raise exception 'AUTH_REQUIRED'; end if;
  if max_per_hour is not null then
    perform pg_advisory_xact_lock(hashtextextended(u::text || kind,0));
    if (select count(*) from footlink_private.audit where actor=u and action=kind
         and at>now()-interval '1 hour') >= max_per_hour then raise exception 'RATE_LIMIT_HOUR'; end if;
  end if;
  insert into footlink_private.audit(actor,action,subject) values(u,kind,target);
end $$;

create function footlink_private.beta_status() returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
  select jsonb_build_object(
    'enrolled',exists(select from footlink_private.members where user_id=auth.uid() and not suspended and consent_version='2027-01-01'),
    'suspended',exists(select from footlink_private.members where user_id=auth.uid() and suspended),
    'operator',footlink_private.is_operator());
$$;
create function footlink_private.beta_enroll(p_code text,p_adult boolean,p_consent_version text) returns boolean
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
  if not c.recruiting or (select count(*) from footlink_private.members)>=c.seats then return false; end if;
  update footlink_private.invites set consumed_by=auth.uid()
    where token_hash=sha256(convert_to(upper(btrim(p_code)),'UTF8')) and consumed_by is null and expires_at>now();
  if not found then return false; end if;
  insert into footlink_private.members(user_id,consent_version) values(auth.uid(),p_consent_version);
  perform footlink_private.record_action('enrolled',null);
  return true;
end $$;

-- A profile is a settings row. Only its owner can read or maintain the full row.
drop policy if exists profiles_select_public on public.profiles;
create policy profiles_read_self on public.profiles for select to authenticated
  using(auth_user_id=(select auth.uid()));
revoke all on public.profiles,public.matches,public.match_requests from public,anon,authenticated;
grant select on public.profiles to authenticated;
grant insert (auth_user_id,nickname,age,preferred_mode,preferred_sport,preferred_regions,skill_level,
  phone_number,open_chat_link,default_contact_type,updated_at),
  update (auth_user_id,nickname,age,preferred_mode,preferred_sport,preferred_regions,skill_level,
  phone_number,open_chat_link,default_contact_type,updated_at) on public.profiles to authenticated;
create function footlink_private.profile_guard() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if auth.uid() is null or new.auth_user_id is distinct from auth.uid()
    or (footlink_private.beta_status()->>'enrolled')::boolean is not true then raise exception 'INVITE_REQUIRED'; end if;
  if new.age not between 19 and 99 or length(btrim(new.nickname)) not between 1 and 30
    or not footlink_private.public_text(new.nickname)
    or (new.phone_number is not null and new.phone_number !~ '^010[0-9]{8}$')
    or (new.open_chat_link is not null and (length(new.open_chat_link)>2048
      or new.open_chat_link !~ '^https://open[.]kakao[.]com/o/[A-Za-z0-9_-]+/?([?#][^[:space:]]*)?$'))
    then raise exception 'INVALID_PROFILE'; end if;
  return new;
end $$;
create trigger beta_profile_guard before insert or update on public.profiles
  for each row execute function footlink_private.profile_guard();

revoke all on public.notification_reads, public.request_activity_dismissals from public,anon,authenticated;
grant select,insert,update on public.notification_reads,public.request_activity_dismissals to authenticated;
drop policy if exists request_activity_dismissals_insert_own on public.request_activity_dismissals;
create policy dismissal_write on public.request_activity_dismissals for insert to authenticated
  with check (exists(select from public.match_requests r join public.profiles p on p.id=r.requester_profile_id
    where r.id=request_id and p.id=profile_id and p.auth_user_id=(select auth.uid()) and r.status in ('withdrawn','expired','rejected')));
create policy dismissal_update on public.request_activity_dismissals for update to authenticated
  using(exists(select from public.profiles p where p.id=profile_id and p.auth_user_id=(select auth.uid())))
  with check (exists(select from public.match_requests r join public.profiles p on p.id=r.requester_profile_id
    where r.id=request_id and p.id=profile_id and p.auth_user_id=(select auth.uid()) and r.status in ('withdrawn','expired','rejected')));

-- Narrow grants apply even when a row is otherwise visible. All state changes use RPCs.
grant select (id,creator_profile_id,mode,listing_type,title,region_slug,address,lat,lng,start_at,fee,
  total_slots,remaining_slots,min_group_size,max_group_size,skill_level,contact_type,note,status,
  sport_type,duration_minutes,futsal_format,position_targets,setting,settlement,cancel_policy,
  venue_rules,venue_confirmed,created_at,updated_at) on public.matches to anon, authenticated;
grant select (id,match_id,requester_profile_id,host_profile_id,requested_count,message,entry_channel,
  status,host_note,created_at,decided_at,updated_at,shared_at,cancellation_requested_at)
  on public.match_requests to authenticated;
drop policy if exists matches_select_public on public.matches;
drop policy if exists matches_insert_creator on public.matches;
drop policy if exists matches_update_creator on public.matches;
drop policy if exists match_requests_insert_requester on public.match_requests;
create function footlink_private.match_visible(p_id uuid) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
  select exists(select from public.matches m where m.id=p_id and (
    (m.status in ('open','matched') and m.start_at>now() and m.venue_confirmed
      and footlink_private.can_join(m.creator_profile_id)
      and not exists(select from footlink_private.holds h where h.match_id=m.id)
      and not exists(select from public.profiles v where v.auth_user_id=auth.uid()
        and footlink_private.blocked(m.creator_profile_id,v.id)))
    or exists(select from public.profiles v where v.auth_user_id=auth.uid()
      and (v.id=m.creator_profile_id or exists(select from public.match_requests r
        where r.match_id=m.id and r.requester_profile_id=v.id)))
  ));
$$;
create policy matches_visible on public.matches for select to anon,authenticated
  using (footlink_private.match_visible(id));

-- Host display names are public only on visible listings. Participant age bands and
-- levels are returned only to the relevant organizer. Never return auth identifiers.
create function footlink_private.beta_profiles(p_ids uuid[]) returns jsonb
language sql stable security definer set search_path=pg_catalog as $$
  with me as (select id from public.profiles where auth_user_id=auth.uid()),
  actors as (
    select p.*, exists(select from public.match_requests r join me on me.id=r.host_profile_id
      where r.requester_profile_id=p.id) as inbound
    from public.profiles p where p.id=any(p_ids[1:500])
  )
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'id',a.id,'nickname',case when footlink_private.public_text(a.nickname) then a.nickname else '참가자' end,
    'age',case when inbound then case when a.age=19 then 19 else (a.age/10)*10 end end,
    'skill_level',case when inbound then a.skill_level end))), '[]'::jsonb)
  from actors a where a.inbound or exists(select from public.matches m
    where m.creator_profile_id=a.id and footlink_private.match_visible(m.id));
$$;

-- Only the requesting player can read the channel explicitly released for that request.
-- A status check for page rendering never returns contact details or records an actual read.
create function footlink_private.contact_access(p_ids uuid[]) returns table(request_id uuid, link text)
language sql security invoker set search_path=pg_catalog as $$
  select r.id,r.accepted_contact_link
    from public.match_requests r join public.profiles p on p.id=r.requester_profile_id
    join public.matches m on m.id=r.match_id and m.creator_profile_id=r.host_profile_id
    where p.auth_user_id=auth.uid() and r.id=any(p_ids[1:100]) and m.start_at>clock_timestamp()
      and m.venue_confirmed and m.status in ('open','matched') and r.accepted_contact_link is not null
      and (r.status='confirmed' or (r.status='accepted'
        and coalesce(r.shared_at,r.decided_at,r.created_at)+interval '60 minutes'>clock_timestamp()))
      and footlink_private.can_join(p.id) and footlink_private.can_join(m.creator_profile_id)
      and not footlink_private.blocked(p.id,m.creator_profile_id)
      and not exists(select from footlink_private.holds h where h.match_id=m.id);
$$;
revoke all on function footlink_private.contact_access(uuid[]) from public,anon,authenticated;

create function footlink_private.beta_contact_status(p_ids uuid[]) returns jsonb
language sql security definer set search_path=pg_catalog as $$
  select coalesce(jsonb_object_agg(request_id,true),'{}'::jsonb)
    from footlink_private.contact_access(p_ids);
$$;
create function footlink_private.beta_contacts(p_ids uuid[]) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare result jsonb;
begin
  select coalesce(jsonb_object_agg(request_id,link),'{}'::jsonb) into result
    from footlink_private.contact_access(p_ids);
  if result <> '{}'::jsonb then
    insert into footlink_private.audit(actor,action,subject)
      select auth.uid(),'contact_read',k::uuid from jsonb_object_keys(result) k;
  end if;
  return result;
end $$;

-- Natural idempotency key: organizer, court, sport and kickoff. A cancelled
-- listing can be replaced; a retry of a live listing returns its original id.
create unique index matches_beta_once on public.matches
  (creator_profile_id, start_at, sport_type, lower(btrim(title)))
  where venue_confirmed and status in ('open','matched');
create function footlink_private.beta_publish(p_listing jsonb) returns uuid
language plpgsql security definer set search_path=pg_catalog as $$
declare m public.matches%rowtype; existing uuid; owner_id uuid;
begin
  select id into owner_id from public.profiles where auth_user_id=auth.uid();
  if not footlink_private.can_join(owner_id) then raise exception 'INVITE_REQUIRED'; end if;
  m:=jsonb_populate_record(null::public.matches,p_listing);
  if m.venue_confirmed is not true or m.setting is null or m.settlement is null
     or coalesce(length(trim(m.venue_rules)),0) not between 1 and 200
     or coalesce(length(trim(m.cancel_policy)),0) not between 1 and 200
     or length(btrim(m.title)) not between 1 and 120 or length(m.address)>255
     or m.address !~ '^(대한민국 *)?(경기(도)? *)?수원(시| |$)'
     or m.lat not between 37 and 37.55 or m.lng not between 126.7 and 127.39
     or 12742*asin(sqrt(sin(radians(m.lat-37.2636)/2)^2+
       cos(radians(m.lat))*cos(radians(37.2636))*sin(radians(m.lng-127.0286)/2)^2))>18
     or length(m.note)>500 or not footlink_private.public_text(concat_ws(' ',m.title,m.address,m.note,m.venue_rules,m.cancel_policy))
     or (m.fee=0 and m.settlement='advance') or m.total_slots not between 1 and 9 or m.duration_minutes is null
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
create function footlink_private.request_guard() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if tg_op='INSERT' then
    perform footlink_private.record_action('apply',new.id,15);
    if not footlink_private.public_text(new.message) then raise exception 'PRIVATE_TEXT'; end if;
  end if;
  if new.status in ('pending','accepted','confirmed') and
    (tg_op='INSERT' or old.status is distinct from new.status) and
    exists(select from footlink_private.holds where match_id=new.match_id)
    then raise exception 'MATCH_ON_HOLD'; end if;
  return new;
end $$;
create trigger beta_request_guard before insert or update on public.match_requests
  for each row execute function footlink_private.request_guard();

do $$
declare t text;
begin
  foreach t in array array['operators','members','control','blocks','invites','holds','audit'] loop
    execute format('alter table footlink_private.%I enable row level security',t);
  end loop;
end $$;
revoke all on all tables in schema footlink_private from public, anon, authenticated;
revoke execute on all functions in schema footlink_private from public,anon,authenticated;
grant execute on function footlink_private.match_visible(uuid) to anon, authenticated;
-- Close the old write surface while migrating. The next migration reopens the guarded operations.
revoke execute on function public.accept_match_request(uuid,text),public.confirm_match_request(uuid,text),
  public.cancel_match_request_confirmation(uuid,text),public.withdraw_match_request(uuid),
  public.reject_match_request(uuid,text),public.cancel_host_match(uuid),public.close_expired_matches()
  from public, anon, authenticated;

-- PostgREST entry points expose only the explicitly reviewed operations.

create or replace function public.beta_status() returns jsonb
language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.beta_status();
$$;
revoke all on function footlink_private.beta_status(), public.beta_status() from public, anon, authenticated;
grant execute on function footlink_private.beta_status(), public.beta_status() to authenticated;

create or replace function public.beta_enroll(p_code text,p_adult boolean,p_consent_version text) returns boolean
language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.beta_enroll(p_code, p_adult, p_consent_version);
$$;
revoke all on function footlink_private.beta_enroll(text, boolean, text), public.beta_enroll(text, boolean, text) from public, anon, authenticated;
grant execute on function footlink_private.beta_enroll(text, boolean, text), public.beta_enroll(text, boolean, text) to authenticated;

create or replace function public.beta_profiles(p_ids uuid[]) returns jsonb
language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.beta_profiles(p_ids);
$$;
revoke all on function footlink_private.beta_profiles(uuid[]), public.beta_profiles(uuid[]) from public, anon, authenticated;
grant execute on function footlink_private.beta_profiles(uuid[]), public.beta_profiles(uuid[]) to anon, authenticated;

create or replace function public.beta_contact_status(p_ids uuid[]) returns jsonb
language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.beta_contact_status(p_ids);
$$;
revoke all on function footlink_private.beta_contact_status(uuid[]), public.beta_contact_status(uuid[]) from public, anon, authenticated;
grant execute on function footlink_private.beta_contact_status(uuid[]), public.beta_contact_status(uuid[]) to authenticated;

create or replace function public.beta_contacts(p_ids uuid[]) returns jsonb
language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.beta_contacts(p_ids);
$$;
revoke all on function footlink_private.beta_contacts(uuid[]), public.beta_contacts(uuid[]) from public, anon, authenticated;
grant execute on function footlink_private.beta_contacts(uuid[]), public.beta_contacts(uuid[]) to authenticated;

create or replace function public.beta_publish(p_listing jsonb) returns uuid
language sql security invoker set search_path = pg_catalog as $$
  select footlink_private.beta_publish(p_listing);
$$;
revoke all on function footlink_private.beta_publish(jsonb), public.beta_publish(jsonb) from public, anon, authenticated;
grant execute on function footlink_private.beta_publish(jsonb), public.beta_publish(jsonb) to authenticated;

commit;
