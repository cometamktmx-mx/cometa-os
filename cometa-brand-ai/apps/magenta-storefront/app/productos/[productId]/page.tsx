import { StoreInformation } from '../../../lib/store-information';
import { notFound } from "next/navigation";
import { publicStore } from "../../../lib/public-store";
import {AtelierStore as StoreHome} from '../../../lib/atelier-store';
import { parseAppearance } from "../../../../../packages/own-storefront/contract";
import { ProductDetail } from "../../../../../packages/own-storefront/product";
import { uuidPattern, type PublicProduct } from "../../../../../packages/own-storefront/product-contract";
import { addProductGeneralImages } from "../../../../../src/lib/pos/storefront-general-images";
import { factoryProductInfo } from "../../../../../packages/own-storefront/factory-info";
import { checkoutStore } from "../../../lib/checkout-server";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export default async function Page({ params, searchParams }: { params: Promise<{ productId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { productId } = await params;
  if (!uuidPattern.test(productId)) notFound();
  const store = publicStore();
  if (!store) throw Error("La tienda no está disponible por el momento.");
  const { data, error } = await store.client.rpc("brand_storefront_product_m5", { p_brand_slug: store.slug, p_product: productId });
  if (error) throw Error("No se pudo consultar el producto.");
  if (!data) notFound();
  const appearance = parseAppearance(data.appearance, store.slug), query = await searchParams;
  const product = await addProductGeneralImages(data.product as PublicProduct, store.slug,
    ids => store.client.rpc("brand_storefront_general_images_v1", { p_brand_slug: store.slug, p_ids: ids, p_media_base: store.mediaBase }),
    id => store.client.rpc("brand_storefront_product_m5", { p_brand_slug: store.slug, p_product: id }),
    () => store.client.rpc("brand_storefront_related_order_v1", { p_brand_slug: store.slug, p_product: productId }));
  if (process.env.STOREFRONT_FACTORY_INFO_BRAND === store.slug) {
    try {
      const {db}=checkoutStore();
      const info=await db.rpc("store_factory_product_info_v1",{p_brand:store.slug,p_product:productId});
      product.factoryInfo=factoryProductInfo(info.error ? null : info.data);
    } catch { product.factoryInfo={available:false}; }
  }
  const fromColor = typeof query.color === "string" ? product.content.colors.find(c => c.id === query.color) : undefined;
  const fromCatalog = !query.variant && fromColor ? product.variants.find(v => fromColor.variantIds.includes(v.id) && (typeof query.size !== "string" || (v.options.size ?? v.options.talla ?? "").toLowerCase() === query.size.toLowerCase()))?.id ?? "" : "";
  return <StoreHome footerContent={<StoreInformation/>} appearance={appearance} products={[]} mediaBase={store.mediaBase}><ProductDetail key={product.id} product={product} config={appearance.product} mediaBase={store.mediaBase} initialVariant={typeof query.variant === "string" ? query.variant : fromCatalog} initialColor={typeof query.color === "string" ? query.color : ""} /></StoreHome>;
}
