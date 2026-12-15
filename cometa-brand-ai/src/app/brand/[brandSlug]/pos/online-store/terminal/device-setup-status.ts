export function deviceSetupReadError(code: unknown): { message: string; retry: boolean } {
  if (code === "POS_DEVICE_SESSION_INVALID" || code === "POS_DEVICE_REVOKED" || code === "POS_DEVICE_EXPIRED" || code === "POS_DEVICE_BRAND_FORBIDDEN") {
    return { message: "Esta sesión no puede verificar la terminal. Cierra la sesión de tu cuenta e inicia una nueva; si la terminal anterior necesita revisión o revocación, solicítalo a un administrador autorizado. No repitas el registro a ciegas.", retry: false };
  }
  return { message: "No se pudo comprobar esta terminal y sus sucursales. Revisa tu sesión y vuelve a consultar.", retry: true };
}
