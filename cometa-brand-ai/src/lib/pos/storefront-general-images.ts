import type { PublicProduct } from "../../../packages/own-storefront/product-contract";

/** Enrich only products already returned by the public storefront projection. */
type LookupError = { code?: string } | null;
type Lookup = (ids: string[]) => PromiseLike<{ data: unknown; error: LookupError }>;
type ProductLookup = (id: string) => PromiseLike<{ data: unknown; error: LookupError }>;
type OrderLookup = () => PromiseLike<{ data: unknown; error: LookupError }>;
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const filePattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpg|jpeg|png|webp)$/i;

export function ownedGeneralImagePath(path: unknown, brandSlug: string): string | null {
  if (typeof path !== "string" || !/^[a-z0-9-]+$/.test(brandSlug)) return null;
  const parts = path.split("/");
  if (parts[0] !== brandSlug) return null;
  const relative = parts.slice(1);
  if (relative[0] === "web") relative.shift();
  return relative.length === 2 && idPattern.test(relative[0]) && filePattern.test(relative[1]) ? path : null;
}

export async function addGeneralImages<T extends { id: string }>(products: T[], brandSlug: string, lookup: Lookup): Promise<(T & { generalImage: string | null })[]> {
  const ids = [...new Set(products.map(product => product.id))];
  if (ids.some(id => !idPattern.test(id)) || ids.length > 100) throw Error("STOREFRONT_GENERAL_IMAGES_INVALID");
  const images = new Map<string, string>();
  if (ids.length) {
    const result = await lookup(ids);
    if (result.error && result.error.code !== "PGRST202") throw Error("STOREFRONT_GENERAL_IMAGES_UNAVAILABLE");
    // Older environments may not have the optional projection yet. Preserve the
    // existing no-photo behavior until that projection is deployed there.
    if (!result.error) {
      if (!Array.isArray(result.data)) throw Error("STOREFRONT_GENERAL_IMAGES_INVALID");
      for (const value of result.data) {
        if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("STOREFRONT_GENERAL_IMAGES_INVALID");
        const { id, path } = value as Record<string, unknown>;
        if (typeof id !== "string" || !ids.includes(id) || images.has(id)) throw Error("STOREFRONT_GENERAL_IMAGES_INVALID");
        const ownedPath = ownedGeneralImagePath(path, brandSlug);
        if (!ownedPath) throw Error("STOREFRONT_GENERAL_IMAGES_INVALID");
        images.set(id, ownedPath);
      }
    }
  }
  return products.map(product => ({ ...product, generalImage: images.get(product.id) ?? null }));
}

/** M3 cards can select a different color than the detail page. Recheck each
 * already-eligible card against M5 and use only its initially selected color. */
export async function resolveRelatedInitialColorImages<T extends { id: string; image: string | null }>(cards: T[], brandSlug: string, lookup: ProductLookup): Promise<T[]> {
  if (cards.length > 30 || cards.some(card => !idPattern.test(card.id)) || new Set(cards.map(card => card.id)).size !== cards.length) throw Error("STOREFRONT_RELATED_INVALID");
  const resolved = await Promise.all(cards.map(async card => {
    const result = await lookup(card.id);
    if (result.error) throw Error("STOREFRONT_RELATED_UNAVAILABLE");
    if (!result.data) return null; // Publication may have changed since M3.
    const product = (result.data as { product?: PublicProduct }).product;
    if (!product || product.id !== card.id || !Array.isArray(product.content?.colors)) throw Error("STOREFRONT_RELATED_INVALID");
    const photos = product.content.colors[0]?.photos ?? [];
    if (!Array.isArray(photos)) throw Error("STOREFRONT_RELATED_INVALID");
    const path = photos[0]?.path ?? null;
    if (path !== null && (!ownedGeneralImagePath(path, brandSlug) || !path.startsWith(`${brandSlug}/web/`))) throw Error("STOREFRONT_RELATED_INVALID");
    return { ...card, image: path };
  }));
  return resolved.filter((card): card is NonNullable<typeof card> => card !== null);
}

/** Intersect a separately projected editorial order with M5's eligible cards. */
export async function orderedRelatedCards<T extends { id: string }>(cards: T[], lookup: OrderLookup): Promise<T[]> {
  if (!cards.length) return [];
  if (cards.length > 12 || cards.some(card => !idPattern.test(card.id)) || new Set(cards.map(card => card.id)).size !== cards.length) throw Error("STOREFRONT_RELATED_INVALID");
  const result = await lookup();
  if (result.error?.code === "PGRST202") {
    console.warn("STOREFRONT_RELATED_ORDER_UNAVAILABLE");
    return [];
  }
  if (result.error) throw Error("STOREFRONT_RELATED_ORDER_UNAVAILABLE");
  if (!Array.isArray(result.data) || result.data.length > 12 || result.data.some(id => typeof id !== "string" || !idPattern.test(id)) || new Set(result.data).size !== result.data.length) throw Error("STOREFRONT_RELATED_INVALID");
  const byId = new Map(cards.map(card => [card.id, card]));
  return result.data.flatMap(id => {
    const card = byId.get(id);
    return card ? [card] : [];
  });
}

export async function addProductGeneralImages(product: PublicProduct, brandSlug: string, lookup: Lookup, lookupProduct: ProductLookup, lookupOrder: OrderLookup): Promise<PublicProduct> {
  const ordered = await orderedRelatedCards(product.related, lookupOrder);
  const related = await resolveRelatedInitialColorImages(ordered, brandSlug, lookupProduct);
  const entries = await addGeneralImages<{id:string}>([product, ...related], brandSlug, lookup);
  const images = new Map(entries.map(entry => [entry.id, entry.generalImage]));
  return {
    ...product,
    // This is a public response projection only; the persisted document is untouched.
    content: { ...product.content, relatedIds: related.map(card => card.id) },
    generalImage: images.get(product.id) ?? null,
    related: related.map(card => ({ ...card, generalImage: images.get(card.id) ?? null })),
  };
}
