// Only the database can issue tickets. No user-selected payloads, read receipts,
// event details, device addresses or secret values are returned to callers.
const subject = "https://footlink-gray.vercel.app/privacy";
const permitted = /^https:\/\/(?:web\.push\.apple\.com\/|fcm\.googleapis\.com\/(?:fcm\/send|wp)\/|updates\.push\.services\.mozilla\.com\/wpush\/v[12]\/|[a-z0-9-]+\.notify\.windows\.com\/w\/)[a-zA-Z0-9_./:=?%&+-]{8,}$/;
const encoded = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");

async function makeKeys() {
  const pair = await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"}, true, ["sign","verify"]);
  const publicKey = encoded(await crypto.subtle.exportKey("raw",pair.publicKey));
  const privateKey = (await crypto.subtle.exportKey("jwk",pair.privateKey)).d;
  return { publicKey, privateKey };
}

const message = {data:"update",options:{ttl:120}};
const testMessage = {data:"footlink:test:v1",options:{ttl:30}};

async function initialize(build) {
  const keys = await makeKeys();
  // Check signing and encryption with a disposable receiver, without sending.
  const receiver = await makeKeys();
  const sample = await build(message, {endpoint:"https://push.invalid/local",expirationTime:null,
    keys:{p256dh:receiver.publicKey,auth:encoded(crypto.getRandomValues(new Uint8Array(16)))}}, {...keys,subject});
  if (!sample.body?.byteLength || !new Headers(sample.headers).has("authorization")) throw Error("INIT_FAILED");
  return keys;
}

async function send(job,build,request) {
  try {
    const endpoint = job.subscription?.endpoint;
    if (typeof endpoint !== "string" || endpoint.length>2048 || !permitted.test(endpoint) ||
        new URL(endpoint).href !== endpoint) return "gone";
    const init = await build(job.kind==="test" ? testMessage : message,job.subscription,
      {publicKey:job.publicKey,privateKey:job.privateKey,subject});
    const response = await request(endpoint,{...init,redirect:"error",signal:AbortSignal.timeout(5000)});
    await response.body?.cancel().catch(()=>{});
    return response.ok ? "accepted" : [404,410].includes(response.status) ? "gone" : "failed";
  } catch { return "failed"; }
}

function serviceHeaders(env) {
  const keys = JSON.parse(env.get("SUPABASE_SECRET_KEYS") || "{}");
  const key = keys.default || env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!key) throw Error("UNAVAILABLE");
  return { "content-type":"application/json", apikey:key,
    ...(key.startsWith("sb_secret_") ? {} : {authorization:"Bearer "+key}) };
}

export function createHandler(env,build,request=fetch) {
  return async req => {
    const result = status => new Response(null,{status,headers:{"cache-control":"no-store"}});
    if (req.method!=="POST" || Number(req.headers.get("content-length"))>180 ||
        !req.headers.get("content-type")?.startsWith("application/json")) return result(403);
    try {
      const raw = await req.text();
      if (raw.length>180) return result(403);
      const {ticket} = JSON.parse(raw);
      if (typeof ticket!=="string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(ticket)) return result(403);
      const url = env.get("SUPABASE_URL")+"/rest/v1/rpc/footlink_push_worker";
      const rpc = async (action,payload=null) => {
        const r = await request(url,{method:"POST",headers:serviceHeaders(env),redirect:"error",
          body:JSON.stringify({p_action:action,p_ticket:ticket,p_result:payload}),signal:AbortSignal.timeout(3500)});
        if (!r.ok) throw Error("UNAVAILABLE");
        return r.json();
      };
      const job = await rpc("claim");
      if (!job || !["init","test","alert"].includes(job.kind)) return result(403);
      const outcome = job.kind==="init" ? await initialize(build) : {status:await send(job,build,request)};
      const done = await rpc("finish",outcome);
      return result(done?.ok ? 204 : 503);
    } catch { return result(503); }
  };
}
