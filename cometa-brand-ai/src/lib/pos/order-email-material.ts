import 'server-only';
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { buyerChallengeKeys } from '../../../apps/magenta-storefront/lib/buyer-notice-session';

// Only trusted server-side callers hold these keys; never return them to UI or
// logs. There is no environment loader, persistent key, route or scheduler.
export type NoticeMaterialKeys = { encryption: Buffer; recipient: Buffer; payload: Buffer; link: Buffer; code: Buffer };
export type NoticeMaterial = { to: string; subject: string; text: string; link: string; code: string };
const email=/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const opaque=/^[A-Za-z0-9_-]{43}$/;
function validKeys(k: NoticeMaterialKeys): boolean {
 const all=[k?.encryption,k?.recipient,k?.payload,k?.link,k?.code];
 return all.every(x=>Buffer.isBuffer(x)&&x.length===32) && all.every((x,i)=>all.slice(i+1).every(y=>!x.equals(y)));
}
function validMaterial(v: NoticeMaterial): boolean {
 return !!v && typeof v.to==='string' && v.to===v.to.trim() && v.to.length<=254 && email.test(v.to) &&
  typeof v.subject==='string' && v.subject.trim().length>0 && v.subject.length<=200 && !/[\r\n]/.test(v.subject) &&
  typeof v.text==='string' && v.text.trim().length>0 && v.text.length<=100000 &&
  typeof v.link==='string' && opaque.test(v.link) && Buffer.from(v.link,'base64url').toString('base64url')===v.link &&
  typeof v.code==='string' && /^[0-9]{6}$/.test(v.code) && v.text.includes(v.link) && v.text.includes(v.code);
}
const hmac=(k:Buffer,domain:string,value:string)=>createHmac('sha256',k).update(domain).update('\0').update(value).digest('hex');
const aad=(brand:string,id:string)=>Buffer.from(JSON.stringify(['store-notice-material-v1',brand,id]),'utf8');
function keysFor(v:NoticeMaterial,k:NoticeMaterialKeys) {
 const challenge=buyerChallengeKeys(v.link,v.code,k.link,k.code);
 if(!challenge)throw Error('MATERIAL_INVALID');
 return {recipientKey:hmac(k.recipient,'store-notice-recipient-v1',v.to),
  payloadKey:hmac(k.payload,'store-notice-payload-v1',JSON.stringify([v.to,v.subject,v.text,v.link,v.code])),
  linkKey:challenge.link,codeKey:challenge.code};
}
/** Fresh IV per envelope; the output may be stored only in the reviewed table. */
export function sealNoticeMaterial(brand:string,id:string,v:NoticeMaterial,k:NoticeMaterialKeys) {
 if(!uuid.test(brand)||!uuid.test(id)||!validKeys(k)||!validMaterial(v))throw Error('MATERIAL_INVALID');
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',k.encryption,iv);cipher.setAAD(aad(brand,id));
 const content=Buffer.from(JSON.stringify([v.to,v.subject,v.text,v.link,v.code]),'utf8');
 const encrypted=Buffer.concat([cipher.update(content),cipher.final()]);
 return {ciphertext:Buffer.concat([Buffer.from([1]),iv,cipher.getAuthTag(),encrypted]),...keysFor(v,k)};
}
/** Authenticated decryption binds ciphertext to the exact brand and order;
 * the database additionally binds its immutable row and HMAC to one notice. */
export function openNoticeMaterial(brand:string,id:string,bytes:Buffer,k:NoticeMaterialKeys) {
 if(!uuid.test(brand)||!uuid.test(id)||!validKeys(k)||!Buffer.isBuffer(bytes)||bytes.length<30||bytes.length>131072||bytes[0]!==1)throw Error('MATERIAL_INVALID');
 try {
  const d=createDecipheriv('aes-256-gcm',k.encryption,bytes.subarray(1,13));d.setAAD(aad(brand,id));d.setAuthTag(bytes.subarray(13,29));
  const raw=JSON.parse(Buffer.concat([d.update(bytes.subarray(29)),d.final()]).toString('utf8')) as unknown;
  if(!Array.isArray(raw)||raw.length!==5||raw.some(x=>typeof x!=='string'))throw Error();
  const v:NoticeMaterial={to:raw[0],subject:raw[1],text:raw[2],link:raw[3],code:raw[4]};
  if(!validMaterial(v))throw Error();
  return {material:v,...keysFor(v,k)};
 }catch{throw Error('MATERIAL_INVALID');}
}
