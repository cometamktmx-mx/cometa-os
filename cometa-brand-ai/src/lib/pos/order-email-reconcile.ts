// A projection, not proof that no in-flight write or send exists. Never accept
// provider references, recipients, message contents or arbitrary DB fields.
export type NoticeObservation = {
  id:string; kind:'PAYMENT_CONFIRMED'|'PICKUP_READY'|'ORDER_CANCELLED'|'REFUND_CONFIRMED';
  state:'REVIEW_REQUIRED'|'ACCEPTED'|'DELIVERED'|'BOUNCED'|'FAILED'|'SUPPRESSED';
  createdAt:string; updatedAt:string;
};
export type NoticeObservations = {observedAt:string;truncated:boolean;notices:NoticeObservation[]};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const kinds=['PAYMENT_CONFIRMED','PICKUP_READY','ORDER_CANCELLED','REFUND_CONFIRMED'];
const states=['REVIEW_REQUIRED','ACCEPTED','DELIVERED','BOUNCED','FAILED','SUPPRESSED'];
const record=(value:unknown):Record<string,unknown>|null=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:null;
const date=(value:unknown):value is string=>typeof value==='string'&&value.length<=40&&Number.isFinite(Date.parse(value));
export function projectNoticeObservations(value:unknown):NoticeObservations {
 const root=record(value);
 if(!root||!date(root.observedAt)||typeof root.truncated!=='boolean'||!Array.isArray(root.notices)||root.notices.length>100)throw Error('NOTICE_OBSERVATION_INVALID');
 const notices=root.notices.map(value=>{
  const row=record(value);
  if(!row||typeof row.id!=='string'||!uuid.test(row.id)||typeof row.kind!=='string'||!kinds.includes(row.kind)||
   typeof row.state!=='string'||!states.includes(row.state)||!date(row.createdAt)||!date(row.updatedAt))throw Error('NOTICE_OBSERVATION_INVALID');
  return {id:row.id,kind:row.kind,state:row.state,createdAt:row.createdAt,updatedAt:row.updatedAt} as NoticeObservation;
 });
 return {observedAt:root.observedAt,truncated:root.truncated,notices};
}
