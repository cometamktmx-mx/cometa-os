import type { ShippingEvidence, ShippingLedger, ShippingPermit } from './shipping-worker';

/** These SQL names describe review candidates, not installed RPCs.
 * Callers must provide an authorized server-side service client. */
type RpcResult = { data: unknown; error: unknown };
export type ShippingRpc = (name: string, args: Record<string, unknown>) => PromiseLike<RpcResult>;
type Scope = Parameters<ShippingLedger['claim']>[0];
const record = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
const exactKeys = (value: Record<string, unknown>, expected: readonly string[]) =>
  Object.keys(value).length === expected.length && expected.every(k => Object.hasOwn(value, k));
const text = (value: unknown): value is string => typeof value === 'string';
const args = (scope: Scope) => ({p_brand: scope.brandId, p_location: scope.locationId, p_order: scope.orderId, p_job: scope.jobId});

function permit(value: unknown): ShippingPermit {
  const r=record(value),keys=['brandId','locationId','orderId','jobId','attemptId','accountKey','mode','quotationId','rateId','currency','costCents','requestDigest','packageKeys'];
  if (!r || !exactKeys(r, keys) || !text(r.brandId) || !text(r.locationId) || !text(r.orderId) || !text(r.jobId) ||
      !text(r.attemptId) || !text(r.accountKey) || (r.mode !== 'test' && r.mode !== 'live') ||
      !text(r.quotationId) || !text(r.rateId) || !text(r.currency) || !Number.isSafeInteger(r.costCents) ||
      !text(r.requestDigest) || !Array.isArray(r.packageKeys) || !r.packageKeys.every(text)) throw Error('SHIPPING_LEDGER_INVALID');
  return {brandId:r.brandId,locationId:r.locationId,orderId:r.orderId,jobId:r.jobId,attemptId:r.attemptId,
    accountKey:r.accountKey,mode:r.mode,quotationId:r.quotationId,rateId:r.rateId,currency:r.currency,
    costCents:Number(r.costCents),requestDigest:r.requestDigest,packageKeys:[...r.packageKeys]};
}

export function createShippingLedger(rpc: ShippingRpc): ShippingLedger {
  async function call(name: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const result = await rpc(name, params);
    const data = record(result?.data);
    if (result?.error || !data) throw Error('SHIPPING_LEDGER_UNAVAILABLE');
    return data;
  }
  return {
    async claim(scope) {
      const out=await call('store_magenta_shipping_claim_v1',args(scope));
      if (out.state==='NOT_CLAIMED' && exactKeys(out,['state'])) return {kind:'NOT_CLAIMED'};
      if (out.state==='CLAIMED' && exactKeys(out,['state','permit'])) return {kind:'CLAIMED',permit:permit(out.permit)};
      throw Error('SHIPPING_LEDGER_INVALID');
    },
    async markUnknown(scope, attemptId) {
      const out=await call('store_magenta_shipping_mark_unknown_v1',{...args(scope),p_attempt:attemptId});
      if (out.state!=='UNKNOWN' || !exactKeys(out,['state'])) throw Error('SHIPPING_LEDGER_INVALID');
    },
    async complete(scope, claimed, evidence: ShippingEvidence) {
      const out=await call('store_magenta_shipping_complete_v1',{...args(scope),p_attempt:claimed.attemptId,p_evidence:evidence});
      if ((out.state==='RECORDED' || out.state==='REVIEW_REQUIRED') && exactKeys(out,['state'])) return out.state;
      throw Error('SHIPPING_LEDGER_INVALID');
    },
    async readUncertain(scope) {
      const out=await call('store_magenta_shipping_read_uncertain_v1',args(scope));
      if (out.state==='NONE' && exactKeys(out,['state'])) return null;
      if (out.state==='RECORDED' && exactKeys(out,['state'])) return 'RECORDED';
      if (out.state==='UNCERTAIN' && exactKeys(out,['state','permit'])) return permit(out.permit);
      throw Error('SHIPPING_LEDGER_INVALID');
    },
  };
}
