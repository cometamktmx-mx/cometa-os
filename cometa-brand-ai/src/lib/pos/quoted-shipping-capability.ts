export type ShippingMode = 'LEGACY' | 'QUOTED' | 'UNAVAILABLE';

// The RPC is called only after the POS operator and brand have been authorized.
// A flag, a caller-supplied value or an incomplete RPC response is not proof.
export async function readShippingMode(
  brand: { id: string; slug: string },
  read: () => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<ShippingMode> {
  // A renamed protected brand must not silently regain the legacy controls.
  if (brand.id.toLowerCase() === 'e3e98412-4ece-4cea-bd92-377ebc68a4e7' && brand.slug !== 'magenta-preview') return 'UNAVAILABLE';
  if (brand.id.toLowerCase() === '70880b54-b6fe-4775-bb39-c9ff19c47c39' && brand.slug !== 'magenta-fitwear') return 'UNAVAILABLE';
  if (brand.slug !== 'magenta-preview' && brand.slug !== 'magenta-fitwear') return 'LEGACY';
  try {
    const { data, error } = await read();
    if (error || !data || typeof data !== 'object' || Array.isArray(data)) return 'UNAVAILABLE';
    const capability = (data as Record<string, unknown>).shippingCapability;
    if (!capability || typeof capability !== 'object' || Array.isArray(capability)) return 'UNAVAILABLE';
    const value = capability as Record<string, unknown>;
    return value.brandId === brand.id && value.mode === 'QUOTED' ? 'QUOTED' : 'UNAVAILABLE';
  } catch {
    return 'UNAVAILABLE';
  }
}
