begin;

-- A host attests to the booking when posting. Only an independent operator
-- may indicate that they compared it with the reservation. No receipt is stored.
alter table public.matches add column venue_verified boolean not null default false;
grant select (venue_verified) on public.matches to authenticated, anon;

-- One set of invariants for new and edited listings. Identifiers, status, policy
-- flags, verification and host always come from server-side state.
create function footlink_private.validate_listing(m public.matches) returns void
language plpgsql set search_path=pg_catalog as $$
begin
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
end $$;
revoke all on function footlink_private.validate_listing(public.matches) from public,anon,authenticated,service_role;

create or replace function footlink_private.beta_publish(p_listing jsonb) returns uuid
language plpgsql security definer set search_path=pg_catalog as $$
declare m public.matches%rowtype; existing uuid; owner_id uuid;
begin
  select id into owner_id from public.profiles where auth_user_id=auth.uid();
  if not footlink_private.can_join(owner_id) then raise exception 'INVITE_REQUIRED'; end if;
  m:=jsonb_populate_record(null::public.matches,p_listing);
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
    cancel_policy,venue_rules,venue_confirmed)
  values(m.id,owner_id,'solo','mercenary',btrim(m.title),'suwon',m.address,m.lat,m.lng,
    m.start_at,m.fee,m.total_slots,m.total_slots,1,1,m.skill_level,m.contact_type,
    m.contact_link,m.note,'open',m.sport_type,m.duration_minutes,m.futsal_format,m.position_targets,
    m.setting,m.settlement,m.cancel_policy,m.venue_rules,true);
  return m.id;
end $$;

create function footlink_private.edit_listing(p_match_id uuid, p_version integer, p_listing jsonb) returns uuid
language plpgsql security definer set search_path=pg_catalog as $$
declare m public.matches%rowtype; prior public.matches%rowtype; owner_id uuid;
begin
  select id into owner_id from public.profiles where auth_user_id=auth.uid();
  if not footlink_private.can_join(owner_id) then raise exception 'INVITE_REQUIRED'; end if;
  m:=jsonb_populate_record(null::public.matches,p_listing);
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
    or prior.remaining_slots<>prior.total_slots
    or exists(select from footlink_private.holds where match_id=p_match_id)
    or exists(select from public.match_requests where match_id=p_match_id)
  then raise exception 'LISTING_LOCKED'; end if;
  if exists(select from public.matches where creator_profile_id=owner_id and id<>p_match_id
    and start_at=m.start_at and sport_type=m.sport_type and lower(btrim(title))=lower(btrim(m.title))
    and venue_confirmed and status in ('open','matched'))
  then raise exception 'LISTING_DUPLICATE'; end if;
  perform footlink_private.record_action('edit_listing',p_match_id,12);
  update public.matches set
    title=btrim(m.title),address=m.address,lat=m.lat,lng=m.lng,start_at=m.start_at,
    fee=m.fee,total_slots=m.total_slots,remaining_slots=m.total_slots,skill_level=m.skill_level,
    contact_type=m.contact_type,contact_link=m.contact_link,note=m.note,
    sport_type=m.sport_type,duration_minutes=m.duration_minutes,futsal_format=m.futsal_format,
    position_targets=m.position_targets,setting=m.setting,cancel_policy=m.cancel_policy,
    venue_rules=m.venue_rules,venue_verified=false,terms_version=prior.terms_version+1
  where id=p_match_id;
  return p_match_id;
end $$;

create function public.edit_listing(p_match_id uuid,p_version integer,p_listing jsonb) returns uuid
language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.edit_listing(p_match_id,p_version,p_listing);
$$;
revoke all on function footlink_private.edit_listing(uuid,integer,jsonb), public.edit_listing(uuid,integer,jsonb) from public,anon,authenticated,service_role;
grant execute on function footlink_private.edit_listing(uuid,integer,jsonb), public.edit_listing(uuid,integer,jsonb) to authenticated;

create function footlink_private.review_venue(p_match_id uuid,p_version integer,p_verified boolean) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if not footlink_private.is_operator() then raise exception 'OPERATOR_REQUIRED'; end if;
  update public.matches m set venue_verified=p_verified
  where m.id=p_match_id and m.terms_version=p_version and m.venue_confirmed
    and m.status in ('open','matched') and m.start_at>clock_timestamp()
    and m.venue_verified<>p_verified
    and not exists(select from public.profiles where id=m.creator_profile_id and auth_user_id=auth.uid())
    and (not p_verified or (footlink_private.can_join(m.creator_profile_id)
      and not exists(select from footlink_private.holds h where h.match_id=m.id)));
  if not found then raise exception 'REVIEW_UNAVAILABLE'; end if;
  perform footlink_private.record_action(case when p_verified then 'verify_venue' else 'unverify_venue' end,p_match_id);
  return true;
end $$;

create function public.review_venue(p_match_id uuid,p_version integer,p_verified boolean) returns boolean
language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.review_venue(p_match_id,p_version,p_verified);
$$;
revoke all on function footlink_private.review_venue(uuid,integer,boolean), public.review_venue(uuid,integer,boolean) from public,anon,authenticated,service_role;
grant execute on function footlink_private.review_venue(uuid,integer,boolean), public.review_venue(uuid,integer,boolean) to authenticated;

commit;
