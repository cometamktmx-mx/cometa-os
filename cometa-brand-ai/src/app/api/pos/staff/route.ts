import { getBrandSlugFromUrl, handlePosError, ok, PosApiError, readJsonBody, requiredText, uuidValue, requirePosContext } from "@/lib/pos/server";
import { canManagePosStaff, getStaffSession, getPosMode, hashStaffPin } from "@/lib/pos/staff-server";
import { retailPermissions, RETAIL_DEFAULTS, RETAIL_PERMISSIONS, type RetailRole } from "@/lib/pos/retail-permissions";
import { isPosStaffRole, staffHasRole } from "@/lib/pos/staff-shared";
import { requirePosCommercialAccess } from "@/lib/pos/access";
import { isMagentaLaunchPreview } from "@/lib/comu/magenta-preview-isolation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const slug = getBrandSlugFromUrl(request);
    assertPreviewStaffBrand(slug);
    const context = await requirePosContext(slug);
    await requireStaffAdministrator(context, false);
    const multiRole = await getPosMode(context) !== "RETAIL";
    const { data, error } = await context.admin.from("pos_staff").select("id,name,role,retail_role,retail_permissions,location_id,active,locked_until,created_at,updated_at,roles:pos_staff_roles(role,active)").eq("brand_slug", context.brand.slug).order("name");
    if (error) throw new PosApiError(500, "POS_STAFF_READ_FAILED", "No se pudo cargar el equipo operativo.");
    return ok({ multiRole, staff: (data || []).map((row) => ({ id: row.id, name: row.name, role: row.role, retailRole: row.retail_role, retailPermissions: row.retail_permissions, roles: multiRole ? (row.roles || []).filter(r => r.active).map(r => r.role) : [row.role], locationId: row.location_id, active: row.active, lockedUntil: row.locked_until, createdAt: row.created_at, updatedAt: row.updated_at })) });
  } catch (error) { return handlePosError(error); }
}

export async function POST(request: Request) {
  try {
    const body = await readJsonBody<Record<string, unknown>>(request);
    const slug = requiredText(body.brandSlug, "brandSlug", 120);
    assertPreviewStaffBrand(slug);
    const context = await requirePosContext(slug);
    const bootstrap = await requireStaffAdministrator(context, true);
    if (isMagentaLaunchPreview() && bootstrap !== "empty") throw new PosApiError(403, "MAGENTA_PREVIEW_BOOTSTRAP_ONLY", "La Preview solo permite crear el primer operador.");
    if (isMagentaLaunchPreview() && await getPosMode(context) !== "RETAIL") throw new PosApiError(403, "MAGENTA_PREVIEW_RETAIL_REQUIRED", "La Preview requiere el perfil de comercio de pruebas.");
    const roles = parseRoles(body.roles);
    const role = roles?.[0] || requiredText(body.role, "role", 20).toUpperCase();
    if (!isPosStaffRole(role)) throw new PosApiError(400, "POS_STAFF_ROLE_INVALID", "El rol operativo no es válido.");
    if (bootstrap === "empty" && !(roles || [role]).includes("ADMIN")) throw new PosApiError(400, "POS_STAFF_FIRST_ROLE_INVALID", "El primer operador debe ser Administrador.");
    const locationId = uuidValue(body.locationId, "locationId", false);
    if (locationId) await assertLocation(context, locationId);
    const pinHash = await hashStaffPin(body.pin as string);
    const session = await getStaffSession(context);
    const { data, error } = await saveStaff(context, body, { p_brand_slug: context.brand.slug, p_host_user_id: context.user.userId, p_session_id: session?.id || null, p_staff_id: null, p_fields: { location_id: locationId, name: requiredText(body.name, "name", 120), role, pin_hash: pinHash }, p_roles: roles });
    if (error || !data) throw new PosApiError(500, "POS_STAFF_CREATE_FAILED", "No se pudo crear el operador.");
    return ok({ staff: { id: data.id, name: data.name, role: data.role, locationId: data.location_id, active: data.active } }, 201);
  } catch (error) { return handlePosError(error); }
}

export async function PATCH(request: Request) {
  try {
    const body = await readJsonBody<Record<string, unknown>>(request);
    const context = await requirePosContext(requiredText(body.brandSlug, "brandSlug", 120));
    await requireStaffAdministrator(context, false);
    const staffId = uuidValue(body.staffId, "staffId") as string;
    const updates: Record<string, unknown> = { updated_by: context.user.userId };
    if (body.name !== undefined) updates.name = requiredText(body.name, "name", 120);
    if (body.role !== undefined) { const role = requiredText(body.role, "role", 20).toUpperCase(); if (!isPosStaffRole(role)) throw new PosApiError(400, "POS_STAFF_ROLE_INVALID", "El rol operativo no es válido."); updates.role = role; }
    if (body.active !== undefined) updates.active = body.active === true;
    if (body.locationId !== undefined) { const locationId = uuidValue(body.locationId, "locationId", false); if (locationId) await assertLocation(context, locationId); updates.location_id = locationId; }
    if (body.pin !== undefined) { updates.pin_hash = await hashStaffPin(body.pin as string); updates.pin_changed_at = new Date().toISOString(); updates.failed_pin_attempts = 0; updates.locked_until = null; }
    const session = await getStaffSession(context);
    const roles = parseRoles(body.roles);
    const food = await getPosMode(context) !== "RETAIL";
    const { data, error } = await saveStaff(context, body, { p_brand_slug: context.brand.slug, p_host_user_id: context.user.userId, p_session_id: session?.id || null, p_staff_id: staffId, p_fields: updates, p_roles: roles || (food && isPosStaffRole(updates.role) ? [updates.role] : null) });
    if (error || !data) throw new PosApiError(400, "POS_STAFF_UPDATE_FAILED", "No se pudo actualizar el operador.");
    return ok({ staff: { id: data.id, name: data.name, role: data.role, locationId: data.location_id, active: data.active } });
  } catch (error) { return handlePosError(error); }
}

