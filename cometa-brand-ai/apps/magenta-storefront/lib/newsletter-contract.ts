export type NewsletterInput = { email: string; consent: true; policyHash: string };
export const newsletterConsentText = 'Acepto recibir novedades por correo y he leído el aviso de privacidad.';

// This iteration is intentionally limited to the isolated Preview and test DB.
export function newsletterTestPreview(env: Record<string, string | undefined>): boolean {
  return env.VERCEL_ENV === 'preview' && env.STOREFRONT_PAYMENTS_MODE === 'test' &&
    env.STOREFRONT_LIVE_ENABLED === 'false' && env.STOREFRONT_BRAND_SLUG === 'magenta-preview' &&
    env.STOREFRONT_SUPABASE_URL === 'https://ephmrsjnpkcgddulvckj.supabase.co';
}

export function newsletterInput(value: unknown): NewsletterInput | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  if (Object.keys(item).some(key => !['email', 'consent', 'policyHash'].includes(key)) ||
      typeof item.email !== 'string' || item.consent !== true ||
      typeof item.policyHash !== 'string' || !/^[a-f0-9]{64}$/.test(item.policyHash)) return null;
  const email = item.email.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]{1,64}@[^\s@.]+(?:\.[^\s@.]+)*\.test$/.test(email)) return null;
  return { email, consent: true, policyHash: item.policyHash };
}
