'use client';
const opaque=/^[A-Za-z0-9_-]{43}$/;
const attempt=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Persist only a random attempt ID, indexed by a SHA-256 digest of the
 * high-entropy link. Never persist the link, code, cookie or order data. */
export async function buyerAttemptId(link:string,storage:Pick<Storage,'getItem'|'setItem'>,cryptoProvider:Crypto):Promise<string>{
 if(!opaque.test(link)||!cryptoProvider?.subtle||typeof cryptoProvider.randomUUID!=='function')throw Error('ATTEMPT_UNAVAILABLE');
 const digest=await cryptoProvider.subtle.digest('SHA-256',new TextEncoder().encode(link));
 const name='magenta-buyer-attempt-v2:'+Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
 const existing=storage.getItem(name);
 if(existing!==null){if(!attempt.test(existing))throw Error('ATTEMPT_UNAVAILABLE');return existing;}
 const next=cryptoProvider.randomUUID();if(!attempt.test(next))throw Error('ATTEMPT_UNAVAILABLE');
 storage.setItem(name,next);
 // A rejected or silently disabled storage write cannot protect retries.
 if(storage.getItem(name)!==next)throw Error('ATTEMPT_UNAVAILABLE');
 return next;
}
