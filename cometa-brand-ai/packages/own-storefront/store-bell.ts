import type { StoreNotice } from './order-presentation';

export type StoreBellFilter = 'all' | 'unread' | 'payment' | 'preparation' | 'delivery';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Validate the existing M8 response before presenting a count or order link. */
export function parseStoreBellInbox(value: unknown): { count: number; notifications: StoreNotice[]; historicalOmitted: boolean } | null {
 if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
 const inbox = value as Record<string, unknown>;
 if (!Number.isSafeInteger(inbox.count) || Number(inbox.count) < 0 || !Array.isArray(inbox.notifications) || inbox.notifications.length > 100 || (inbox.historicalOmitted !== undefined && typeof inbox.historicalOmitted !== 'boolean')) return null;
 const seen = new Set<string>();let unread=0;
 for (const raw of inbox.notifications) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  const event = item.store_order_events;
  if (typeof item.event_id !== 'string' || !uuid.test(item.event_id) || seen.has(item.event_id.toLowerCase()) || (item.read_at != null && (typeof item.read_at !== 'string' || !Number.isFinite(Date.parse(item.read_at)))) || !event || typeof event !== 'object' || Array.isArray(event)) return null;
  const details = event as Record<string, unknown>;
  if (typeof details.order_id !== 'string' || !uuid.test(details.order_id) || typeof details.kind !== 'string' || details.kind.length > 100 || typeof details.created_at !== 'string' || !Number.isFinite(Date.parse(details.created_at))) return null;
  if (item.read_at == null) unread++;
  seen.add(item.event_id.toLowerCase());
 }
 if (unread > Number(inbox.count)) return null;
 return { count: Number(inbox.count), notifications: inbox.notifications as StoreNotice[], historicalOmitted: inbox.historicalOmitted === true };
}

/** Filters describe only records already returned by the authorized API. */
export function matchesStoreBellFilter(notice: StoreNotice, filter: StoreBellFilter): boolean {
 const kind = notice.store_order_events.kind;
 if (filter === 'all') return true;
 if (filter === 'unread') return !notice.read_at;
 if (filter === 'payment') return kind.startsWith('PAYMENT_');
 if (filter === 'preparation') return kind === 'PREPARING' || kind === 'READY';
 if (filter === 'delivery') return kind === 'SHIPPED' || kind === 'DELIVERED';
 return false;
}
