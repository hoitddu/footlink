-- Optional, explicitly authorised direct release. Migrating never starts recruitment,
-- advances a staged trial or certifies an external test.
begin;
alter table footlink_private.control
  add column direct_release boolean not null default false,
  add column direct_at timestamptz,
  add column previous_stage integer,
  add column previous_seats integer,
  add constraint direct_release_consistency check (
    (not direct_release and direct_at is null and previous_stage is null and previous_seats is null)
    or (direct_release and direct_at is not null and previous_stage is not null and previous_seats is not null
      and previous_stage in (0,5,10,30) and previous_seats between 1 and 30
      and not pilot and recruiting and stage=30 and seats=30)
  );

-- The staged 5-person check already includes all P01..15, M01, two current
-- operators and no unresolved critical cases. Add both supply procedures, but
-- do not demand earlier customer cohorts or a minimum number of live matches.
alter function footlink_private.gate_error(integer) rename to staged_gate_error;
create function footlink_private.direct_gate_error() returns text
language sql stable security invoker set search_path=pg_catalog as $$
  select coalesce(footlink_private.staged_gate_error(5), case
    when (select count(*) from footlink_private.checklist where current_review and code in ('S01','S02'))<>2
      then 'GATE_INCOMPLETE' end);
$$;

-- Every individual code issue, group link, preflight and new enrolment calls
-- this gate. A paused release always goes back to the ordinary staged rules.
create function footlink_private.gate_error(cap integer) returns text
language sql stable security invoker set search_path=pg_catalog as $$
  select case when not c.direct_release then footlink_private.staged_gate_error(cap)
    when cap=30 and c.recruiting and not c.pilot then footlink_private.direct_gate_error()
    else 'PAUSE_REQUIRED' end from footlink_private.control c;
$$;
revoke all on function footlink_private.staged_gate_error(integer),
  footlink_private.direct_gate_error(),footlink_private.gate_error(integer)
  from public,anon,authenticated,service_role;

-- A manual pause, withdrawn check or serious report revokes the direct
-- approval. Keep the previous staged record (including stage_at) intact.
create function footlink_private.end_direct_release() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $$
begin
  if new.recruiting then raise exception 'PAUSE_REQUIRED'; end if;
  new.stage:=old.previous_stage;
  -- Do not show fewer seats than existing members if the launch filled more
  -- places than the preceding stage. This never promotes the staged record.
  new.seats:=case when footlink_private.active_members()>old.previous_seats then 30 else old.previous_seats end;
  new.direct_release:=false;
  new.direct_at:=null;
  new.previous_stage:=null;
  new.previous_seats:=null;
  return new;
end $$;
revoke all on function footlink_private.end_direct_release() from public,anon,authenticated,service_role;
create trigger end_direct_release_before_pause before update of recruiting on footlink_private.control
  for each row when (old.direct_release) execute function footlink_private.end_direct_release();

create function footlink_private.direct_open(p_evidence text) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare cfg footlink_private.control%rowtype; reason text; proof text:=btrim(p_evidence);
begin
  if auth.uid() is null or not footlink_private.is_operator() or not footlink_private.group_session_ok()
    then raise exception 'OPERATOR_REQUIRED'; end if;
  if coalesce(length(proof),0) not between 2 and 200 or not footlink_private.public_text(proof)
    or proof !~ '[^[:space:]]' then raise exception 'BAD_EVIDENCE'; end if;
  select * into strict cfg from footlink_private.control for update;
  if cfg.recruiting or footlink_private.reserved_invites()>0 then raise exception 'PAUSE_REQUIRED'; end if;
  if cfg.pilot then raise exception 'LISTED_REQUIRED'; end if;
  reason:=footlink_private.direct_gate_error();
  if reason is not null then raise exception '%',reason; end if;
  if footlink_private.active_members()>=30 then raise exception 'CAPACITY'; end if;
  update footlink_private.control set direct_release=true,direct_at=clock_timestamp(),
    previous_stage=cfg.stage,previous_seats=cfg.seats,recruiting=true,stage=30,seats=30;
  insert into footlink_private.stage_history(actor,decision,seats,pilot,evidence)
    values(auth.uid(),'direct_open',30,false,proof);
  perform footlink_private.record_action('direct_open',null);
  return true;
end $$;
create function public.direct_open(p_evidence text) returns boolean
language sql security invoker set search_path=pg_catalog as $$
  select footlink_private.direct_open(p_evidence);
$$;
revoke all on function footlink_private.direct_open(text),public.direct_open(text)
  from public,anon,authenticated,service_role;
grant execute on function footlink_private.direct_open(text),public.direct_open(text) to authenticated;
commit;
