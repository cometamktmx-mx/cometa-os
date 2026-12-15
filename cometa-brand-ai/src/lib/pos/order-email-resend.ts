import 'server-only';
import { createHmac } from 'node:crypto';

// Transport only. This function is not an authorization to send, a worker,
// a route or a scheduler. A caller must first establish the brand, source
// event, immutable content, approved recipient and current lease in the DB.
// No existing shared Resend configuration is read or reused here.
export type OrderEmailResendConfig = {
  apiKey: string;
  providerReferenceHmacKey: string;
  from: string;
  replyTo: string;
};
export type OrderEmailResendPayload = { to: string; subject: string; text: string };
export type OrderEmailResendResult =
  | { state: 'ACCEPTED'; providerKey: string }
  | { state: 'NOT_SENT' }
  | { state: 'UNKNOWN' };

const email = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const idempotency = /^[a-f0-9]{64}$/;

/** A valid response is acceptance by Resend, not delivery to the recipient.
 * Once fetch is called, every error (including HTTP errors, malformed ACK,
 * abort and timeout) remains UNKNOWN and MUST NOT be automatically retried.
 * The caller must persist that state even if saving the result also fails. */
export async function sendOrderEmailResend(
  config: OrderEmailResendConfig,
  payload: OrderEmailResendPayload,
  idempotencyKey: string,
): Promise<OrderEmailResendResult> {
  if (!config || !payload || typeof config.apiKey !== 'string' || config.apiKey.length < 1 ||
      typeof config.providerReferenceHmacKey !== 'string' || Buffer.byteLength(config.providerReferenceHmacKey, 'utf8') < 32 ||
      typeof config.from !== 'string' || !email.test(config.from) || typeof config.replyTo !== 'string' || !email.test(config.replyTo) ||
      typeof payload.to !== 'string' || !email.test(payload.to) || typeof payload.subject !== 'string' ||
      !payload.subject.trim() || payload.subject.length > 200 || /[\r\n]/.test(payload.subject) ||
      typeof payload.text !== 'string' || !payload.text.trim() || payload.text.length > 100000 ||
      typeof idempotencyKey !== 'string' || !idempotency.test(idempotencyKey)) return { state: 'NOT_SENT' };

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ from: config.from, to: [payload.to], reply_to: config.replyTo, subject: payload.subject, text: payload.text }),
      signal: AbortSignal.timeout(10000), cache: 'no-store', redirect: 'error',
    });
    if (!response.ok) return { state: 'UNKNOWN' };
    const result: unknown = await response.json();
    if (!result || typeof result !== 'object' || Array.isArray(result) ||
        !('id' in result) || typeof result.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(result.id)) return { state: 'UNKNOWN' };
    const providerKey = createHmac('sha256', config.providerReferenceHmacKey)
      .update('magenta-order-notice-resend-reference-v1\0').update(result.id).digest('hex');
    return { state: 'ACCEPTED', providerKey };
  } catch {
    return { state: 'UNKNOWN' };
  }
}
