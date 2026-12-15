import { createHmac } from 'node:crypto';
import { verifySkydropxTrackingRequest } from './skydropx-tracking-auth';

/** A signed notification is only a reason to re-read the provider. It must
 * never directly mark an order delivered or cause its linked URLs to be read. */
export type TrackingRefresh = {
  accountBinding: string;
  providerShipmentId: string;
  providerPackageId: string;
  eventKey: string;
};
export type PersistTrackingRefresh = (input: TrackingRefresh) => Promise<'STORED' | 'DUPLICATE' | 'UNAVAILABLE'>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const account = /^[A-Za-z0-9_-]{1,128}$/;
const limit = 65536;
const reply = (status: number) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;

/**
 * No endpoint is wired to this function. The caller must bind an account and
 * secret to its exact environment and supply a durable, account-scoped queue
 * that correlates shipment/package before confirming STORED or DUPLICATE.
 * Payload statuses and URLs are deliberately not passed to the queue. A
 * provider-authenticated read must establish any displayed status, while the
 * persistent consumer must prevent regressions and preserve return events.
 */
export async function receiveSkydropxTracking(
  request: Request,
  config: { accountBinding: string; secret: string; headerName?: string },
  persist: PersistTrackingRefresh,
): Promise<Response> {
  if (!config || !account.test(config.accountBinding) || !config.secret || typeof persist !== 'function') return reply(503);
  if (request.method !== 'POST') return reply(405);
  const length = request.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit)) return reply(413);
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type') ?? '')) return reply(415);
  try {
    if (!request.body) return reply(400);
    const reader = request.body.getReader(), chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { void reader.cancel().catch(() => {}); return reply(413); }
      chunks.push(value);
    }
    const raw = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { raw.set(chunk, offset); offset += chunk.byteLength; }
    if (!verifySkydropxTrackingRequest(raw, request.headers, config.secret, config.headerName)) return reply(401);
    let payload: unknown;
    try { payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); }
    catch { return reply(400); }
    const data = object(object(payload)?.data), relationships = object(data?.relationships);
    const shipment = object(object(relationships?.shipment)?.data);
    if (data?.type !== 'packages' || typeof data.id !== 'string' || !uuid.test(data.id) ||
        shipment?.type !== 'shipments' || typeof shipment.id !== 'string' || !uuid.test(shipment.id)) return reply(400);
    const eventKey = createHmac('sha256', config.secret).update('magenta-skydropx-refresh-v1\0')
      .update(config.accountBinding).update('\0').update(raw).digest('hex');
    const result = await persist({ accountBinding: config.accountBinding, providerShipmentId: shipment.id,
      providerPackageId: data.id, eventKey });
    return reply(result === 'STORED' || result === 'DUPLICATE' ? 200 : 503);
  } catch {
    // This includes uncertain persistence: the provider may retry; the queue
    // must deduplicate the same event key before acknowledging it.
    return reply(503);
  }
}
