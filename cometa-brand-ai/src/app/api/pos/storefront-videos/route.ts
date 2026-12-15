import { randomUUID } from "node:crypto";
import { requirePosMutationAccess } from "@/lib/pos/mutation-access";
import { assertWebAdministrator } from "@/lib/pos/product-web";
import { getBrandSlugFromUrl, handlePosError, ok as baseOk, PosApiError } from "@/lib/pos/server";
import { getPosMode } from "@/lib/pos/staff-server";
import { detectStorefrontVideo, MAX_STOREFRONT_VIDEO_BYTES, MAX_STOREFRONT_VIDEO_REQUEST_BYTES } from "../../../../../packages/own-storefront/video-contract";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function privateResponse<T extends Response>(response: T): T {
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

/** Bound the request while reading, including when Content-Length is absent. */
async function boundedForm(request: Request): Promise<FormData> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data\s*;/i.test(contentType) || !request.body) {
    throw new PosApiError(400, "POS_WEB_VIDEO_INVALID", "Selecciona un archivo de video.");
  }
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_STOREFRONT_VIDEO_REQUEST_BYTES)) {
    throw new PosApiError(413, "POS_WEB_VIDEO_TOO_LARGE", "El video y su formulario superan el límite permitido.");
  }
  const reader = request.body.getReader(), bytes = new Uint8Array(MAX_STOREFRONT_VIDEO_REQUEST_BYTES);
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > MAX_STOREFRONT_VIDEO_REQUEST_BYTES) {
        await reader.cancel();
        throw new PosApiError(413, "POS_WEB_VIDEO_TOO_LARGE", "El video y su formulario superan el límite permitido.");
      }
      bytes.set(value, size);
      size += value.length;
    }
  } finally { reader.releaseLock(); }
  try {
    return await new Request("https://local.invalid", { method: "POST", headers: { "content-type": contentType }, body: bytes.buffer.slice(0, size) as ArrayBuffer }).formData();
  } catch { throw new PosApiError(400, "POS_WEB_VIDEO_INVALID", "El formulario de video no es válido."); }
}

export async function POST(request: Request) {
  try {
    const c = await requirePosMutationAccess({ brandSlug: getBrandSlugFromUrl(request), operation: "products.write" });
    assertWebAdministrator(c);
    if (await getPosMode(c) !== "RETAIL") throw new PosApiError(409, "POS_WEB_RETAIL_ONLY", "Disponible para Retail.");
    const form = await boundedForm(request);
    if ([...form.keys()].some(key => key !== "file") || form.getAll("file").length !== 1) throw new PosApiError(400, "POS_WEB_VIDEO_INVALID", "Selecciona un único archivo de video.");
    const file = form.get("file");
    if (!(file instanceof File) || file.size <= 0) throw new PosApiError(400, "POS_WEB_VIDEO_INVALID", "Selecciona un video original.");
    if (file.size > MAX_STOREFRONT_VIDEO_BYTES) throw new PosApiError(413, "POS_WEB_VIDEO_TOO_LARGE", "El video debe pesar como máximo 3.5 MB.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const detected = detectStorefrontVideo(bytes);
    if (!detected || detected.mime !== file.type) throw new PosApiError(415, "POS_WEB_VIDEO_TYPE_INVALID", "Usa un archivo MP4 o WebM válido del mismo tipo indicado.");
    const storagePath = `${c.brand.slug}/web/${randomUUID()}/${randomUUID()}.${detected.extension}`;
    const upload = await c.admin.storage.from("pos-products").upload(storagePath, bytes, { cacheControl: "3600", contentType: detected.mime, upsert: false });
    if (upload.error) throw new PosApiError(503, "POS_WEB_VIDEO_SAVE_FAILED", "No se pudo subir. Comprueba que el almacenamiento de pruebas admita este tipo y tamaño.");
    return privateResponse(baseOk({ storagePath }, 201));
  } catch (error) { return privateResponse(handlePosError(error)); }
}
