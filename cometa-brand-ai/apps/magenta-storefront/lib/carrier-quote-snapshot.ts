import 'server-only';
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { QuoteAddress, QuoteParcel } from './skydropx-quote';

// The database must atomically bind this envelope to the registered quote.
// This module never asserts that the provider supplied a usable expiry, nor
// that these quote addresses contain every field needed to purchase a label.
export type QuoteSnapshotScope = {
  brandSlug: string; ownerHash: string; requestHash: string; contextFingerprint: string;
  carrierAccountKey: string; carrierEnvironment: 'sandbox' | 'production';
  currency: string; providerQuoteId: string; providerRateId: string;
  providerCostCents: number; providerExpiresAt: string;
};
export type QuoteSnapshotData = { origin: QuoteAddress; destination: QuoteAddress; parcels: QuoteParcel[] };
export type QuoteSnapshotKeys = { encryption: Buffer; digest: Buffer };
export type SealedQuoteSnapshot = { v: 1; keyId: string; carrierAccountKey: string; carrierEnvironment: 'sandbox' | 'production'; ciphertext: string; requestDigest: string; packageKeys: string[] };
export type QuoteSnapshotConfiguration = { keyId: string; keys: QuoteSnapshotKeys; carrierAccountKey: string; carrierEnvironment: 'sandbox' | 'production' };
const hex = /^[0-9a-f]{64}$/;
const opaque = /^[A-Za-z0-9_-]{1,160}$/;
const invalid = (): never => { throw Error('STORE_QUOTE_SNAPSHOT_INVALID'); };
const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 160 && v === v.trim() &&
  !/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(v);
function keysValid(k: QuoteSnapshotKeys): boolean {
  return !!k && Buffer.isBuffer(k.encryption) && k.encryption.length === 32 && Buffer.isBuffer(k.digest) &&
    k.digest.length === 32 && !k.encryption.equals(k.digest);
}
/** Configuration is supplied privately by the server. An account key must be
 * provisioned only after independently identifying the authorized account. */
