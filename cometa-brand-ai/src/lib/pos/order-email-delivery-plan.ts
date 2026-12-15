import 'server-only';
import { decideOrderEmail, type CustomerNotice, type NoticeInput } from '../../../packages/own-storefront/order-email-policy';
import type { ClaimedNotice } from './order-email-outbox';

// Preparation only: never imports a mail provider, creates buyer access or
// starts an outbox worker. Caller must load both snapshots authoritatively;
// neither the snapshot nor the resulting plan authorizes a delivery.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = /^[a-f0-9]{64}$/;
export type PlanInput = {
  claim: ClaimedNotice;
  // Loaded by trusted server code for this exact outbox row, never a request body.
  claimedRowId: string;
  notice: NoticeInput;
  // Computed from the frozen content by trusted server code; never a raw address.
  computedPayloadKey: string;
  // A database timestamp included with the same server snapshot; merely a
  // stale-response filter, not an atomic authorization to transmit.
  observedDatabaseTime: string;
};
export type DeliveryPlan =
  | { state: 'REQUIRES_SERVER_REVALIDATION'; kind: CustomerNotice }
  | { state: 'REVIEW_REQUIRED' };
const review = (): DeliveryPlan => ({ state: 'REVIEW_REQUIRED' });

export function planOrderNoticeDelivery(value: PlanInput): DeliveryPlan {
  try {
    if (!value || typeof value !== 'object' || !value.claim || !value.notice) return review();
    const { claim, notice, claimedRowId, computedPayloadKey, observedDatabaseTime } = value;
    if (!uuid.test(claim.id) || !uuid.test(claim.leaseId) || !uuid.test(claim.brandId) || !uuid.test(claim.orderId) ||
        claim.id !== claimedRowId || !digest.test(claim.recipientKey) || !digest.test(claim.payloadKey) ||
        !digest.test(computedPayloadKey) || computedPayloadKey !== claim.payloadKey ||
        !Number.isInteger(claim.attempt) || claim.attempt < 1 || claim.attempt > 3 ||
        claim.brandId !== notice.brandId || claim.orderId !== notice.order?.id || claim.recipientKey !== notice.recipientKey) return review();
    const observed = Date.parse(observedDatabaseTime), expires = Date.parse(claim.leaseUntil);
    if (!Number.isFinite(observed) || !Number.isFinite(expires) || expires <= observed) return review();
    const decision = decideOrderEmail(notice);
    if (!decision || decision.kind !== claim.noticeKind) return review();
    return { state: 'REQUIRES_SERVER_REVALIDATION', kind: decision.kind };
  } catch { return review(); }
}

// These are internal normalized labels, not a provider webhook parser.
// Authentication, event identity, durable deduplication, ordering and mapping
// from a real provider must be implemented at a separate verified boundary.
export type DeliveryDisplay = 'pendiente' | 'enviando' | 'aceptado' | 'entregado' | 'rebotado' | 'fallido' | 'requiere revisión' | 'desconocido';
export function deliveryDisplayState(value: unknown): DeliveryDisplay {
  switch (value) {
    case 'PENDING': case 'RETRY': return 'pendiente';
    case 'PROCESSING': return 'enviando';
    case 'ACCEPTED': return 'aceptado';
    case 'DELIVERED': return 'entregado';
    case 'BOUNCED': return 'rebotado';
    case 'FAILED': return 'fallido';
    case 'REVIEW_REQUIRED': return 'requiere revisión';
    default: return 'desconocido';
  }
}
