import 'server-only';
import {createHmac} from 'node:crypto';
import {isIP} from 'node:net';

type Rpc=(name:string,args:Record<string,unknown>)=>PromiseLike<{data:unknown;error:unknown}>;
type Environment=Record<string,string|undefined>;

/** Only Vercel's project-owned header is used; never a body or arbitrary
 * forwarded header. Verify the actual ingress/proxy topology before enabling. */
export function trustedPreviewAddress(request:Request,env:Environment):string|null{
 if(env.VERCEL_ENV!=='preview'||env.VERCEL_PROJECT_ID!=='prj_AQCDL5mf9IFd1zOflLSxaFyNY5Ge'||
  env.VERCEL_GIT_COMMIT_REF!=='fix/magenta-apertura-acotada-20261215')return null;
 const raw=request.headers.get('x-vercel-forwarded-for');
 if(!raw||raw.length>45||raw.trim()!==raw||raw.includes(','))return null;
 const type=isIP(raw);
 if(type===4)return `v4:${raw}`;
 if(type!==6)return null;
 try{
  // URL parsing canonicalizes IPv6, including dotted IPv4-mapped input.
  const canonical=new URL(`http://[${raw}]/`).hostname.slice(1,-1);
  const halves=canonical.split('::');if(halves.length>2)return null;
  const left=halves[0]?halves[0].split(':'):[],right=halves.length===2&&halves[1]?halves[1].split(':'):[];
  const zeros=8-left.length-right.length;if((halves.length===1&&zeros!==0)||(halves.length===2&&zeros<1))return null;
  const groups=[...left,...Array(zeros).fill('0'),...right].map(v=>parseInt(v,16));
  if(groups.length!==8||groups.some(v=>!Number.isInteger(v)||v<0||v>65535))return null;
  if(groups.slice(0,5).every(v=>v===0)&&groups[5]===65535)
   return `v4:${groups[6]>>8}.${groups[6]&255}.${groups[7]>>8}.${groups[7]&255}`;
  // A /64 bounds variation of addresses in one IPv6 network.
  return `v6:${groups.slice(0,4).map(v=>v.toString(16).padStart(4,'0')).join(':')}`;
 }catch{return null;}
}

/** Database slots provide shared counters across server instances. A deadline
 * stops waiting but does not cancel a late increment, which is conservative. */
export async function checkBuyerRate(request:Request,env:Environment,secret:Buffer,rpc:Rpc):Promise<'ALLOW'|'LIMIT'|'UNAVAILABLE'>{
 const address=trustedPreviewAddress(request,env);
 if(!address||!Buffer.isBuffer(secret)||secret.length!==32)return 'UNAVAILABLE';
 const key=createHmac('sha256',secret).update('magenta-buyer-rate-v1\0').update(address).digest('hex');
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{
  const result=await Promise.race([Promise.resolve(rpc('store_magenta_buyer_rate_v1',{p_key:key})).then(value=>({ok:true as const,value})).catch(()=>({ok:false as const})),
   new Promise<{ok:false}>(resolve=>{timer=setTimeout(()=>resolve({ok:false}),2000);})]);
  if(!result.ok||result.value.error||typeof result.value.data!=='boolean')return 'UNAVAILABLE';
  return result.value.data?'ALLOW':'LIMIT';
 }finally{if(timer)clearTimeout(timer);}
}
