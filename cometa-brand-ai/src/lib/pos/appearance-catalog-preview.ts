import { catalogSorts, type CatalogSort } from "../../../packages/own-storefront/catalog-contract";

const pageSizes = [8, 12, 16, 24, 32, 48];
type Page = { products: unknown[]; total: number; perPage: number; page: number; [key: string]: unknown };

export function catalogPreviewOptions(sort: string | null, perPage: string | null) {
  if (!sort || !catalogSorts.includes(sort as CatalogSort) || !perPage || !/^(8|12|16|24|32|48)$/.test(perPage)) throw Error("INVALID_CATALOG_PREVIEW");
  return { sort: sort as CatalogSort, perPage: Number(perPage) };
}

// M4 pages by the published size, so gather at most 48 authorized public cards
// and re-page them for the unsaved draft. A changing catalog fails closed.
export async function appearanceCatalogPreview(fetchPage: (page: number, sort: CatalogSort) => Promise<unknown>, sort: CatalogSort, requested: number): Promise<Page> {
  if (!catalogSorts.includes(sort) || !pageSizes.includes(requested)) throw Error("INVALID_CATALOG_PREVIEW");
  const read = (value: unknown, expectedPage: number): Page => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("CATALOG_PREVIEW_UNAVAILABLE");
    const data = value as Record<string, unknown>;
    if (!Array.isArray(data.products) || !Number.isSafeInteger(data.total) || Number(data.total) < 0 || !pageSizes.includes(Number(data.perPage)) || data.page !== expectedPage || data.products.length > Number(data.perPage)) throw Error("CATALOG_PREVIEW_UNAVAILABLE");
    return data as Page;
  };
  const first = read(await fetchPage(1, sort), 1);
  const pages = Math.ceil(Math.min(first.total, requested) / first.perPage);
  const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => fetchPage(i + 2, sort).then(value => read(value, i + 2))));
  if (rest.some(page => page.total !== first.total || page.perPage !== first.perPage)) throw Error("CATALOG_PREVIEW_CHANGED");
  const products = [first, ...rest].flatMap(page => page.products).slice(0, requested);
  const ids = products.map(value => value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>).id : null);
  if (ids.some(id => typeof id !== "string") || new Set(ids).size !== ids.length || products.length !== Math.min(first.total, requested)) throw Error("CATALOG_PREVIEW_CHANGED");
  return { ...first, products, page: 1, perPage: requested };
}
