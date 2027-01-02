-- A solo operator can compare the booking for their own game. This changes
-- neither enrollment gates nor conflict checks on cases, refunds or requests.
begin;

-- Existing verifications were independent. Expose only how the booking was
-- checked, never the reviewer's identity or the underlying reservation.
alter table public.matches add column venue_self_verified boolean not null default false,
  add constraint self_review_requires_verification check (not venue_self_verified or venue_verified);
grant select (venue_self_verified) on public.matches to anon,authenticated;

create function footlink_private.clear_own_venue_review() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $$
begin
  new.venue_verified:=false;
  new.venue_self_verified:=false;
  return new;
end $$;
revoke all on function footlink_private.clear_own_venue_review() from public,anon,authenticated,service_role;
create trigger clear_own_venue_review before update on public.matches
  for each row when (old.venue_self_verified and (
    not new.venue_verified or not new.venue_confirmed
    or new.terms_version is distinct from old.terms_version
    or new.creator_profile_id is distinct from old.creator_profile_id
    or new.start_at is distinct from old.start_at
    or new.duration_minutes is distinct from old.duration_minutes
    or new.title is distinct from old.title or new.address is distinct from old.address))
  execute function footlink_private.clear_own_venue_review();

-- Count accounts, not mailboxes. A second active operator restores the
-- independent-review rule even if the two accounts share an email address.
create function footlink_private.solo_venue_review_available() returns boolean
language sql stable security definer set search_path=pg_catalog as $$
  select footlink_private.is_operator() and footlink_private.group_session_ok()
    and not exists(select from footlink_private.active_beta_operators where user_id<>auth.uid())
    and (footlink_private.beta_status()->>'enrolled')::boolean is true
    and exists(select from public.profiles p where p.auth_user_id=auth.uid()
      and footlink_private.can_join(p.id));
$$;
create function public.solo_venue_review_available() returns boolean
language sql stable security invoker set search_path=pg_catalog as $$
  select footlink_private.solo_venue_review_available();
$$;
revoke all on function public.solo_venue_review_available(),footlink_private.solo_venue_review_available()
  from public,anon,authenticated,service_role;
grant execute on function public.solo_venue_review_available(),footlink_private.solo_venue_review_available()
  to authenticated;

-- Keep the public review RPC and its grants. Lock the match before the
-- existing invitation-release trigger can lock control and reservation rows.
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
      and m.status='open' and m.remaining_slots>0 and not m.on_hold))
    and ((not own_game and not p_verified) or (footlink_private.can_join(m.creator_profile_id)
      and not exists(select from footlink_private.holds h where h.match_id=m.id)));
  if not found then raise exception 'REVIEW_UNAVAILABLE'; end if;
  perform footlink_private.record_action(case
    when own_game and p_verified then 'verify_own_venue'
    when own_game then 'unverify_own_venue'
    when p_verified then 'verify_venue' else 'unverify_venue' end,p_match_id);
  return true;
end $$;
commit;