export function quoteSnapshotConfiguration(env: Record<string,string|undefined>): QuoteSnapshotConfiguration {
  const parseKey = (v: string|undefined): Buffer => {
    if (!v || !/^[A-Za-z0-9+/]{43}=$/.test(v)) return invalid();
    const b = Buffer.from(v,'base64');
    if (b.length !== 32 || b.toString('base64') !== v) return invalid();
    return b;
  };
  const keyId = env.STOREFRONT_SHIPPING_SNAPSHOT_KEY_ID, carrierAccountKey = env.STOREFRONT_SKYDROPX_ACCOUNT_KEY;
  const carrierEnvironment = env.STOREFRONT_SKYDROPX_ENV;
  const keys = {encryption:parseKey(env.STOREFRONT_SHIPPING_SNAPSHOT_ENCRYPTION_KEY),digest:parseKey(env.STOREFRONT_SHIPPING_SNAPSHOT_DIGEST_KEY)};
  if (!keyId || !/^[A-Za-z0-9_-]{1,64}$/.test(keyId) || !carrierAccountKey || !hex.test(carrierAccountKey) ||
      (carrierEnvironment !== 'sandbox' && carrierEnvironment !== 'production') || !keysValid(keys)) return invalid();
  return {keyId,keys,carrierAccountKey,carrierEnvironment};
}
function validExpiry(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:[.](\d{1,6}))?Z$/.exec(v);
  if (!m || !Number.isFinite(Date.parse(v))) return false;
  const d = new Date(v);
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth()+1 === Number(m[2]) && d.getUTCDate() === Number(m[3]) &&
    d.getUTCHours() === Number(m[4]) && d.getUTCMinutes() === Number(m[5]) && d.getUTCSeconds() === Number(m[6]);
}
function aad(s: QuoteSnapshotScope, keyId: string): Buffer {
  if (!s || typeof s.brandSlug !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s.brandSlug) || s.brandSlug.length > 80 ||
      typeof s.ownerHash !== 'string' || !hex.test(s.ownerHash) || typeof s.requestHash !== 'string' || !hex.test(s.requestHash) ||
      typeof s.contextFingerprint !== 'string' || !hex.test(s.contextFingerprint) || typeof s.carrierAccountKey !== 'string' || !hex.test(s.carrierAccountKey) ||
      !['sandbox','production'].includes(s.carrierEnvironment) ||
      typeof s.currency !== 'string' || !/^[A-Z]{3}$/.test(s.currency) || typeof s.providerQuoteId !== 'string' || !opaque.test(s.providerQuoteId) ||
      typeof s.providerRateId !== 'string' || !opaque.test(s.providerRateId) || !Number.isSafeInteger(s.providerCostCents) || s.providerCostCents <= 0 ||
      !validExpiry(s.providerExpiresAt)) return invalid();
  return Buffer.from(JSON.stringify(['magenta-shipping-snapshot-v1',keyId,s.brandSlug,s.ownerHash,s.requestHash,s.contextFingerprint,
    s.carrierAccountKey,s.carrierEnvironment,s.currency,s.providerQuoteId,s.providerRateId,s.providerCostCents,s.providerExpiresAt]), 'utf8');
}
function address(v: QuoteAddress): QuoteAddress {
  if (!v || !text(v.country_code) || !/^[A-Z]{2}$/.test(v.country_code) ||
      ![v.postal_code,v.area_level1,v.area_level2,v.area_level3].every(text)) return invalid();
  return {country_code:v.country_code,postal_code:v.postal_code,area_level1:v.area_level1,area_level2:v.area_level2,area_level3:v.area_level3};
}
function normalized(v: QuoteSnapshotData): QuoteSnapshotData {
  if (!v || !Array.isArray(v.parcels) || !v.parcels.length || v.parcels.length > 100) return invalid();
  const parcels = v.parcels.map(p => {
    if (!p || ![p.weightKg,p.lengthCm,p.widthCm,p.heightCm].every(n => typeof n === 'number' && Number.isFinite(n) && n > 0)) return invalid();
    return {weightKg:p.weightKg,lengthCm:p.lengthCm,widthCm:p.widthCm,heightCm:p.heightCm};
  });
  return {origin:address(v.origin),destination:address(v.destination),parcels};
}
function requestKey(k: Buffer, associated: Buffer, cipher: Buffer): string {
  return createHmac('sha256', k).update('magenta-shipping-request-v1\0').update(associated).update('\0').update(cipher).digest('hex');
}
function packageKeys(k: Buffer, requestDigest: string, count: number): string[] {
  return Array.from({length:count}, (_,i) => createHmac('sha256',k).update('magenta-shipping-package-v1\0').update(requestDigest).update('\0').update(String(i)).digest('hex'));
}
export function sealQuoteSnapshot(s: QuoteSnapshotScope, v: QuoteSnapshotData, k: QuoteSnapshotKeys, keyId: string): SealedQuoteSnapshot {
  if (!keysValid(k) || typeof keyId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(keyId)) return invalid();
  const associated = aad(s,keyId), material = normalized(v), iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm',k.encryption,iv); cipher.setAAD(associated);
  const content = Buffer.from(JSON.stringify([material.origin,material.destination,material.parcels]),'utf8');
  const encrypted = Buffer.concat([cipher.update(content),cipher.final()]);
  const bytes = Buffer.concat([Buffer.from([1]),iv,cipher.getAuthTag(),encrypted]);
  if (bytes.length > 65536) return invalid();
  const requestDigest = requestKey(k.digest,associated,bytes);
  return {v:1,keyId,carrierAccountKey:s.carrierAccountKey,carrierEnvironment:s.carrierEnvironment,ciphertext:bytes.toString('base64url'),requestDigest,packageKeys:packageKeys(k.digest,requestDigest,material.parcels.length)};
}
export function openQuoteSnapshot(s: QuoteSnapshotScope, envelope: SealedQuoteSnapshot, k: QuoteSnapshotKeys): QuoteSnapshotData {
  try {
    if (!keysValid(k) || !envelope || envelope.v !== 1 || typeof envelope.keyId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(envelope.keyId) ||
        envelope.carrierAccountKey !== s.carrierAccountKey || envelope.carrierEnvironment !== s.carrierEnvironment ||
        typeof envelope.ciphertext !== 'string' || !/^[A-Za-z0-9_-]+$/.test(envelope.ciphertext) ||
        typeof envelope.requestDigest !== 'string' || !hex.test(envelope.requestDigest)) return invalid();
    const bytes = Buffer.from(envelope.ciphertext,'base64url'), associated = aad(s,envelope.keyId);
    if (bytes.length < 30 || bytes.length > 65536 || bytes[0] !== 1 || bytes.toString('base64url') !== envelope.ciphertext) return invalid();
    const actual = Buffer.from(envelope.requestDigest,'hex'), expected = Buffer.from(requestKey(k.digest,associated,bytes),'hex');
    if (!timingSafeEqual(actual,expected)) return invalid();
    const decipher = createDecipheriv('aes-256-gcm',k.encryption,bytes.subarray(1,13));
    decipher.setAAD(associated); decipher.setAuthTag(bytes.subarray(13,29));
    const decoded: unknown = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(29)),decipher.final()]).toString('utf8'));
    if (!Array.isArray(decoded) || decoded.length !== 3) return invalid();
    const material = normalized({origin:decoded[0],destination:decoded[1],parcels:decoded[2]});
    const expectedKeys = packageKeys(k.digest,envelope.requestDigest,material.parcels.length);
    if (!Array.isArray(envelope.packageKeys) || envelope.packageKeys.length !== expectedKeys.length ||
        envelope.packageKeys.some((key,i) => key !== expectedKeys[i])) return invalid();
    return material;
  } catch { return invalid(); }
}
