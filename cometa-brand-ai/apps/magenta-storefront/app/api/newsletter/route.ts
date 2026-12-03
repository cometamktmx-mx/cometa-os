import { createHash, createHmac } from 'node:crypto';
import { checkoutOrigin, checkoutStore } from '../../../lib/checkout-server';
import { newsletterConsentText, newsletterInput, newsletterTestPreview } from '../../../lib/newsletter-contract';
import { publicStore } from '../../../lib/public-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const reply = (body: object, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
async function boundedBody(request: Request): Promise<string | null> {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = []; let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 4096) { await reader.cancel(); return null; }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch { return null; }
}

export async function GET() {
  if (!newsletterTestPreview(process.env)) return reply({ available: false }, 404);
  try {
    const { slug, db } = checkoutStore();
    const result = await db.rpc('store_newsletter_available_m11', { p_brand: slug });
    if (result.error) return reply({ available: false }, 503);
    return reply({ available: result.data === true });
  } catch { return reply({ available: false }, 503); }
}

export async function POST(request: Request) {
  if (!newsletterTestPreview(process.env)) return reply({ error: 'Servicio no disponible.' }, 404);
  try {
    if (request.headers.get('origin') !== checkoutOrigin()) return reply({ error: 'Origen no autorizado.' }, 403);
    if (!(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return reply({ error: 'Solicitud inválida.' }, 400);
    const advertised = request.headers.get('content-length');
    if (advertised && (!/^\d+$/.test(advertised) || Number(advertised) > 4096)) return reply({ error: 'Solicitud inválida.' }, 413);
    const body = await boundedBody(request);
    if (body === null) return reply({ error: 'Solicitud inválida.' }, 413);
    let value: unknown;
    try { value = JSON.parse(body); } catch { return reply({ error: 'Solicitud inválida.' }, 400); }
    const input = newsletterInput(value);
    if (!input) return reply({ error: 'Usa un correo de prueba terminado en .test y acepta el aviso de privacidad.' }, 400);
    const ip = (request.headers.get('x-vercel-forwarded-for') ?? request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim();
    const secret = process.env.STOREFRONT_SUPABASE_SERVICE_ROLE_KEY;
    if (!ip || ip.length > 100 || !secret) return reply({ error: 'Servicio no disponible por el momento.' }, 503);
    const publicClient = publicStore();
    if (!publicClient) return reply({ error: 'Servicio no disponible por el momento.' }, 503);
    const settings = await publicClient.client.rpc('store_public_settings_m7', { p_brand: publicClient.slug });
    const policy: unknown = settings.data?.policies?.privacy;
    if (settings.error || typeof policy !== 'string' || !policy.trim() || policy.length > 5000) return reply({ error: 'Servicio no disponible por el momento.' }, 503);
    if (createHash('sha256').update(policy).update('\0').update(newsletterConsentText).digest('hex') !== input.policyHash) return reply({ error: 'El aviso cambió. Recarga y revísalo antes de continuar.' }, 409);
    const { slug, db } = checkoutStore();
    const subject = createHmac('sha256', secret).update(slug + ':' + ip).digest('hex');
    const result = await db.rpc('store_newsletter_subscribe_m11', { p_brand: slug, p_email: input.email, p_policy: policy, p_subject_hash: subject, p_consent_text: newsletterConsentText });
    if (result.error) {
      if (/NEWSLETTER_(POLICY|CONSENT)_CHANGED/.test(result.error.message)) return reply({ error: 'El aviso cambió. Recarga y revísalo antes de continuar.' }, 409);
      return reply({ error: 'No se pudo guardar tu solicitud. Inténtalo de nuevo.' }, 503);
    }
    if (result.data === 'rate_limited') return reply({ error: 'Demasiados intentos. Vuelve a intentarlo más tarde.' }, 429);
    return result.data === 'saved' ? reply({ saved: true }) : reply({ error: 'No se pudo guardar tu solicitud. Inténtalo de nuevo.' }, 503);
  } catch { return reply({ error: 'No se pudo guardar tu solicitud. Inténtalo de nuevo.' }, 503); }
}
