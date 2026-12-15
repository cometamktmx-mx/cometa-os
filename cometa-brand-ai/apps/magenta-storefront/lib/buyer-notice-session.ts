import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';

// Trusted server configuration only. This module is not a route and is not
// connected to deployed RPCs; the reviewed SQL still grants no caller.
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
type Scope = { brandId: string; origin: string; linkKey: Buffer; codeKey: Buffer; sessionKey: Buffer; rpc: Rpc };
const cookieName = '__Host-magenta-order-reader';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const attemptId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const opaque = /^[A-Za-z0-9_-]{43}$/;
const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
function reply(status: number, body: unknown, extra?: Record<string, string>) {
  return Response.json(body, { status, headers: { ...headers, ...extra } });
}
function safeScope(scope: Scope) {
  try {
    return uuid.test(scope.brandId) && new URL(scope.origin).origin === scope.origin &&
      new URL(scope.origin).protocol === 'https:' && [scope.linkKey, scope.codeKey, scope.sessionKey].every(k => Buffer.isBuffer(k) && k.length >= 32) &&
      !scope.linkKey.equals(scope.codeKey) && !scope.linkKey.equals(scope.sessionKey) && !scope.codeKey.equals(scope.sessionKey);
  } catch { return false; }
}
function key(secret: Buffer, domain: string, value: string) {
  return createHmac('sha256', secret).update(domain).update('\0').update(value).digest('hex');
}
function validOpaque(value: string) {
  return opaque.test(value) && Buffer.from(value, 'base64url').length === 32 && Buffer.from(value, 'base64url').toString('base64url') === value;
}
/** Also used by trusted future issuance code. Never accept precomputed hashes from a browser. */
export function buyerChallengeKeys(link: string, code: string, linkKey: Buffer, codeKey: Buffer) {
  if (!validOpaque(link) || !/^[0-9]{6}$/.test(code) || linkKey.length < 32 || codeKey.length < 32 || linkKey.equals(codeKey)) return null;
  return { link: key(linkKey, 'store-buyer-link-v1', link), code: key(codeKey, 'store-buyer-code-v1', `${link}:${code}`) };
}
function cookieValue(request: Request) {
  const values = (request.headers.get('cookie') ?? '').split(';').map(v => v.trim()).filter(v => v.startsWith(`${cookieName}=`));
  if (values.length !== 1) return null;
  const value = values[0].slice(cookieName.length + 1);
  return validOpaque(value) ? value : null;
}
async function readLimitedBody(request: Request) {
  if (!request.body) return null;
  const reader = request.body.getReader();
  let size = 0;
  const parts: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 1024) { await reader.cancel(); return null; }
    parts.push(value);
  }
  return Buffer.concat(parts).toString('utf8');
}

