'use client';
import {useEffect,useRef,useState} from 'react';
import {usePosContext} from '../../components/pos-shell';
import {projectNoticeObservations,type NoticeObservations} from '@/lib/pos/order-email-reconcile';
import {createClient} from '@/lib/supabase/client';

const messages={REVIEW_REQUIRED:'Resultado incierto: requiere conciliación. No envíes otra copia automáticamente.',
 ACCEPTED:'Aceptado por el proveedor; la entrega aún no está confirmada.',DELIVERED:'Entrega informada por el proveedor.',
 BOUNCED:'El proveedor informó un rebote.',FAILED:'El proveedor informó un fallo.',SUPPRESSED:'Aviso suprimido.'} as const;
const kinds={PAYMENT_CONFIRMED:'Pago confirmado',PICKUP_READY:'Listo para recoger',ORDER_CANCELLED:'Cancelación',REFUND_CONFIRMED:'Reembolso confirmado'} as const;
type State={status:'loading'|'error'|'ready';owner:string;result?:NoticeObservations};
export function NoticeStatus({orderId}:{orderId:string}){
 const {brand,user,currentOperator,operatorSessionId,operatorDeviceId}=usePosContext();
 const [attempt,setAttempt]=useState(0),[state,setState]=useState<State>({status:'loading',owner:''});
 const host=user?.id??null,staff=currentOperator?.id??null,location=currentOperator?.locationId??null;
 const owner=JSON.stringify([brand.slug,host,staff,location,operatorSessionId,operatorDeviceId,orderId,attempt]);
 const current=useRef(owner);current.current=owner;
 const authGeneration=useRef(0);
 const activeRequest=useRef<AbortController|null>(null);
 useEffect(()=>{
  if(brand.slug!=='magenta-preview')return;
  // No access token is read, retained or emitted. Any Auth event invalidates
  // prior observations, including reauthentication with the same POS IDs.
  const client=createClient();
  const {data:{subscription}}=client.auth.onAuthStateChange(()=>{
   authGeneration.current++;
   activeRequest.current?.abort();
   setState({status:'loading',owner:''});
   setAttempt(value=>value+1);
  });
  return()=>{authGeneration.current++;activeRequest.current?.abort();subscription.unsubscribe();};
 },[brand.slug]);
 useEffect(()=>{
  const controller=new AbortController();let live=true;
  activeRequest.current=controller;
  const authAtStart=authGeneration.current;
  setState({status:'loading',owner});
  void (async()=>{
   try{
    if(brand.slug!=='magenta-preview'||!host||!staff||!location||!operatorSessionId||!operatorDeviceId||!crypto.subtle)throw Error('SCOPE');
    const verified=await createClient().auth.getClaims();
    const authSession=verified.data?.claims?.session_id;
    if(verified.error||typeof authSession!=='string'||!/^[0-9a-f-]{36}$/i.test(authSession))throw Error('AUTH');
    if(!live||current.current!==owner||authGeneration.current!==authAtStart)return;
    // Scope hash is only a stale-context detector. The server obtains its own
    // Auth session and the DB independently validates the actor and device.
    const input=JSON.stringify(['notice-status-v2',host,authSession,operatorSessionId,operatorDeviceId,staff,location]);
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input));
    if(!live||current.current!==owner||authGeneration.current!==authAtStart)return;
    const fingerprint=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
    const url='/api/pos/online-store/notice-status?brandSlug=magenta-preview&order='+encodeURIComponent(orderId);
    const response=await fetch(url,{cache:'no-store',signal:controller.signal,headers:{'x-cometa-notice-scope':fingerprint}});
    if(!response.ok)throw Error('LOOKUP');
    const result=projectNoticeObservations(await response.json());
    if(live&&current.current===owner&&authGeneration.current===authAtStart)setState({status:'ready',owner,result});
   }catch{if(live&&current.current===owner&&authGeneration.current===authAtStart)setState({status:'error',owner});}
  })();
  return()=>{live=false;controller.abort();if(activeRequest.current===controller)activeRequest.current=null;};
 },[owner,brand.slug,host,staff,location,operatorSessionId,operatorDeviceId,orderId]);
 if(brand.slug!=='magenta-preview')return <p className="mt-4 text-xs text-[var(--pos-text-muted)]">El estado de los avisos al cliente no está disponible en este registro.</p>;
 const visible:State=state.owner===owner?state:{status:'loading',owner};
 return <section className="mt-5 border-t border-[var(--pos-line-subtle)] pt-4" aria-label="Avisos al cliente">
  <h4 className="text-sm font-semibold">Avisos al cliente</h4>
  {visible.status==='loading'&&<p role="status" className="mt-2 text-sm">Consultando avisos…</p>}
  {visible.status==='error'&&<p role="alert" className="mt-2 text-sm">No se pudo verificar el estado. Confirma la sesión y sucursal. <button type="button" className="underline" onClick={()=>setAttempt(value=>value+1)}>Reintentar consulta</button></p>}
  {visible.status==='ready'&&visible.result&&<><p className="mt-2 text-xs text-[var(--pos-text-muted)]">Consulta puntual: puede haber operaciones aún en curso. Revisar no envía correos.</p>
   {visible.result.notices.length===0?<p className="mt-2 text-sm">No se observaron avisos registrados en esta consulta.</p>:<ul className="mt-2 space-y-3">{visible.result.notices.map(notice=><li key={notice.id} className="text-sm"><p className="font-medium">{kinds[notice.kind]}</p><p>{messages[notice.state]}</p><time dateTime={notice.updatedAt} className="text-xs text-[var(--pos-text-muted)]">{new Date(notice.updatedAt).toLocaleString('es-MX')}</time></li>)}</ul>}
   {visible.result.truncated&&<p className="mt-2 text-sm">Hay más avisos; solicita una revisión del historial.</p>}</>}
 </section>;
}
