// Only opaque operation metadata is persisted. Never persist documents, tokens,
// session IDs or the editorial draft here. The server revalidates the actor.
export type AppearanceAttemptLocal = {attemptId:string;kind:'SAVE'|'REBASE'|'PUBLISH';revision:number;brandRevision:number};
const key=(owner:string)=>`cometa:appearance-attempt:v1:${owner}`;
export function readAppearanceAttempt(owner:string):AppearanceAttemptLocal|null {
  const raw=sessionStorage.getItem(key(owner));if(raw===null)return null;
  const value:unknown=JSON.parse(raw);
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('ATTEMPT_METADATA_INVALID');
  const v=value as Record<string,unknown>;
  if(Object.keys(v).sort().join(',')!=='attemptId,brandRevision,kind,revision'||typeof v.attemptId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v.attemptId)||!['SAVE','REBASE','PUBLISH'].includes(String(v.kind))||!Number.isSafeInteger(v.revision)||Number(v.revision)<0||!Number.isSafeInteger(v.brandRevision)||Number(v.brandRevision)<0)throw Error('ATTEMPT_METADATA_INVALID');
  return v as AppearanceAttemptLocal;
}
export function writeAppearanceAttempt(owner:string,value:AppearanceAttemptLocal):void {
  if(readAppearanceAttempt(owner))throw Error('ATTEMPT_UNRESOLVED');
  sessionStorage.setItem(key(owner),JSON.stringify(value));
  if(readAppearanceAttempt(owner)?.attemptId!==value.attemptId)throw Error('ATTEMPT_PERSIST_FAILED');
}
export function clearAppearanceAttempt(owner:string,id:string):void {
  if(readAppearanceAttempt(owner)?.attemptId!==id)throw Error('ATTEMPT_CHANGED');
  sessionStorage.removeItem(key(owner));
  if(readAppearanceAttempt(owner)!==null)throw Error('ATTEMPT_CLEAR_FAILED');
}