/** POST is an explicit manual redemption. GET or link previews never redeem. */
export async function redeemBuyerNotice(request: Request, scope: Scope): Promise<Response> {
  if (!safeScope(scope)) return reply(503, { code: 'BUYER_ACCESS_UNAVAILABLE' });
  if (request.method !== 'POST' || request.headers.get('origin') !== scope.origin ||
      !/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) return reply(403, { code: 'BUYER_ACCESS_INVALID' });
  let input: unknown;
  try {
    const raw = await readLimitedBody(request);
    if (raw === null) return reply(400, { code: 'BUYER_ACCESS_INVALID' });
    input = JSON.parse(raw);
  } catch { return reply(400, { code: 'BUYER_ACCESS_INVALID' }); }
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(k => !['link', 'code', 'attemptId'].includes(k))) return reply(400, { code: 'BUYER_ACCESS_INVALID' });
  const record = input as Record<string, unknown>;
  if (typeof record.link !== 'string' || typeof record.code !== 'string' || typeof record.attemptId !== 'string' || !attemptId.test(record.attemptId)) return reply(400, { code: 'BUYER_ACCESS_INVALID' });
  const keys = buyerChallengeKeys(record.link, record.code, scope.linkKey, scope.codeKey);
  if (!keys) return reply(400, { code: 'BUYER_ACCESS_INVALID' });
  // Deterministic only for the same verified link, code and opaque attempt.
  // A lost HTTP ACK can return the same cookie after an explicit retry;
  // possession of an attempt ID alone cannot recover the session.
  const context=JSON.stringify([scope.brandId,record.link,record.code,record.attemptId.toLowerCase()]);
  const token=createHmac('sha256',scope.sessionKey).update('store-buyer-session-token-v2\0').update(context).digest('base64url');
  const attemptKey=key(scope.sessionKey,'store-buyer-attempt-v2',context);
  try {
    const { data, error } = await scope.rpc('store_notice_buyer_redeem_v2', { p_brand: scope.brandId, p_link_key: keys.link,
      p_code_key: keys.code, p_attempt_key:attemptKey,p_session_key: key(scope.sessionKey, 'store-buyer-session-v1', token) });
    if (error || typeof data !== 'boolean') return reply(503, { code: 'BUYER_ACCESS_UNAVAILABLE' });
    if (!data) return reply(403, { code: 'BUYER_ACCESS_INVALID' });
    // Bind the page that redeemed the link to this exact cookie. The proof is
    // non-reversible, held by the page in memory, and is not a session token.
    const binding = key(scope.sessionKey, 'store-buyer-session-binding-v1', token);
    return reply(200, { ok: true, binding }, { 'Set-Cookie': `${cookieName}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=900` });
  } catch { return reply(503, { code: 'BUYER_ACCESS_UNAVAILABLE' }); }
}

/** Scoped read only; this session never authorizes payment or mutation. */
export async function readBuyerNotice(request: Request, scope: Scope): Promise<Response> {
  if (!safeScope(scope)) return reply(503, { code: 'BUYER_ACCESS_UNAVAILABLE' });
  if (request.method !== 'GET') return reply(405, { code: 'BUYER_ACCESS_INVALID' });
  const token = cookieValue(request);
  if (!token) return reply(403, { code: 'BUYER_ACCESS_INVALID' });
  const suppliedBinding = request.headers.get('x-magenta-order-binding');
  if (!suppliedBinding || !/^[0-9a-f]{64}$/.test(suppliedBinding)) return reply(403, { code: 'BUYER_ACCESS_INVALID' });
  const expectedBinding = key(scope.sessionKey, 'store-buyer-session-binding-v1', token);
  if (!timingSafeEqual(Buffer.from(suppliedBinding, 'hex'), Buffer.from(expectedBinding, 'hex'))) {
    return reply(403, { code: 'BUYER_ACCESS_INVALID' });
  }
  try {
    const { data, error } = await scope.rpc('store_notice_buyer_order_status_v1', { p_brand: scope.brandId,
      p_session_key: key(scope.sessionKey, 'store-buyer-session-v1', token) });
    if (error) return reply(503, { code: 'BUYER_ACCESS_UNAVAILABLE' });
    if (!data || typeof data !== 'object' || Array.isArray(data)) return reply(403, { code: 'BUYER_ACCESS_INVALID' });
    // Do not pass unknown database keys through to the browser.
    const row = data as Record<string, unknown>;
    if (typeof row.orderId !== 'string' || !uuid.test(row.orderId) ||
        !['status','preparationStatus','deliveryStatus','deliveryMethod','currency'].every(k => typeof row[k] === 'string') ||
        !Number.isSafeInteger(row.totalCents) || Number(row.totalCents) < 0) return reply(503, { code: 'BUYER_ACCESS_UNAVAILABLE' });
    return reply(200, { order: { id: row.orderId, status: row.status, preparationStatus: row.preparationStatus,
      deliveryStatus: row.deliveryStatus, deliveryMethod: row.deliveryMethod, totalCents: row.totalCents, currency: row.currency } });
  } catch { return reply(503, { code: 'BUYER_ACCESS_UNAVAILABLE' }); }
}
