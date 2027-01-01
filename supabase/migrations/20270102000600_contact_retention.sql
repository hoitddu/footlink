-- Installation is DDL only. No scheduler, data change, secret or persistent batch.
begin;

-- Counts and row versions only. Do not project contact values, even to a preview.
create view footlink_private.contact_inventory with (security_invoker=true) as
select m.id as game, m.ctid as game_version, t.ended_at, m.contact_link is not null as original,
  r.copies, r.versions,
  m.status in ('closed','cancelled') and not m.on_hold and not r.unsettled
    and not exists(select from footlink_private.holds h where h.match_id=m.id)
    and not exists(select from footlink_private.cases c where c.match_id=m.id and c.status<>'resolved')
    as settled
from public.matches m
cross join lateral (select m.start_at+make_interval(mins=>m.duration_minutes) as ended_at) t
cross join lateral (
  select count(*) filter(where q.accepted_contact_link is not null)::int as copies,
    jsonb_agg(jsonb_build_array(q.id,q.ctid::text,a.version) order by q.id) as versions,
    coalesce(bool_or(q.status in ('pending','accepted')
      or (q.status='confirmed' and (q.cancellation_requested_at is not null or a.outcome is null))
      or (q.cancellation_requested_at is not null and a.request_id is null)
      or a.disputed or a.refunded is false
      or (m.settlement='advance' and m.fee>0 and (a.request_id is not null or q.status in ('expired','withdrawn'))
        and a.outcome is distinct from 'attended' and a.refunded is null and not coalesce(a.refund_not_required,false))
      or exists(select from footlink_private.cases c where c.attendance_request=q.id and c.status<>'resolved')
    ),false) as unsettled
  from public.match_requests q left join footlink_private.attendance a on a.request_id=q.id
  where q.match_id=m.id
) r
where t.ended_at<statement_timestamp() and (m.contact_link is not null or r.copies>0);
revoke all on footlink_private.contact_inventory from public,anon,authenticated,service_role;

-- Read-only operator dashboard. 90 days is a safety floor, not a retention policy.
create function public.beta_contact_retention() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  if footlink_private.is_operator() is not true then raise exception 'OPERATOR_REQUIRED'; end if;
  return (select jsonb_build_object(
    'minimum_days',90,'past_matches',count(*),'past_copies',coalesce(sum(copies),0),
    'excluded_matches',count(*) filter(where not eligible),
    'eligible_matches',count(*) filter(where eligible),
    'eligible_copies',coalesce(sum(copies) filter(where eligible),0))
    from (select copies,settled and ended_at<statement_timestamp()-interval '2160 hours' as eligible
      from footlink_private.contact_inventory) inventory);
end $$;
revoke all on function public.beta_contact_retention() from public,anon,authenticated,service_role;
grant execute on function public.beta_contact_retention() to authenticated;

-- Both maintenance functions run with the direct DB owner's own privileges.
-- A preview exists only in this session and transaction. No contact is copied.
create function footlink_private.preview_contact_retention(p_days int,p_limit int,p_exclude uuid[])
returns jsonb language plpgsql security invoker set search_path=pg_catalog as $$
begin
  if current_user<>session_user or auth.uid() is not null
    or current_setting('transaction_isolation')<>'read committed' then raise exception 'DIRECT_DB_SESSION_REQUIRED'; end if;
  if p_days is null or p_days not between 90 and 36500 or p_limit is null or p_limit not between 1 and 50
    or p_exclude is null or cardinality(p_exclude)>500 or array_position(p_exclude,null) is not null
    then raise exception 'INVALID_RETENTION_SCOPE'; end if;
  create temporary table footlink_contact_batch on commit drop as
    select game,game_version,versions,original,copies,p_days as days,statement_timestamp() as previewed
    from footlink_private.contact_inventory
    where settled and ended_at<statement_timestamp()-p_days*interval '24 hours'
      and not (game=any(p_exclude))
    order by ended_at,game limit p_limit;
  return (select jsonb_build_object('days',p_days,'matches',count(*),
    'originals',count(*) filter(where original),'copies',coalesce(sum(copies),0))
    from pg_temp.footlink_contact_batch);
end $$;

create function footlink_private.apply_contact_retention(
  p_days int,p_matches int,p_originals int,p_copies int,p_approval text)
returns jsonb language plpgsql security invoker set search_path=pg_catalog as $$
declare erased_originals int; erased_copies int;
begin
  if current_user<>session_user or auth.uid() is not null
    or current_setting('transaction_isolation')<>'read committed' then raise exception 'DIRECT_DB_SESSION_REQUIRED'; end if;
  if p_approval is distinct from 'APPROVE CONTACT REDACTION'
    or to_regclass('pg_temp.footlink_contact_batch') is null then raise exception 'PREVIEW_AND_APPROVAL_REQUIRED'; end if;
  if p_matches is null or p_matches not between 1 and 50 or p_days is null or p_days not between 90 and 36500
    or not exists(select from pg_temp.footlink_contact_batch
      having count(*)=p_matches and count(*) filter(where original)=p_originals and sum(copies)=p_copies
        and bool_and(days=p_days and previewed>clock_timestamp()-interval '5 minutes'))
    then raise exception 'REVIEW_RETENTION_BATCH'; end if;

  -- Match/request locks also conflict with FK checks for new dependent rows.
  -- Lock existing review and payment rows before taking a fresh snapshot.
  perform from public.matches m join pg_temp.footlink_contact_batch b on b.game=m.id
    order by m.id for update of m nowait;
  perform from public.match_requests q join pg_temp.footlink_contact_batch b on b.game=q.match_id
    order by q.id for update of q nowait;
  perform from footlink_private.attendance a join public.match_requests q on q.id=a.request_id
    join pg_temp.footlink_contact_batch b on b.game=q.match_id order by a.request_id for update of a nowait;
  perform from footlink_private.cases c where exists(
    select from pg_temp.footlink_contact_batch b where b.game=c.match_id or exists(
      select from public.match_requests q where q.id=c.attendance_request and q.match_id=b.game))
    order by c.id for update of c nowait;
  if (select count(*) from pg_temp.footlink_contact_batch b
      join footlink_private.contact_inventory v on v.game=b.game
      where v.settled and v.ended_at<statement_timestamp()-p_days*interval '24 hours'
        and v.game_version=b.game_version and v.versions is not distinct from b.versions
        and v.original=b.original and v.copies=b.copies)<>p_matches
    then raise exception 'RETENTION_BATCH_CHANGED'; end if;

  update public.match_requests q set accepted_contact_link=null
    from pg_temp.footlink_contact_batch b where q.match_id=b.game and q.accepted_contact_link is not null;
  get diagnostics erased_copies=row_count;
  update public.matches m set contact_link=null
    from pg_temp.footlink_contact_batch b where m.id=b.game and m.contact_link is not null;
  get diagnostics erased_originals=row_count;
  if erased_copies<>p_copies or erased_originals<>p_originals then raise exception 'RETENTION_BATCH_CHANGED'; end if;
  drop table pg_temp.footlink_contact_batch;
  return jsonb_build_object('matches',p_matches,'originals',erased_originals,'copies',erased_copies);
end $$;
revoke all on function footlink_private.preview_contact_retention(int,int,uuid[]),
  footlink_private.apply_contact_retention(int,int,int,int,text) from public,anon,authenticated,service_role;
commit;
