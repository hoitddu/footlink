/* eslint-disable @typescript-eslint/no-require-imports -- isolated Node fixture */
const assert = require("node:assert/strict");
const {open,member,clients,listing}=require("./fixtures.cjs");
/* eslint-enable @typescript-eslint/no-require-imports */
async function run() {
  const root = await open();
  const host = await member(root, "총무");
  const player = await member(root, "신청자");
  const reviewer = await member(root, "운영자");
  await root.query("insert into footlink_private.operators(user_id) values($1),($2)", [reviewer.uid,host.uid]);

  const publish = async title => (await host.db.query("select public.beta_publish($1) id", [{...listing,title}])).rows[0].id;
  const id = await publish(listing.title);
  const review = (db, version, flag = true) => db.query("select public.review_venue($1,$2,$3)", [id, version, flag]);
  const edit = (db, version, patch, target = id) => db.query("select public.edit_listing($1,$2,$3)", [target,version,{...listing,...patch}]);
  const apply = (version, target = id) => player.db.query("select public.apply_to_match($1,$2,1,null) id", [target,version]);
  const snapshot = async () => (await player.db.query("select venue_verified,terms_version,fee from public.matches where id=$1", [id])).rows[0];
  const rejected = (promise, message) => assert.rejects(promise, { code:"P0001", message });
  assert.deepEqual(await snapshot(), {venue_verified:false,terms_version:1,fee:10000});
  await rejected(review(player.db,1),"OPERATOR_REQUIRED");
  await rejected(review(host.db,1),"REVIEW_UNAVAILABLE");
  await rejected(edit(player.db,1,{}),"LISTING_LOCKED");
  await rejected(edit(host.db,1,{title:"01000000004"}),"INVALID_LISTING");
  await rejected(edit(host.db,1,{settlement:"advance"}),"INVALID_LISTING");
  const ground={ title:"서호체육센터 풋살장", address:"경기 수원시 팔달구 수성로 120",lat:37.28431671,lng:126.9862605 };
  await rejected(edit(host.db,1,{...ground,lat:37.25}),"INVALID_LISTING");
  await rejected(edit(host.db,1,{...ground,address:"경기 수원시 팔달구 수성로 121"}),"INVALID_LISTING");
  assert.deepEqual(await snapshot(), {venue_verified:false,terms_version:1,fee:10000});
  await host.db.query("begin");
  await edit(host.db,1,ground);
  assert.deepEqual((await host.db.query("select venue_verified,terms_version,fee from public.matches where id=$1",[id])).rows[0], {venue_verified:false,terms_version:2,fee:10000});
  await host.db.query("rollback");
  await review(reviewer.db,1);
  assert.equal((await snapshot()).venue_verified,true);
  await review(reviewer.db,1,false);
  assert.equal((await snapshot()).venue_verified,false);
  await review(reviewer.db,1);
  await edit(host.db,1,{fee:8000});
  assert.deepEqual(await snapshot(), {venue_verified:false,terms_version:2,fee:8000});
  await rejected(review(reviewer.db,1),"REVIEW_UNAVAILABLE");
  await rejected(edit(host.db,1,{}),"LISTING_LOCKED");
  await rejected(apply(1),"TERMS_CHANGED");
  const request = (await apply(2)).rows[0].id;
  await rejected(edit(host.db,2,{}),"LISTING_LOCKED");
  await player.db.query("select public.withdraw_match_request($1)",[request]);
  await rejected(edit(host.db,2,{}),"LISTING_LOCKED");
  console.log("PASS independent venue check, ownership, edit resets review, stale terms and permanent lock after withdrawal");

  // Cover both orderings of the application/edit race. Holding the row in the
  // first transaction lets the second operation proceed only after the commit.
  for (const editFirst of [true,false]) {
    const title = "동시성 " + Number(editFirst);
    const target = await publish(title);
    const leader = editFirst ? host.db : player.db;
    await leader.query("begin");
    const change = () => edit(host.db,1,{title,fee:0},target);
    if (editFirst) await change(); else await apply(1,target);
    const follower = editFirst ? rejected(apply(1,target),"TERMS_CHANGED") : rejected(change(),"LISTING_LOCKED");
    await leader.query("commit");
    await follower;
  }
  console.log("PASS edit/apply serialization in both orders");
}

run().catch(error => { console.error(error); process.exitCode=1; })
  .finally(async () => { await Promise.all(clients.map(c => c.end())); });
