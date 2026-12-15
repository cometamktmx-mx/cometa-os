import { createHmac, timingSafeEqual } from 'node:crypto';

/** Verify the provider's documented HMAC-SHA512 over the exact request bytes.
 * This is deliberately only a primitive: callers must separately bound the
 * body, select a configured header, correlate the shipment to the right
 * account/order, deduplicate and persist transitions before acknowledging.
 */
export function verifySkydropxTrackingHmac(
  rawBody: Uint8Array,
  authorization: string | null,
  secret: string | undefined,
): boolean {
  if (!(rawBody instanceof Uint8Array) || !secret || !authorization) return false;
  const match = /^HMAC ([0-9a-f]{128})$/.exec(authorization);
  if (!match) return false;
  const provided = Buffer.from(match[1], 'hex');
  const expected = createHmac('sha512', secret).update(rawBody).digest();
  return timingSafeEqual(provided, expected);
}

/** Select exactly the configured authentication header; only an omitted
 * configuration selects the provider's default Authorization header. */
export function verifySkydropxTrackingRequest(
  rawBody: Uint8Array,
  headers: Headers,
  secret: string | undefined,
  configuredHeaderName?: string,
): boolean {
  const name = configuredHeaderName === undefined ? 'Authorization' : configuredHeaderName;
  // Header names must satisfy both Skydropx's length/no-space constraint and
  // the HTTP field-name grammar. Invalid configuration must fail closed.
  if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]{3,25}$/.test(name)) return false;
  try {
    return verifySkydropxTrackingHmac(rawBody, headers.get(name), secret);
  } catch {
    return false;
  }
}
