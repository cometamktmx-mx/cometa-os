import type { WebContent } from "../../src/lib/pos/product-web-contract";
import type { ProductCard } from "./contract";
export const productBlocks = ["heading", "price", "selection", "guide", "benefits", "buy", "details", "wholesale", "related"] as const;
export type ProductConfig = { blocks: { kind: typeof productBlocks[number]; enabled: boolean }[]; gap: number; gallery: "compact" | "grid"; fit: "cover" | "contain"; sticky: boolean; buyText: string; guideText: string; relatedText: string };
export const defaultProduct = (): ProductConfig => ({ blocks: productBlocks.map(kind => ({ kind, enabled: true })), gap: 20, gallery: "compact", fit: "cover", sticky: true, buyText: "Agregar a mi bolsa", guideText: "Guía de tallas", relatedText: "Completa tu look" });
export function parseProductConfig(value: unknown): ProductConfig {
  const fail = (): never => { throw Error("PRODUCT_APPEARANCE_INVALID"); };
  if (!value || typeof value !== "object" || Array.isArray(value)) return fail();
  const o = value as Record<string, unknown>;
  if (!Array.isArray(o.blocks) || o.blocks.length !== productBlocks.length) return fail();
  const blocks = o.blocks.map(b => {
    if (!b || typeof b !== "object" || !productBlocks.includes(b.kind) || typeof b.enabled !== "boolean") return fail();
    return { kind: b.kind as typeof productBlocks[number], enabled: b.enabled as boolean };
  });
  if (new Set(blocks.map(b => b.kind)).size !== productBlocks.length || !Number.isInteger(o.gap) || Number(o.gap) < 8 || Number(o.gap) > 48 || !["compact", "grid"].includes(String(o.gallery)) || !["cover", "contain"].includes(String(o.fit)) || typeof o.sticky !== "boolean") return fail();
  const label = (x: unknown) => typeof x === "string" && x.trim().length > 0 && x.length <= 80 ? x : fail();
  return { blocks, gap: Number(o.gap), gallery: o.gallery as ProductConfig["gallery"], fit: o.fit as ProductConfig["fit"], sticky: o.sticky, buyText: label(o.buyText), guideText: label(o.guideText), relatedText: label(o.relatedText) };
}
export type PublicVariant = { id: string; name: string; price: number; available: boolean | null; options: Record<string, string> };
export type PublicProduct = { id: string; brandId: string; name: string; currency: string | null; content: WebContent; variants: PublicVariant[]; related: ProductCard[]; generalImage?: string | null; factoryInfo?: import('./factory-info').FactoryProductInfo };
const sizeKeys = new Set(["size", "talla", "tamaño", "tamano"]);
const colorKeys = new Set(["color", "colour"]);
export function variantSize(variant: PublicVariant | undefined): string {
  if (!variant) return "";
  const entry = Object.entries(variant.options ?? {}).find(([key, value]) => sizeKeys.has(key.trim().toLowerCase()) && typeof value === "string" && value.trim());
  return entry?.[1].trim() ?? "";
}
export function variantOtherOptions(variant: PublicVariant): string {
  return Object.entries(variant.options ?? {}).filter(([key, value]) => !sizeKeys.has(key.trim().toLowerCase()) && !colorKeys.has(key.trim().toLowerCase()) && typeof value === "string" && value.trim())
    .map(([key, value]) => `${key}: ${value.trim()}`).join(" · ");
}
/** Present only recorded attributes; older snapshots keep their original name. */
export function variantAttributesLabel(options: unknown, fallback: unknown): string {
  // Some POS names contain the literal separator " ? " after a size.
  // Normalize only that recognized presentation pattern, leaving other
  // question marks and the stored historical name untouched.
  const original = typeof fallback === "string" ? fallback.replace(/^((?:[2-9]?X{0,3}[SL]|M|\d{1,3}|ÚNICA|UNICA)) \? (?=\S)/iu, "$1 · ") : "";
  if (!options || typeof options !== "object" || Array.isArray(options)) return original;
  const entries = Object.entries(options).flatMap(([key, value]) => {
    const text = typeof value === "string" ? value.trim() : typeof value === "number" && Number.isFinite(value) ? String(value) : "";
    return key.trim() && text ? [[key.trim(), text] as const] : [];
  });
  const size = entries.find(([key]) => sizeKeys.has(key.toLowerCase()))?.[1] ?? "";
  const color = entries.find(([key]) => colorKeys.has(key.toLowerCase()))?.[1] ?? "";
  const other = entries.filter(([key]) => !sizeKeys.has(key.toLowerCase()) && !colorKeys.has(key.toLowerCase())).map(([key, value]) => `${key}: ${value}`).join(" · ");
  if (!size && !other) return original;
  return [size, color, other].filter(Boolean).join(" · ");
}
export function variantDisplayName(variant: PublicVariant): string { return variantAttributesLabel(variant.options, variant.name); }
export function variantsForColor(p: PublicProduct, colorId: string): PublicVariant[] {
  const color = p.content.colors.find(c => c.id === colorId);
  if (!color && p.content.colors.length) return [];
  return p.variants.filter(v => !color || color.variantIds.includes(v.id));
}
export function productSelectionForColor(p: PublicProduct, colorId: string, preferredVariantId = "") {
  const variants = variantsForColor(p, colorId);
  const variant = variants.find(v => v.id === preferredVariantId) ?? (variants.length === 1 ? variants[0] : undefined);
  const sizes = [...new Set(variants.map(variantSize))];
  return { colorId, variantId: variant?.id ?? "", size: variant ? variantSize(variant) : sizes.length === 1 ? sizes[0] : null };
}
export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function productHref(id: string, color = "", variant = "", size = "") { const q = new URLSearchParams(); if (color) q.set("color", color); if (variant) q.set("variant", variant); if (size) q.set("size", size); return `/productos/${encodeURIComponent(id)}${q.size ? "?" + q : ""}`; }
export function initialProductSelection(p: PublicProduct, variantId: string, colorId: string) {
  const variant = p.variants.find(v => v.id === variantId);
  const color = (variant && p.content.colors.find(c => c.variantIds.includes(variant.id))) || p.content.colors.find(c => c.id === colorId) || p.content.colors[0];
  return productSelectionForColor(p, color?.id ?? "", variant?.id ?? "");
}
/** Reconcile a live document edit without losing a selection that still exists. */
export function reconcileProductSelection(p: PublicProduct, selection: {colorId:string;variantId:string;size:string|null}) {
  const color = p.content.colors.find(c => c.id === selection.colorId) ?? p.content.colors[0];
  const colorId = color?.id ?? "", changedColor = colorId !== selection.colorId;
  const base = productSelectionForColor(p, colorId, changedColor ? "" : selection.variantId);
  if (base.variantId || changedColor || selection.size === null) return base;
  const matching = variantsForColor(p, colorId).filter(v => variantSize(v) === selection.size);
  return matching.length ? {colorId,variantId:matching.length === 1 ? matching[0].id : "",size:selection.size} : base;
}
