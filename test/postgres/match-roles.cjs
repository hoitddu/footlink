// Loopback-only disposable beta_lab. The fixture refuses other clusters.
/* eslint-disable @typescript-eslint/no-require-imports -- isolated PostgreSQL harness */
const assert = require("node:assert/strict");
const { open, member, clients, listing } = require("./fixtures.cjs");
/* eslint-enable @typescript-eslint/no-require-imports */

const scalar = async (db, sql, ...args) => (await db.query("select " + sql, args)).rows[0]?.value;
const blocked = (promise, message) => assert.rejects(promise, { code: "P0001", message });
const denied = promise => assert.rejects(promise, { code: "42501" });
const submit = (db, game, role, version = 1, count = 1, note = null) =>
  scalar(db, "public.apply_to_match_role($1,$2,$3,$4,$5) as value", game, version, role, count, note);
const legacy = (db, game, version = 1) => scalar(db, "public.apply_to_match($1,$2) as value", game, version);
const confirm = (db, id) => scalar(db, "public.confirm_match_request($1) as value", id);
const approve = (db, id) => scalar(db, "public.cancel_match_request_confirmation($1) as value", id);
const requestCancel = (db, id) => scalar(db, "public.request_match_cancellation($1) as value", id);
const close = (db, id) => scalar(db, "public.cancel_host_match($1) as value", id);
const reopen = (db, id) => scalar(db, "public.reopen_match($1) as value", id);
const contacts = (db, id) => scalar(db, "public.beta_contacts(array[$1::uuid]) as value", id);
const publish = (db, patch) => scalar(db, "public.beta_publish($1) as value", { ...listing, ...patch });
const snapshot = async (db, id) => (await db.query(
  "select status,remaining_slots,position_remaining,team_remaining from public.matches where id=$1", [id]
)).rows[0];
const expected = (status, remaining_slots, position_remaining, team_remaining) =>
  ({ status, remaining_slots, position_remaining, team_remaining });

async function regions(root, host, player) {
  const places = [
    ["suwon", "경기 수원시 영통구", 37.25, 127.03],
    ["hwaseong", "경기도 화성시 동탄대로", 37.2, 127.1],
    ["hwaseong", "동탄구 동탄대로", 37.2, 127.1],
    ["osan", "경기 오산시 원동", 37.15, 127.07],
    ["pyeongtaek", "평택시 진위면", 37.1, 127.08],
    ["anyang", "대한민국 경기도 안양시 동안구", 37.39, 126.95],
    ["yongin", "용인 기흥구", 37.25, 127.12],
    ["ansan", "안산시 단원구", 37.32, 126.76],
  ];
  for (const [region_slug, address, lat, lng] of places) {
    await host.query("begin");
    try {
      const id = await publish(host, { region_slug, address, lat, lng, total_slots: 0, fee: 0, team_fee: 0 });
      assert.equal(await scalar(host, "region_slug as value from public.matches where id=$1", id), region_slug);
      assert.deepEqual(await snapshot(host, id), expected("open", 0, {}, true));
    } finally {
      await host.query("rollback");
    }
  }
  for (const patch of [
    { region_slug: "seoul" }, { region_slug: "osan" }, { address: "경기 안양시 동안구" },
    { region_slug: "osan", address: "경기 오산시 원동", lat: 37.39 },
    { lat: 37.2636, lng: 127.0286 }, { address: "수원시" }, { total_slots: 0 }, { total_slots: 0, team_fee: 0, fee: 1 },
    { total_slots: 10 }, { team_fee: -1 }, { team_fee: 0.5 }, { team_fee: "50000" },
    { position_slots: [] }, { position_slots: null }, { position_slots: { unknown: 2 } },
    { position_slots: { goalkeeper: "2" } }, { position_slots: { field: 1.5, goalkeeper: 0.5 } },
    { position_slots: { field: 1 } }, { position_slots: { field: -1, goalkeeper: 3 } },
    { position_slots: { field: 0, goalkeeper: 2 } }, { position_slots: { attack: 2 } },
    { sport_type: "soccer", futsal_format: null, position_slots: { field: 2 } },
  ]) await blocked(publish(host, patch), "INVALID_LISTING");
  const soccer = {
    ...listing, title: "축구 포지션", sport_type: "soccer", futsal_format: null, total_slots: 4,
    position_slots: { attack: 1, midfielder: 1, defense: 1, goalkeeper: 1 },
    region_slug: "pyeongtaek", address: "경기 평택시 진위면", lat: 37.1, lng: 127.08,
  };
  const id = await publish(host, soccer);
  assert.deepEqual(await scalar(host, "position_targets as value from public.matches where id=$1", id),
    ["attack", "midfielder", "defense", "goalkeeper"]);
  await blocked(legacy(player, id), "MATCH_NOT_OPEN");
  await blocked(submit(player, id, "field"), "MATCH_NOT_OPEN");
  await blocked(submit(player, id, "team"), "MATCH_NOT_OPEN");
  const patch = { ...listing, region_slug: "osan", address: "오산시 원동", lat: 37.15, lng: 127.07,
    position_slots: { field: 1, goalkeeper: 1 }, team_fee: 15000, title: "오산 풋살" };
  await host.query("select public.edit_listing($1,1,$2)", [id, patch]);
  await blocked(submit(player, id, "goalkeeper"), "TERMS_CHANGED");
  assert.deepEqual((await root.query("select team_fee,region_slug,position_targets from public.matches where id=$1",
    [id])).rows[0], { team_fee: 15000, region_slug: "osan", position_targets: ["goalkeeper"] });
  await submit(player, id, "field", 2);
  await blocked(host.query("select public.edit_listing($1,2,$2)", [id, patch]), "LISTING_LOCKED");
  console.log("PASS seven regions, venue bounds, role validation, edit versions and pricing");
}

