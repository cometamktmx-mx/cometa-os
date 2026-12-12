export const generalImageNotice = "Imagen general del modelo. Fotografía del color seleccionado pendiente";

/** Never borrow another color's photos or change the active selection. */
export function productImages(photos: { path: string; alt: string }[], generalImage: string | null | undefined, failedPaths: string[]) {
  const available = photos.filter(photo => !failedPaths.includes(photo.path));
  if (available.length) return { kind: "color" as const, photos: available };
  if (generalImage && !failedPaths.includes(generalImage)) return { kind: "general" as const, photos: [{ path: generalImage, alt: "" }] };
  return { kind: "missing" as const, photos: [] };
}