async function assertLocation(context: Awaited<ReturnType<typeof requirePosContext>>, locationId: string) {
  const { data } = await context.admin.from("pos_locations").select("id").eq("id", locationId).eq("brand_slug", context.brand.slug).maybeSingle();
  if (!data) throw new PosApiError(400, "POS_STAFF_LOCATION_INVALID", "La sucursal no pertenece a esta marca.");
}

function assertPreviewStaffBrand(slug: string) {
  if (isMagentaLaunchPreview() && slug !== "magenta-preview") throw new PosApiError(403, "MAGENTA_PREVIEW_BRAND_FORBIDDEN", "La Preview solo permite la marca de pruebas.");
}

async function requireStaffAdministrator(context: Awaited<ReturnType<typeof requirePosContext>>, allowFirstRun: boolean) {
  await requirePosCommercialAccess(context, "pos.access");
  if (!canManagePosStaff(context)) throw new PosApiError(403, "POS_STAFF_MANAGE_REQUIRED", "No tienes permiso para administrar operadores.");
  const { data: rows, error } = await context.admin.from("pos_staff").select("role,retail_permissions").eq("brand_slug", context.brand.slug).eq("active", true);
  if (error) throw new PosApiError(500, "POS_STAFF_COUNT_FAILED", "No se pudo validar el equipo operativo.");
  if (isMagentaLaunchPreview() && allowFirstRun && (rows || []).length > 0) throw new PosApiError(403, "MAGENTA_PREVIEW_BOOTSTRAP_ONLY", "La Preview solo permite crear el primer operador.");
  const firstRun = await getPosMode(context)==="RETAIL" ? !(rows||[]).some(row=>row.role==="ADMIN"&&(!row.retail_permissions || row.retail_permissions.includes("STAFF")&&row.retail_permissions.includes("SETTINGS"))) : (rows || []).length === 0;
  if (firstRun && (allowFirstRun || await getPosMode(context) === "RETAIL")) return "empty" as const;
  const session = await getStaffSession(context);
  if (!session || !staffHasRole(session.staff, "ADMIN")) throw new PosApiError(403, "POS_STAFF_ADMIN_REQUIRED", "Se requiere un operador Administrador para gestionar el equipo.");
  if(await getPosMode(context)==="RETAIL" && !retailPermissions(session.staff).includes("STAFF")) throw new PosApiError(403,"POS_STAFF_MANAGE_REQUIRED","El operador no tiene permiso para administrar usuarios.");
  return "admin" as const;
}

function parseRoles(value: unknown) {
  if (value === undefined) return null;
  if (!Array.isArray(value) || !value.length || value.length > 5 || !value.every(isPosStaffRole) || new Set(value).size !== value.length) throw new PosApiError(400, "POS_STAFF_ROLE_INVALID", "Selecciona roles válidos, sin duplicados.");
  return value;
}

async function saveStaff(context: Awaited<ReturnType<typeof requirePosContext>>, body: Record<string, unknown>, args: {p_brand_slug:string;p_host_user_id:string;p_session_id:string|null;p_staff_id:string|null;p_fields:Record<string,unknown>;p_roles:string[]|null}) {
  if (await getPosMode(context) !== "RETAIL") return context.admin.rpc("pos_staff_save_v2", args);
  const fields = {...args.p_fields};
  if (body.pin !== undefined && body.pinConfirm !== body.pin) throw new PosApiError(400,"POS_STAFF_PIN_INVALID","Los PIN no coinciden.");
  if (body.retailRole !== undefined) {
    if (typeof body.retailRole !== "string" || !Object.hasOwn(RETAIL_DEFAULTS,body.retailRole)) throw new PosApiError(400,"POS_STAFF_ROLE_INVALID","Selecciona un rol de comercio.");
    fields.retail_role=body.retailRole;
    fields.role=body.retailRole === "ADMIN" ? "ADMIN" : "CASHIER";
    fields.retail_permissions=body.permissions ?? RETAIL_DEFAULTS[body.retailRole as RetailRole];
  }
  if (body.permissions !== undefined) fields.retail_permissions=body.permissions;
  if (fields.retail_permissions !== undefined && (!Array.isArray(fields.retail_permissions) || !fields.retail_permissions.every(p=>typeof p === "string" && Object.hasOwn(RETAIL_PERMISSIONS,p)))) throw new PosApiError(400,"POS_PERMISSION_REQUIRED","Permisos inválidos.");
  // The test bootstrap needs only staff administration and online-store access.
  // Never accept broader permissions from the Preview request body.
  if (isMagentaLaunchPreview() && args.p_staff_id === null) { fields.role = "ADMIN"; fields.retail_role = "ADMIN"; fields.retail_permissions = ["STAFF", "SETTINGS"]; }
  if (fields.role && fields.role!=="ADMIN" && Array.isArray(fields.retail_permissions) && fields.retail_permissions.includes("STAFF")) throw new PosApiError(400,"POS_PERMISSION_REQUIRED","Administrar usuarios requiere el rol Administrador.");
  if (body.active !== undefined) fields.active=body.active === true;
  return context.admin.rpc("pos_retail_staff_save_v1", {p_brand:args.p_brand_slug,p_host:args.p_host_user_id,p_session:args.p_session_id,p_staff:args.p_staff_id,p_fields:fields});
}
