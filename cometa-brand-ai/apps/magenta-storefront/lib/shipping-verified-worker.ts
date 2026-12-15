import 'server-only';
import { openQuoteSnapshot, type QuoteSnapshotData, type QuoteSnapshotKeys, type QuoteSnapshotScope, type SealedQuoteSnapshot } from './carrier-quote-snapshot';
import { createShippingLedger, type ShippingRpc } from './shipping-ledger';
import { reconcileShipping, type ShippingEvidence, type ShippingLedger, type ShippingPermit, type ShippingWorkerResult } from './shipping-worker';

type Scope = Parameters<ShippingLedger['claim']>[0];
type Environment = 'sandbox' | 'production';
/** Must be read from an authorized server-side tenant/account binding, never
 * constructed from a buyer, a webhook body, or an unauthenticated request. */
export type VerifiedShippingBinding = { brandId:string; brandSlug:string; locationId:string; carrierAccountKey:string; carrierEnvironment:Environment };
/** The reader must atomically resolve order -> selected quote -> snapshot in
 * this scope. These IDs are compared again; the loader is a security boundary. */
export type BoundQuoteSnapshot = Scope & { quote:QuoteSnapshotScope; envelope:SealedQuoteSnapshot; quoteExpiresAt:string };
export type SnapshotReader = (scope:Scope,permit:ShippingPermit) => Promise<BoundQuoteSnapshot | null>;
export type SnapshotKeyReader = (keyId:string) => Promise<QuoteSnapshotKeys | null>;
/** Trusted read-only adapter only: it must never submit, reprice or reissue a
 * shipment. No concrete provider or network transport is configured here. */
export type VerifiedCarrierLookup = (permit:ShippingPermit)=>Promise<ShippingEvidence|null>;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hex=/^[0-9a-f]{64}$/;
function bound(binding:VerifiedShippingBinding,scope:Scope,permit?:ShippingPermit):boolean {
 if(!binding || !scope || typeof binding.brandId!=='string' || !uuid.test(binding.brandId) ||
   typeof binding.locationId!=='string' || !uuid.test(binding.locationId) ||
   ![scope.brandId,scope.locationId,scope.orderId,scope.jobId].every(value=>typeof value==='string' && uuid.test(value)) ||
   !['magenta-preview','magenta-fitwear'].includes(binding.brandSlug) ||
   typeof binding.carrierAccountKey!=='string' || !hex.test(binding.carrierAccountKey) ||
   !['sandbox','production'].includes(binding.carrierEnvironment) || scope.brandId!==binding.brandId ||
   scope.locationId!==binding.locationId || scope.jobId!==scope.orderId) return false;
 if(!permit)return true;
 return permit.brandId===scope.brandId && permit.locationId===scope.locationId && permit.orderId===scope.orderId &&
  permit.jobId===scope.jobId && permit.accountKey===binding.carrierAccountKey &&
  (permit.mode==='test' ? binding.carrierEnvironment==='sandbox' : permit.mode==='live' && binding.carrierEnvironment==='production');
}
function exactPackageKeys(a:unknown,b:unknown):boolean {
 return Array.isArray(a) && Array.isArray(b) && a.length>0 && a.length===b.length &&
  a.every((v,i)=>typeof v==='string' && v===b[i]);
}
/** Parse an explicit ISO offset while retaining microseconds. Millisecond-only
 * comparison can miss a slightly later internal expiry. The timestamp must
 * come from the scope-bound quote row, not from browser/provider input. */
function instantMicros(value:unknown):bigint|null {
 if(typeof value!=='string')return null;
 const match=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
 if(!match)return null;
 const frac=(match[7]??'').padEnd(6,'0'),zone=match[8],timestamp=Date.parse(value);
 if(!Number.isSafeInteger(timestamp))return null;
 let offset=0;
 if(zone!=='Z'){
  const hours=Number(zone.slice(1,3)),minutes=Number(zone.slice(4,6));
  if(hours>23||minutes>59)return null;
  offset=(hours*60+minutes)*(zone[0]==='+'?1:-1);
 }
 const local=new Date(timestamp+offset*60000);
 if(local.getUTCFullYear()!==Number(match[1])||local.getUTCMonth()+1!==Number(match[2])||local.getUTCDate()!==Number(match[3])||
    local.getUTCHours()!==Number(match[4])||local.getUTCMinutes()!==Number(match[5])||local.getUTCSeconds()!==Number(match[6])||
    local.getUTCMilliseconds()!==Number(frac.slice(0,3)))return null;
 return BigInt(timestamp)*BigInt(1000)+BigInt(frac.slice(3));
}
/** Validating this snapshot is necessary but is NOT authorization to buy:
 * street/contact, carrier parcel mapping, financial state and a reviewed
 * provider operation must be established independently. */
export async function validateQuoteSnapshotForPermit(
 binding:VerifiedShippingBinding, scope:Scope, permit:ShippingPermit, readSnapshot:SnapshotReader, readKeys:SnapshotKeyReader,
 now:()=>number=Date.now,
):Promise<QuoteSnapshotData|null> {
 try {
  if(!bound(binding,scope,permit))return null;
  const row=await readSnapshot(scope,permit);
  if(!row || row.brandId!==scope.brandId || row.locationId!==scope.locationId || row.orderId!==scope.orderId || row.jobId!==scope.jobId ||
     !row.quote || !row.envelope || row.quote.brandSlug!==binding.brandSlug || row.quote.carrierAccountKey!==binding.carrierAccountKey ||
     row.quote.carrierEnvironment!==binding.carrierEnvironment || row.quote.providerQuoteId!==permit.quotationId ||
     row.quote.providerRateId!==permit.rateId || row.quote.providerCostCents!==permit.costCents || row.quote.currency!==permit.currency ||
     row.envelope.requestDigest!==permit.requestDigest || !exactPackageKeys(row.envelope.packageKeys,permit.packageKeys))return null;
  const keys=await readKeys(row.envelope.keyId);if(!keys)return null;
  const value=openQuoteSnapshot(row.quote,row.envelope,keys);
  const providerExpiry=instantMicros(row.quote.providerExpiresAt),internalExpiry=instantMicros(row.quoteExpiresAt),at=now();
  if(providerExpiry===null||internalExpiry===null||!Number.isSafeInteger(at)||internalExpiry>providerExpiry||
     internalExpiry<=BigInt(at)*BigInt(1000)||providerExpiry<=BigInt(at)*BigInt(1000)||value.parcels.length!==permit.packageKeys.length)return null;
  return value;
 }catch{return null;}
}

/** Read-only server composition, not a route or scheduler. Recovery must not
 * depend on still having a valid quote or decryption key. The caller must use
 * a dedicated scoped DB identity and authenticate the lookup account. */
export function createVerifiedShippingReconciler(
 rpc:ShippingRpc,binding:VerifiedShippingBinding,lookup:VerifiedCarrierLookup,
):(scope:Scope)=>Promise<ShippingWorkerResult> {
 const ledger=createShippingLedger(rpc);
 return async scope=>{
  if(!bound(binding,scope))return 'REVIEW_REQUIRED';
  return reconcileShipping(scope,ledger,{sendOnce:async()=>null,lookup:async permit=>bound(binding,scope,permit)?lookup(permit):null});
 };
}
