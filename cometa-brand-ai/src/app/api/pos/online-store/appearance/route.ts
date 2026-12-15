import { requirePosOperationalAccess } from "@/lib/pos/access";
import { requirePosMutationAccess } from "@/lib/pos/mutation-access";
import { getBrandSlugFromUrl, handlePosError, ok as baseOk, PosApiError } from "@/lib/pos/server";
import { assertWebAdministrator } from "@/lib/pos/product-web";
import { getPosMode, requireRetailPermission } from "@/lib/pos/staff-server";
import { readOnlineStoreService } from "@/lib/workspace/online-store-access";
import { appearanceCatalogPreview, catalogPreviewOptions } from "@/lib/pos/appearance-catalog-preview";
import { storefrontPresentation } from "@/lib/pos/storefront-presentation";
import { addGeneralImages, addProductGeneralImages } from "@/lib/pos/storefront-general-images";
import type { PublicProduct } from "../../../../../../packages/own-storefront/product-contract";
import { detectStorefrontVideo, isOwnedStorefrontVideo, MAX_STOREFRONT_VIDEO_BYTES } from "../../../../../../packages/own-storefront/video-contract";
import { catalogDestination, emptyAppearance, parseAppearance } from "../../../../../../packages/own-storefront/contract";
export const dynamic = "force-dynamic";
function privateResponse<T extends Response>(response: T): T { response.headers.set("Cache-Control", "private, no-store"); return response; }
function ok(...args: Parameters<typeof baseOk>) { return privateResponse(baseOk(...args)); }
const privateBrand=(slug:string)=>slug==='magenta-preview'||slug==='magenta-fitwear';
async function privateActor(c:Awaited<ReturnType<typeof requirePosOperationalAccess>>) {
  const operator=await requireRetailPermission(c,'PRODUCTS_WRITE');
  if(!operator||!c.device||!c.user.authSessionId||!operator.staff.locationId||
    operator.staff.locationId!==operator.locationId||c.device.locationId!==operator.locationId)
    throw new PosApiError(403,'POS_STAFF_LOCATION_FORBIDDEN','La terminal y el operador necesitan la misma sucursal autorizada.');
  return {p_brand:c.brand.slug,p_host:c.user.userId,p_session:operator.id,p_device:c.device.id,p_auth_session:c.user.authSessionId};
}
function privateError(error:{message?:string;code?:string}|null) {
  if(error?.code==='42501'||/DENIED/.test(error?.message??''))throw new PosApiError(403,'POS_WEB_DENIED','No tienes permiso para este borrador.');
  if(error?.code==='40001'||/CONFLICT/.test(error?.message??''))throw new PosApiError(409,'POS_WEB_CONFLICT','Apariencia cambió. Recupera tus cambios antes de guardar.');
  if(/INVALID/.test(error?.message??''))throw new PosApiError(400,'POS_VALIDATION_ERROR','Revisa imágenes y productos de esta marca.');
  throw new PosApiError(503,'POS_WEB_PRIVATE_DRAFT_UNAVAILABLE','El borrador privado no está disponible. Tus documentos se conservan.');
}
export async function GET(request: Request) {
  try {
    const c = await requirePosOperationalAccess({ brandSlug: getBrandSlugFromUrl(request), entitlement: "pos.products" });
    assertWebAdministrator(c);
    if (await getPosMode(c) !== "RETAIL") throw new PosApiError(409, "POS_WEB_RETAIL_ONLY", "Apariencia disponible para Retail.");
    const query = new URL(request.url).searchParams;
    const getMediaBase = () => c.admin.storage.from("pos-products").getPublicUrl("").data.publicUrl.replace(/\/?$/, "/");
    const addImages = <T extends { id: string }>(products: T[]) => addGeneralImages(products, c.brand.slug, ids => c.admin.rpc("brand_storefront_general_images_v1", { p_brand_slug: c.brand.slug, p_ids: ids, p_media_base: getMediaBase() }));
    if (query.get("media") === "1") {
      const folders = await c.admin.storage.from("pos-products").list(c.brand.slug + "/web", { limit: 100, sortBy: { column: "created_at", order: "desc" } });
      if (folders.error) throw new PosApiError(503, "POS_WEB_LOOKUP_FAILED", "No se pudieron cargar los archivos.");
      const paths: string[] = [];
      const legacy = await c.admin.storage.from("pos-products").list(c.brand.slug, { limit: 100 });
      if (legacy.error) throw new PosApiError(503, "POS_WEB_LOOKUP_FAILED", "No se pudieron cargar los archivos del catálogo.");
      for (const folder of legacy.data ?? []) {
        if (folder.id || !/^[0-9a-f-]{36}$/i.test(folder.name)) continue;
        const files = await c.admin.storage.from("pos-products").list(c.brand.slug + "/" + folder.name, { limit: 100 });
        if (files.error) throw new PosApiError(503, "POS_WEB_LOOKUP_FAILED", "No se pudieron cargar los archivos del catálogo.");
        paths.push(...(files.data ?? []).filter(f => f.id && /\.(jpg|jpeg|png|webp)$/i.test(f.name)).map(f => c.brand.slug + "/" + folder.name + "/" + f.name));
      }
      for (const folder of folders.data ?? []) {
        if (folder.id) continue;
        const files = await c.admin.storage.from("pos-products").list(c.brand.slug + "/web/" + folder.name, { limit: 100 });
        if (files.error) throw new PosApiError(503, "POS_WEB_LOOKUP_FAILED", "No se pudieron cargar los archivos.");
        paths.push(...(files.data ?? []).filter(f => f.id && /\.(jpg|jpeg|png|webp)$/i.test(f.name)).map(f => c.brand.slug + "/web/" + folder.name + "/" + f.name));
      }
      return ok({ media: paths });
    }
    if (query.get("preview") === "catalog" || query.get("preview") === "home") {
      if (query.get("preview") === "catalog" && (query.has("sort") || query.has("perPage"))) {
        let options: ReturnType<typeof catalogPreviewOptions>;
        try {
          if (query.getAll("sort").length !== 1 || query.getAll("perPage").length !== 1) throw Error();
          options = catalogPreviewOptions(query.get("sort"), query.get("perPage"));
        } catch { throw new PosApiError(400, "POS_VALIDATION_ERROR", "Selecciona un orden y tamaño de página válidos."); }
        try {
          const preview = await appearanceCatalogPreview(async (page, sort) => {
            const result = await c.admin.rpc("brand_storefront_catalog_m4", { p_brand_slug: c.brand.slug, p_query: { page, sort } });
            if (result.error || !result.data) throw Error("CATALOG_PREVIEW_UNAVAILABLE");
            return result.data;
          }, options.sort, options.perPage);
          return ok({ preview: { ...preview, products: await addImages(preview.products as { id: string }[]) } });
        } catch { throw new PosApiError(503, "POS_WEB_LOOKUP_FAILED", "No se pudo cargar una vista consistente del catálogo. Intenta de nuevo."); }
      }
      const result = await c.admin.rpc("brand_storefront_catalog_m4", { p_brand_slug: c.brand.slug, p_query: query.get("preview") === "home" ? { page: 1, perPage: 48, sort: "newest" } : {} });
      if (result.error) throw new PosApiError(503, "POS_WEB_LOOKUP_FAILED", "No se pudo cargar el catálogo.");
      if (!result.data) return ok({ preview: result.data });
      try { return ok({ preview: { ...result.data, products: await addImages(result.data.products) } }); }
      catch { throw new PosApiError(503, "POS_WEB_LOOKUP_FAILED", "No se pudo cargar el catálogo."); }
    }
    if (query.get("preview") === "product") {
      const id = query.get("product") ?? "";
      if (!/^[0-9a-f-]{36}$/i.test(id)) throw new PosApiError(400, "POS_VALIDATION_ERROR", "Selecciona un producto.");
      const result = await c.admin.rpc("brand_storefront_product_m5", { p_brand_slug: c.brand.slug, p_product: id });
      if (result.error) throw new PosApiError(503, "POS_WEB_LOOKUP_FAILED", "No se pudo cargar el producto.");
      if (!result.data) return ok({ preview: result.data });
      try {
        const product = await addProductGeneralImages(result.data.product as PublicProduct, c.brand.slug,
          ids => c.admin.rpc("brand_storefront_general_images_v1", { p_brand_slug: c.brand.slug, p_ids: ids, p_media_base: getMediaBase() }),
          productId => c.admin.rpc("brand_storefront_product_m5", { p_brand_slug: c.brand.slug, p_product: productId }),
          () => c.admin.rpc("brand_storefront_related_order_v1", { p_brand_slug: c.brand.slug, p_product: id }));
        return ok({ preview: { ...result.data, product } });
      } catch { throw new PosApiError(503, "POS_WEB_LOOKUP_FAILED", "No se pudo cargar el producto."); }
    }
    // Never read the historical shared draft for Magenta. Missing private
    // functions or an unverified operator fail closed with no legacy fallback.
    const actor=privateBrand(c.brand.slug)?await privateActor(c):null;
    let brandRevision:number|undefined, baseBrandRevision:number|null=null, draftNeedsRebase=false,authorGate:Record<string,unknown>|null=null;
    let record:{data:{revision:number;draft:unknown;published:unknown;published_revision:number|null}|null;error:unknown};
    if(actor){
      const value=await c.admin.rpc('magenta_appearance_private_read_v1',actor);
      if(value.error||!value.data)privateError(value.error);
      const v=value.data as Record<string,unknown>;
      if(!Number.isSafeInteger(v.privateRevision)||Number(v.privateRevision)<0||!Number.isSafeInteger(v.brandRevision)||Number(v.brandRevision)<0||
         !(v.publishedRevision===null||Number.isSafeInteger(v.publishedRevision)))privateError(null);
      if(v.privateDraft==null?(Number(v.privateRevision)!==0||v.baseBrandRevision!=null):(!Number.isSafeInteger(v.baseBrandRevision)||Number(v.baseBrandRevision)<0||Number(v.privateRevision)<1))privateError(null);
      brandRevision=Number(v.brandRevision);baseBrandRevision=v.privateDraft==null?null:Number(v.baseBrandRevision);
      draftNeedsRebase=baseBrandRevision!==null&&baseBrandRevision!==brandRevision;
      const state=await c.admin.rpc('magenta_appearance_author_state_v1',actor);
      if(state.error||!state.data||typeof state.data!=='object'||Array.isArray(state.data))privateError(state.error);
      authorGate=state.data as Record<string,unknown>;
      if(!Number.isSafeInteger(authorGate.epoch)||Number(authorGate.epoch)<0||!['IDLE','PREPARED','CANCELLED','COMMITTED'].includes(String(authorGate.state)))privateError(null);
      record={data:{revision:Number(v.privateRevision),draft:v.privateDraft??v.published??{...emptyAppearance(),name:c.brand.name},published:v.published??null,published_revision:v.publishedRevision as number|null},error:null};
    }else record=await c.admin.from("brand_storefront_appearance").select("revision,draft,published,published_revision").eq("brand_id", c.brand.id).maybeSingle();
    const search = (new URL(request.url).searchParams.get("search") ?? "").trim();
    if (search.length > 100) throw new PosApiError(400, "POS_VALIDATION_ERROR", "Búsqueda demasiado larga.");
    const candidates = await c.admin.from("pos_products").select("id,name,active,image_url").eq("brand_slug", c.brand.slug).ilike("name", `%${search.replace(/[%_]/g, "")}%`).order("name").order("id").limit(100);
    if (record.error || candidates.error) throw new PosApiError(503, "POS_WEB_LOOKUP_FAILED", "No se pudo cargar Apariencia.");
    const draft = record.data ? parseAppearance(record.data.draft, c.brand.slug) : { ...emptyAppearance(), name: c.brand.name };
    // A broken or missing public document must not prevent editing the draft.
    let published = null;
    try { if (record.data?.published) published = parseAppearance(record.data.published, c.brand.slug); } catch { /* The public view is unavailable until repaired. */ }
    const selected = [...draft.sections, ...(published?.sections ?? [])].flatMap(s => s.entries.map(e => e.productId)).filter(Boolean);
    // Use the same public RPC as the storefront, narrowed to fields the renderer needs.
    const publicSettings = await c.admin.rpc("store_public_settings_m7", { p_brand: c.brand.slug });
    const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
    const text = (value: unknown): string => typeof value === "string" ? value : "";
    const source = !publicSettings.error && publicSettings.data && typeof publicSettings.data === "object" && !Array.isArray(publicSettings.data) ? object(publicSettings.data) : null;
    const policies = object(source?.policies), pickup = object(source?.pickup), payments = object(source?.payments);
    const presentationSettings = source ? {
      name: text(source.name), email: text(source.email), phone: text(source.phone), address: text(source.address),
      policies: { privacy: text(policies.privacy), returns: text(policies.returns), terms: text(policies.terms) },
      pickup: { enabled: pickup.enabled === true, hours: text(pickup.hours) },
      payments: { stripe: payments.stripe === true },
    } : null;
    const cards = await c.admin.rpc("brand_storefront_cards_m3", { p_brand_slug: c.brand.slug, p_ids: [...new Set([...selected, ...(candidates.data ?? []).map(p => p.id)])] });
    if (cards.error) throw new PosApiError(503, "POS_WEB_LOOKUP_FAILED", "No se pudieron verificar los productos publicados.");
    const service = await readOnlineStoreService(c.admin, c.brand.id);
    const mediaBase = getMediaBase();
    const ids = (candidates.data ?? []).map(p=>p.id);
    const [channels, contents] = ids.length ? await Promise.all([
      c.admin.from("pos_product_sales_channels").select("product_id,online_requested").in("product_id",ids),
      c.admin.from("pos_product_web_content").select("product_id,published_revision").eq("brand_id",c.brand.id).in("product_id",ids),
    ]) : [{data:[],error:null},{data:[],error:null}];
    if (channels.error || contents.error) throw new PosApiError(503,"POS_WEB_LOOKUP_FAILED","No se pudo comprobar la preparación de los productos.");
    const preparation = (candidates.data ?? []).map(p => ({ id:p.id, name:p.name, image:typeof p.image_url === "string" && p.image_url.startsWith(mediaBase+c.brand.slug+"/") ? p.image_url : null, reasons: [!p.active ? "Producto inactivo" : "", !channels.data?.some(v=>v.product_id===p.id&&v.online_requested) ? "Selecciona Tienda online en Canales de venta" : "", !contents.data?.some(v=>v.product_id===p.id&&v.published_revision!==null) ? "Prepara y publica su Ficha web" : "", service.status!=="enabled" ? "Servicio de tienda no habilitado" : ""].filter(Boolean) }));
    let storeUrl: string | null = null;
    try { const urls: unknown = JSON.parse(process.env.OWN_STOREFRONT_URLS || "{}"); if (urls && typeof urls === "object") { const value = (urls as Record<string, unknown>)[c.brand.slug]; if (typeof value === "string") { const url = new URL(value); if (url.protocol === "https:" && !url.username && !url.password) storeUrl = url.origin; } } } catch { /* Unconfigured public URL is not a working connection. */ }
    return ok({ storeUrl, presentation: storefrontPresentation(c.brand.slug), revision: record.data?.revision ?? 0, ...(actor?{brandRevision,baseBrandRevision,draftNeedsRebase,authorGate}:{}), draft, published, presentationSettings, publishedRevision: record.data?.published_revision ?? null, products: cards.data ?? [], preparation, service: service.status, mediaBase });
  } catch (e) { return privateResponse(handlePosError(e)); }
}
// Selecting a legacy catalog photograph creates an immutable web copy. It never
// moves or changes the original product image and cannot cross brand boundaries.
export async function POST(request: Request) {
  try {
    const c = await requirePosMutationAccess({ brandSlug: getBrandSlugFromUrl(request), operation: "products.write" });
    assertWebAdministrator(c);
    if (await getPosMode(c) !== "RETAIL") throw new PosApiError(409, "POS_WEB_RETAIL_ONLY", "Disponible para Retail.");
    const input: unknown = await request.json();
    if (input && typeof input==='object' && !Array.isArray(input) && ['prepare','reconcile','ack'].includes(String((input as Record<string,unknown>).action))) {
      const body=input as Record<string,unknown>;
      const uuid=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
      if(!privateBrand(c.brand.slug)||Object.keys(body).some(k=>!['action','attemptId','epoch','kind'].includes(k))||(body.action==='reconcile'&&Object.keys(body).length!==1)||(body.action==='prepare'&&(!uuid(body.attemptId)||!Number.isSafeInteger(body.epoch)||Number(body.epoch)<0||!['SAVE','REBASE','PUBLISH'].includes(String(body.kind))||Object.keys(body).length!==4))||(body.action==='ack'&&(!(body.attemptId===null||uuid(body.attemptId))||!Number.isSafeInteger(body.epoch)||Number(body.epoch)<0||Object.keys(body).length!==3)))throw new PosApiError(400,'POS_VALIDATION_ERROR','Solicitud inválida.');
      const actor=await privateActor(c);const args=body.action==='prepare'?{...actor,p_expected_epoch:body.epoch,p_attempt:body.attemptId,p_kind:body.kind}:body.action==='ack'?{...actor,p_expected_epoch:body.epoch,p_attempt:body.attemptId}:actor;
      const result=await c.admin.rpc(body.action==='prepare'?'magenta_appearance_author_prepare_v1':body.action==='ack'?'magenta_appearance_author_ack_v1':'magenta_appearance_author_reconcile_v1',args);
      if(result.error||!result.data)privateError(result.error);
      const v=result.data as Record<string,unknown>;
      if(!Number.isSafeInteger(v.epoch)||Number(v.epoch)<0||!['IDLE','PREPARED','CANCELLED','COMMITTED'].includes(String(v.state)))privateError(null);
      return ok({gate:v});
    }
    if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(k=>k!=="source")) throw new PosApiError(400,"POS_VALIDATION_ERROR","Imagen inválida.");
    const source = (input as Record<string,unknown>).source;
    if (typeof source !== "string" || !source.startsWith(c.brand.slug + "/") || !/^[a-zA-Z0-9_-]+\/[0-9a-f-]{36}\/[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(source)) throw new PosApiError(400,"POS_VALIDATION_ERROR","Selecciona una imagen de esta marca.");
    const target = `${c.brand.slug}/web/${crypto.randomUUID()}/${crypto.randomUUID()}.${source.split(".").at(-1)?.toLowerCase()}`;
    const copied = await c.admin.storage.from("pos-products").copy(source,target);
    if (copied.error) throw new PosApiError(503,"POS_WEB_SAVE_FAILED","No se pudo preparar la imagen. El original se conserva.");
    return ok({storagePath:target});
  } catch(e) { return privateResponse(handlePosError(e)); }
}
export async function PATCH(request: Request) {
  try {
    const c = await requirePosMutationAccess({ brandSlug: getBrandSlugFromUrl(request), operation: "products.write" });
    assertWebAdministrator(c);
    const actor=privateBrand(c.brand.slug)?await privateActor(c):null;
    const body: unknown = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new PosApiError(400, "POS_VALIDATION_ERROR", "Contenido inválido.");
    const input = body as Record<string, unknown>;
    if (Object.keys(input).some(k => !["revision", "brandRevision", "baseBrandRevision", "rebase", "attemptId", "authorEpoch", "document", "publish"].includes(k)) || (!actor&&(Object.hasOwn(input,'brandRevision')||Object.hasOwn(input,'rebase')||Object.hasOwn(input,'baseBrandRevision')||Object.hasOwn(input,'attemptId')||Object.hasOwn(input,'authorEpoch'))) || !Number.isSafeInteger(input.revision) || Number(input.revision) < 0 || Number(input.revision) >= 2147483647 || typeof input.publish !== "boolean" || (actor&&(!Number.isSafeInteger(input.brandRevision)||Number(input.brandRevision)<0||Number(input.brandRevision)>=2147483647||!Number.isSafeInteger(input.authorEpoch)||Number(input.authorEpoch)<0||typeof input.attemptId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.attemptId))) || (Object.hasOwn(input,'rebase')&&(input.rebase!==true||input.publish===true||!Number.isSafeInteger(input.baseBrandRevision)||Number(input.baseBrandRevision)<0||input.baseBrandRevision===input.brandRevision)) || (!Object.hasOwn(input,'rebase')&&Object.hasOwn(input,'baseBrandRevision'))) throw new PosApiError(400, "POS_VALIDATION_ERROR", "Revisión inválida.");
    let document;
    try { document = parseAppearance(input.document, c.brand.slug); } catch { throw new PosApiError(400, "POS_VALIDATION_ERROR", "Revisa textos, enlaces HTTPS, imágenes y productos duplicados."); }
    const videos = document.sections.filter(section => section.kind === "videos").flatMap(section => section.entries).filter(entry => !!entry.videoPath);
    if (videos.length > 4) throw new PosApiError(400, "POS_VALIDATION_ERROR", "Puedes preparar hasta cuatro videos originales por tienda.");
    if (input.publish && videos.some(entry => !entry.image || (!!entry.productId === catalogDestination(entry.url)) || (!!entry.url && !catalogDestination(entry.url)))) {
      throw new PosApiError(400, "POS_VALIDATION_ERROR", "Cada video necesita una portada y un único destino: producto publicado o catálogo.");
    }
    const videoProducts = [...new Set(videos.map(entry => entry.productId).filter(Boolean))];
    if (input.publish && videoProducts.length) {
      const products = await c.admin.rpc("brand_storefront_cards_m3", { p_brand_slug: c.brand.slug, p_ids: videoProducts });
      if (products.error || !Array.isArray(products.data)) throw new PosApiError(503, "POS_WEB_LOOKUP_FAILED", "No se pudieron verificar los productos de los videos.");
      if (videoProducts.some(id => !products.data.some((product: { id?: unknown }) => product.id === id))) throw new PosApiError(400, "POS_VALIDATION_ERROR", "Selecciona productos publicados de esta marca para los videos.");
    }
    const videoCategories = [...new Set(videos.map(entry => entry.url.startsWith("/catalogo?category=") ? entry.url.slice("/catalogo?category=".length) : "").filter(Boolean))];
    if (input.publish && videoCategories.length) {
      const catalog = await c.admin.rpc("brand_storefront_catalog_m4", { p_brand_slug: c.brand.slug, p_query: {} });
      if (catalog.error) throw new PosApiError(503, "POS_WEB_LOOKUP_FAILED", "No se pudieron verificar las colecciones de los videos.");
      const categories = catalog.data && Array.isArray(catalog.data.categories) ? catalog.data.categories : [];
      if (videoCategories.some(id => !categories.some((category: { value?: unknown }) => category.value === id))) throw new PosApiError(400, "POS_VALIDATION_ERROR", "Selecciona colecciones publicadas de esta marca para los videos.");
    }
    // The snapshot is obtained by the server, never the request body. The
    // publication RPC locks and compares it again after byte inspection.
    const mediaProofs:Record<string,unknown>[]=[];
    if(actor&&input.publish&&videos.length){
      const paths=[...new Set(videos.map(entry=>entry.videoPath).filter(Boolean))];
      const result=await c.admin.rpc('magenta_appearance_private_media_snapshot_v1',{...actor,p_paths:paths});
      if(result.error||!Array.isArray(result.data)||result.data.length!==paths.length)privateError(result.error);
      for(const item of result.data as unknown[]){
        if(!item||typeof item!=='object'||Array.isArray(item))privateError(null);
        const proof=item as Record<string,unknown>;
        if(typeof proof.name!=='string'||!paths.includes(proof.name)||typeof proof.id!=='string'||typeof proof.version!=='string'||!proof.version||typeof proof.updatedAt!=='string'||!Number.isSafeInteger(proof.size)||typeof proof.mime!=='string'||mediaProofs.some(x=>x.name===proof.name))privateError(null);
        mediaProofs.push(proof);
      }
    }
    for (const entry of videos) {
      const path = entry.videoPath;
      if (!path) continue;
      if (!isOwnedStorefrontVideo(path, c.brand.slug)) throw new PosApiError(400, "POS_VALIDATION_ERROR", "Selecciona un video de esta marca.");
      const parts = path.split("/"), name = parts.pop();
      const files = await c.admin.storage.from("pos-products").list(parts.join("/"), { search: name, limit: 100 });
      if (files.error) throw new PosApiError(503, "POS_WEB_LOOKUP_FAILED", "No se pudo verificar el video.");
      const file = files.data?.find(item => item.name === name && item.id);
      if (!file) throw new PosApiError(400, "POS_VALIDATION_ERROR", "Selecciona un video existente de esta marca.");
      if (input.publish) {
        const size = file.metadata?.size, mime = file.metadata?.mimetype;
        if (typeof size !== "number" || !Number.isSafeInteger(size) || typeof mime !== "string") throw new PosApiError(503, "POS_WEB_LOOKUP_FAILED", "No se pudo verificar el tamaño y tipo del video.");
        if (size <= 0 || size > MAX_STOREFRONT_VIDEO_BYTES || mime !== (path.endsWith(".mp4") ? "video/mp4" : "video/webm")) throw new PosApiError(400, "POS_VALIDATION_ERROR", "El video almacenado excede el límite o tiene un tipo incorrecto.");
        if(actor){const proof=mediaProofs.find(x=>x.name===path);if(!proof||proof.id!==file.id||proof.size!==size||proof.mime!==mime)throw new PosApiError(409,'POS_WEB_CONFLICT','El video cambió durante la verificación. Intenta de nuevo.');}
        const stored = await c.admin.storage.from("pos-products").download(path);
        if (stored.error || !stored.data) throw new PosApiError(503, "POS_WEB_LOOKUP_FAILED", "No se pudo verificar el contenido del video.");
        if (stored.data.size !== size || stored.data.size > MAX_STOREFRONT_VIDEO_BYTES) throw new PosApiError(400, "POS_VALIDATION_ERROR", "El video cambió durante la verificación. Intenta de nuevo.");
        const detected = detectStorefrontVideo(new Uint8Array(await stored.data.arrayBuffer()));
        if (!detected || !path.endsWith(`.${detected.extension}`)) throw new PosApiError(400, "POS_VALIDATION_ERROR", "El archivo almacenado no corresponde a un video MP4 o WebM válido.");
      }
    }
    // Additional responsive media references remain immutable and brand-owned.
    for (const path of [...new Set(Object.entries(document.mediaLayout ?? {}).flatMap(([path, layout]) => [path, layout.mobileImage]).filter(Boolean))]) {
      const parts = path.split("/"), name = parts.pop();
      const files = await c.admin.storage.from("pos-products").list(parts.join("/"), { search: name, limit: 100 });
      if (files.error) throw new PosApiError(503, "POS_WEB_LOOKUP_FAILED", "No se pudo verificar la imagen.");
      if (!files.data?.some(f => f.name === name && f.id)) throw new PosApiError(400, "POS_VALIDATION_ERROR", "Selecciona una imagen existente de esta marca.");
    }
    if(actor){
      // Both revisions are checked in the transaction, and the document is
      // compared with the private row on publish. No staff ID is client input.
      const args={...actor,p_expected_epoch:input.authorEpoch,p_attempt:input.attemptId,p_kind:input.publish?'PUBLISH':input.rebase?'REBASE':'SAVE',p_expected_private:input.revision,p_expected_brand:input.brandRevision,p_expected_base:input.rebase?input.baseBrandRevision:null,p_document:document,p_media_proofs:input.publish?mediaProofs:null};
      const result=await c.admin.rpc('magenta_appearance_author_mutate_v1',args);
      if(result.error||!result.data)privateError(result.error);
      const value=result.data as Record<string,unknown>;
      if(!Number.isSafeInteger(value.privateRevision)||Number(value.privateRevision)!==Number(input.revision)+1||
         !Number.isSafeInteger(value.brandRevision)||Number(value.brandRevision)!==Number(input.brandRevision)+(input.publish?1:0)||
         !(value.publishedRevision===null||Number.isSafeInteger(value.publishedRevision)))privateError(null);
      return ok({appearance:{revision:value.privateRevision,brandRevision:value.brandRevision,publishedRevision:value.publishedRevision}});
    }
    // Avoid invoking a known stale revision (the RPC remains the concurrent authority).
    const latest = await c.admin.from("brand_storefront_appearance").select("revision").eq("brand_id", c.brand.id).maybeSingle();
    if (latest.error) throw new PosApiError(503, "POS_WEB_LOOKUP_FAILED", "No se pudo comprobar la versión.");
    if ((latest.data?.revision ?? 0) !== input.revision) throw new PosApiError(409, "POS_WEB_CONFLICT", "Otra persona cambió Apariencia. Recupera tus cambios antes de guardar.");
    const result = await c.admin.rpc("brand_storefront_save_m3", { p_brand_slug: c.brand.slug, p_actor: c.user.userId, p_revision: input.revision, p_document: document, p_publish: input.publish });
    if (result.error) {
      if (/CONFLICT/.test(result.error.message)) throw new PosApiError(409, "POS_WEB_CONFLICT", "Otra persona cambió Apariencia. Recarga antes de guardar.");
      if (/DENIED/.test(result.error.message)) throw new PosApiError(403, "POS_WEB_DENIED", "No tienes permiso en esta marca.");
      if (/SERVICE_DISABLED/.test(result.error.message)) throw new PosApiError(409, "POS_WEB_SERVICE_DISABLED", "La tienda está deshabilitada o suspendida. Conserva un borrador.");
      if (/INVALID|RETAIL_ONLY/.test(result.error.message)) throw new PosApiError(400, "POS_VALIDATION_ERROR", "Revisa imágenes y productos de esta marca.");
      throw new PosApiError(503, "POS_WEB_SAVE_FAILED", "No se pudo confirmar el guardado. Recarga para verificar.");
    }
    return ok({ appearance: result.data });
  } catch (e) { return privateResponse(handlePosError(e)); }
}
