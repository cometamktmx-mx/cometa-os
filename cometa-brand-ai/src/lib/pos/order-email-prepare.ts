import 'server-only';
import {randomBytes,randomInt} from 'node:crypto';
import {decideOrderEmail,type NoticeInput,type CustomerNotice} from '../../../packages/own-storefront/order-email-policy';
import {sealNoticeMaterial,type NoticeMaterialKeys} from './order-email-material';
import type {NoticeRpc} from './order-email-outbox';

// Server-only preparation. No route, job, key loader or delivery is enabled.
// `facts` must be loaded from authoritative server records, never request body;
// the reviewed SQL independently checks the order, email, source and status.
type Facts=Omit<NoticeInput,'recipientKey'>;
type Config={origin:string;encryptionKeyId:string;keys:NoticeMaterialKeys};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// These describe the recorded event; the link shows the current state, which
// may have changed after the authorization transaction committed.
const messages:Record<CustomerNotice,string>={PAYMENT_CONFIRMED:'Se registró la confirmación de tu pago.',PICKUP_READY:'Se registró que tu pedido estaba listo para recoger.',ORDER_CANCELLED:'Se registró la cancelación de tu pedido.',REFUND_CONFIRMED:'Se confirmó un reembolso de tu pedido.'};
// Stops waiting but cannot cancel the server transaction. A late commit is
// UNKNOWN and must be reconciled; never repeat preparation automatically.
async function within<T>(operation:PromiseLike<T>):Promise<{ok:true;value:T}|{ok:false}>{
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{
  return await Promise.race([Promise.resolve(operation).then(value=>({ok:true as const,value})).catch(()=>({ok:false as const})),
   new Promise<{ok:false}>(resolve=>{timer=setTimeout(()=>resolve({ok:false}),5000);})]);
 }finally{if(timer)clearTimeout(timer);}
}
export async function prepareOrderNotice(rpc:NoticeRpc,facts:Facts,sourceId:string,email:string,config:Config):Promise<{state:'PREPARED'|'EXISTS';noticeId:string}|{state:'REVIEW_REQUIRED'}>{
 try{
  const u=new URL(config.origin);
  if(email!=='guiasmagenta@gmail.com'||u.origin!==config.origin||u.protocol!=='https:'||u.host!==u.hostname||
   !/^magenta-storefront-launch-test-[a-z0-9-]{1,40}-cometa-os-s-projects\.vercel\.app$/.test(u.hostname)||
   u.username||u.password||u.pathname!=='/'||u.search||u.hash||
   !/^[A-Za-z0-9_-]{1,64}$/.test(config.encryptionKeyId)||!uuid.test(facts.brandId)||facts.brandId!=='e3e98412-4ece-4cea-bd92-377ebc68a4e7'||!uuid.test(facts.order.id))return {state:'REVIEW_REQUIRED'};
  const link=randomBytes(32).toString('base64url'),code=String(randomInt(1000000)).padStart(6,'0');
  const preliminary=decideOrderEmail({...facts,recipientKey:'a'.repeat(64)});
  if(!preliminary)return {state:'REVIEW_REQUIRED'};
  const subject='Actualización de tu pedido';
  const text=`${messages[preliminary.kind]}\n\nConsulta el estado actual de tu pedido: ${u.origin}/pedidos/acceso#${link}\nCódigo: ${code}\n\nSi necesitas ayuda, escribe a guiasmagenta@gmail.com.`;
  const sealed=sealNoticeMaterial(facts.brandId,facts.order.id,{to:email,subject,text,link,code},config.keys);
  const decision=decideOrderEmail({...facts,recipientKey:sealed.recipientKey});
  if(!decision||decision.kind!==preliminary.kind)return {state:'REVIEW_REQUIRED'};
  const refund=decision.kind==='REFUND_CONFIRMED';
  if(refund?!/^evt_[A-Za-z0-9]+$/.test(sourceId):!uuid.test(sourceId))return {state:'REVIEW_REQUIRED'};
  const prepared=await within(rpc('store_magenta_notice_prepare_v1',{p_order:facts.order.id,
   p_event:refund?null:sourceId,p_payment_event:refund?sourceId:null,p_kind:decision.kind,p_email:email,
   p_recipient_key:sealed.recipientKey,p_payload_key:sealed.payloadKey,p_link_key:sealed.linkKey,p_code_key:sealed.codeKey,
   p_key_id:config.encryptionKeyId,p_ciphertext:'\\x'+sealed.ciphertext.toString('hex')}));
  if(!prepared.ok)return {state:'REVIEW_REQUIRED'};
  const result=prepared.value;
  if(result.error||!result.data||typeof result.data!=='object'||Array.isArray(result.data))return {state:'REVIEW_REQUIRED'};
  const row=result.data as Record<string,unknown>;
  if(typeof row.noticeId!=='string'||!uuid.test(row.noticeId)||!['PREPARED','EXISTS'].includes(String(row.state)))return {state:'REVIEW_REQUIRED'};
  return {state:row.state as 'PREPARED'|'EXISTS',noticeId:row.noticeId};
 }catch{return {state:'REVIEW_REQUIRED'};}
}
