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
    if (rate.success !== true) continue;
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
    const providerExpiresAt = typeof rate.expires_at === "string" &&
      /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.][0-9]{1,6})?Z$/.test(rate.expires_at) &&
      Number.isFinite(Date.parse(rate.expires_at)) ? rate.expires_at : null;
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
