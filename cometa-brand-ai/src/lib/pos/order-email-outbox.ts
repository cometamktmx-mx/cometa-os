import { decideOrderEmail, type NoticeInput } from '../../../packages/own-storefront/order-email-policy';

// REVIEW ONLY: adapter for dependency-injected tests and later server wiring.
// It does not connect to a database, load configuration, send mail or expose
// an API. Authentication and brand/recipient resolution belong to its caller.
type RpcResult = { data: unknown; error: unknown };
export type NoticeRpc = (name: string, args: Record<string, unknown>) => PromiseLike<RpcResult>;
type Result<T> = { ok: true; value: T } | { ok: false; code: 'NOT_ELIGIBLE' | 'UNAVAILABLE' | 'STATE_UNKNOWN' };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = /^[a-f0-9]{64}$/;

/** The caller must load persisted brand-scoped records and derive both HMACs
 * privately. The reviewed SQL candidate derives refund deduplication identity
 * from the reconciled finance ledger, never from a client-supplied key. */
export async function enqueueOrderNotice(rpc: NoticeRpc, input: NoticeInput, sourceEventId: string, payloadKey: string): Promise<Result<string>> {
  const decision = decideOrderEmail(input);
  if (!decision || !digest.test(payloadKey)) return { ok: false, code: 'NOT_ELIGIBLE' };
  const refund = decision.kind === 'REFUND_CONFIRMED';
  if (refund ? input.event.source !== 'store_payment_events' || !/^evt_[A-Za-z0-9]+$/.test(sourceEventId)
    : input.event.source !== 'store_order_events' || !uuid.test(sourceEventId)) return { ok: false, code: 'NOT_ELIGIBLE' };
  try {
    const common = {
      p_brand: input.brandId, p_order: input.order.id, p_event: sourceEventId,
      p_recipient_key: input.recipientKey, p_payload_key: payloadKey,
    };
    const response = await rpc(refund ? 'store_customer_notice_enqueue_refund_v1' : 'store_customer_notice_enqueue_v1',
      refund ? common : { ...common, p_kind: decision.kind });
    if (response.error || typeof response.data !== 'string' || !uuid.test(response.data)) return { ok: false, code: 'STATE_UNKNOWN' };
    return { ok: true, value: response.data };
  } catch { return { ok: false, code: 'STATE_UNKNOWN' }; }
}

export type ClaimedNotice = { id: string; brandId: string; orderId: string; noticeKind: string; recipientKey: string;
  payloadKey: string; leaseId: string; leaseUntil: string; attempt: number };

/** Claiming is not permission to transmit: the caller still must check the
 * frozen payload, current order and approved recipient/provider policy. The
 * local expiry check only rejects obviously stale responses; server time and
 * the current lease must still be verified before any transmission. */
export async function claimOrderNotice(rpc: NoticeRpc, brandId: string): Promise<Result<ClaimedNotice | null>> {
  if (!uuid.test(brandId)) return { ok: false, code: 'NOT_ELIGIBLE' };
  try {
    const response = await rpc('store_customer_notice_claim_v1', { p_brand: brandId });
    if (response.error) return { ok: false, code: 'STATE_UNKNOWN' };
    if (response.data === null) return { ok: true, value: null };
    if (!response.data || typeof response.data !== 'object' || Array.isArray(response.data)) return { ok: false, code: 'STATE_UNKNOWN' };
    const n = response.data as Record<string, unknown>;
    const now = Date.now();
    if (!Number.isFinite(now)) return { ok: false, code: 'STATE_UNKNOWN' };
    if (n.brandId !== brandId || typeof n.id !== 'string' || !uuid.test(n.id) || typeof n.orderId !== 'string' || !uuid.test(n.orderId) ||
        typeof n.leaseId !== 'string' || !uuid.test(n.leaseId) || typeof n.leaseUntil !== 'string' || !Number.isFinite(Date.parse(n.leaseUntil)) ||
        Date.parse(n.leaseUntil) <= now ||
        typeof n.recipientKey !== 'string' || !digest.test(n.recipientKey) || typeof n.payloadKey !== 'string' || !digest.test(n.payloadKey) ||
        !['PAYMENT_CONFIRMED', 'PICKUP_READY', 'ORDER_CANCELLED', 'REFUND_CONFIRMED'].includes(String(n.noticeKind)) ||
        !Number.isInteger(n.attempt) || Number(n.attempt) < 1 || Number(n.attempt) > 3) return { ok: false, code: 'STATE_UNKNOWN' };
    return { ok: true, value: n as ClaimedNotice };
  } catch { return { ok: false, code: 'STATE_UNKNOWN' }; }
}

/** No automatic retry after an RPC error: the commit may already have won. */
export async function finishOrderNotice(rpc: NoticeRpc, brandId: string, id: string, leaseId: string,
  outcome: 'ACCEPTED' | 'NOT_ACCEPTED' | 'UNKNOWN', providerKey: string | null): Promise<Result<boolean>> {
  if (![brandId,id,leaseId].every(v => uuid.test(v)) || !['ACCEPTED','NOT_ACCEPTED','UNKNOWN'].includes(outcome) ||
      (outcome === 'ACCEPTED' ? typeof providerKey !== 'string' || !digest.test(providerKey) : providerKey !== null))
    return { ok: false, code: 'NOT_ELIGIBLE' };
  try {
    const response = await rpc('store_customer_notice_finish_v1', { p_brand: brandId, p_id: id, p_lease: leaseId,
      p_outcome: outcome, p_provider_key: providerKey });
    if (response.error || typeof response.data !== 'boolean') return { ok: false, code: 'STATE_UNKNOWN' };
    return { ok: true, value: response.data };
  } catch { return { ok: false, code: 'STATE_UNKNOWN' }; }
}
