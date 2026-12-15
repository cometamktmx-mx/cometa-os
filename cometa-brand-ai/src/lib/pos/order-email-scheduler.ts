import 'server-only';
import type {NoticeInput} from '../../../packages/own-storefront/order-email-policy';
import type {NoticeRpc} from './order-email-outbox';
import {prepareOrderNotice} from './order-email-prepare';
import {runAuthorizedNoticeDispatch} from './order-email-dispatch';
import type {NoticeMaterialKeys} from './order-email-material';
import type {OrderEmailResendConfig} from './order-email-resend';

type Facts=Omit<NoticeInput,'recipientKey'>;
export type NoticeSchedulerConfig={origin:string;keys:NoticeMaterialKeys;encryptionKeyId:string;resend:OrderEmailResendConfig};
const brand='e3e98412-4ece-4cea-bd92-377ebc68a4e7';
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const strings=(r:Record<string,unknown>,keys:string[])=>keys.every(k=>typeof r[k]==='string');
function source(value:unknown):{facts:Facts;sourceId:string;email:string}|null{
 if(!obj(value)||typeof value.sourceId!=='string'||value.email!=='guiasmagenta@gmail.com'||!obj(value.facts))return null;
 const f=value.facts;if(f.brandId!==brand||!obj(f.order)||!obj(f.event))return null;
 const o=f.order,e=f.event;
 if(!strings(o,['id','brandId','status','deliveryMethod','preparationStatus','deliveryStatus','currency'])||o.brandId!==brand||
  !Number.isSafeInteger(o.totalCents)||Number(o.totalCents)<0||!strings(e,['source','orderId','brandId','kind'])||e.brandId!==brand||e.orderId!==o.id)return null;
 const order={id:String(o.id),brandId:String(o.brandId),status:String(o.status),deliveryMethod:String(o.deliveryMethod),
  preparationStatus:String(o.preparationStatus),deliveryStatus:String(o.deliveryStatus),totalCents:Number(o.totalCents),currency:String(o.currency)};
 if(e.source==='store_order_events'&&obj(e.detail))return {sourceId:value.sourceId,email:value.email,facts:{brandId:brand,order,event:{source:'store_order_events',orderId:order.id,brandId:brand,kind:String(e.kind),detail:e.detail}}};
 if(e.source==='store_payment_events'&&e.kind==='REFUND'&&strings(e,['refundKey','eventStatus','effectiveStatus','currency'])&&Number.isSafeInteger(e.amountCents))
  return {sourceId:value.sourceId,email:value.email,facts:{brandId:brand,order,event:{source:'store_payment_events',orderId:order.id,brandId:brand,kind:'REFUND',refundKey:String(e.refundKey),eventStatus:String(e.eventStatus),effectiveStatus:String(e.effectiveStatus),amountCents:Number(e.amountCents),currency:String(e.currency)}}};
 return null;
}
/** One tick, no retries or overlapping scan. An ambiguous prepare is never
 * converted to a claim on another tick. The caller must authenticate and
 * explicitly enable a scheduler; this module never schedules itself. */
export async function runNoticeSchedulerTick(rpc:NoticeRpc,config:NoticeSchedulerConfig):Promise<{state:string}>{
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{
  const response=await Promise.race([Promise.resolve(rpc('store_magenta_notice_source_v1',{})).then(value=>({ok:true as const,value})).catch(()=>({ok:false as const})),
   new Promise<{ok:false}>(resolve=>{timer=setTimeout(()=>resolve({ok:false}),5000);})]);
  if(!response.ok||response.value.error)return {state:'REVIEW_REQUIRED'};
  if(response.value.data===null)return {state:'EMPTY'};
  const parsed=source(response.value.data);if(!parsed)return {state:'REVIEW_REQUIRED'};
  const prepared=await prepareOrderNotice(rpc,parsed.facts,parsed.sourceId,parsed.email,{origin:config.origin,encryptionKeyId:config.encryptionKeyId,keys:config.keys});
  if(prepared.state!=='PREPARED')return {state:'REVIEW_REQUIRED'};
  // Only an ID from this invocation's acknowledged atomic preparation is
  // eligible. A lost ACK never causes a scan for another pending notice.
  return await runAuthorizedNoticeDispatch(rpc,brand,prepared.noticeId,{materialKeys:config.keys,encryptionKeyId:config.encryptionKeyId,resend:config.resend});
 }catch{return {state:'REVIEW_REQUIRED'};}finally{if(timer)clearTimeout(timer);}
}
