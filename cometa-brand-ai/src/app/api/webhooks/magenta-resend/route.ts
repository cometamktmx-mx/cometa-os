import {getAdminClient} from '@/lib/pos/server';
import {parseResendDelivery,verifyResendWebhook} from '@/lib/pos/order-email-resend-webhook';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const reply=(status:number)=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});
function key(value:string|undefined):Buffer|null{
 if(!value||!/^[A-Za-z0-9+/]{43}=$/.test(value))return null;
 const bytes=Buffer.from(value,'base64');return bytes.length===32&&bytes.toString('base64')===value?bytes:null;
}
async function body(request:Request):Promise<Uint8Array|null>{
 if(!request.body)return null;const reader=request.body.getReader(),parts:Uint8Array[]=[];let size=0;
 try{while(true){const item=await reader.read();if(item.done)break;size+=item.value.byteLength;if(size>65536){await reader.cancel();return null;}parts.push(item.value);}return Buffer.concat(parts);}
 catch{return null;}
}

/** Preview-only. Disabled and ungranted by default. This deliberately does
 * not depend on purchase hold: prior deliveries must remain recoverable. */
export async function POST(request:Request){
 if(process.env.MAGENTA_NOTICE_RESEND_WEBHOOK_ENABLED!=='true'||process.env.VERCEL_ENV!=='preview'||
  process.env.VERCEL_PROJECT_ID!=='prj_ecEVtItINKExbKMjTCfterMj1tJy'||process.env.VERCEL_GIT_COMMIT_REF!=='fix/magenta-apertura-acotada-20261215'||
  process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/,'')!=='https://ephmrsjnpkcgddulvckj.supabase.co')return reply(503);
 const signing=process.env.MAGENTA_NOTICE_RESEND_WEBHOOK_SECRET,reference=process.env.MAGENTA_NOTICE_REFERENCE_KEY,
  expectedFrom=process.env.MAGENTA_NOTICE_FROM,eventKey=key(process.env.MAGENTA_NOTICE_RESEND_EVENT_KEY),referenceBytes=key(reference);
 if(!signing||!reference||!expectedFrom||!eventKey||!referenceBytes||eventKey.equals(referenceBytes))return reply(503);
 const raw=await body(request);if(!raw)return reply(400);
 if(!verifyResendWebhook(raw,request.headers,signing))return reply(401);
 const delivery=parseResendDelivery(raw,request.headers,eventKey,reference,expectedFrom);
 if(delivery==='IGNORED')return reply(204);
 if(!delivery)return reply(400);
 try{
  const db=getAdminClient();
  const response=await db.rpc('store_magenta_notice_delivery_record_v1',{p_event_key:delivery.eventKey,
   p_provider_key:delivery.providerKey,p_kind:delivery.kind,p_occurred_at:delivery.occurredAt});
  return response.error||typeof response.data!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(response.data)?reply(503):reply(204);
 }catch{return reply(503);}
}
