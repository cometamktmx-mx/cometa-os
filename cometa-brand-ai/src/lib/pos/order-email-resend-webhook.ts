import 'server-only';
import {createHmac,timingSafeEqual} from 'node:crypto';

// Svix documents signing the exact bytes of id + '.' + timestamp + '.' + raw
// payload. No caller-provided Boolean constitutes signature verification.
// https://docs.svix.com/receiving/verifying-payloads/how-manual
export function verifyResendWebhook(raw:Uint8Array,headers:Headers,secret:string,nowMs=Date.now()):boolean{
 try{
  if(!Number.isFinite(nowMs)||raw.byteLength>65536||!/^whsec_[A-Za-z0-9+/]+={0,2}$/.test(secret))return false;
  const encoded=secret.slice(6),key=Buffer.from(encoded,'base64');
  if(key.length<16||key.toString('base64').replace(/=+$/,'')!==encoded.replace(/=+$/,''))return false;
  const id=headers.get('svix-id'),stamp=headers.get('svix-timestamp'),signature=headers.get('svix-signature');
  if(!id||!/^[A-Za-z0-9_-]{1,128}$/.test(id)||!stamp||!/^[0-9]{1,12}$/.test(stamp)||!signature||signature.length>4096)return false;
  const seconds=Number(stamp);if(!Number.isSafeInteger(seconds)||Math.abs(Math.floor(nowMs/1000)-seconds)>300)return false;
  const expected=createHmac('sha256',key).update(`${id}.${stamp}.`,'utf8').update(raw).digest();
  const candidates=signature.trim().split(/\s+/);if(candidates.length>16)return false;
  let valid=false;
  for(const candidate of candidates){
   if(!candidate.startsWith('v1,'))continue;
   const encodedSig=candidate.slice(3);if(!/^[A-Za-z0-9+/]+={0,2}$/.test(encodedSig))continue;
   const received=Buffer.from(encodedSig,'base64');
   if(received.length!==expected.length||received.toString('base64').replace(/=+$/,'')!==encodedSig.replace(/=+$/,''))continue;
   if(timingSafeEqual(received,expected))valid=true;
  }
  return valid;
 }catch{return false;}
}

type Delivery={eventKey:string;providerKey:string;kind:'DELIVERED'|'BOUNCED'|'FAILED';occurredAt:string};
const email=/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const hmac=(key:Buffer|string,domain:string,value:string)=>createHmac('sha256',key).update(domain).update('\0').update(value).digest('hex');
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
function mailbox(value:string):string|null{
 if(email.test(value))return value;
 const m=/^[^<>\r\n]{1,200}<([^\s<>]+)>$/.exec(value);
 return m&&email.test(m[1])?m[1]:null;
}

/** Call only after signature verification with this brand's dedicated endpoint
 * secret. Known nonterminal/unsupported events are ignored, not labeled failed.
 * An event key and provider reference are opaque HMACs; no payload is stored. */
export function parseResendDelivery(raw:Uint8Array,headers:Headers,eventKey:Buffer,providerKey:string,expectedFrom:string):Delivery|'IGNORED'|null{
 try{
  if(!Buffer.isBuffer(eventKey)||eventKey.length!==32||Buffer.byteLength(providerKey,'utf8')<32||
   !email.test(expectedFrom)||/@gmail\.com$/i.test(expectedFrom))return null;
  const id=headers.get('svix-id');if(!id||!/^[A-Za-z0-9_-]{1,128}$/.test(id))return null;
  const parsed:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));
  if(!record(parsed)||typeof parsed.type!=='string'||!record(parsed.data))return null;
  const kind=parsed.type==='email.delivered'?'DELIVERED':parsed.type==='email.bounced'?'BOUNCED':parsed.type==='email.failed'?'FAILED':null;
  if(!kind)return 'IGNORED';
  const data=parsed.data;
  if(typeof data.email_id!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(data.email_id)||typeof data.from!=='string'||
   mailbox(data.from)?.toLowerCase()!==expectedFrom.toLowerCase()||!Array.isArray(data.to)||data.to.length!==1||
   typeof data.to[0]!=='string'||data.to[0].toLowerCase()!=='guiasmagenta@gmail.com'||
   typeof parsed.created_at!=='string'||!Number.isFinite(Date.parse(parsed.created_at)))return null;
  return {eventKey:hmac(eventKey,'magenta-order-notice-resend-event-v1',id),
   providerKey:hmac(providerKey,'magenta-order-notice-resend-reference-v1',data.email_id),kind,occurredAt:new Date(parsed.created_at).toISOString()};
 }catch{return null;}
}
