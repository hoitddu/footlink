import { test } from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "../supabase/functions/footlink-push/worker.mjs";

const ticket=crypto.randomUUID();
const env={get:key=>({SUPABASE_URL:"https://sandbox.invalid",SUPABASE_SERVICE_ROLE_KEY:"server-only-fixture"})[key]};
const rpc="https://sandbox.invalid/rest/v1/rpc/footlink_push_worker";
const endpoint="https://web.push.apple.com/example-device";
const make=(data={ticket})=>new Request("https://function.invalid",{method:"POST",
  headers:{"content-type":"application/json"},body:JSON.stringify(data)});

function setup(job, status=201) {
  const calls=[];
  let outcome;
  const handler=createHandler(env, async (message,device) => {
    assert.deepEqual(message,job.kind==="test" ? {data:"footlink:test:v1",options:{ttl:30}}
      : {data:"update",options:{ttl:120}});
    assert.ok(device.endpoint===endpoint || device.endpoint==="https://push.invalid/local");
    return {method:"POST",headers:{authorization:"vapid fixture"},body:new Uint8Array(4)};
  }, async (url,init)=>{
    calls.push(url);
    assert.equal(init.redirect,"error");
    if (url===rpc) {
      assert.equal(init.headers.apikey,"server-only-fixture");
      const {p_action,p_ticket,p_result}=JSON.parse(init.body);
      assert.equal(p_ticket,ticket);
      if (p_action==="claim") return Response.json(job);
      outcome=p_result;
      return Response.json({ok:true});
    }
    assert.equal(url,endpoint);
    assert.equal(init.headers.authorization,"vapid fixture");
    assert.equal(init.headers.apikey,undefined);
    return new Response(null,{status});
  });
  return {handler,calls,result:()=>outcome};
}

test("no push without a valid one-time database claim",async()=>{
  const s=setup(null);
  assert.equal((await s.handler(make({ticket:"invalid"}))).status,403);
  assert.deepEqual(s.calls,[]);
  assert.equal((await s.handler(make())).status,403);
  assert.deepEqual(s.calls,[rpc]);
});

test("initialization generates keys internally without contacting devices",async()=>{
  const s=setup({kind:"init"});
  const r=await s.handler(make());
  assert.equal(r.status,204);
  assert.equal(await r.text(),"");
  assert.deepEqual(s.calls,[rpc,rpc]);
  assert.equal(s.result().publicKey.length,87);
  assert.equal(s.result().privateKey.length,43);
});

test("only the claimed device can be notified and external redirects are never followed",async()=>{
  for (const [code,expected] of [[201,"accepted"],[410,"gone"],[404,"gone"],[429,"failed"],[302,"failed"],[503,"failed"]]) {
    const s=setup({kind:"alert",subscription:{endpoint}},code);
    assert.equal((await s.handler(make({ticket,endpoint:"https://ignored.invalid"}))).status,204);
    assert.deepEqual(s.calls,[rpc,endpoint,rpc]);
    assert.deepEqual(s.result(),{status:expected});
  }
  for(const invalid of ["https://example.invalid/example","https://web.push.apple.com.other.invalid/path",
    "https://fcm.googleapis.com/fcm/send/../someother","http://web.push.apple.com/example-device"]) {
    const s=setup({kind:"test",subscription:{endpoint:invalid}});
    await s.handler(make());
    assert.deepEqual(s.calls,[rpc,rpc]);
    assert.equal(s.result().status,"gone");
  }
});

test("only database-claimed tests carry the short-lived marker, ignoring caller data and kind",async()=>{
  for (const kind of ["test","alert"]) {
    const s=setup({kind,subscription:{endpoint}});
    const response = await s.handler(make({ticket,kind:kind==="test" ? "alert" : "test",data:"never display me"}));
    assert.equal(response.status,204);
    assert.deepEqual(s.calls,[rpc,endpoint,rpc]);
    assert.deepEqual(s.result(),{status:"accepted"});
  }
});
