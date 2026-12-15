// The provider response is untrusted. A missing cost or currency is never a
// free shipment; promotional discounts are applied separately by the server.
export type VerifiedShippingOption = {
  rateId: string;
  serviceCode: string;
  serviceName: string;
  carrier: string;
  currency: string;
  costCents: number;
  etaDays: number;
  originVerificationRequired: boolean | null;
  providerExpiresAt: string | null;
};
export type VerifiedShippingQuotation = { quotationId: string; options: VerifiedShippingOption[] };

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() && value.trim().length <= 160 && !/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(value) ? value.trim() : null;
}

function positiveCents(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const amount = String(value).trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(amount)) return null;
  const [whole, fraction = ""] = amount.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

// Date.parse normalizes some invalid calendar dates (for example February 30).
// The provider must supply a real UTC instant; never silently move its expiry.
function providerExpiry(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:[.](\d{1,6}))?Z$/.exec(value);
  if (!match) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  const parsed = new Date(time);
  if (parsed.getUTCFullYear() !== Number(match[1]) || parsed.getUTCMonth() + 1 !== Number(match[2]) ||
      parsed.getUTCDate() !== Number(match[3]) || parsed.getUTCHours() !== Number(match[4]) ||
      parsed.getUTCMinutes() !== Number(match[5]) || parsed.getUTCSeconds() !== Number(match[6])) return null;
  return value;
}

/** Parse flattened, explicitly successful rates without inventing price or timing. */
export function verifiedSkydropxRates(
  value: unknown,
  expectedCurrency: string,
): VerifiedShippingOption[] {
  if (!Array.isArray(value) || typeof expectedCurrency !== "string" || !/^(?:MXN|USD|EUR)$/.test(expectedCurrency)) return [];
  const options: VerifiedShippingOption[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const rate = raw as Record<string, unknown>;
    const rateId = text(rate.id);
    // Conflicting provider IDs are ambiguous; never silently choose a price.
    if (rateId && seen.has(rateId)) return [];
    if (rateId) seen.add(rateId);
    // A completed quotation can still contain rates that are pending or have
    // no coverage. `success` alone does not establish that a rate is usable.
    // If a status is present, accept only the documented approved status;
    // preserve legacy responses without this optional field. Other statuses
    // stay closed until this account's provider behavior is verified.
    if (rate.success !== true || (rate.status !== undefined && rate.status !== "approved")) continue;
    const serviceCode = text(rate.provider_service_code);
    const serviceName = text(rate.provider_service_name);
    const carrier = text(rate.provider_display_name) ?? text(rate.provider_name);
    const currency = text(rate.currency_code);
    // The provider's total may include fees absent from amount.
    const costCents = positiveCents(rate.total);
    const days = rate.days;
    const etaDays = typeof days === "number" || (typeof days === "string" && /^\d+$/.test(days.trim()))
      ? Number(days) : NaN;
    if (!rateId || !serviceCode || !serviceName || !carrier ||
      currency !== expectedCurrency || costCents === null ||
      !Number.isSafeInteger(etaDays) || etaDays < 0 || etaDays > 365) continue;
    const originVerificationRequired = typeof rate.requires_origin_verification === "boolean"
      ? rate.requires_origin_verification : null;
    const providerExpiresAt = providerExpiry(rate.expires_at);
    options.push({ rateId, serviceCode, serviceName, carrier, currency, costCents, etaDays, originVerificationRequired, providerExpiresAt });
  }
  return options;
}

// This recognizes only the documented legacy root-form contract. A different
// response shape remains unavailable until independently validated in sandbox.
export function verifiedSkydropxQuotation(
  value: unknown,
  expectedCurrency: string,
  expectedQuotationId: string,
): VerifiedShippingQuotation | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const quotation = value as Record<string, unknown>;
  const quotationId = text(quotation.id);
  if (!quotationId || quotationId !== expectedQuotationId || quotation.is_completed !== true || !Array.isArray(quotation.rates) ||
    typeof expectedCurrency !== "string" || !/^(?:MXN|USD|EUR)$/.test(expectedCurrency)) return null;
  return { quotationId, options: verifiedSkydropxRates(quotation.rates, expectedCurrency) };
}
