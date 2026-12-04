import {randomBytes,randomUUID} from 'node:crypto';
import {NextRequest,NextResponse} from 'next/server';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const production=process.env.NODE_ENV==='production';
const cookie=production?'__Host-kyra-device':'kyra-device-dev';
const options={httpOnly:true,secure:production,sameSite:'strict' as const,path:'/',maxAge:90*86400};
const handleValid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const rpcCode=(value:unknown)=>typeof value==='string'&&/^(?:[0-9A-Z]{5}|PGRST[0-9]{3})$/.test(value)?value:'UNKNOWN';
export async function POST(req:NextRequest){
 const requestId=randomUUID(),started=Date.now();
 let action='invalid';
 const log=(stage:string,status:number,extra:Record<string,string|number|boolean>={})=>{
  const entry={event:'kyra_device_pin',request_id:requestId,action,stage,status,elapsed_ms:Date.now()-started,...extra};
  if(status>=500)console.error(JSON.stringify(entry));else if(status>=400)console.warn(JSON.stringify(entry));else console.info(JSON.stringify(entry));
 };
 const answer=(value:object,status=200)=>NextResponse.json(value,{status,headers:{'Cache-Control':'no-store','Pragma':'no-cache','X-Kyra-Request-Id':requestId}});
 const fail=(code:string,message:string,status:number,extra:Record<string,string|number|boolean>={})=>{log(code,status,extra);return answer({error:message,code,request_id:requestId},status);};
 const origin=req.headers.get('origin');
 const sameOrigin=origin===req.nextUrl.origin||!!origin&&URL.canParse(origin)&&new URL(origin).protocol==='https:'&&new URL(origin).host===req.headers.get('host');
 if(!sameOrigin||!req.headers.get('content-type')?.startsWith('application/json'))return fail('ORIGIN_REJECTED','Origem inválida.',403);
 const input=await req.json().catch(()=>null),previous=req.cookies.get(cookie)?.value??null;
 if(!input||!['enroll','open','forget','detach'].includes(input.action))return fail('INVALID_ACTION','Operação inválida.',400);
 action=input.action;
 if(action==='detach'){const response=answer({ok:true});response.cookies.set(cookie,'',{...options,maxAge:0});log('DETACHED',200);return response;}
 const enroll=action==='enroll',forget=action==='forget',open=action==='open';
 if(!forget&&(typeof input.pin!=='string'||!/^\d{6}$/.test(input.pin)))return fail('INVALID_PIN_FORMAT','Use seis dígitos.',400);
 const auth=req.headers.get('authorization');
 if((enroll||forget)&&(!auth?.startsWith('Bearer ')||auth.length>9000))return fail('ACCOUNT_AUTH_REQUIRED','Entre novamente.',401);
 const handle=enroll?randomBytes(32).toString('hex'):previous;
 if(!handleValid(handle))return fail('DEVICE_COOKIE_MISSING','Dispositivo não reconhecido. Entre novamente para cadastrá-lo.',401);
 const url=process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()?.replace(/\/+$/,'');
 const publicKey=(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY??process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)?.trim();
 // Anonymous SQL role deliberately has no USAGE on public in Kyra. Only the
 // fixed unlock RPC uses the server secret; enroll/forget retain user JWT/RLS.
 const secretKey=(process.env.SUPABASE_SECRET_KEY??process.env.SUPABASE_SERVICE_ROLE_KEY)?.trim();
 const key=open?secretKey:publicKey;
 if(!url||!key)return fail('SERVER_CONFIG_MISSING','Desbloqueio indisponível. Configuração do servidor incompleta.',503,{credential_mode:open?'server':'user'});
 const headers:Record<string,string>={apikey:key,'Content-Type':'application/json'};
 if(open){if(key.startsWith('eyJ'))headers.Authorization='Bearer '+key;}
 else if(auth)headers.Authorization=auth;
 let result:Response;
 try{result=await fetch(url+'/rest/v1/rpc/kyra_device_'+action,{method:'POST',cache:'no-store',headers,signal:AbortSignal.timeout(15000),body:JSON.stringify({p_handle:handle,...(!forget&&{p_pin:input.pin}),...(enroll&&{p_previous:handleValid(previous)?previous:null})})});}
 catch{return fail('RPC_NETWORK_ERROR','Não foi possível conectar ao serviço de desbloqueio. Tente novamente.',503,{credential_mode:open?'server':'user'});}
 if(!result.ok){
  const details=await result.json().catch(()=>null);
  const extra={upstream_status:result.status,upstream_code:rpcCode(details?.code),credential_mode:open?'server':'user'};
  if(!open&&result.status===401)return fail('ACCOUNT_SESSION_REJECTED','Sessão da conta inválida. Entre novamente.',401,extra);
  return fail('RPC_REJECTED','Serviço de desbloqueio indisponível. Informe o código de diagnóstico ao suporte.',503,extra);
 }
 if(forget){const response=answer({ok:true});response.cookies.set(cookie,'',{...options,maxAge:0});log('FORGOTTEN',200);return response;}
 const wrappingKey:unknown=await result.json().catch(()=>undefined);
 if(wrappingKey===null)return fail('PIN_OR_DEVICE_REJECTED','PIN incorreto, dispositivo expirado ou bloqueado. Após cinco erros, use a recuperação.',401);
 if(!handleValid(wrappingKey))return fail('RPC_INVALID_RESPONSE','Resposta inválida do serviço de desbloqueio.',503);
 const response=answer({key:wrappingKey});response.cookies.set(cookie,handle,options);log(open?'UNLOCKED':'ENROLLED',200);return response;
}
