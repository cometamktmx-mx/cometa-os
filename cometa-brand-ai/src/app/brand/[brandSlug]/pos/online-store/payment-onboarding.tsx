"use client";
import {useCallback,useEffect,useRef,useState} from 'react';
import {countryCodes,countryName} from '../../../../../../packages/own-storefront/settings-presentation';

export type PaymentState={mode:'test'|'live';connected:boolean;active:boolean;chargesEnabled:boolean|null;payoutsEnabled:boolean|null;detailsSubmitted:boolean|null;configurationReady:boolean;onboardingSupported:boolean;activationSupported:boolean;onboardingIsolated?:boolean;onboardingReconciliationRequired?:boolean;testBindingActive?:boolean;testRestorePending?:boolean};
export function PaymentOnboarding({brandSlug,brandName,dirty,onStatus}:{brandSlug:string;brandName?:string;dirty:boolean;onStatus?:(state:PaymentState)=>void}){
 const [state,setState]=useState<PaymentState|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[country,setCountry]=useState(''),[notice,setNotice]=useState('');
 const returning=useRef(false),locked=useRef(false);
 const endpoint='/api/pos/online-store/payments?brandSlug='+encodeURIComponent(brandSlug);
 const request=useCallback(async(body?:object)=>{
  const response=await fetch(endpoint,{method:body?'POST':'GET',cache:'no-store',headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined});
  const data=await response.json();if(!response.ok)throw Error(typeof data.error==='string'?data.error:data.error?.message??'No se pudo consultar Stripe. Vuelve a intentarlo.');return data;
 },[endpoint]);
 const refresh=useCallback(async(sync=false)=>{const current:PaymentState=await request();const shouldSync=current.connected&&current.onboardingSupported&&(sync||!current.onboardingIsolated);if(shouldSync)await request({action:'sync'});const latest:PaymentState=shouldSync?await request():current;setState(latest);onStatus?.(latest);return latest;},[request,onStatus]);
 const onboard=useCallback(async()=>{
  const link=await request({action:'onboard'});const url=new URL(link.url);
  if(url.protocol!=='https:'||url.hostname!=='connect.stripe.com'||url.username||url.password)throw Error('Stripe no devolvió un enlace válido. Vuelve a intentarlo.');
  window.location.assign(url.href);
 },[request]);
 const act=async(action:'connect'|'onboard'|'refresh'|'activate'|'restore')=>{
  if(locked.current)return;
  if(action!=='refresh'&&dirty&&!((action==='activate'||action==='restore')&&state?.testBindingActive!==undefined)){setError('Guarda los cambios de configuración antes de salir hacia Stripe.');return;}
  if(action==='connect'&&!/^[A-Z]{2}$/.test(country)){setError('Indica el país legal de la cuenta con dos letras, por ejemplo MX.');return;}
  locked.current=true;setBusy(true);setError('');setNotice('');
  try{if(action==='activate'){await request({action:'activate'});const latest=await refresh();setNotice(latest.testBindingActive!==undefined?'Cuenta TEST activada. El bloqueo administrativo sigue activo; verifica el bloqueo de la tienda por separado.':'Cuenta habilitada como destino de nuevas compras. Revisa el método tarjeta en la configuración y guarda.');}
   else if(action==='restore'){await request({action:'restore'});await refresh();setNotice('Cuenta TEST restaurada. El bloqueo administrativo sigue activo; verifica el bloqueo de la tienda por separado.');}
   else if(action==='refresh'){const latest=await refresh(true);setNotice(latest.connected&&!latest.onboardingSupported?'Estado consultado. Falta configuración técnica para sincronizar la cuenta.':'Estado actualizado. Las capacidades se consultan directamente en Stripe cuando la configuración está completa.');}
   else{if(action==='connect')await request({action:'create',country});await refresh();await onboard();}
  }catch(e){setError(e instanceof Error?e.message:'No se pudo completar la solicitud.');}finally{locked.current=false;setBusy(false);}
 };
 useEffect(()=>{
  let disposed=false;
  const marker=new URL(window.location.href).searchParams.get('connect');
  if(returning.current)return;returning.current=true;locked.current=true;
  void (async()=>{setBusy(true);setError('');try{
   const latest=await refresh();if(disposed)return;
   // A held brand needs an explicit click; other brands retain their existing flow.
   if(marker==='refresh'||marker==='return'){const url=new URL(window.location.href);url.searchParams.delete('connect');window.history.replaceState(null,'',url.pathname+url.search+url.hash);}
   if(marker==='refresh'&&latest.onboardingSupported&&!latest.onboardingIsolated){setNotice('El enlace venció. Generando un nuevo acceso a Stripe…');await onboard();}
   else if(marker==='refresh')setNotice('El enlace venció. Pulsa Completar configuración para generar uno nuevo.');
   else if(marker==='return')setNotice(latest.onboardingIsolated?'Regresaste de Stripe. Pulsa Consultar estado para sincronizar las capacidades. Volver no activa cobros.':'Estado actualizado. Volver de Stripe no activa cobros ni confirma un pago.');
  }catch(e){if(!disposed)setError(e instanceof Error?e.message:'No se pudo consultar Stripe.');}finally{if(!disposed){setBusy(false);locked.current=false;}}})();
  return()=>{disposed=true;returning.current=false;};
 },[refresh,onboard]);
 const button='rounded-lg border border-[var(--pos-line-subtle)] px-4 py-2 text-sm disabled:opacity-50';
 return <div className="space-y-3 rounded-xl border border-[var(--pos-line-subtle)] p-4" aria-busy={busy}>
  <h3 className="font-semibold">Cuenta receptora de la marca</h3>
  {brandName&&<p className="text-sm">Estás configurando los pagos de {brandName} desde COMETA POS. Stripe muestra por separado la identidad de la plataforma y los datos de tu negocio.</p>}
  {state&&<><p>Entorno: {state.mode==='test'?'Stripe test · sin cargos ni depósitos reales':'Stripe live'}.</p><p>{!state.connected?'Sin conectar':state.detailsSubmitted===null?'Estado de Stripe no disponible':!state.detailsSubmitted?'Configuración pendiente':state.chargesEnabled&&state.payoutsEnabled?'Configuración completada':'Configuración pendiente de habilitación en Stripe'}.</p>
   <p>Cobros habilitados: {state.chargesEnabled===null?'No verificado':state.chargesEnabled?'Sí':'No'}. Depósitos habilitados: {state.payoutsEnabled===null?'No verificado':state.payoutsEnabled?'Sí':'No'}.</p>
   <p className="text-sm">{state.testBindingActive!==undefined?(state.testBindingActive?'Cuenta TEST activada; bloqueo administrativo activo. Verifica por separado el bloqueo de la tienda.':'Cuenta TEST aún no activada; bloqueo administrativo activo. Verifica por separado el bloqueo de la tienda.'):(state.active?'Esta cuenta está activada como destino de nuevas compras.':'Esta cuenta todavía no está activada como destino de nuevas compras. Completar el onboarding no cambia el destino automáticamente.')}</p>
   {state.testRestorePending&&<p role="status" className="text-sm">La cuenta TEST tiene una restauración pendiente de la prueba.</p>}
   {!state.onboardingSupported&&<p role="status" className="text-sm">{state.onboardingReconciliationRequired?'Hay una solicitud anterior sin vincular. Contacta al administrador técnico para conciliar la cuenta antes de intentar crear otra.':state.configurationReady&&state.activationSupported===false?'La conexión y activación están deshabilitadas en esta vista previa.':'La conexión no está disponible para esta marca o entorno. Contacta al administrador técnico antes de conectar una cuenta.'}</p>}
   {state.onboardingSupported&&!state.configurationReady&&<p role="status" className="text-sm">Puedes completar la conexión con Stripe. Los cobros de la tienda siguen bloqueados hasta completar y autorizar su configuración.</p>}
   {!state.connected&&state.onboardingSupported&&<label className="grid gap-1 text-sm">País legal de la cuenta<select className="rounded-lg border border-[var(--pos-line-subtle)] bg-[var(--pos-panel-raised)] p-2" value={country} disabled={busy} onChange={e=>setCountry(e.target.value)}><option value="">Selecciona el país</option>{countryCodes.map(code=><option key={code} value={code}>{countryName(code)}</option>)}</select><span>Confirma el país antes de conectar; no puede cambiarse al reintentar. Stripe determina la disponibilidad según tu país.</span></label>}
  </>}
  {dirty&&<p className="text-sm">Los cambios sin guardar se conservan. Para abrir Stripe debes guardarlos.</p>}
  <div className="flex flex-wrap gap-3">{state&&<button type="button" className={button} disabled={busy||dirty||!state.onboardingSupported} onClick={()=>void act(state.connected?'onboard':'connect')}>{state.connected?'Completar configuración':'Conectar cuenta'}</button>}<button type="button" className={button} disabled={busy} onClick={()=>void act('refresh')}>Consultar estado</button>{state?.connected&&!state.active&&!state.testBindingActive&&<button type="button" className={button} disabled={busy||(dirty&&state.testBindingActive===undefined)||state.activationSupported!==true||!state.chargesEnabled||!state.payoutsEnabled||!state.detailsSubmitted} onClick={()=>void act('activate')}>{state.testBindingActive!==undefined?'Activar cuenta TEST':'Habilitar cuenta para la tienda'}</button>}{state?.testRestorePending&&<button type="button" className={button} disabled={busy} onClick={()=>void act('restore')}>Restaurar cuenta TEST</button>}</div>
  {busy&&<p role="status">Consultando Stripe…</p>}{notice&&<p role="status">{notice}</p>}{error&&<p role="alert" className="text-red-500">{error}</p>}
  <p className="text-sm text-[var(--pos-text-muted)]">Los datos de la cuenta se completan en Stripe. Si el enlace vence, pulsa Completar configuración para generar uno nuevo.</p>
 </div>;
}
