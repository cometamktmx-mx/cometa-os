export type ShippingMode = 'LEGACY' | 'QUOTED' | 'UNAVAILABLE';

// The capability comes from an authenticated RPC after brand/operator checks.
// Missing or incomplete database state cannot enable quoted shipping.
export async function readShippingMode(
  brand: { id: string; slug: string },
  read: () => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<ShippingMode> {
  const previewId='e3e98412-4ece-4cea-bd92-377ebc68a4e7';
  const productionId='70880b54-b6fe-4775-bb39-c9ff19c47c39';
  const id=brand.id.toLowerCase();
  if ((id===previewId && brand.slug!=='magenta-preview') || (id===productionId && brand.slug!=='magenta-fitwear')) return 'UNAVAILABLE';
  if ((brand.slug==='magenta-preview' && id!==previewId) || (brand.slug==='magenta-fitwear' && id!==productionId)) return 'UNAVAILABLE';
  if (brand.slug!=='magenta-preview' && brand.slug!=='magenta-fitwear') return 'LEGACY';
  try {
    const { data, error } = await read();
    if (error || !data || typeof data!=='object' || Array.isArray(data)) return 'UNAVAILABLE';
    const capability=(data as Record<string,unknown>).shippingCapability;
    if (!capability || typeof capability!=='object' || Array.isArray(capability)) return 'UNAVAILABLE';
    const value=capability as Record<string,unknown>;
    return typeof value.brandId==='string' && value.brandId.toLowerCase()===id && value.mode==='QUOTED' ? 'QUOTED' : 'UNAVAILABLE';
  } catch { return 'UNAVAILABLE'; }
}
