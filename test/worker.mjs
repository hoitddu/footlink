import { test } from "node:test";
import assert from "node:assert/strict";
import { dispatchOne,workerConfig } from "../scripts/alert-worker.mjs";

const settings = { FOOTLINK_MAIL_MODE:"approved-free",FOOTLINK_MAX_24H:5,FOOTLINK_MAX_31D:80,
  SUPABASE_URL:"https://example.supabase.co",SUPABASE_SERVICE_ROLE_KEY:"test",RESEND_API_KEY:"test",FOOTLINK_FROM:"from@example.invalid" };
const config=workerConfig(settings);
test("no send without explicit approval and bounded integer limits",async()=>{
  assert.equal(await dispatchOne(null,workerConfig({})), "disabled");
  for(const key of Object.keys(settings).slice(1)) assert.throws(()=>workerConfig({...settings,[key]:undefined}));
  for(const [k,n] of [["FOOTLINK_MAX_24H",51],["FOOTLINK_MAX_31D",1001],["FOOTLINK_MAX_24H",0]])
    assert.throws(()=>workerConfig({...settings,[k]:n}));
});
test("retries use the same key without serializing profiles, report body or lease",async()=>{
  const sent=[],ack=[];
  const job={id:"unit",lease:"test-lease",email:"user@example.invalid",kind:"incident",note:"never-send"};
  const mock={rpc:async(name,params)=>{
    if(name==="worker_lease_alert"){assert.deepEqual(params,{p_day:5,p_month:80}); return {data:job};}
    assert.equal(name,"worker_finish_alert");
    ack.push(params.p_result);
    return {data:true};
  }};
  for(const code of [503,429,0,200,403]) await dispatchOne(mock,config,async(url,request)=>{
    sent.push(request);
    if (!code) throw Error();
    return new Response(JSON.stringify({id:"provider"}),{status:code});
  });
  assert.deepEqual(ack,["retry","retry","retry","sent","failed"]);
  assert.equal(new Set(sent.map(r=>r.headers["Idempotency-Key"])).size,1);
  assert.ok(sent.every(r=>!r.body.includes(job.lease) && !r.body.includes(job.note)));
});
