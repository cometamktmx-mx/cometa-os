import "server-only";
import { isMagentaLaunchPreview } from "../comu/magenta-preview-isolation";

// A presentation is infrastructure configuration, never part of the merchant's
// draft and never inferred from a URL supplied by the browser.
export function storefrontPresentation(brandSlug: string, env: Record<string, string | undefined> = process.env): { style: "legacy" | "movement"; testPreview: boolean } {
  let style: "legacy" | "movement" = "legacy";
  try {
    const mapping: unknown = JSON.parse(env.OWN_STOREFRONT_PRESENTATIONS ?? "{}");
    if (mapping && typeof mapping === "object" && !Array.isArray(mapping) && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(brandSlug) && brandSlug.length <= 80) {
      const entries = Object.entries(mapping);
      if (entries.length <= 100 && entries.every(([slug, value]) => slug.length <= 80 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && (value === "legacy" || value === "movement"))) {
        if (Object.hasOwn(mapping, brandSlug) && (mapping as Record<string, unknown>)[brandSlug] === "movement") style = "movement";
      }
    }
  } catch { /* Missing or malformed mapping retains the existing presentation. */ }
  return { style, testPreview: isMagentaLaunchPreview() };
}
