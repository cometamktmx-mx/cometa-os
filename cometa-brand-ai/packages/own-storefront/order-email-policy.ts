import { createHash } from 'node:crypto';

// Local preparation only: this is not an authorization boundary, mailer,
// outbox, or proof that an event was verified. Its future caller must load
// authenticated brand-scoped records from the server and persist the decision
// atomically before any delivery is attempted.
export type CustomerNotice = 'PAYMENT_CONFIRMED' | 'PICKUP_READY' | 'ORDER_CANCELLED' | 'REFUND_CONFIRMED';
type OrderState = {
  id: string;
  brandId: string;
  status: string;
  deliveryMethod: string;
  preparationStatus: string;
  deliveryStatus: string;
  totalCents: number;
  currency: string;
};
type OrderEvent = {
  source: 'store_order_events';
  orderId: string;
  brandId: string;
  kind: string;
  detail: { payment?: unknown; preparation?: unknown; delivery?: unknown };
};
type RefundEvent = {
  source: 'store_payment_events';
  orderId: string;
  brandId: string;
  kind: 'REFUND';
  // Opaque keyed digest of the provider refund identity, produced by the
  // trusted server. Several provider events for one refund must share it.
  refundKey: string;
  eventStatus: string;
  effectiveStatus: string;
  amountCents: number;
  currency: string;
};
export type NoticeInput = {
  brandId: string;
  order: OrderState;
  event: OrderEvent | RefundEvent;
  // Opaque keyed digest supplied by trusted server, never the raw address.
  recipientKey: string;
};
export type NoticeDecision = { kind: CustomerNotice; deduplicationKey: string };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const opaque = /^[a-f0-9]{64}$/;

/** Fail closed until the caller proves that these are persisted, verified
 * records from one brand. Provider events need reconciliation before use. */
export function decideOrderEmail(input: NoticeInput): NoticeDecision | null {
  if (!input || typeof input !== 'object') return null;
  const { brandId, order, event, recipientKey } = input;
  if (!order || !event || typeof brandId !== 'string' || !uuid.test(brandId) ||
      typeof order.id !== 'string' || !uuid.test(order.id) ||
      typeof order.brandId !== 'string' || order.brandId !== brandId ||
      event.brandId !== brandId || event.orderId !== order.id ||
      typeof recipientKey !== 'string' || !opaque.test(recipientKey) ||
      !Number.isSafeInteger(order.totalCents) || order.totalCents < 0 ||
      typeof order.currency !== 'string' || !/^[A-Z]{3}$/.test(order.currency) ||
      !['PENDING', 'PAID', 'CANCELLED', 'EXPIRED', 'PAYMENT_REVIEW'].includes(order.status) ||
      !['PICKUP', 'SHIPPING'].includes(order.deliveryMethod) ||
      !['NEW', 'PREPARING', 'READY', 'CANCELLED'].includes(order.preparationStatus) ||
      !['PENDING', 'SHIPPED', 'DELIVERED', 'CANCELLED'].includes(order.deliveryStatus)) return null;

  let kind: CustomerNotice | null = null;
  let sourceIdentity = order.id;
  if (event.source === 'store_order_events') {
    if (!event.detail || typeof event.detail !== 'object') return null;
    if (event.kind === 'PAYMENT_PAID' && event.detail.payment === 'PAID' &&
        ['NEW', 'PREPARING', 'READY'].includes(String(event.detail.preparation)) &&
        ['PENDING', 'SHIPPED', 'DELIVERED'].includes(String(event.detail.delivery)) && order.status === 'PAID' &&
        order.preparationStatus !== 'CANCELLED' && order.deliveryStatus !== 'CANCELLED') {
      kind = 'PAYMENT_CONFIRMED';
    } else if (event.kind === 'READY' && event.detail.payment === 'PAID' && event.detail.preparation === 'READY' &&
        event.detail.delivery === 'PENDING' &&
        order.status === 'PAID' && order.deliveryMethod === 'PICKUP' &&
        order.preparationStatus === 'READY' && order.deliveryStatus === 'PENDING') {
      kind = 'PICKUP_READY';
    } else if (event.kind === 'CANCELLED' && event.detail.preparation === 'CANCELLED' &&
        event.detail.delivery === 'CANCELLED' && order.preparationStatus === 'CANCELLED' &&
        order.deliveryStatus === 'CANCELLED') {
      kind = 'ORDER_CANCELLED';
    }
    // In particular, SHIPPED is only a manually registered tracking value in
    // M7; it is not proof of an issued label or a carrier pickup.
  } else if (event.source === 'store_payment_events') {
    if (event.kind === 'REFUND' && event.eventStatus === 'succeeded' && event.effectiveStatus === 'succeeded' &&
        (order.status === 'PAID' || order.status === 'PAYMENT_REVIEW') &&
        typeof event.refundKey === 'string' && opaque.test(event.refundKey) &&
        Number.isSafeInteger(event.amountCents) && event.amountCents > 0 && event.amountCents <= order.totalCents &&
        event.currency === order.currency) {
      kind = 'REFUND_CONFIRMED';
      sourceIdentity = event.refundKey;
    }
  }
  if (!kind) return null;
  // Stable for retries and distinct provider events about the same refund;
  // durability and concurrency are the responsibility of the future outbox.
  const deduplicationKey = createHash('sha256')
    .update(JSON.stringify(['store-customer-notice-v1', brandId, order.id, kind, sourceIdentity, recipientKey]))
    .digest('hex');
  return { kind, deduplicationKey };
}