async function run() {
  const root = await open(), anon = await open(), host2 = await open();
  await anon.query("set role anon");
  const { db: host, uid } = await member(root, "모집자");
  await host2.query("set role authenticated");
  await host2.query("select set_config('request.jwt.claim.sub',$1,false)", [uid]);
  const [{ db: a }, { db: b }, { db: field }, { db: team }, { db: other }] =
    await Promise.all(["키퍼", "키퍼대기", "필드", "대표", "다른대표"].map(name => member(root, name)));
  await regions(root, host, a);
  const slots = { field: 1, goalkeeper: 1 };
  const id = await publish(host, { title: "동탄 혼합 모집", position_slots: slots, team_fee: 35000,
    team_remaining: false, position_remaining: {}, remaining_slots: 0, region_slug: "hwaseong",
    address: "동탄 동탄대로", lat: 37.2, lng: 127.1 });
  assert.deepEqual(await snapshot(anon, id), expected("open", 2, slots, true));
  assert.deepEqual((await anon.query("select fee,team_fee,position_slots from public.matches where id=$1", [id])).rows[0],
    { fee: listing.fee, team_fee: 35000, position_slots: slots });
  await denied(submit(anon, id, "team"));
  await denied(reopen(anon, id));
  await denied(anon.query("select request_role from public.match_requests"));
  await denied(host.query("update public.matches set team_remaining=false where id=$1", [id]));
  await denied(a.query("update public.match_requests set request_role='team'"));
  await denied(host.query("select footlink_private.transition_before_operator_host('confirm',null,null)"));
  await blocked(legacy(a, id), "MATCH_NOT_OPEN");
  await blocked(submit(a, id, "unknown"), "INVALID_REQUEST");
  await blocked(submit(a, id, "team", 1, 2), "INVALID_REQUEST");
  await blocked(submit(a, id, "team", 1, 1, "01000000003"), "PRIVATE_TEXT");
  await blocked(submit(host, id, "team"), "OWN_MATCH_REQUEST_FORBIDDEN");
  const gk1 = await submit(a, id, "goalkeeper"), gk2 = await submit(b, id, "goalkeeper");
  const f = await submit(field, id, "field"), t = await submit(team, id, "team");
  const t2 = await submit(other, id, "team");
  assert.equal(await submit(a, id, "goalkeeper"), gk1);
  await blocked(submit(a, id, "field"), "INVALID_REQUEST");
  assert.equal(await scalar(host, "request_role as value from public.match_requests where id=$1", t), "team");
  assert.equal((await a.query("select request_role from public.match_requests where id=$1", [t])).rowCount, 0);
  assert.deepEqual(await contacts(team, t), {});

  // Two host sessions contend for the last goalkeeper slot. Exactly one wins.
  const race = await Promise.allSettled([confirm(host, gk1), confirm(host2, gk2)]);
  assert.equal(race.filter(x => x.status === "fulfilled").length, 1);
  assert.equal(race.find(x => x.status === "rejected").reason.message, "INSUFFICIENT_REMAINING_SLOTS");
  const winner = race.find(x => x.status === "fulfilled").value;
  const loser = winner === gk1 ? gk2 : gk1;
  assert.equal(await scalar(root, "status as value from public.match_requests where id=$1", loser), "expired");
  assert.deepEqual(await snapshot(anon, id), expected("open", 1, { field: 1, goalkeeper: 0 }, true));
  await blocked(submit(winner === gk1 ? b : a, id, "goalkeeper"), "MATCH_NOT_OPEN");
  assert.equal(await scalar(root, "count(*)::int as value from public.match_requests where match_id=$1 and status='pending'", id), 3);
  await confirm(host, f);
  assert.deepEqual(await snapshot(anon, id), expected("open", 0, { field: 0, goalkeeper: 0 }, true));
  assert.equal(await scalar(root, "footlink_private.member_invite_game($1,$2) as value", id, uid), "unverified");
  await confirm(host, t);
  assert.equal(await scalar(root, "status as value from public.match_requests where id=$1", t2), "expired");
  assert.deepEqual(await snapshot(anon, id), expected("matched", 0, { field: 0, goalkeeper: 0 }, false));
  assert.deepEqual(await contacts(team, t), { [t]: listing.contact_link });
  assert.deepEqual(await contacts(other, t2), {});
  await blocked(reopen(host, id), "MATCH_NOT_OPEN");

  await requestCancel(team, t);
  await blocked(approve(team, t), "HOST_FORBIDDEN");
  await approve(host, t);
  await blocked(approve(host2, t), "CANCELLATION_NOT_REQUESTED");
  assert.deepEqual(await contacts(team, t), {});
  assert.deepEqual(await snapshot(host, id), expected("open", 0, { field: 0, goalkeeper: 0 }, true));
  const retryTeam = await submit(other, id, "team");
  assert.notEqual(retryTeam, t2);
  await confirm(host, retryTeam);
  await requestCancel(winner === gk1 ? a : b, winner);
  await approve(host2, winner);
  assert.deepEqual(await snapshot(host, id), expected("open", 1, { field: 0, goalkeeper: 1 }, false));
  console.log("PASS role-specific races, remaining team only, contacts, competing expiry and exact seat restoration");

  await close(host, id);
  await requestCancel(field, f);
  await approve(host, f);
  assert.deepEqual(await snapshot(host, id), expected("matched", 2, slots, false));
  await blocked(reopen(a, id), "MATCH_FORBIDDEN");
  await root.query("insert into footlink_private.holds(match_id) values($1)", [id]);
  await blocked(reopen(host, id), "MATCH_ON_HOLD");
  await root.query("delete from footlink_private.holds where match_id=$1", [id]);
  await root.query("update footlink_private.members set suspended=true where user_id=$1", [uid]);
  await blocked(reopen(host, id), "NOT_ELIGIBLE");
  await root.query("update footlink_private.members set suspended=false where user_id=$1", [uid]);
  assert.equal(await reopen(host, id), id);
  await blocked(reopen(host, id), "MATCH_NOT_OPEN");
  assert.deepEqual(await snapshot(host, id), expected("open", 2, slots, false));
  assert.deepEqual(await contacts(other, retryTeam), { [retryTeam]: listing.contact_link });
  await host.query("select public.cancel_entire_match($1)", [id]);
  await blocked(reopen(host, id), "MATCH_NOT_OPEN");
  assert.deepEqual(await contacts(other, retryTeam), {});
  console.log("PASS reopen preserves same link, balances and confirmed contacts. Holds, suspension and cancellation block it");

  const only = await publish(host, { title: "안산 상대팀", region_slug: "ansan", address: "안산 단원구",
    lat: 37.32, lng: 126.76, total_slots: 0, team_fee: 0, fee: 0 });
  await blocked(legacy(a, only), "MATCH_NOT_OPEN");
  await blocked(submit(a, only, "goalkeeper"), "MATCH_NOT_OPEN");
  const previous = await submit(a, only, "team");
  await close(host, only);
  assert.equal(await reopen(host2, only), only);
  assert.equal(await scalar(root, "status as value from public.match_requests where id=$1", previous), "rejected");
  const first = await submit(a, only, "team"), second = await submit(b, only, "team");
  const teams = await Promise.allSettled([confirm(host, first), confirm(host2, second)]);
  assert.equal(teams.filter(x => x.status === "fulfilled").length, 1);
  assert.deepEqual(await snapshot(host, only), expected("matched", 0, {}, false));

  const late = await publish(host, { title: "재개 불가" });
  await close(host, late);
  await root.query("update public.matches set start_at=now()-interval '1 minute' where id=$1", [late]);
  await blocked(reopen(host, late), "MATCH_NOT_OPEN");
  const mixed = await publish(host, { title: "포지션 자유", total_slots: 1, team_fee: 0 });
  const solo = await legacy(a, mixed), opponent = await submit(b, mixed, "team");
  await Promise.all([confirm(host, opponent), confirm(host2, solo)]);
  assert.deepEqual(await snapshot(host, mixed), expected("matched", 0, {}, false));
  console.log("PASS team-only zero price, pending not restored, concurrent team and individual approval, kickoff lock");
}

run().catch(error => { console.error(error); process.exitCode = 1; })
  .finally(async () => { await Promise.all(clients.map(db => db.end())); });
