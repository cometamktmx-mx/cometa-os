import 'server-only';
import { createHash } from 'node:crypto';
import { claimOrderNotice, type NoticeRpc } from './order-email-outbox';
import { openNoticeMaterial, type NoticeMaterialKeys } from './order-email-material';
import { sendOrderEmailResend, type OrderEmailResendConfig } from './order-email-resend';

// The Preview scheduler calls this module only through its disabled-by-default
// route. SQL dependencies remain REVIEW_ONLY with no service-role EXECUTE
// grants; deployment and permission review are required before enabling it.
type DispatchConfig = { materialKeys: NoticeMaterialKeys; encryptionKeyId: string; resend: OrderEmailResendConfig };
type Outcome = {state:'EMPTY'|'ACCEPTED'|'REVIEW_REQUIRED'|'UNAVAILABLE'};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest=/^[a-f0-9]{64}$/;
const safeObject=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
// A deadline stops this caller's wait; it does NOT cancel PostgreSQL. If a
// late authorization commits, its durable single-use permit prevents resend.
async function within<T>(operation:PromiseLike<T>,ms:number):Promise<{ok:true;value:T}|{ok:false}>{
 let timer:ReturnType<typeof setTimeout>|undefined;
 try {
  const deadline=new Promise<{ok:false}>(resolve=>{timer=setTimeout(()=>resolve({ok:false}),ms);});
  return await Promise.race([Promise.resolve(operation).then(value=>({ok:true as const,value})).catch(()=>({ok:false as const})),deadline]);
 } finally {if(timer)clearTimeout(timer);}
}

/** Dispatches at most once after a DB-authorized, durable single-use permit.
 * A network failure, uncertain authorization or finish ACK is never retried.
 * The checked state is a snapshot: a later cancellation is a separate event.
 * This function is not a cron or authorization for delivery. */
export async function runAuthorizedNoticeDispatch(rpc:NoticeRpc,brandId:string,noticeId:string,config:DispatchConfig):Promise<Outcome> {
 if(!uuid.test(brandId)||brandId!=='e3e98412-4ece-4cea-bd92-377ebc68a4e7'||!uuid.test(noticeId)||!config||!config.resend||config.resend.replyTo!=='guiasmagenta@gmail.com'||
  typeof config.resend.from!=='string'||/@gmail\.com$/i.test(config.resend.from)||
  !/^[A-Za-z0-9_-]{1,64}$/.test(config.encryptionKeyId))return {state:'UNAVAILABLE'};
 // Only the scoped wrapper is granted to the trusted service in the review
 // candidate; generic cross-brand RPCs remain ungranted.
 const claimRpc:NoticeRpc=(name,args)=>name==='store_customer_notice_claim_v1'&&args.p_brand===brandId
  ?rpc('store_magenta_notice_claim_v1',{p_notice:noticeId}):Promise.resolve({data:null,error:'DENIED'});
 const claimResult=await within(claimOrderNotice(claimRpc,brandId),5000);
 if(!claimResult.ok||!claimResult.value.ok)return {state:'REVIEW_REQUIRED'};
 if(!claimResult.value.value)return {state:'EMPTY'};
 const claim=claimResult.value.value;
 if(claim.id!==noticeId)return {state:'REVIEW_REQUIRED'};
 try {
  const materialResult=await within(rpc('store_magenta_notice_material_v1',{p_notice:claim.id,p_lease:claim.leaseId}),5000);
  if(!materialResult.ok)return {state:'REVIEW_REQUIRED'};
  const materialResponse=materialResult.value;
  const m=materialResponse.data;
  if(materialResponse.error||!safeObject(m)||m.brandId!==brandId||m.noticeId!==claim.id||m.orderId!==claim.orderId||
   m.leaseId!==claim.leaseId||m.leaseUntil!==claim.leaseUntil||m.noticeKind!==claim.noticeKind||m.recipientKey!==claim.recipientKey||
   m.payloadKey!==claim.payloadKey||m.envelopeVersion!==1||m.encryptionKeyId!==config.encryptionKeyId||typeof m.ciphertext!=='string'||
   m.ciphertext.length>180000||!/^[A-Za-z0-9+/=\r\n]+$/.test(m.ciphertext))return {state:'REVIEW_REQUIRED'};
  // PostgreSQL encode(bytea,'base64') wraps long values at 76 columns.
  const base64=m.ciphertext.replace(/[\r\n]/g,'');
  const bytes=Buffer.from(base64,'base64');
  if(!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)||bytes.toString('base64')!==base64)return {state:'REVIEW_REQUIRED'};
  const opened=openNoticeMaterial(brandId,claim.orderId,bytes,config.materialKeys);
  // Preview may send only to the expressly approved test mailbox.
  if(opened.material.to!=='guiasmagenta@gmail.com'||opened.recipientKey!==claim.recipientKey||opened.payloadKey!==claim.payloadKey)return {state:'REVIEW_REQUIRED'};
  // Monotonic request time covers the entire roundtrip; the DB requires at
  // least 15s on its clock and the transport timeout is 10s. A slow or lost
  // authorization response cannot start an external request.
  const started=performance.now();
  const permitResult=await within(rpc('store_magenta_notice_authorize_v1',{p_notice:claim.id,p_lease:claim.leaseId,
   p_email:opened.material.to,p_recipient_key:opened.recipientKey,p_payload_key:opened.payloadKey,
   p_link_key:opened.linkKey,p_code_key:opened.codeKey}),5000);
  if(!permitResult.ok)return {state:'REVIEW_REQUIRED'};
  const permit=permitResult.value;
  const elapsed=performance.now()-started;
  if(permit.error||!safeObject(permit.data)||permit.data.brandId!==brandId||permit.data.noticeId!==claim.id||
   permit.data.leaseId!==claim.leaseId||permit.data.leaseUntil!==claim.leaseUntil||
   typeof permit.data.authorizedAt!=='string'||!Number.isFinite(Date.parse(permit.data.authorizedAt))||
   !Number.isFinite(elapsed)||elapsed<0||elapsed>2500||Date.parse(claim.leaseUntil)-Date.now()<12000)
   return {state:'REVIEW_REQUIRED'};
  const idempotency=createHash('sha256').update(JSON.stringify(['store-notice-v1',brandId,claim.id,claim.payloadKey])).digest('hex');
  const sent=await sendOrderEmailResend(config.resend,{to:opened.material.to,subject:opened.material.subject,text:opened.material.text},idempotency);
  const outcome=sent.state==='ACCEPTED'&&digest.test(sent.providerKey)?'ACCEPTED':'UNKNOWN';
  const finishResult=await within(rpc('store_magenta_notice_finish_v1',{p_notice:claim.id,p_lease:claim.leaseId,
   p_outcome:outcome,p_provider_key:outcome==='ACCEPTED'&&sent.state==='ACCEPTED'?sent.providerKey:null}),5000);
  if(!finishResult.ok)return {state:'REVIEW_REQUIRED'};
  const finished=finishResult.value;
  if(finished.error||finished.data!==true)return {state:'REVIEW_REQUIRED'};
  return {state:outcome==='ACCEPTED'?'ACCEPTED':'REVIEW_REQUIRED'};
 }catch{return {state:'REVIEW_REQUIRED'};}
}
