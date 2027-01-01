begin;

-- Match beta_enroll: outstanding codes limit issuance, not redemption.
create function footlink_private.beta_invites_open() returns boolean
language sql stable security definer set search_path = pg_catalog as $$
  select exists (
    select 1 from footlink_private.control c
    where c.singleton and c.recruiting
      and (select count(*) from footlink_private.members) < c.seats
  );
$$;

create function public.beta_invites_open() returns boolean
language sql stable security invoker set search_path = pg_catalog as $$
  select footlink_private.beta_invites_open();
$$;

revoke all on function footlink_private.beta_invites_open(), public.beta_invites_open()
  from public, anon, authenticated, service_role;
grant execute on function footlink_private.beta_invites_open(), public.beta_invites_open()
  to anon, authenticated;

commit;
