"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePosFetch } from "@/lib/pos/client-transport";
import {readPrivateDraft,writePrivateDraft,clearPrivateDraft} from "@/lib/pos/private-draft-memory";
import {readAppearanceAttempt,writeAppearanceAttempt,clearAppearanceAttempt} from "@/lib/pos/appearance-attempt-local";
import type { StoreSettings } from "../../../../../../../packages/own-storefront/operations-contract";
import type { Appearance, ProductCard } from "../../../../../../../packages/own-storefront/contract";
export type PresentationSettings = Pick<StoreSettings, "name" | "email" | "phone" | "address" | "policies"> & { pickup: Pick<StoreSettings["pickup"], "enabled" | "hours">; payments: Pick<StoreSettings["payments"], "stripe"> };
export type AppearanceRecord = { revision: number; brandRevision?: number; baseBrandRevision?:number|null; draftNeedsRebase?:boolean; authorGate?:{epoch:number;state:'IDLE'|'PREPARED'|'CANCELLED'|'COMMITTED'}; draft: Appearance; published?: Appearance | null; presentationSettings?: PresentationSettings | null; presentation?: { style: "legacy" | "movement"; testPreview: boolean }; publishedRevision: number | null; products: ProductCard[]; preparation?: {id:string;name:string;image:string|null;reasons:string[]}[]; service: string; mediaBase: string; storeUrl?: string | null };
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
  if (code === "POS_WEB_PRIVATE_DRAFT_UNAVAILABLE") return "Apariencia está temporalmente bloqueada para proteger los borradores guardados. Solicita revisar el acceso.";
  if (status === 503 || status >= 500) return "No se pudo consultar Apariencia. Comprueba el servicio y vuelve a intentarlo.";
  return "No se pudo cargar Apariencia. Comprueba el acceso y vuelve a intentarlo.";
}
function loadMessage(error: unknown): string {
  return error instanceof AppearanceLoadError ? error.message : "No se pudo conectar para cargar Apariencia. Comprueba tu conexión y vuelve a intentarlo.";
}
type AppearanceFence = {state:'IN_FLIGHT'|'RESPONDED'|'UNKNOWN'|'RECONCILED';attemptId?:string;kind?:'SAVE'|'REBASE'|'PUBLISH';revision?:number;brandRevision?:number;submitted?:Appearance};
type AppearanceMemory = {revision:number; brandRevision?:number; draft:Appearance; base:Appearance; undo:Appearance[]; redo:Appearance[]; pending:AppearanceFence|null};
export function useAppearanceDraft(brandSlug: string, draftOwner: string | null = null, author: {staffId:string;sessionId:string} | null = null) {
  const transport = usePosFetch(), endpoint = `/api/pos/online-store/appearance?brandSlug=${encodeURIComponent(brandSlug)}`;
  const [record, setRecord] = useState<AppearanceRecord | null>(null), [error, setError] = useState(""), [status, setStatus] = useState("Cargando…"), [busy, setBusy] = useState(false), [conflict, setConflict] = useState<AppearanceRecord | null>(null);
  const [historyState, historyChanged] = useState({undo:false,redo:false}), [pending, setPending] = useState(false);
  const current = useRef<AppearanceRecord | null>(null), saved = useRef<Appearance | null>(null), flight = useRef<Promise<void> | null>(null), blocked = useRef(false), publishing = useRef(false);
  const undo = useRef<Appearance[]>([]), redo = useRef<Appearance[]>([]);
  const generation = useRef(0), controllers = useRef(new Set<AbortController>()), activeSave=useRef<AppearanceFence|null>(null), restoreHold=useRef<AppearanceFence|null>(null);
  useLayoutEffect(() => { if(!draftOwner)return; generation.current++; return () => {
    generation.current++; for (const controller of controllers.current) controller.abort(); controllers.current.clear();
    const c=current.current, base=saved.current, pending=activeSave.current??restoreHold.current;
    if (draftOwner && c && base && !readPrivateDraft<AppearanceMemory>(draftOwner) && (!equal(c.draft,base) || flight.current || pending)) writePrivateDraft<AppearanceMemory>(draftOwner,{revision:c.revision,brandRevision:c.brandRevision,draft:c.draft,base,undo:undo.current,redo:redo.current,pending});
    current.current=null;
  }; }, [draftOwner]);
  const install = useCallback((next: AppearanceRecord) => { current.current = next; setRecord(next); }, []);
  const read = useCallback(async () => {
    const controller=new AbortController();controllers.current.add(controller);
    try {
    const r = await transport(endpoint, { cache: "no-store", signal: controller.signal });
    let value: unknown;
    try { value = await r.json(); } catch { throw new AppearanceLoadError(loadError(r.status, undefined)); }
    const body = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
    if (!r.ok || body.ok !== true) throw new AppearanceLoadError(loadError(r.status, body.code));
    const gate=body.authorGate&&typeof body.authorGate==='object'&&!Array.isArray(body.authorGate)?body.authorGate as Record<string,unknown>:null;
    if (!body.draft || typeof body.draft !== "object" || Array.isArray(body.draft) || !Number.isSafeInteger(body.revision) || (draftOwner&&(!Number.isSafeInteger(body.brandRevision)||Number(body.brandRevision)<0||!gate||!Number.isSafeInteger(gate.epoch)||Number(gate.epoch)<0||!['IDLE','PREPARED','CANCELLED','COMMITTED'].includes(String(gate.state)))) || !Array.isArray(body.products) || typeof body.mediaBase !== "string" || typeof body.service !== "string") {
      throw new AppearanceLoadError("La respuesta de Apariencia está incompleta. Vuelve a intentarlo.");
    }
    return body as AppearanceRecord;
    } finally { controllers.current.delete(controller); }
  }, [endpoint, transport, draftOwner]);
  useEffect(() => { let alive = true; read().then(async b => { if (alive) {
    const stored=draftOwner?readPrivateDraft<AppearanceMemory>(draftOwner):undefined;
    let persisted:ReturnType<typeof readAppearanceAttempt>=null;
    try{if(draftOwner)persisted=readAppearanceAttempt(draftOwner);}catch{install(b);saved.current=b.draft;blocked.current=true;setError('No se pudo comprobar el intento anterior. Conserva el borrador y solicita conciliación.');setStatus('Guardado sin confirmar');return;}
    if(persisted&&!stored){install(b);saved.current=b.draft;restoreHold.current={state:'UNKNOWN',...persisted};blocked.current=true;setError('Hay un intento anterior sin confirmar. Comprueba su resultado antes de editar. Los cambios que no se habían guardado antes de recargar no están disponibles aquí.');setStatus('Guardado sin confirmar');return;}
    if(!stored&&draftOwner&&b.authorGate?.state!=='IDLE'){install(b);saved.current=b.draft;restoreHold.current={state:'UNKNOWN'};blocked.current=true;setError('Hay un intento anterior de este operador. Comprueba su resultado antes de editar.');setStatus('Guardado sin confirmar');return;}
    if(persisted&&stored&&!stored.pending)stored.pending={state:'UNKNOWN',...persisted};
    if(stored&&draftOwner&&b.authorGate?.state!=='IDLE'&&!stored.pending)stored.pending={state:'UNKNOWN'};
    if(persisted&&stored?.pending&&stored.pending.attemptId!==persisted.attemptId){install(b);saved.current=b.draft;blocked.current=true;setError('El intento guardado no coincide con la memoria de esta pestaña. Solicita conciliación.');setStatus('Guardado sin confirmar');return;}
    if(stored && draftOwner){
      // GET appearance proves read access, not authority to edit. Recheck the
      // real operator session and PRODUCTS_WRITE before releasing the memory.
      const controller=new AbortController();controllers.current.add(controller);
      try{
        const r=await transport(`/api/pos/operator-session?brandSlug=${encodeURIComponent(brandSlug)}`,{cache:"no-store",signal:controller.signal});
        const v:unknown=await r.json();const body=v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:{};
        const session=body.session&&typeof body.session==="object"&&!Array.isArray(body.session)?body.session as Record<string,unknown>:{};
        const staff=session.staff&&typeof session.staff==="object"&&!Array.isArray(session.staff)?session.staff as Record<string,unknown>:{};
        const permissions=staff.retailPermissions;
        if(!author||!r.ok||body.mode!=="RETAIL"||session.id!==author.sessionId||staff.id!==author.staffId||!(Array.isArray(permissions)?permissions.includes("PRODUCTS_WRITE"):permissions==null&&staff.role==="ADMIN"))throw Error();
      }catch{if(alive){install(b);saved.current=b.draft;blocked.current=true;setError("No se pudo comprobar el permiso de edición. Tus cambios anteriores se conservan en esta pestaña.");setStatus("Acceso por verificar");}return;}finally{controllers.current.delete(controller);}
      if(!alive)return;
      clearPrivateDraft(draftOwner);undo.current=stored.undo;redo.current=stored.redo;historyChanged({undo:undo.current.length>0,redo:redo.current.length>0});saved.current=stored.base;
      if(stored.pending){restoreHold.current=stored.pending;install({...b,revision:stored.revision,draft:stored.draft});blocked.current=true;setPending(true);setError("El guardado anterior no se ha conciliado. Comprueba su resultado antes de guardar.");setStatus("Guardado sin confirmar");}
      else if(b.revision===stored.revision && b.brandRevision===stored.brandRevision && equal(b.draft,stored.base)){install({...b,draft:stored.draft});saved.current=b.draft;setPending(!equal(stored.draft,b.draft));setError("");setStatus("Cambios recuperados");}
      else{install({...b,revision:stored.revision,draft:stored.draft});blocked.current=true;setPending(true);setConflict(b);setError("Hay una versión más reciente. Elige cómo recuperar tus cambios.");setStatus("Revisión pendiente");}
    }else{install(b);saved.current=b.draft;if(b.draftNeedsRebase){blocked.current=true;setConflict(b);setError("La versión publicada cambió. Conserva tu borrador y confirma que quieres revisarlo sobre la versión actual.");setStatus("Revisión pendiente");}else{setError("");setStatus("Borrador guardado");}}
  } }).catch(e => { if (alive) { setError(loadMessage(e)); setStatus("No se pudo cargar"); } }); return () => { alive = false; }; }, [read, install, draftOwner, author?.staffId, author?.sessionId, brandSlug, transport]);
  const change = useCallback((draft: Appearance) => { const c = current.current; if (!c || publishing.current || (draftOwner&&blocked.current) || equal(c.draft, draft)) return;
    // A format conversion is not an ordinary edit. Until there is a verified,
    // recoverable backup workflow, leave both the existing draft and history intact.
    if (requiresBackup(c.draft, draft) || requiresBackup(saved.current, draft)) {
      setError("No se convirtió el borrador. Primero se necesita una copia recuperable de la versión anterior."); setStatus("Conversión detenida"); return;
    }
    undo.current = [...undo.current.slice(-49), c.draft]; redo.current = []; historyChanged({undo:undo.current.length > 0,redo:redo.current.length > 0}); install({ ...c, draft }); setPending(true); setStatus("Cambios pendientes"); }, [install, draftOwner]);
  const step = (back: boolean) => { const c = current.current, source = back ? undo.current : redo.current, destination = back ? redo.current : undo.current; if (!c || publishing.current || (draftOwner&&blocked.current) || !source.length) return; const draft = source[source.length - 1]; if (requiresBackup(c.draft, draft) || requiresBackup(saved.current, draft)) { setError("No se convirtió el borrador. Primero se necesita una copia recuperable de la versión anterior."); setStatus("Conversión detenida"); return; } source.pop(); destination.push(c.draft); install({ ...c, draft }); historyChanged({undo:undo.current.length > 0,redo:redo.current.length > 0}); setPending(true); setStatus("Cambios pendientes"); };
  const save = useCallback(async (publish = false, rebase = false) => {
    const version=generation.current;
    if (flight.current) await flight.current;
    if(version!==generation.current)return;
    const c = current.current; if (!c || blocked.current || (!publish && !rebase && saved.current && equal(saved.current, c.draft))) return;
    if (requiresBackup(saved.current, c.draft)) {
      blocked.current = true; setError("No se guardó la conversión. Primero se necesita una copia recuperable de la versión anterior."); setStatus("Conversión detenida"); return;
    }
    setBusy(true); setStatus(publish ? "Publicando…" : "Guardando…"); setError("");
    let attemptId:string|undefined;
    try{if(draftOwner){attemptId=crypto.randomUUID();if(!Number.isSafeInteger(c.brandRevision)||c.authorGate?.state!=='IDLE'||!Number.isSafeInteger(c.authorGate.epoch))throw Error();writeAppearanceAttempt(draftOwner,{attemptId,kind:publish?'PUBLISH':rebase?'REBASE':'SAVE',revision:c.revision,brandRevision:Number(c.brandRevision)});}}catch{blocked.current=true;setBusy(false);setError("No se pudo registrar el intento de forma segura. Tus cambios siguen aquí.");return;}
    const fence:AppearanceFence={state:'IN_FLIGHT',attemptId,kind:publish?'PUBLISH':rebase?'REBASE':'SAVE',revision:c.revision,brandRevision:c.brandRevision,submitted:c.draft};activeSave.current=fence;
    const reconciled=()=>fence.state==='RECONCILED';
    const submitted = c.draft;
    let expired=false;
    const deadline=draftOwner?setTimeout(()=>{if(version===generation.current&&fence.state!=='RESPONDED'&&fence.state!=='RECONCILED'){expired=true;fence.state='UNKNOWN';restoreHold.current=fence;blocked.current=true;setBusy(false);setError('El guardado aún no responde. Comprueba su resultado antes de continuar.');setStatus('Guardado sin confirmar');}},15000):null;
    const task = (async () => {
      let privateDraftUnavailable=false;
      try {
        if(draftOwner){
          const prepared=await transport(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'prepare',attemptId,epoch:c.authorGate!.epoch,kind:fence.kind})});
          const p=await prepared.json();
          if(reconciled()||expired)return;
          if(version!==generation.current){fence.state='UNKNOWN';return;}
          if(!prepared.ok||p?.ok!==true||p?.gate?.state!=='PREPARED'||p.gate.epoch!==c.authorGate!.epoch||p.gate.attemptId!==attemptId||p.gate.kind!==fence.kind)throw Error('PREPARE_UNKNOWN');
        }
        const controller=new AbortController();controllers.current.add(controller);
        let r:Response;try{r=await transport(endpoint, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ revision: c.revision, ...(draftOwner?{brandRevision:c.brandRevision,attemptId,authorEpoch:c.authorGate!.epoch}:{}), ...(rebase?{rebase:true,baseBrandRevision:c.baseBrandRevision}:{}), document: submitted, publish }), signal:controller.signal });}finally{controllers.current.delete(controller);}
        if(reconciled()||expired)return;
        fence.state=draftOwner?'UNKNOWN':r.ok||(typeof r.status==='number'&&r.status<500)?'RESPONDED':'UNKNOWN';
        const b = await r.json();
        if(reconciled()||expired)return;
        let nextEpoch:number|undefined;
        if(draftOwner){const confirmed=r.ok&&b?.ok===true&&Number.isSafeInteger(c.brandRevision)&&Number.isSafeInteger(b?.appearance?.revision)&&b.appearance.revision===c.revision+1&&Number.isSafeInteger(b?.appearance?.brandRevision)&&b.appearance.brandRevision===Number(c.brandRevision)+(publish?1:0);fence.state='UNKNOWN';if(!confirmed){privateDraftUnavailable=b?.code==='POS_WEB_PRIVATE_DRAFT_UNAVAILABLE';if(version===generation.current)restoreHold.current=fence;throw Error('RESULT_UNKNOWN');}
          const ack=await transport(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'ack',attemptId,epoch:c.authorGate!.epoch})});const av=await ack.json();
          if(reconciled()||expired||version!==generation.current)return;
          if(!ack.ok||av?.ok!==true||av?.gate?.state!=='IDLE'||av.gate.epoch!==c.authorGate!.epoch+1)throw Error('ACK_UNKNOWN');nextEpoch=av.gate.epoch;clearAppearanceAttempt(draftOwner,attemptId!);fence.state='RESPONDED';}
        if(version!==generation.current)return;
        if (!r.ok || !b.ok) throw Error(b.error || "No se pudo confirmar el guardado.");
        const latest = current.current; if (!latest) return;
        saved.current = submitted;
        install({ ...latest, revision: b.appearance.revision, ...(draftOwner?{brandRevision:b.appearance.brandRevision,baseBrandRevision:b.appearance.brandRevision,draftNeedsRebase:false,authorGate:{state:'IDLE' as const,epoch:nextEpoch!}}:{}), publishedRevision: b.appearance.publishedRevision, published: publish ? submitted : latest.published });
        const dirty = !equal(latest.draft, submitted); setPending(dirty); setStatus(dirty ? "Cambios pendientes" : publish ? "Versión publicada" : "Borrador guardado");
      } catch {
        if(reconciled())return;
        if(fence.state==='IN_FLIGHT')fence.state='UNKNOWN';
        if(version!==generation.current)return;
        if(draftOwner&&fence.state==='UNKNOWN')restoreHold.current=fence;
        blocked.current = true; setStatus("Guardado sin confirmar");
        setError(privateDraftUnavailable?"Apariencia está temporalmente bloqueada para proteger los borradores guardados. Tus cambios siguen en esta pestaña.":"Tus cambios siguen aquí. Reintenta para comprobar el servidor antes de guardar.");
      } finally { if(deadline!==null)clearTimeout(deadline);if(version===generation.current&&fence.state!=='RECONCILED'){if(fence.state==='RESPONDED')activeSave.current=null;setBusy(false);} }
    })(); flight.current = task; await task; if(flight.current===task)flight.current = null;
  }, [endpoint, transport, install, draftOwner]);
  useEffect(() => { if (!pending || busy || error || conflict) return; const timer = setTimeout(() => void save(), 900); return () => clearTimeout(timer); }, [record, pending, busy, error, conflict, save]);
  useEffect(() => { const warn = (e: BeforeUnloadEvent) => { if (pending || busy) { e.preventDefault(); e.returnValue = ""; } }; window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn); }, [pending, busy]);
  const recover = async () => { if(draftOwner&&readPrivateDraft<AppearanceMemory>(draftOwner)){setError("No se pudo comprobar el permiso de edición. Vuelve a iniciar sesión para recuperar tus cambios.");return;} const hold=restoreHold.current;
    if(hold&&hold.state!=='RESPONDED'&&hold.state!=='RECONCILED'){
      const version=generation.current;setBusy(true);
      try{
        const controller=new AbortController();controllers.current.add(controller);
        let response:Response;try{response=await transport(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'reconcile'}),signal:controller.signal});}finally{controllers.current.delete(controller);}
        const value=await response.json();if(version!==generation.current)return;
        const attempt=value?.gate, result=attempt?.appearance;
        const committed=attempt?.state==='COMMITTED'&&['SAVE','REBASE','PUBLISH'].includes(attempt.kind)&&Number.isSafeInteger(result?.privateRevision)&&Number.isSafeInteger(result?.brandRevision);
        if(!response.ok||value?.ok!==true||!Number.isSafeInteger(attempt?.epoch)||!(attempt?.attemptId===null||typeof attempt?.attemptId==='string')||!(attempt?.state==='CANCELLED'||committed))throw Error('UNVERIFIED');
        const ack=await transport(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'ack',attemptId:attempt.attemptId,epoch:attempt.epoch})});const av=await ack.json();
        if(version!==generation.current)return;
        if(!ack.ok||av?.ok!==true||av?.gate?.state!=='IDLE'||av.gate.epoch!==attempt.epoch+1)throw Error('ACK_UNKNOWN');
        // Only a committed receipt or tombstone in the same DB protocol makes
        // a late PATCH harmless. Never release on a generic HTTP response.
        const remote=await read();if(version!==generation.current)return;const local=current.current;if(!local||!draftOwner)throw Error('LOCAL_DRAFT_MISSING');
        if(remote.authorGate?.state!=='IDLE'||remote.authorGate.epoch!==av.gate.epoch)throw Error('GATE_CHANGED');
        const savedAttempt=readAppearanceAttempt(draftOwner);if(savedAttempt)clearAppearanceAttempt(draftOwner,savedAttempt.attemptId);hold.state='RECONCILED';restoreHold.current=null;if(activeSave.current===hold)activeSave.current=null;flight.current=null;
        const sameAttempt=!hold.attemptId||hold.attemptId===attempt.attemptId;
        if(committed&&sameAttempt&&remote.revision===result.privateRevision&&remote.brandRevision===result.brandRevision&&(!hold.submitted||equal(remote.draft,hold.submitted))&&(attempt.kind!=='PUBLISH'||!!remote.published&&(!hold.submitted||equal(remote.published,hold.submitted)))){saved.current=remote.draft;install({...remote,draft:hold.submitted?local.draft:remote.draft});const dirty=!!hold.submitted&&!equal(local.draft,remote.draft);blocked.current=dirty;setPending(dirty);setError(dirty?'El guardado anterior se confirmó. Conserva tus cambios y comprueba antes de guardar de nuevo.':'');setStatus(dirty?'Cambios por revisar':'Guardado confirmado');}
        else if(attempt.state==='CANCELLED'&&(!Number.isSafeInteger(hold.revision)||remote.revision===hold.revision&&remote.brandRevision===hold.brandRevision)){install({...remote,draft:hold.submitted?local.draft:remote.draft});blocked.current=!!hold.submitted;setError(hold.submitted?'El intento anterior quedó cerrado sin guardar. Tus cambios siguen aquí; comprueba de nuevo antes de guardarlos.':'');setStatus(hold.submitted?'Intento cerrado':'Borrador guardado');}
        else{blocked.current=true;setConflict(remote);setError('El intento quedó conciliado, pero hay una versión posterior. Revisa antes de guardar.');setStatus('Revisión pendiente');}
      }catch{if(version===generation.current){blocked.current=true;setError('No se pudo conciliar el intento. Conserva tus cambios y vuelve a comprobarlo.');setStatus('Guardado sin confirmar');}}
      finally{if(version===generation.current)setBusy(false);}return;
    }
    const version=generation.current; try { const remote = await read(); if(version!==generation.current)return; restoreHold.current=null; const local = current.current; if (!local) { install(remote); saved.current = remote.draft; blocked.current = false; setPending(false); setError(""); setStatus("Borrador guardado"); return; }
    if (equal(remote.draft, local.draft)) { install({ ...remote, products: local.products }); saved.current = local.draft; blocked.current = false; setPending(false); setError(""); setStatus("Borrador guardado"); }
    else if (remote.revision === local.revision && (!draftOwner||remote.brandRevision===local.brandRevision)) { blocked.current = false; setError(""); await save(); }
    else { setConflict(remote); setError("Hay una versión más reciente. Elige cómo recuperar tus cambios."); }
  } catch (e) { if(version===generation.current)setError(current.current ? "No se pudo comprobar el servidor. Tus cambios siguen en esta pestaña." : loadMessage(e)); } };
  const resolve = (keep: boolean) => { const c = current.current; if (!c || !conflict) return; if(conflict.draftNeedsRebase){if(!keep)return;install({...conflict,draft:c.draft});blocked.current=false;setConflict(null);setError("");setPending(true);void save(false,true);return;} if (keep && requiresBackup(conflict.draft, c.draft)) { setError("No se aplicaron tus cambios sobre la versión anterior. Primero se necesita una copia recuperable del borrador del servidor."); setStatus("Conversión detenida"); return; } saved.current = conflict.draft; install({ ...conflict, draft: keep ? c.draft : conflict.draft }); blocked.current = false; setConflict(null); setError(""); setPending(keep); setStatus(keep ? "Cambios pendientes" : "Borrador guardado"); };
  const publish = async () => { if (publishing.current || blocked.current) return; publishing.current = true; try { await save(false); if (!blocked.current) await save(true); } finally { publishing.current = false; } };
  return { record, change, error, status, busy, pending, conflict, recover, resolve, publish, canUndo: historyState.undo, canRedo: historyState.redo, undo: () => step(true), redo: () => step(false), transport, endpoint };
}
