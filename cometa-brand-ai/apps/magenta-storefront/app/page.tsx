import { StoreInformation } from '../lib/store-information';
import { createClient } from "@supabase/supabase-js";
import {AtelierStore as StoreHome} from '../lib/atelier-store';
import { parseAppearance, type ProductCard } from "../../../packages/own-storefront/contract";
import { createHash } from 'node:crypto';
import { newsletterConsentText, newsletterTestPreview } from '../lib/newsletter-contract';
import { NewsletterPopup } from '../lib/newsletter-popup';
import { atelierContent } from '../lib/atelier-content';
import {movementImageLayout} from '../../../packages/own-storefront/movement-style';
export const dynamic = "force-dynamic";
export const revalidate = 0;
export default async function Page() {
  // Deployment binding is server-owned. Host headers/query parameters cannot switch tenant.
  const slug = process.env.STOREFRONT_BRAND_SLUG;
  const url = process.env.STOREFRONT_SUPABASE_URL;
  const key = process.env.STOREFRONT_SUPABASE_ANON_KEY;
  if (!slug || !url || !key) return <p>Esta tienda aún no está disponible.</p>;
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }) } });
  const [{ data, error }, settings] = await Promise.all([
    client.rpc("brand_storefront_home_m3", { p_brand_slug: slug }),
    client.rpc('store_public_settings_m7', { p_brand: slug }),
  ]);
  if (error || !data) return <p>Esta tienda no está disponible por el momento.</p>;
  let appearance;
  try { appearance = parseAppearance(data.appearance, slug); } catch { return <p>Esta tienda no está disponible por el momento.</p>; }
  const products: ProductCard[] = Array.isArray(data.products) ? data.products : [];
  const mediaBase = client.storage.from("pos-products").getPublicUrl("").data.publicUrl.replace(/\/?$/, "/");
  const newsletter = appearance.sections.find(section => section.kind === 'newsletter' && section.enabled);
  const content=atelierContent(appearance,mediaBase,slug);
  const policy: unknown = settings.data?.policies?.privacy;
  const showNewsletter = newsletterTestPreview(process.env) && newsletter && !settings.error &&
    typeof policy === 'string' && policy.trim().length > 0 && policy.length <= 5000;
  return <><StoreHome footerContent={<StoreInformation/>} appearance={appearance} products={products} mediaBase={mediaBase} />
    {showNewsletter && <NewsletterPopup title={newsletter.title} text={newsletter.text} buttonLabel={newsletter.buttonLabel??appearance.buttonLabels?.newsletter} image={content.image(newsletter.image) ?? ''} imageLayout={movementImageLayout(newsletter.image,newsletter.mediaLayout??appearance.mediaLayout,content.image)} design={newsletter.design??appearance.design?.newsletter} policy={policy} policyHash={createHash('sha256').update(policy).update('\0').update(newsletterConsentText).digest('hex')} delayMs={appearance.newsletterDelayMs ?? 1800} />}
  </>;
}
