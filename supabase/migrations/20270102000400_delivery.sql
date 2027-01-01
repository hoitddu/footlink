-- Transactional state changes and a private, opt-in delivery queue.
-- No HTTP, e-mail addresses, tokens, free text or client-supplied recipients in the queue.
begin;
create table footlink_private.alert_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null, changed_at timestamptz not null default now()
);
create table footlink_private.alerts (
  id uuid primary key default gen_random_uuid(), recipient uuid not null,
  match_id uuid references public.matches on delete cascade,
  request_id uuid references public.match_requests on delete cascade,
  kind text not null check(kind in ('apply','receipt','confirmed','accepted','rejected','expired','cancel_request',
    'cancel_received','cancel_approved','withdrawn','cancelled','hold','resume','incident')),
  created_at timestamptz not null default clock_timestamp(),
  state text not null default 'manual' check(state in ('queued','leased','sent','manual','failed','obsolete')),
  attempts smallint not null default 0, due timestamptz not null default now(), lease uuid, sent_at timestamptz,
  acknowledged_at timestamptz, verified_by uuid
);
create index alerts_user on footlink_private.alerts(recipient,created_at desc);
create index alerts_queue on footlink_private.alerts(due) where state in ('queued','leased');
create index alerts_match on footlink_private.alerts(match_id);
-- Count attempts, not successes. Counters survive account removal and retries.
create table footlink_private.mail_budget (at timestamptz not null default clock_timestamp());
create index mail_clock on footlink_private.mail_budget(at);
alter table footlink_private.alert_preferences enable row level security;
alter table footlink_private.alerts enable row level security;
alter table footlink_private.mail_budget enable row level security;
revoke all on footlink_private.alert_preferences,footlink_private.alerts,footlink_private.mail_budget from public,anon,authenticated,service_role;

create function footlink_private.enqueue_alert(u uuid, g uuid, r uuid, k text)
returns void language plpgsql security definer set search_path=pg_catalog as $$
begin
  if u is null then return; end if;
  insert into footlink_private.alerts(recipient,match_id,request_id,kind,state)
    values(u,g,r,k,case when exists(select from footlink_private.alert_preferences where user_id=u and enabled)
      then 'queued' else 'manual' end);
end $$;

create function footlink_private.alert_request() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare h uuid; p uuid;
begin
  select auth_user_id into h from public.profiles where id=new.host_profile_id;
  select auth_user_id into p from public.profiles where id=new.requester_profile_id;
  if tg_op='INSERT' then
    if new.status='pending' then
      perform footlink_private.enqueue_alert(h,new.match_id,new.id,'apply');
      perform footlink_private.enqueue_alert(p,new.match_id,new.id,'receipt');
    end if;
  elsif new.status is distinct from old.status then
    update footlink_private.alerts set state='obsolete', lease=null
      where request_id=new.id and acknowledged_at is null and kind not in ('cancelled','hold','resume');
    if new.status='withdrawn' then
      perform footlink_private.enqueue_alert(h,new.match_id,new.id,'withdrawn');
      if old.status='confirmed' then perform footlink_private.enqueue_alert(p,new.match_id,new.id,'cancel_approved'); end if;
    elsif new.status in ('confirmed','accepted','rejected','expired')
      and not exists(select from public.matches where id=new.match_id and status='cancelled') then
      perform footlink_private.enqueue_alert(p,new.match_id,new.id,new.status::text);
    end if;
  elsif old.cancellation_requested_at is null and new.cancellation_requested_at is not null then
    perform footlink_private.enqueue_alert(h,new.match_id,new.id,'cancel_request');
    perform footlink_private.enqueue_alert(p,new.match_id,new.id,'cancel_received');
  end if;
  return new;
end $$;
create trigger notify_request after insert or update of status,cancellation_requested_at on public.match_requests
  for each row execute function footlink_private.alert_request();

