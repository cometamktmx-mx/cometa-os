"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePosContext } from "../../../components/pos-shell";
import { deviceSetupReadError } from "./device-setup-status";

type Location = { id: string; name: string; active: boolean };
type Device = { id: string; locationId: string; label: string };
type Status = "loading" | "ready" | "saving" | "unknown" | "error";

// This enrolment binds the account session to a branch. It is separate from
// printer settings and does not grant an operator any order permission.
export default function AdministrativeTerminalPage() {
  const { brand } = usePosContext();
  const [locations, setLocations] = useState<Location[]>([]);
  const [device, setDevice] = useState<Device | null>(null);
  const [location, setLocation] = useState("");
  const [label, setLabel] = useState("");
  const [status, setStatus] = useState<Status>("loading");
  const [error, setError] = useState("");
  const [retryRead, setRetryRead] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const supported = ["magenta-preview", "magenta-fitwear"].includes(brand.slug);
  const query = "?brandSlug=" + encodeURIComponent(brand.slug);
  const orders = "/brand/" + encodeURIComponent(brand.slug) + "/pos/online-store/orders";

  useEffect(() => {
    if (!supported) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const [deviceResponse, locationResponse] = await Promise.all([
          fetch("/api/pos/devices" + query, { cache: "no-store", signal: controller.signal }),
          fetch("/api/pos/locations" + query, { cache: "no-store", signal: controller.signal }),
        ]);
        if (!deviceResponse.ok || !locationResponse.ok) {
          const payload = await deviceResponse.json().catch(() => null);
          const result = deviceSetupReadError(payload?.code);
          if (!controller.signal.aborted) { setRetryRead(result.retry); setError(result.message); setStatus("error"); }
          return;
        }
        const [deviceData, locationData] = await Promise.all([deviceResponse.json(), locationResponse.json()]);
        if (!Array.isArray(locationData.locations) || !(deviceData.device === null || (deviceData.device && typeof deviceData.device.id === "string" && typeof deviceData.device.locationId === "string" && typeof deviceData.device.label === "string"))) throw new Error("La respuesta está incompleta. Vuelve a consultar antes de registrar.");
        const available = locationData.locations.filter((item: unknown): item is Location => !!item && typeof item === "object" && typeof (item as Location).id === "string" && typeof (item as Location).name === "string" && (item as Location).active === true);
        if (!controller.signal.aborted) { setLocations(available); setDevice(deviceData.device); setError(""); setStatus("ready"); }
      } catch (e) {
        if (!controller.signal.aborted) { setRetryRead(true); setError(e instanceof Error ? e.message : "No se pudo consultar la terminal."); setStatus("error"); }
      }
    })();
    return () => controller.abort();
  }, [query, supported, attempt]);

  async function register(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status !== "ready" || device || !locations.some(item => item.id === location) || !label.trim() || label.trim().length > 120) return;
    setStatus("saving"); setError("");
    try {
      const response = await fetch("/api/pos/online-store/administrative-device" + query, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ brandSlug: brand.slug, locationId: location, label: label.trim() }) });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        if (response.status >= 500 || response.status === 409) { setStatus("unknown"); setError("No se pudo confirmar el registro. Consulta el estado antes de intentarlo otra vez."); return; }
        const message = typeof data?.error === "string" ? data.error : typeof data?.error?.message === "string" ? data.error.message : "No se pudo registrar. Verifica tu sesión y permisos de administración.";
        setError(message); setStatus("ready"); return;
      }
      // The server clears the pre-enrolment operator session. Resolve the
      // device from the server again rather than assuming that cookies landed.
      setStatus("unknown"); setError("Solicitud aceptada. Consulta el estado y vuelve a iniciar sesión como operador autorizado.");
    } catch {
      setStatus("unknown"); setError("No se pudo confirmar el resultado. Consulta el estado antes de intentarlo otra vez.");
    }
  }

  return <main className="mx-auto max-w-2xl space-y-5 p-4 text-[var(--pos-text-primary)] md:p-8">
    <Link className="underline" href={orders}>Volver a pedidos</Link>
    <h1 className="text-2xl font-semibold">Terminal administrativa</h1>
    {!supported ? <p role="alert">Esta opción no está disponible para esta marca.</p> : <>
      <p>Registra este navegador para una sucursal autorizada. No necesitas QZ, impresora ni abrir caja. La autorización de pedidos se comprueba por separado.</p>
      {status === "loading" && <p role="status">Consultando terminal y sucursales…</p>}
      {error && <p role={status === "unknown" ? "status" : "alert"}>{error}</p>}
      {(status === "unknown" || (status === "error" && retryRead)) && <button type="button" className="min-h-11 rounded border px-4" onClick={() => { setStatus("loading"); setAttempt(n => n + 1); }}>Consultar estado</button>}
      {status === "ready" && device && <section className="space-y-3 rounded border p-4"><p>Terminal registrada: {device.label}</p><p>Sucursal: {locations.find(item => item.id === device.locationId)?.name || "No disponible; solicita acceso a una sucursal activa."}</p><p>Vuelve a entrar como operador autorizado para trabajar en esa sucursal.</p><a className="inline-block underline" href={orders}>Ir a pedidos</a></section>}
      {status === "ready" && !device && <form className="grid gap-4 rounded border p-4" onSubmit={register}>
        <p>Necesitas una cuenta con permisos de configuración y un operador con sucursal asignada en modo administrativo. Después del registro tendrás que autenticar de nuevo al operador.</p>
        <label className="grid gap-1">Sucursal autorizada<select required value={location} onChange={event => setLocation(event.target.value)} className="min-h-11 rounded border bg-[var(--pos-panel)] p-2"><option value="">Selecciona una sucursal</option>{locations.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label className="grid gap-1">Nombre de esta terminal<input required maxLength={120} value={label} onChange={event => setLabel(event.target.value)} className="min-h-11 rounded border bg-[var(--pos-panel)] p-2" /></label>
        {!locations.length && <p role="alert">No hay sucursales activas disponibles. Solicita acceso al administrador.</p>}
        <button type="submit" disabled={!locations.length} className="min-h-11 rounded border px-4">Registrar este navegador</button>
      </form>}
      {status === "saving" && <p role="status">Registrando…</p>}
    </>}
  </main>;
}
