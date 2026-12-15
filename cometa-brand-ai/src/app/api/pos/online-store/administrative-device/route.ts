import { POST as enrollDevice } from '@/app/api/pos/devices/route';
import { resolvePosDevice } from '@/lib/pos/device-server';
import { getStaffSession, isStaffAdminMode } from '@/lib/pos/staff-server';
import { handlePosError, PosApiError, requiredText, requirePosContext, uuidValue } from '@/lib/pos/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 2048;

// Do not tee an unbounded untrusted body. The stream itself is the limit, even
// when Content-Length is absent or false. The small byte buffer is reused for
// the canonical handler; no private body data is logged.
async function boundedBody(request: Request): Promise<{ bytes: ArrayBuffer; value: unknown }> {
  const length = request.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BODY_BYTES)) {
    throw new PosApiError(413, 'POS_VALIDATION_ERROR', 'Solicitud de terminal demasiado grande.');
  }
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type') ?? '')) {
    throw new PosApiError(400, 'POS_VALIDATION_ERROR', 'Solicitud de terminal inválida.');
  }
  if (!request.body) throw new PosApiError(400, 'POS_VALIDATION_ERROR', 'Solicitud de terminal inválida.');
  const reader = request.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        void reader.cancel().catch(() => undefined);
        throw new PosApiError(413, 'POS_VALIDATION_ERROR', 'Solicitud de terminal demasiado grande.');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new ArrayBuffer(size), view = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) { view.set(chunk, offset); offset += chunk.byteLength; }
  try { return { bytes, value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }; }
  catch { throw new PosApiError(400, 'POS_VALIDATION_ERROR', 'Solicitud de terminal inválida.'); }
}

// This web-only entry point adds a branch-specific gate without changing the
// existing device-enrolment contract used by other POS clients. A device alone
// grants no authority to operate orders: every operation must revalidate the
// operator, session, device and assigned branch transactionally.
export async function POST(request: Request) {
  try {
    if (request.headers.get('origin') !== new URL(request.url).origin) {
      throw new PosApiError(403, 'POS_DEVICE_ORIGIN_DENIED', 'No se pudo verificar el origen del registro de terminal.');
    }
    const { bytes, value } = await boundedBody(request);
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 3 || !['brandSlug', 'locationId', 'label'].every(key => Object.hasOwn(value, key))) {
      throw new PosApiError(400, 'POS_VALIDATION_ERROR', 'Solicitud de terminal inválida.');
    }
    const body = value as Record<string, unknown>;
    const slug = requiredText(body.brandSlug, 'brandSlug', 120);
    if (!['magenta-preview', 'magenta-fitwear'].includes(slug)) throw new PosApiError(403, 'POS_BRAND_FORBIDDEN', 'Esta opción no está disponible para esta marca.');
    const locationId = uuidValue(body.locationId, 'locationId');
    if (!locationId) throw new PosApiError(400, 'POS_VALIDATION_ERROR', 'Selecciona una sucursal.');
    const context = await requirePosContext(slug, undefined, { deviceManagement: true });
    if (context.brand.slug !== slug) throw new PosApiError(403, 'POS_BRAND_FORBIDDEN', 'Marca no autorizada.');
    context.device = await resolvePosDevice(context);
    const session = await getStaffSession(context);
    if (!session || !(await isStaffAdminMode(session))) throw new PosApiError(403, 'POS_ADMIN_OPERATOR_REQUIRED', 'Ingresa con un operador autorizado en modo administrativo.');
    if (!session.staff.locationId || session.staff.locationId !== locationId || session.locationId !== locationId) {
      throw new PosApiError(403, 'POS_DEVICE_LOCATION_FORBIDDEN', 'El operador debe tener autorización para esta sucursal. Solicita una asignación y vuelve a iniciar sesión.');
    }
    // The canonical handler retains account RBAC, commercial access, location
    // status, credential binding and its existing operator-session clearing.
    const headers = new Headers(request.headers);
    headers.delete('content-length');
    headers.delete('transfer-encoding');
    return await enrollDevice(new Request(request.url, { method: 'POST', headers, body: bytes, signal: request.signal }));
  } catch (error) { return handlePosError(error); }
}
