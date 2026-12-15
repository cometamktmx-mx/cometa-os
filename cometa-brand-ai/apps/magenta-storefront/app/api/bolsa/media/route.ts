import { publicStore } from '../../../../lib/public-store';
import { uuidPattern, type PublicProduct } from '../../../../../../packages/own-storefront/product-contract';
import { mediaUrl } from '../../../../../../packages/own-storefront/contract';
import { ownedGeneralImagePath, addGeneralImages } from '../../../../../../src/lib/pos/storefront-general-images';

export const dynamic = 'force-dynamic';
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

// Public M5/M7 projections are the only source. A saved cart or order does not
// grant access to unpublished products or another color's photographs.
export async function POST(request: Request) {
  try {
    const raw = await request.text();
    if (raw.length > 22000) return reply({ error: 'Selección inválida.' }, 400);
    const input: unknown = JSON.parse(raw);
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => k !== 'lines')) return reply({ error: 'Selección inválida.' }, 400);
    const lines = (input as { lines?: unknown }).lines;
    if (!Array.isArray(lines) || lines.length > 100 || lines.some(line => !line || typeof line !== 'object' || Array.isArray(line) || Object.keys(line).some(k => !['productId','variantId'].includes(k)) || typeof line.productId !== 'string' || !uuidPattern.test(line.productId) || typeof line.variantId !== 'string' || !uuidPattern.test(line.variantId))) return reply({ error: 'Selección inválida.' }, 400);
    const store = publicStore();
    if (!store) return reply({ images: {} });
    const ids = [...new Set(lines.map(line => line.productId as string))];
    // Bound concurrency: a full 100-line bag cannot fan out 100 simultaneous RPCs.
    const results: Awaited<ReturnType<typeof store.client.rpc>>[] = [];
    for (let offset = 0; offset < ids.length; offset += 6) {
      results.push(...await Promise.all(ids.slice(offset,offset + 6).map(id => store.client.rpc('brand_storefront_product_m5', { p_brand_slug: store.slug, p_product: id }))));
    }
    const products = results.flatMap((result, index) => {
      const product = result.error ? null : (result.data as {product?:PublicProduct}|null)?.product;
      return product && product.id === ids[index] && Array.isArray(product.variants) && Array.isArray(product.content?.colors) ? [product] : [];
    });
    const enriched = await addGeneralImages(products, store.slug, productIds => store.client.rpc('brand_storefront_general_images_v1', { p_brand_slug: store.slug, p_ids: productIds, p_media_base: store.mediaBase }));
    const images: Record<string,{url:string;kind:'color'|'general'}> = {};
    const variants: Record<string,{options:Record<string,string>;colorName?:string}> = {};
    for (const line of lines) {
      const product = enriched.find(p => p.id === line.productId);
      const variant=product?.variants.find(v => v.id === line.variantId);
      if (!product || !variant) continue;
      const matches = product.content.colors.filter(c => Array.isArray(c.variantIds) && c.variantIds.includes(line.variantId));
      const options:Record<string,string>={};
      if (variant.options && typeof variant.options === 'object' && !Array.isArray(variant.options)) {
        for (const [key,value] of Object.entries(variant.options)) if (key.length <= 100 && typeof value === 'string' && value.length <= 100) options[key]=value;
      }
      variants[line.variantId] = {options,...(matches.length===1 && typeof matches[0].name==='string' && matches[0].name.length<=100 ? {colorName:matches[0].name} : {})};
      const candidate = matches.length === 1 && Array.isArray(matches[0].photos) ? matches[0].photos[0]?.path : null;
      const color = candidate && candidate.startsWith(`${store.slug}/web/`) && candidate.split('/').at(-2) === product.id ? ownedGeneralImagePath(candidate, store.slug) : null;
      const general = product.generalImage?.split('/').at(-2) === product.id ? product.generalImage : null;
      const path = color || general;
      if (path) images[line.variantId] = { url: mediaUrl(store.mediaBase, path), kind: color ? 'color' : 'general' };
    }
    return reply({ images, variants });
  } catch { return reply({ images: {} }); }
}
