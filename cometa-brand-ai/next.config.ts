import type { NextConfig } from "next";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Use the storefront styles unchanged inside the isolated appearance iframe.
const previewStyles = [
  "packages/own-storefront/movement-fonts.css",
  "apps/magenta-storefront/app/atelier/magenta.css",
  "apps/magenta-storefront/app/atelier/atelier.css",
  "apps/magenta-storefront/app/atelier/commerce.css",
  "apps/magenta-storefront/app/atelier/atelier-v4.css",
  "apps/magenta-storefront/app/atelier/product-v5.css",
  "apps/magenta-storefront/app/atelier/product-v6.css",
  "packages/own-storefront/checkout.css",
  "packages/own-storefront/product.css",
  "packages/own-storefront/home.css",
  "packages/own-storefront/catalog.css",
  "apps/magenta-storefront/app/atelier-adapter.css",
  "apps/magenta-storefront/app/atelier/movement-home.css",
  "apps/magenta-storefront/app/atelier/movement-commerce.css",
  "apps/magenta-storefront/app/atelier/movement-catalog.css",
  "apps/magenta-storefront/app/atelier/movement-newsletter.css",
].map(file => readFileSync(resolve(process.cwd(), file), "utf8")).join("\n");
const legacyPreviewStyles = ["checkout", "product", "home", "catalog"].map(file => readFileSync(resolve(process.cwd(), "packages/own-storefront/" + file + ".css"), "utf8")).join("\n");
const previewLogo = "data:image/png;base64," + readFileSync(resolve(process.cwd(), "apps/magenta-storefront/public/atelier/magenta-logo.png")).toString("base64");

const nextConfig: NextConfig = {
  env: { MAGENTA_PREVIEW_CSS: previewStyles, LEGACY_PREVIEW_CSS: legacyPreviewStyles, MAGENTA_PREVIEW_LOGO: previewLogo },
  // Isolated local verification must not clean private release evidence in .next.
  distDir: process.env.COMETA_BUILD_DIR === ".next-retail-check" ? ".next-retail-check" : ".next",
  // Render original images. This does not disable Vercel's image endpoint.
  images: { unoptimized: true },
};

export default nextConfig;