create function footlink_private.alert_match() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare g uuid; k text; u uuid;
begin
  if tg_table_name='matches' then
    g:=new.id; k:='cancelled';
  elsif tg_op='DELETE' then
    g:=old.match_id; k:='resume';
    if not exists(select from public.matches where id=g and status in ('open','matched') and start_at>now()) then return null; end if;
  else
    g:=new.match_id; k:='hold';
  end if;
  update footlink_private.alerts set state='obsolete',lease=null
    where match_id=g and acknowledged_at is null and kind<>'incident' and (k='cancelled' or kind in ('hold','resume','confirmed','accepted','apply','receipt'));
  for u in
    select p.auth_user_id from public.match_requests r join public.profiles p on p.id=r.requester_profile_id
      where r.match_id=g and r.status in ('pending','accepted','confirmed')
    union select p.auth_user_id from public.matches m join public.profiles p on p.id=m.creator_profile_id where m.id=g
  loop perform footlink_private.enqueue_alert(u,g,null,k); end loop;
  return null;
end $$;
create trigger notify_hold after insert or delete on footlink_private.holds
  for each row execute function footlink_private.alert_match();
create trigger notify_cancelled after update of status on public.matches
  for each row when (old.status is distinct from new.status and new.status='cancelled')
  execute function footlink_private.alert_match();

create function footlink_private.alert_incident() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare u uuid;
begin
  for u in select user_id from footlink_private.operators loop
    perform footlink_private.enqueue_alert(u,new.match_id,null,'incident');
  end loop;
  return null;
end $$;
create trigger notify_incident after insert on footlink_private.cases
  for each row when (new.kind in ('money','privacy','safety','harassment','fraud'))
  execute function footlink_private.alert_incident();
revoke all on function footlink_private.enqueue_alert(uuid,uuid,uuid,text), footlink_private.alert_request(),
  footlink_private.alert_match(),footlink_private.alert_incident() from public,anon,authenticated,service_role;

create function public.beta_alert_preference(p_enabled boolean default null) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare u uuid:=auth.uid();
begin
  if u is null then raise exception 'AUTH_REQUIRED'; end if;
  if p_enabled is not null then
    if p_enabled and (not exists(select from auth.users where id=u and email_confirmed_at is not null and email is not null and not is_anonymous)
      or not (footlink_private.is_operator() or exists(select from footlink_private.members where user_id=u and not suspended)))
      then raise exception 'VERIFIED_MEMBER_REQUIRED'; end if;
    perform footlink_private.record_action(case when p_enabled then 'alert_opt_in_v1' else 'alert_opt_out' end,null);
    insert into footlink_private.alert_preferences(user_id,enabled) values(u,p_enabled)
      on conflict(user_id) do update set enabled=excluded.enabled,changed_at=now();
    if not p_enabled then
      update footlink_private.alerts set state='manual',lease=null where recipient=u and state in ('queued','leased');
    end if;
  end if;
  return coalesce((select enabled from footlink_private.alert_preferences where user_id=u),false);
end $$;

-- List outstanding items. Transport acceptance is distinct from acknowledgement.
create function public.beta_alerts(p_scope text default 'self') returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
begin
  if auth.uid() is null or p_scope is null or p_scope not in ('self','operator','host')
    or (p_scope='operator' and not footlink_private.is_operator()) then raise exception 'FORBIDDEN'; end if;
  return coalesce((select jsonb_agg(x) from (
    select a.id,a.created_at,a.kind,a.state,a.sent_at,m.start_at,
      case when p_scope<>'self' then p.nickname end as recipient,
      case when p_scope='operator' and a.kind='cancel_request'
        then a.created_at<=now()-interval '30 minutes' or m.start_at<=now()+interval '2 hours' else false end as escalate
    from footlink_private.alerts a left join public.matches m on m.id=a.match_id
      left join public.profiles p on p.auth_user_id=a.recipient
    where a.acknowledged_at is null and a.state<>'obsolete' and
      (p_scope='operator' or (p_scope='self' and a.recipient=auth.uid()) or
       (p_scope='host' and a.kind='confirmed' and exists(
          select from public.profiles h where h.id=m.creator_profile_id and h.auth_user_id=auth.uid()
            and footlink_private.can_join(h.id) and not footlink_private.blocked(h.id,p.id))
          and m.start_at>now() and not exists(select from footlink_private.holds where match_id=m.id)))
    order by a.kind in ('incident','hold','cancelled') desc,a.created_at desc limit 100
  ) x),'[]'::jsonb);
