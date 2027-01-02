-- Personal direct launch only. Never promote an operator, approve a check,
-- expand a live release or enable new recruitment as a migration side effect.
begin;
lock table footlink_private.control in access exclusive mode;
do $$
begin
  if exists(select from footlink_private.control where direct_release) then
    raise exception 'PAUSE_REQUIRED';
  end if;
end $$;

alter table footlink_private.control
  drop constraint control_stage_check,
  drop constraint control_seats_check,
  drop constraint direct_release_consistency,
  add constraint control_stage_check check(stage in (0,5,10,30,100)),
  add constraint control_seats_check check(seats between 1 and 100),
  add constraint direct_release_consistency check (
    (not direct_release and stage<>100 and (not recruiting or seats<=30)
      and direct_at is null and previous_stage is null and previous_seats is null)
    or (direct_release and direct_at is not null and previous_stage is not null and previous_seats is not null
      and previous_stage in (0,5,10,30) and previous_seats between 1 and 100
      and not pilot and recruiting and stage=100 and seats=100)
  );
alter table footlink_private.group_links
  drop constraint group_links_capacity_check,
  add constraint group_links_capacity_check check (capacity between 1 and 100);

-- Explicit direct-launch gate, separate from the unchanged two-operator
-- 5/10/30 stages. Recheck on opening, issuing, preview and redemption.
create or replace function footlink_private.direct_gate_error() returns text
language sql stable security invoker set search_path=pg_catalog as $$
  select case
    when (select count(*) from footlink_private.checklist where current_review
          and (code ~ '^P(0[1-9]|1[0-5])$' or code in ('M01','S01','S02')))<>18
      or exists(select from footlink_private.cases where status<>'resolved'
          and kind in ('money','privacy','safety','harassment','fraud')) then 'GATE_INCOMPLETE'
    when footlink_private.staff_count()<1 then 'OPERATOR_REQUIRED'
  end;
$$;

create or replace function footlink_private.gate_error(cap integer) returns text
language sql stable security invoker set search_path=pg_catalog as $$
  select case when not c.direct_release then footlink_private.staged_gate_error(cap)
    when cap=100 and c.stage=100 and c.seats=100 and c.recruiting and not c.pilot then footlink_private.direct_gate_error()
    else 'PAUSE_REQUIRED' end from footlink_private.control c;
$$;

-- A manual pause, withdrawn check or serious report revokes the direct
-- approval. Keep the previous staged record (including stage_at) intact.
create or replace function footlink_private.end_direct_release() returns trigger
language plpgsql security invoker set search_path=pg_catalog as $$
begin
  if new.recruiting then raise exception 'PAUSE_REQUIRED'; end if;
  new.stage:=old.previous_stage;
  -- Do not show fewer seats than existing members if the launch filled more
  -- places than the preceding stage. This never promotes the staged record.
  new.seats:=case when footlink_private.active_members()>old.previous_seats then 100 else old.previous_seats end;
  new.direct_release:=false;
  new.direct_at:=null;
  new.previous_stage:=null;
  new.previous_seats:=null;
  return new;
end $$;

create or replace function footlink_private.direct_open(p_evidence text) returns boolean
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
  if footlink_private.active_members()>=100 then raise exception 'CAPACITY'; end if;
  update footlink_private.control set direct_release=true,direct_at=clock_timestamp(),
    previous_stage=cfg.stage,previous_seats=cfg.seats,recruiting=true,stage=100,seats=100;
  insert into footlink_private.stage_history(actor,decision,seats,pilot,evidence)
    values(auth.uid(),'direct_open',100,false,proof);
  perform footlink_private.record_action('direct_open',null);
  return true;
end $$;

create or replace function footlink_private.group_invite_control(
  p_action text,p_limit integer,p_days integer,p_match uuid,p_id uuid
) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare cfg footlink_private.control%rowtype; reason text; secret text; link uuid; deadline timestamptz; result jsonb;
begin
  if not footlink_private.is_operator() or not footlink_private.group_session_ok() then
    raise exception 'OPERATOR_REQUIRED';
  end if;
  if p_action='create' then
    if coalesce(p_limit,0) not between 1 and 100 or coalesce(p_days,0) not between 1 and 7 or p_id is not null
      then raise exception 'INVALID_ACTION'; end if;
    -- Same lock order as reports and individual enrollment.
    if p_match is not null then perform from public.matches where id=p_match for share; end if;
    select * into cfg from footlink_private.control for update;
    if not cfg.recruiting or cfg.stage<>cfg.seats then raise exception 'GATE_INCOMPLETE'; end if;
    reason:=footlink_private.gate_error(cfg.seats);
    if reason is not null then raise exception '%',reason; end if;
    if (cfg.pilot and (p_match is null or footlink_private.active_members()=0))
      or (p_match is not null and not exists(select from footlink_private.pilot_games where id=p_match))
      then raise exception 'PILOT_MATCH_REQUIRED'; end if;
    if footlink_private.active_members()+footlink_private.reserved_invites()+p_limit>cfg.seats
      then raise exception 'CAPACITY'; end if;
    secret:=encode(uuid_send(gen_random_uuid())||uuid_send(gen_random_uuid()),'hex');
    deadline:=clock_timestamp()+p_days*interval '24 hours';
    insert into footlink_private.group_links(token_hash,expires_at,match_id,capacity)
      values(sha256(convert_to(secret,'UTF8')),deadline,p_match,p_limit) returning id into link;
    insert into footlink_private.invites(token_hash,issued_by,pilot_match,expires_at,group_id)
      select uuid_send(gen_random_uuid()),auth.uid(),p_match,deadline,link from generate_series(1,p_limit);
    -- The hourly limit on link issuance is separate from its seat count.
    perform footlink_private.record_action('group_create',link,30);
  elsif p_action='revoke' then
    perform from footlink_private.control for update;
    update footlink_private.group_links set revoked_at=coalesce(revoked_at,clock_timestamp()) where id=p_id;
    if not found then raise exception 'INVALID_ACTION'; end if;
    update footlink_private.invites set expires_at=clock_timestamp()
      where group_id=p_id and consumed_by is null and expires_at>clock_timestamp();
    perform footlink_private.record_action('group_revoke',p_id);
  elsif p_action is distinct from 'list' then raise exception 'INVALID_ACTION'; end if;

  -- Include every live link (at most 100). No token, digest or user identifiers in the history.
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',g.id,'matchId',g.match_id,'createdAt',g.created_at,'expiresAt',g.expires_at,
    'revoked',g.revoked_at is not null,'capacity',g.capacity,'joined',g.joined,
    'remaining',(select count(*) from footlink_private.invites i where i.group_id=g.id
      and i.consumed_by is null and i.expires_at>clock_timestamp() and g.revoked_at is null)
  ) order by g.fresh desc,g.live desc,g.created_at desc,g.id),'[]'::jsonb) into result
  from (select *,id=link as fresh,revoked_at is null and expires_at>statement_timestamp() and joined<capacity as live
    from footlink_private.group_links order by fresh desc,live desc,created_at desc,id limit 100) g;
  return jsonb_build_object('links',result)
    || case when secret is not null then jsonb_build_object('token',secret) else '{}'::jsonb end;
end $$;

-- CREATE OR REPLACE preserves owner and existing ACLs. No new client grants.
commit;
