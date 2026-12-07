/** Enrich only products already returned by the public storefront projection. */
type LookupError = { code?: string } | null;
type Lookup = (ids: string[]) => PromiseLike<{ data: unknown; error: LookupError }>;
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
