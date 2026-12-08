import { uuidPattern } from "./product-contract";

// A future server projection must establish publication, brand and POS rule
// eligibility. This type and component do not fetch or activate a promotion.
export type FactoryPriceProjection = {
  version: 1;
  brandId: string;
  productId: string;
  scope: "product";
  combineVariants: true;
  minQuantity: number;
  currency: string;
  pricesIncludeTax: true;
  expiresAt: number;
  variants: { variantId: string; retailUnitCents: number; factoryUnitCents: number }[];
};
export type FactoryPriceLine = { productId: string; variantId: string; quantity: number };
export type FactoryPricePreviewProps = {
  brandId: string;
  productId: string;
  selectedVariantId: string;
  currentCurrency: string;
  // These must come from the current eligible M5 product, not the projection.
  currentVariants: readonly { variantId: string; retailUnitCents: number }[];
  projection: FactoryPriceProjection | null;
  lines: readonly FactoryPriceLine[];
  nowMs: number;
};

/** Fail closed when the projection, selection or current quantity is unknown. */
export function factoryPricePreview(props: FactoryPricePreviewProps) {
  const { brandId, productId, selectedVariantId, currentCurrency, currentVariants, projection, lines, nowMs } = props;
  const actualNow = Date.now();
  if (!projection || projection.version !== 1 || projection.scope !== "product" || projection.combineVariants !== true ||
      !uuidPattern.test(brandId) || !uuidPattern.test(productId) || !uuidPattern.test(selectedVariantId) ||
      projection.brandId !== brandId || projection.productId !== productId ||
      !Number.isSafeInteger(projection.minQuantity) || projection.minQuantity < 1 || projection.minQuantity > 9900 ||
      !["MXN", "USD", "EUR"].includes(projection.currency) || projection.currency !== currentCurrency || projection.pricesIncludeTax !== true ||
      !Number.isSafeInteger(nowMs) || nowMs < 0 || !Number.isSafeInteger(actualNow) || actualNow < 0 ||
      !Number.isSafeInteger(projection.expiresAt) || projection.expiresAt <= Math.max(nowMs, actualNow) ||
      !Array.isArray(projection.variants) || !projection.variants.length || projection.variants.length > 250 ||
      !Array.isArray(currentVariants) || !currentVariants.length || currentVariants.length > 250 ||
      !Array.isArray(lines) || lines.length > 100) return null;

  const current = new Map<string, number>();
  for (const variant of currentVariants) {
    if (!variant || !uuidPattern.test(variant.variantId) || current.has(variant.variantId) ||
        !Number.isSafeInteger(variant.retailUnitCents) || variant.retailUnitCents <= 0) return null;
    current.set(variant.variantId, variant.retailUnitCents);
  }
  const prices = new Map<string, FactoryPriceProjection["variants"][number]>();
  for (const variant of projection.variants) {
    if (!variant || !uuidPattern.test(variant.variantId) || prices.has(variant.variantId) ||
        !Number.isSafeInteger(variant.retailUnitCents) || variant.retailUnitCents <= 0 ||
        current.get(variant.variantId) !== variant.retailUnitCents ||
        !Number.isSafeInteger(variant.factoryUnitCents) || variant.factoryUnitCents <= 0 ||
        variant.factoryUnitCents >= variant.retailUnitCents) return null;
    prices.set(variant.variantId, variant);
  }
  const selected = prices.get(selectedVariantId);
  if (!selected) return null;

  let quantity = 0;
  const seen = new Set<string>();
  for (const line of lines) {
    if (!line || typeof line !== "object") return null;
    if (line.productId !== productId) continue;
    if (!uuidPattern.test(line.variantId) || !prices.has(line.variantId) || seen.has(line.variantId) ||
        !Number.isSafeInteger(line.quantity) || line.quantity < 1 || line.quantity > 99) return null;
    seen.add(line.variantId);
    quantity += line.quantity;
  }
  if (!Number.isSafeInteger(quantity)) return null;
  return {
    currency: projection.currency,
    factoryUnitCents: selected.factoryUnitCents,
    minQuantity: projection.minQuantity,
    quantity,
    qualifies: quantity >= projection.minQuantity,
  };
}

/** Disconnected preview: no effects, persistence, pricing or checkout calls.
 * Do not connect until the consumer revalidates and forces a render at expiry,
 * and handles server/client hydration consistently around that boundary. */
export function FactoryPricePreview(props: FactoryPricePreviewProps) {
  const value = factoryPricePreview(props);
  if (!value) return null;
  let price: string;
  try {
    // Format whole units as integers; division through Number can round a cent
    // away for otherwise valid large safe-integer cent amounts.
    const cents = BigInt(value.factoryUnitCents), scale = BigInt(100);
    const fraction = String(cents % scale).padStart(2, "0");
    price = new Intl.NumberFormat("es-MX", { style: "currency", currency: value.currency, currencyDisplay: "code", minimumFractionDigits: 2, maximumFractionDigits: 2 })
      .formatToParts(cents / scale).map(part => part.type === "fraction" ? fraction : part.value).join("");
  } catch { return null; }
  return <aside aria-label="Precio de fábrica">
    <p>{value.qualifies ? "Precio de fábrica para esta selección" : `Precio de fábrica desde ${value.minQuantity} piezas del mismo modelo`}: {price} por pieza.</p>
    <p>{value.quantity} de {value.minQuantity} piezas. Precio sujeto a confirmación en bolsa.</p>
  </aside>;
}
