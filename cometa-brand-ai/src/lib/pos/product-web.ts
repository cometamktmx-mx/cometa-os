import "server-only";
import { PosApiError, type PosRequestContext } from "./server";
import { getPosMode } from "./staff-server";
import { readProductChannels } from "./product-channels";
import { emptyWebContent, generalProductImageUrl, parseWebContent, webMediaPaths, type WebCatalog, type WebRecord, type WebRelated } from "./product-web-contract";
import { factoryProductInfo } from "../../../packages/own-storefront/factory-info";
import { addGeneralImages, ownedGeneralImagePath, resolveRelatedInitialColorImages } from "./storefront-general-images";
import { parseAppearance, type ProductCard } from "../../../packages/own-storefront/contract";
import { storefrontPresentation } from "./storefront-presentation";

export function assertWebAdministrator(context: PosRequestContext) {
  // Same canonical A1 authority; retain POS's authenticated transport/context.
  if (!context.user.isAdmin && !["owner", "admin"].includes(context.membership?.role ?? "")) {
    throw new PosApiError(403, "POS_WEB_DENIED", "Solo un administrador de esta marca puede preparar su ficha web.");
  }
}

/** Keep editorial choices, but attach cards only for the public eligibility projection. */
export async function readRelatedChoices(context: PosRequestContext, choices: {id:string;name:string}[]): Promise<WebRelated[]> {
  if (!choices.length) return [];
  const {admin,brand}=context, ids=[...new Set(choices.map(x=>x.id))];
  const home=await admin.rpc("brand_storefront_home_m3",{p_brand_slug:brand.slug});
  if(home.error) throw new PosApiError(503,"POS_WEB_LOOKUP_FAILED","No se pudo verificar la tienda publicada.");
  if(!home.data) return choices.map(choice=>({...choice}));
  const result=await admin.rpc("brand_storefront_cards_m3",{p_brand_slug:brand.slug,p_ids:ids});
  if(result.error||!Array.isArray(result.data)) throw new PosApiError(503,"POS_WEB_LOOKUP_FAILED","No se pudieron verificar los complementos.");
  const cards:ProductCard[]=[];
  for(const item of result.data as unknown[]){
    if(!item||typeof item!=="object"||Array.isArray(item)) throw new PosApiError(503,"POS_WEB_LOOKUP_FAILED","No se pudieron verificar los complementos.");
    const c=item as Record<string,unknown>;
    if(typeof c.id!=="string"||!ids.includes(c.id)||typeof c.name!=="string"||(c.price!==null&&(typeof c.price!=="number"||!Number.isFinite(c.price)||c.price<0))||!(c.currency===null||(typeof c.currency==="string"&&/^[A-Z]{3}$/.test(c.currency)))||!(c.soldOut===null||typeof c.soldOut==="boolean")) throw new PosApiError(503,"POS_WEB_LOOKUP_FAILED","No se pudieron verificar los complementos.");
    const image=c.image===null?null:ownedGeneralImagePath(c.image,brand.slug);
    if(c.image!==null&&!image) throw new PosApiError(503,"POS_WEB_LOOKUP_FAILED","No se pudieron verificar las imágenes de complementos.");
    cards.push({id:c.id,name:c.name,image,price:c.price as number|null,currency:c.currency as string|null,soldOut:c.soldOut as boolean|null});
  }
  const base=admin.storage.from("pos-products").getPublicUrl("").data.publicUrl.replace(/\/?$/, "/");
  const colorCards=await resolveRelatedInitialColorImages(cards,brand.slug,id=>admin.rpc("brand_storefront_product_m5",{p_brand_slug:brand.slug,p_product:id}));
  const enriched=await addGeneralImages(colorCards,brand.slug,ids=>admin.rpc("brand_storefront_general_images_v1",{p_brand_slug:brand.slug,p_ids:ids,p_media_base:base}));
  return choices.map(choice=>({ ...choice, card: enriched.find(c=>c.id===choice.id) }));
}
export async function readProductWeb(context: PosRequestContext, id: string, locationId?: string | null) {
  assertWebAdministrator(context);
  if (await getPosMode(context) !== "RETAIL") throw new PosApiError(409, "POS_WEB_RETAIL_ONLY", "Ficha web disponible para Retail.");
  const { admin, brand } = context;
  const channels = await readProductChannels(context, id);
  const product = await admin.from("pos_products").select("id,name,image_url").eq("id", id).eq("brand_slug", brand.slug).maybeSingle();
  const record = await admin.from("pos_product_web_content").select("revision,draft,published,published_revision").eq("product_id", id).eq("brand_id", brand.id).maybeSingle();
  const variants = await admin.from("pos_product_variants").select("id,name,attributes,price,active").eq("product_id", id).eq("brand_slug", brand.slug).order("id");
  if (product.error || record.error || variants.error) throw new PosApiError(503, "POS_WEB_LOOKUP_FAILED", "No se pudo cargar la ficha web.");
  if (!product.data) throw new PosApiError(404, "POS_PRODUCT_NOT_FOUND", "Producto no disponible.");
  const inventory: { variant_id: string; quantity: number | string; reserved_quantity: number | string }[] = [];
  const variantIds = (variants.data ?? []).map(v => v.id);
  // Keep query URLs bounded and do not silently truncate multi-branch stock.
  for (let batch = 0; batch < variantIds.length; batch += 50) {
    for (let offset = 0; ; offset += 500) {
      let query = admin.from("pos_inventory").select("variant_id,quantity,reserved_quantity").eq("brand_slug", brand.slug).in("variant_id", variantIds.slice(batch, batch + 50)).order("id").range(offset, offset + 499);
      if (locationId) query = query.eq("location_id", locationId);
      const result = await query;
      if (result.error) throw new PosApiError(503, "POS_WEB_LOOKUP_FAILED", "No se pudo verificar la disponibilidad.");
      inventory.push(...(result.data ?? []));
      if ((result.data ?? []).length < 500) break;
    }
  }
  let locationsQuery = admin.from("pos_locations").select("id,currency").eq("brand_slug", brand.slug);
  if (locationId) locationsQuery = locationsQuery.eq("id", locationId);
  const locations = await locationsQuery;
  if (locations.error) throw new PosApiError(503, "POS_WEB_LOOKUP_FAILED", "No se pudo verificar precio y disponibilidad.");
  if (locationId && !locations.data?.length) throw new PosApiError(403, "POS_LOCATION_DENIED", "Sucursal no disponible en esta marca.");
  const currencies = [...new Set((locations.data ?? []).map(l => String(l.currency)))];
  const currency = currencies.length === 1 && /^[A-Z]{3}$/.test(currencies[0]) ? currencies[0] : null;
  const mediaBase=admin.storage.from("pos-products").getPublicUrl("").data.publicUrl.replace(/\/?$/, "/");
  const generalImageUrl = generalProductImageUrl(product.data.image_url, brand.slug, mediaBase);
  const publicProduct=await admin.rpc("brand_storefront_product_m5",{p_brand_slug:brand.slug,p_product:id}).then(result=>result,()=>({data:null,error:true}));
  let appearance=publicProduct.data?.appearance;
  let previewError=publicProduct.error ? "No se pudo verificar la apariencia y disponibilidad publicadas para la vista previa." : "";
  // A draft product need not be eligible for M5 yet; the store's published
  // appearance is still valid, while its web availability remains unknown.
  if(!publicProduct.error && !publicProduct.data) {
    const home=await admin.rpc("brand_storefront_home_m3",{p_brand_slug:brand.slug}).then(result=>result,()=>({data:null,error:true}));
    if(home.error) previewError="No se pudo verificar la apariencia publicada para la vista previa.";
    else appearance=home.data?.appearance;
  }
  if(!appearance && !previewError) previewError="La apariencia de la tienda aún no está disponible para la vista previa.";
  const publicAvailability:Record<string,boolean|null>={};
  const publicVariants=publicProduct.data?.product?.variants;
  if(Array.isArray(publicVariants)) for(const v of publicVariants){
    if(v&&typeof v.id==="string"&&(typeof v.available==="boolean"||v.available===null)&&variantIds.includes(v.id)) publicAvailability[v.id]=v.available;
  }
  let productConfig:WebCatalog["productConfig"];
  if(appearance) {
    try {productConfig=parseAppearance(appearance,brand.slug).product;} catch {previewError="No se pudo verificar la apariencia publicada para la vista previa.";}
  }
  const publicCurrency=typeof publicProduct.data?.product?.currency==="string"&&/^[A-Z]{3}$/.test(publicProduct.data.product.currency)?publicProduct.data.product.currency:null;
  const catalog: WebCatalog = { id, name: product.data.name, brandName: brand.name, currency, generalImageUrl, mediaBase, publicAvailability, publicCurrency, productConfig, variants: (variants.data ?? []).map(v => ({
    id: v.id, name: v.name, attributes: v.attributes ?? {}, price: Number(v.price), active: v.active,
    available: inventory.filter(i => i.variant_id === v.id).reduce((n, i) => n + Math.max(0, Number(i.quantity) - Number(i.reserved_quantity)), 0),
  })) };
  if(process.env.STOREFRONT_FACTORY_INFO_BRAND===brand.slug) {
    const info=await admin.rpc("store_factory_product_info_v1",{p_brand:brand.slug,p_product:id}).then(result=>result,()=>({data:null,error:true}));
    catalog.factoryInfo=factoryProductInfo(info.error ? null : info.data);
  }
  const web: WebRecord = record.data ? { revision: record.data.revision, draft: parseWebContent(record.data.draft, brand.slug), published: record.data.published ? parseWebContent(record.data.published, brand.slug) : null, publishedRevision: record.data.published_revision } : { revision: 0, draft: emptyWebContent(), published: null, publishedRevision: null };
  const media = Object.fromEntries([...new Set([...webMediaPaths(web.draft), ...(web.published ? webMediaPaths(web.published) : [])])].map(path => [path, admin.storage.from("pos-products").getPublicUrl(path).data.publicUrl]));
  const relatedIds = [...new Set([...web.draft.relatedIds, ...(web.published?.relatedIds ?? [])])];
  const related = relatedIds.length ? await admin.from("pos_products").select("id,name").eq("brand_slug", brand.slug).eq("brand_id",brand.id).in("id", relatedIds) : { data: [], error: null };
  if (related.error) throw new PosApiError(503, "POS_WEB_LOOKUP_FAILED", "No se pudieron verificar los complementos.");
  let choices:WebRelated[];
  try { choices=await readRelatedChoices(context,related.data ?? []); }
  catch { choices=(related.data ?? []).map(choice=>({...choice})); previewError="No se pudieron verificar los productos relacionados para la vista previa."; }
  if(previewError) catalog.previewError=previewError;
  return { catalog, web, channels, media, related: choices, presentation: storefrontPresentation(brand.slug) };
}
