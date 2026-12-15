import {timingSafeEqual} from 'node:crypto';
import {getAdminClient} from '@/lib/pos/server';
import {runNoticeSchedulerTick} from '@/lib/pos/order-email-scheduler';
import {storeExplicitPurchaseHold} from '../../../../../packages/own-storefront/stripe-runtime';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const reply=(status:number,state:string)=>Response.json({state},{status,headers:{'Cache-Control':'no-store'}});
function key(value:string|undefined):Buffer|null{
 if(!value||!/^[A-Za-z0-9+/]{43}=$/.test(value))return null;
 const bytes=Buffer.from(value,'base64');return bytes.length===32&&bytes.toString('base64')===value?bytes:null;
}
function authenticated(request:Request):boolean{
 const secret=process.env.MAGENTA_NOTICE_PREVIEW_CRON_SECRET,header=request.headers.get('authorization');
 if(!secret||secret.length<32||!header)return false;
 const expected=Buffer.from(`Bearer ${secret}`),actual=Buffer.from(header);
 return expected.length===actual.length&&timingSafeEqual(expected,actual);
}
/** Disabled unless separately configured and SQL permissions installed.
 * A request processes at most one acknowledged preparation; it never scans
 * pending outbox rows after a lost ACK. This route is not a configured cron. */
export async function GET(request:Request){
 if(!authenticated(request))return reply(401,'UNAUTHORIZED');
 if(process.env.MAGENTA_NOTICE_PREVIEW_WORKER_ENABLED!=='true'||process.env.VERCEL_ENV!=='preview'||
  process.env.VERCEL_PROJECT_ID!=='prj_ecEVtItINKExbKMjTCfterMj1tJy'||
  process.env.VERCEL_GIT_COMMIT_REF!=='fix/magenta-apertura-acotada-20261215'||!storeExplicitPurchaseHold('magenta-preview')||
  process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/,'')!=='https://ephmrsjnpkcgddulvckj.supabase.co')return reply(503,'UNAVAILABLE');
 const encryption=key(process.env.MAGENTA_NOTICE_ENCRYPTION_KEY),recipient=key(process.env.MAGENTA_NOTICE_RECIPIENT_KEY),
  payload=key(process.env.MAGENTA_NOTICE_PAYLOAD_KEY),link=key(process.env.STOREFRONT_BUYER_NOTICE_LINK_KEY),
  code=key(process.env.STOREFRONT_BUYER_NOTICE_CODE_KEY),reference=key(process.env.MAGENTA_NOTICE_REFERENCE_KEY);
 const all=[encryption,recipient,payload,link,code,reference];
 if(!encryption||!recipient||!payload||!link||!code||!reference||all.some((a,i)=>a&&all.slice(i+1).some(b=>b&&a.equals(b))))return reply(503,'UNAVAILABLE');
 const origin=process.env.MAGENTA_NOTICE_STOREFRONT_ORIGIN,from=process.env.MAGENTA_NOTICE_FROM,
  apiKey=process.env.MAGENTA_NOTICE_RESEND_API_KEY,encryptionKeyId=process.env.MAGENTA_NOTICE_ENCRYPTION_KEY_ID;
 if(!origin||!from||!apiKey||!encryptionKeyId||!process.env.MAGENTA_NOTICE_REFERENCE_KEY)return reply(503,'UNAVAILABLE');
 try{
  const db=getAdminClient();
  const result=await runNoticeSchedulerTick((name,args)=>db.rpc(name,args),{origin,encryptionKeyId,
   keys:{encryption,recipient,payload,link,code},resend:{apiKey,from,replyTo:'guiasmagenta@gmail.com',providerReferenceHmacKey:process.env.MAGENTA_NOTICE_REFERENCE_KEY}});
  return reply(result.state==='REVIEW_REQUIRED'||result.state==='UNAVAILABLE'?503:200,result.state);
 }catch{return reply(503,'REVIEW_REQUIRED');}
}
