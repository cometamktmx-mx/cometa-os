import { createHash } from 'node:crypto';

// Review-only planning contract. This module is not wired to any scheduler,
// provider, route, or database. Its inputs must come from one authoritative
// server snapshot; this check neither authenticates them nor authorizes mail.
// The database must independently revalidate the financial, recipient and
// shipment records and durably deduplicate before any delivery is attempted.
type Bound = { brandId: string; orderId: string };
export type ShipmentEmailSnapshot = {
  order: Bound & {
    status: string;
    deliveryMethod: string;
    preparationStatus: string;
    deliveryStatus: string;
    totalCents: number;
    currency: string;
    paymentAccountKey: string;
    paymentMode: string;
    recipientKey: string;
    shippingBindingKey: string;
    packageKeys: string[];
  };
  payment: Bound & {
    state: string;
    // Conservative normalized snapshot: refund, dispute or unresolved
    // adjustment must be reconciled before this planner can proceed.
    adjustmentState: string;
    amountCents: number;
    currency: string;
    accountKey: string;
    mode: string;
  };
  shipment: Bound & {
    state: string;
    // Opaque keyed digests from the trusted fulfillment record, never raw
    // provider identifiers, customer addresses, tracking numbers or labels.
    shipmentKey: string;
    shippingBindingKey: string;
    packages: { packageKey: string; labelKeys: string[]; trackingKeys: string[] }[];
  };
};
type Plan = { state: 'REQUIRES_DATABASE_REVALIDATION'; kind: 'LABEL_CONFIRMED';
  deduplicationKey: string; recipientKey: string } | { state: 'REVIEW_REQUIRED' };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest = /^[a-f0-9]{64}$/;
const review = (): Plan => ({ state: 'REVIEW_REQUIRED' });
const list = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.length <= 100 &&
  v.every(x => typeof x === 'string' && digest.test(x)) && new Set(v).size === v.length;

export function planShipmentEmail(snapshot: ShipmentEmailSnapshot): Plan {
  try {
    if (!snapshot || typeof snapshot !== 'object') return review();
    const { order, payment, shipment } = snapshot;
    if (!order || !payment || !shipment || !uuid.test(order.brandId) || !uuid.test(order.orderId) ||
        payment.brandId !== order.brandId || shipment.brandId !== order.brandId ||
        payment.orderId !== order.orderId || shipment.orderId !== order.orderId ||
        order.status !== 'PAID' || order.deliveryMethod !== 'SHIPPING' ||
        !['NEW', 'PREPARING', 'READY'].includes(order.preparationStatus) ||
        !['PENDING', 'SHIPPED', 'DELIVERED'].includes(order.deliveryStatus) ||
        payment.state !== 'CONFIRMED' || payment.adjustmentState !== 'CLEAR' ||
        !Number.isSafeInteger(order.totalCents) || order.totalCents <= 0 ||
        payment.amountCents !== order.totalCents || !/^[A-Z]{3}$/.test(order.currency) ||
        payment.currency !== order.currency || !digest.test(order.paymentAccountKey) ||
        payment.accountKey !== order.paymentAccountKey || !['TEST', 'LIVE'].includes(order.paymentMode) ||
        payment.mode !== order.paymentMode || !digest.test(order.recipientKey) ||
        !digest.test(order.shippingBindingKey) || shipment.shippingBindingKey !== order.shippingBindingKey ||
        shipment.state !== 'LABEL_CONFIRMED' || !digest.test(shipment.shipmentKey) || !list(order.packageKeys) ||
        !Array.isArray(shipment.packages) || shipment.packages.length !== order.packageKeys.length ||
        shipment.packages.some(p => !p || !digest.test(p.packageKey) || !list(p.labelKeys) || !list(p.trackingKeys)) ||
        new Set(shipment.packages.map(p => p.packageKey)).size !== shipment.packages.length ||
        shipment.packages.some(p => !order.packageKeys.includes(p.packageKey))) return review();
    // One logical shipment gets one automatic notice even if its recipient
    // changes. A changed recipient requires explicit reconciliation/reissue;
    // it must never silently generate a second automatic delivery.
    const deduplicationKey = createHash('sha256').update(JSON.stringify([
      'magenta-label-notice-v1', order.brandId, order.orderId, shipment.shipmentKey,
    ])).digest('hex');
    return { state: 'REQUIRES_DATABASE_REVALIDATION', kind: 'LABEL_CONFIRMED',
      deduplicationKey, recipientKey: order.recipientKey };
  } catch { return review(); }
}
