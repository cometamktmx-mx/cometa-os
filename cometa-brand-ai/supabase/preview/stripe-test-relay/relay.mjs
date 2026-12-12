// Temporary Magenta Preview relay. Never log requests, signatures or secrets.
// Stripe signs the original bytes; the storefront validates the same signature
// again and performs all payment, refund, account and idempotency checks.
const TARGET='https://magenta-storefront-launch-test-git-658758-cometa-os-s-projects.vercel.app/api/stripe/connect-webhook';
const LIMIT=1_000_000, TOLERANCE_SECONDS=300, MAX_LIFETIME_MS=24*60*60*1000;
const SESSION_EVENTS=new Set(['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed','checkout.session.expired']);
const REFUND_EVENTS=new Set(['refund.created','refund.updated','refund.failed']);
const response=status=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});
function config(env,now){
 const {MAGENTA_PREVIEW_STRIPE_SIGNING_SECRET:signing,MAGENTA_PREVIEW_VERCEL_BYPASS_SECRET:bypass,
  MAGENTA_TEST_CONNECTED_ACCOUNT:account,MAGENTA_TEST_BRAND_ID:brand,MAGENTA_TEST_RELAY_EXPIRES_AT:expires}=env;
 if(env.MAGENTA_TEST_RELAY_ENABLED!=='true'||typeof signing!=='string'||!/^whsec_[A-Za-z0-9]+$/.test(signing)||
  typeof bypass!=='string'||bypass.length<20||bypass.length>512||/\s/.test(bypass)||
  typeof account!=='string'||!/^acct_[A-Za-z0-9]+$/.test(account)||
  typeof brand!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(brand)||
  typeof expires!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(expires))return null;
 const deadline=Date.parse(expires);
 if(!Number.isFinite(deadline)||deadline<=now||deadline-now>MAX_LIFETIME_MS)return null;
 return {signing,bypass,account,brand};
}
async function readBounded(req){
 const size=req.headers.get('content-length');if(size!==null&&(!/^\d+$/.test(size)||Number(size)>LIMIT))return null;
 if(!req.body)return null;const reader=req.body.getReader(),chunks=[];let count=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;count+=value.length;if(count>LIMIT){await reader.cancel();return null;}chunks.push(value);}}
 catch{return null;}
 const raw=new Uint8Array(count);let at=0;for(const chunk of chunks){raw.set(chunk,at);at+=chunk.length;}return raw;
}
async function validSignature(header,raw,signing,now){
 if(typeof header!=='string'||header.length>4000)return false;
 const parts=header.split(',').map(part=>part.trim().split('='));
 const times=parts.filter(part=>part.length===2&&part[0]==='t').map(part=>part[1]);
 const signatures=parts.filter(part=>part.length===2&&part[0]==='v1'&&/^[a-f0-9]{64}$/i.test(part[1])).map(part=>part[1]);
 if(times.length!==1||!/^\d{1,12}$/.test(times[0])||!signatures.length||signatures.length>16)return false;
 const timestamp=Number(times[0]);if(!Number.isSafeInteger(timestamp)||Math.abs(now/1000-timestamp)>TOLERANCE_SECONDS)return false;
 const prefix=new TextEncoder().encode(times[0]+'.'),message=new Uint8Array(prefix.length+raw.length);
 message.set(prefix);message.set(raw,prefix.length);
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(signing),{name:'HMAC',hash:'SHA-256'},false,['verify']);
 for(const value of signatures){const bytes=Uint8Array.from(value.match(/../g),pair=>parseInt(pair,16));if(await crypto.subtle.verify('HMAC',key,bytes,message))return true;}
 return false;
}
export async function relay(req,env,transport=fetch,now=Date.now()){
 try{
  if(req.method!=='POST')return response(405);
  const settings=config(env,now);if(!settings)return response(503);
  const raw=await readBounded(req),signature=req.headers.get('stripe-signature');
  if(!raw||!await validSignature(signature,raw,settings.signing,now))return response(400);
  let event;try{event=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));}catch{return response(400);}
  if(!event||typeof event!=='object'||event.livemode!==false||typeof event.id!=='string'||!/^evt_[A-Za-z0-9]+$/.test(event.id))return response(400);
  // The Connect endpoint receives every connected account. Do not forward any
  // other merchant; refund ownership is further checked in the storefront.
  if(event.account!==settings.account)return response(200);
  const object=event.data?.object;
  if(SESSION_EVENTS.has(event.type)){
   // The account is ours: missing or inconsistent metadata must remain
   // retryable, not silently acknowledge a potentially relevant payment.
   if(object?.object!=='checkout.session'||object.metadata?.store_brand_id!==settings.brand)return response(503);
  }else if(REFUND_EVENTS.has(event.type)){
   if(object?.object!=='refund')return response(503);
  }else if(event.type==='account.updated'){
   if(object?.object!=='account'||object.id!==settings.account||object.metadata?.store_brand_id!==settings.brand||object.metadata?.store_mode!=='test')return response(503);
  }else return response(200);
  const forwarded=await transport(TARGET,{method:'POST',headers:{'content-type':'application/json','stripe-signature':signature,'x-vercel-protection-bypass':settings.bypass},body:raw,redirect:'manual',signal:AbortSignal.timeout(8000)});
  return response(forwarded.ok?204:503);
 }catch{return response(503);}
}
