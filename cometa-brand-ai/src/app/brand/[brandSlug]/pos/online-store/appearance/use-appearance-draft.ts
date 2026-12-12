"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePosFetch } from "@/lib/pos/client-transport";
import type { StoreSettings } from "../../../../../../../packages/own-storefront/operations-contract";
import type { Appearance, ProductCard } from "../../../../../../../packages/own-storefront/contract";
export type PresentationSettings = Pick<StoreSettings, "name" | "email" | "phone" | "address" | "policies"> & { pickup: Pick<StoreSettings["pickup"], "enabled" | "hours">; payments: Pick<StoreSettings["payments"], "stripe"> };
export type AppearanceRecord = { revision: number; draft: Appearance; published?: Appearance | null; presentationSettings?: PresentationSettings | null; presentation?: { style: "legacy" | "movement"; testPreview: boolean }; publishedRevision: number | null; products: ProductCard[]; preparation?: {id:string;name:string;image:string|null;reasons:string[]}[]; service: string; mediaBase: string; storeUrl?: string | null };
const equal = (a: Appearance, b: Appearance) => JSON.stringify(a) === JSON.stringify(b);
const requiresBackup = (base: Appearance | null, next: Appearance) => !!base && base.schemaVersion !== 2 && next.schemaVersion === 2;
class AppearanceLoadError extends Error {}
function loadError(status: number, code: unknown): string {
  if (code === "POS_STAFF_SESSION_REQUIRED") return "Selecciona un operador e ingresa su PIN para cargar Apariencia.";
  if (status === 401) return "Inicia sesión nuevamente para cargar Apariencia.";
  if (code === "POS_WEB_DENIED") return "Se requiere una cuenta administradora de esta marca para editar Apariencia.";
  if (code === "POS_STAFF_PERMISSION_REQUIRED" || code === "POS_ADMIN_OPERATOR_REQUIRED") return "El operador actual no tiene permiso para editar Apariencia.";
  if (status === 403) return "Tu cuenta no tiene acceso a Apariencia de esta marca.";
  if (code === "POS_WEB_RETAIL_ONLY") return "Apariencia está disponible únicamente para tiendas Retail.";
  if (code === "MAGENTA_PREVIEW_NOT_CONFIGURED") return "La Preview de pruebas no está configurada correctamente. Solicita revisar su aislamiento.";
  if (code === "MAGENTA_PREVIEW_API_DISABLED") return "La Preview de pruebas bloqueó esta solicitud. Solicita revisar su configuración.";
  if (status === 503 || status >= 500) return "No se pudo consultar Apariencia. Comprueba el servicio y vuelve a intentarlo.";
  return "No se pudo cargar Apariencia. Comprueba el acceso y vuelve a intentarlo.";
}
function loadMessage(error: unknown): string {
  return error instanceof AppearanceLoadError ? error.message : "No se pudo conectar para cargar Apariencia. Comprueba tu conexión y vuelve a intentarlo.";
}
export function useAppearanceDraft(brandSlug: string) {
  const transport = usePosFetch(), endpoint = `/api/pos/online-store/appearance?brandSlug=${encodeURIComponent(brandSlug)}`;
  const [record, setRecord] = useState<AppearanceRecord | null>(null), [error, setError] = useState(""), [status, setStatus] = useState("Cargando…"), [busy, setBusy] = useState(false), [conflict, setConflict] = useState<AppearanceRecord | null>(null);
  const [historyState, historyChanged] = useState({undo:false,redo:false}), [pending, setPending] = useState(false);
  const current = useRef<AppearanceRecord | null>(null), saved = useRef<Appearance | null>(null), flight = useRef<Promise<void> | null>(null), blocked = useRef(false), publishing = useRef(false);
  const undo = useRef<Appearance[]>([]), redo = useRef<Appearance[]>([]);
  const install = useCallback((next: AppearanceRecord) => { current.current = next; setRecord(next); }, []);
  const read = useCallback(async () => {
    const r = await transport(endpoint, { cache: "no-store" });
    let value: unknown;
    try { value = await r.json(); } catch { throw new AppearanceLoadError(loadError(r.status, undefined)); }
    const body = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
    if (!r.ok || body.ok !== true) throw new AppearanceLoadError(loadError(r.status, body.code));
    if (!body.draft || typeof body.draft !== "object" || Array.isArray(body.draft) || !Number.isSafeInteger(body.revision) || !Array.isArray(body.products) || typeof body.mediaBase !== "string" || typeof body.service !== "string") {
      throw new AppearanceLoadError("La respuesta de Apariencia está incompleta. Vuelve a intentarlo.");
    }
    return body as AppearanceRecord;
  }, [endpoint, transport]);
  useEffect(() => { let alive = true; read().then(b => { if (alive) { install(b); saved.current = b.draft; setError(""); setStatus("Borrador guardado"); } }).catch(e => { if (alive) { setError(loadMessage(e)); setStatus("No se pudo cargar"); } }); return () => { alive = false; }; }, [read, install]);
  const change = useCallback((draft: Appearance) => { const c = current.current; if (!c || publishing.current || equal(c.draft, draft)) return;
    // A format conversion is not an ordinary edit. Until there is a verified,
    // recoverable backup workflow, leave both the existing draft and history intact.
    if (requiresBackup(c.draft, draft) || requiresBackup(saved.current, draft)) {
      setError("No se convirtió el borrador. Primero se necesita una copia recuperable de la versión anterior."); setStatus("Conversión detenida"); return;
    }
    undo.current = [...undo.current.slice(-49), c.draft]; redo.current = []; historyChanged({undo:undo.current.length > 0,redo:redo.current.length > 0}); install({ ...c, draft }); setPending(true); setStatus("Cambios pendientes"); }, [install]);
  const step = (back: boolean) => { const c = current.current, source = back ? undo.current : redo.current, destination = back ? redo.current : undo.current; if (!c || publishing.current || !source.length) return; const draft = source[source.length - 1]; if (requiresBackup(c.draft, draft) || requiresBackup(saved.current, draft)) { setError("No se convirtió el borrador. Primero se necesita una copia recuperable de la versión anterior."); setStatus("Conversión detenida"); return; } source.pop(); destination.push(c.draft); install({ ...c, draft }); historyChanged({undo:undo.current.length > 0,redo:redo.current.length > 0}); setPending(true); setStatus("Cambios pendientes"); };
  const save = useCallback(async (publish = false) => {
    if (flight.current) await flight.current;
    const c = current.current; if (!c || blocked.current || (!publish && saved.current && equal(saved.current, c.draft))) return;
    if (requiresBackup(saved.current, c.draft)) {
      blocked.current = true; setError("No se guardó la conversión. Primero se necesita una copia recuperable de la versión anterior."); setStatus("Conversión detenida"); return;
    }
    setBusy(true); setStatus(publish ? "Publicando…" : "Guardando…"); setError("");
    const submitted = c.draft;
    const task = (async () => {
      try {
        const r = await transport(endpoint, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ revision: c.revision, document: submitted, publish }) }); const b = await r.json();
        if (!r.ok || !b.ok) throw Error(b.error || "No se pudo confirmar el guardado.");
        const latest = current.current; if (!latest) return;
        saved.current = submitted;
        install({ ...latest, revision: b.appearance.revision, publishedRevision: b.appearance.publishedRevision, published: publish ? submitted : latest.published });
        const dirty = !equal(latest.draft, submitted); setPending(dirty); setStatus(dirty ? "Cambios pendientes" : publish ? "Versión publicada" : "Borrador guardado");
      } catch {
        blocked.current = true; setStatus("Guardado sin confirmar");
        setError("Tus cambios siguen aquí. Reintenta para comprobar el servidor antes de guardar.");
      } finally { setBusy(false); }
    })(); flight.current = task; await task; flight.current = null;
  }, [endpoint, transport, install]);
  useEffect(() => { if (!pending || busy || error || conflict) return; const timer = setTimeout(() => void save(), 900); return () => clearTimeout(timer); }, [record, pending, busy, error, conflict, save]);
  useEffect(() => { const warn = (e: BeforeUnloadEvent) => { if (pending || busy) { e.preventDefault(); e.returnValue = ""; } }; window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn); }, [pending, busy]);
  const recover = async () => { try { const remote = await read(), local = current.current; if (!local) { install(remote); saved.current = remote.draft; blocked.current = false; setPending(false); setError(""); setStatus("Borrador guardado"); return; }
    if (equal(remote.draft, local.draft)) { install({ ...remote, products: local.products }); saved.current = local.draft; blocked.current = false; setPending(false); setError(""); setStatus("Borrador guardado"); }
    else if (remote.revision === local.revision) { blocked.current = false; setError(""); await save(); }
    else { setConflict(remote); setError("Hay una versión más reciente. Elige cómo recuperar tus cambios."); }
  } catch (e) { setError(current.current ? "No se pudo comprobar el servidor. Tus cambios siguen en esta pestaña." : loadMessage(e)); } };
  const resolve = (keep: boolean) => { const c = current.current; if (!c || !conflict) return; if (keep && requiresBackup(conflict.draft, c.draft)) { setError("No se aplicaron tus cambios sobre la versión anterior. Primero se necesita una copia recuperable del borrador del servidor."); setStatus("Conversión detenida"); return; } saved.current = conflict.draft; install({ ...conflict, draft: keep ? c.draft : conflict.draft }); blocked.current = false; setConflict(null); setError(""); setPending(keep); setStatus(keep ? "Cambios pendientes" : "Borrador guardado"); };
  const publish = async () => { if (publishing.current || blocked.current) return; publishing.current = true; try { await save(false); if (!blocked.current) await save(true); } finally { publishing.current = false; } };
  return { record, change, error, status, busy, pending, conflict, recover, resolve, publish, canUndo: historyState.undo, canRedo: historyState.redo, undo: () => step(true), redo: () => step(false), transport, endpoint };
}
