import {checkoutOrigin,checkoutStore} from '../../../lib/checkout-server';
import {readBuyerNotice,redeemBuyerNotice} from '../../../lib/buyer-notice-session';
import {checkBuyerRate} from '../../../lib/buyer-rate';

export const runtime='nodejs';
export const dynamic='force-dynamic';

// The feature is disabled until separately configured and authorized. The
// candidate SQL is sealed and grants no access; this route never provisions
// keys, enables itself or logs the challenge, cookie or order.
function key(value:string|undefined):Buffer|null {
 if(!value||!/^[A-Za-z0-9+/]{43}=$/.test(value))return null;
 const result=Buffer.from(value,'base64');return result.length===32&&result.toString('base64')===value?result:null;
}
async function scope(){
 if(process.env.STOREFRONT_BUYER_NOTICE_ENABLED!=='true'||process.env.STOREFRONT_BRAND_SLUG!=='magenta-preview'||
  process.env.VERCEL_ENV!=='preview'||process.env.VERCEL_PROJECT_ID!=='prj_AQCDL5mf9IFd1zOflLSxaFyNY5Ge'||
  process.env.VERCEL_GIT_COMMIT_REF!=='fix/magenta-apertura-acotada-20261215')return null;
 const expected='https://ephmrsjnpkcgddulvckj.supabase.co';
 if(process.env.STOREFRONT_SUPABASE_URL?.replace(/\/$/,'')!==expected)return null;
 const linkKey=key(process.env.STOREFRONT_BUYER_NOTICE_LINK_KEY),codeKey=key(process.env.STOREFRONT_BUYER_NOTICE_CODE_KEY),sessionKey=key(process.env.STOREFRONT_BUYER_NOTICE_SESSION_KEY),rateKey=key(process.env.MAGENTA_BUYER_RATE_HMAC_KEY);
 if(!linkKey||!codeKey||!sessionKey||!rateKey||linkKey.equals(codeKey)||linkKey.equals(sessionKey)||codeKey.equals(sessionKey)||[linkKey,codeKey,sessionKey].some(k=>k.equals(rateKey)))return null;
 try{
  const origin=checkoutOrigin(),{slug,db}=checkoutStore();
  const result=await db.from('brands').select('id,status').eq('slug',slug).maybeSingle();
  if(result.error||result.data?.id!=='e3e98412-4ece-4cea-bd92-377ebc68a4e7'||result.data?.status!=='active')return null;
  const brandId=result.data.id;
  const rpc=(name:string,args:Record<string,unknown>)=>{
   if(args.p_brand!==brandId)return Promise.resolve({data:null,error:'DENIED'});
   const {p_brand:unused,...safeArgs}=args;
   if(name==='store_notice_buyer_redeem_v2')return db.rpc('store_magenta_notice_redeem_v2',safeArgs);
   if(name==='store_notice_buyer_order_status_v1')return db.rpc('store_magenta_notice_order_v1',safeArgs);
   if(name==='store_magenta_buyer_rate_v1')return db.rpc(name,safeArgs);
   return Promise.resolve({data:null,error:'DENIED'});
  };
  return {brandId,origin,linkKey,codeKey,sessionKey,rateKey,rpc};
 }catch{return null;}
}
const unavailable=()=>Response.json({code:'BUYER_ACCESS_UNAVAILABLE'},{status:503,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
const limited=()=>Response.json({code:'BUYER_ACCESS_LIMIT'},{status:429,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer','Retry-After':'60'}});
async function rate(request:Request,s:NonNullable<Awaited<ReturnType<typeof scope>>>){
 return checkBuyerRate(request,process.env,s.rateKey,(name,args)=>s.rpc(name,{...args,p_brand:s.brandId}));
}
export async function POST(request:Request){const s=await scope();if(!s)return unavailable();const r=await rate(request,s);return r==='ALLOW'?redeemBuyerNotice(request,s):r==='LIMIT'?limited():unavailable();}
export async function GET(request:Request){const s=await scope();if(!s)return unavailable();const r=await rate(request,s);return r==='ALLOW'?readBuyerNotice(request,s):r==='LIMIT'?limited():unavailable();}