end $$;
create function public.beta_ack_alert(p_id uuid) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
begin
  update footlink_private.alerts set acknowledged_at=now(), verified_by=auth.uid(), lease=null,
    state=case when state in ('leased','queued') then 'manual' else state end
    where id=p_id and state<>'obsolete' and acknowledged_at is null and (recipient=auth.uid() or footlink_private.is_operator());
  if not found then return false; end if;
  perform footlink_private.record_action('alert_received',p_id);
  return true;
end $$;
revoke all on function public.beta_alert_preference(boolean),public.beta_alerts(text),public.beta_ack_alert(uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.beta_alert_preference(boolean),public.beta_alerts(text),public.beta_ack_alert(uuid) to authenticated;

-- Dedicated worker only. Serialize budgets across runners and keep provider retries inside one idempotency window.
create function public.worker_lease_alert(p_day int,p_month int) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare a footlink_private.alerts; addr text; ticket uuid:=gen_random_uuid();
begin
  if p_day is null or p_month is null or p_day not between 1 and 50 or p_month not between 1 and 1000 then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('footlink-outbound',0));
  delete from footlink_private.mail_budget where at<now()-interval '32 days';
  update footlink_private.alerts set state='manual',lease=null where state in ('queued','leased')
    and due<=now() and (created_at<now()-interval '1 hour' or attempts>=3);
  if (select count(*) from footlink_private.mail_budget where at>now()-interval '24 hours')>=p_day
    or (select count(*) from footlink_private.mail_budget where at>now()-interval '31 days')>=p_month then return null; end if;
  select * into a from footlink_private.alerts where state in ('queued','leased') and due<=now()
    and acknowledged_at is null order by kind in ('incident','hold','cancelled') desc,created_at limit 1 for update skip locked;
  if not found then return null; end if;
  select u.email into addr from auth.users u join footlink_private.alert_preferences f on f.user_id=u.id
    where u.id=a.recipient and f.enabled and f.changed_at<=a.created_at and u.email_confirmed_at is not null
      and not u.is_anonymous and u.email_confirmed_at<=a.created_at and
      (exists(select from footlink_private.members where user_id=u.id and not suspended)
       or (a.kind='incident' and exists(select from footlink_private.operators where user_id=u.id)))
      and not exists(select from footlink_private.members where user_id=u.id and suspended);
  if addr is null or (a.kind not in ('incident','cancelled','hold','cancel_approved')
     and exists(select from public.matches where id=a.match_id and start_at<=now())) then
    update footlink_private.alerts set state='manual',lease=null where id=a.id;
    return jsonb_build_object('skipped',true);
  end if;
  insert into footlink_private.mail_budget default values;
  update footlink_private.alerts set state='leased',lease=ticket,due=now()+interval '60 seconds',attempts=attempts+1 where id=a.id;
  return jsonb_build_object('id',a.id,'lease',ticket,'email',addr,'kind',a.kind,
    'can_retry',a.attempts+1<3);
end $$;
create function public.worker_finish_alert(p_id uuid,p_lease uuid,p_result text) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
begin
  if p_result is null or p_result not in ('sent','retry','failed') then return false; end if;
  update footlink_private.alerts set lease=null,
    state=case when p_result='sent' then 'sent' when p_result='retry' and attempts<3 then 'queued' else 'failed' end,
    sent_at=case when p_result='sent' then now() end,due=now()+interval '15 seconds'
    where id=p_id and lease=p_lease and state='leased';
  return found;
end $$;
revoke all on function public.worker_lease_alert(int,int),public.worker_finish_alert(uuid,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function public.worker_lease_alert(int,int),public.worker_finish_alert(uuid,uuid,text) to service_role;
commit;
