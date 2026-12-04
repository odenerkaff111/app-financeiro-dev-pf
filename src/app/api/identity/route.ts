import 'server-only';
import {createClient} from '@supabase/supabase-js';
import {createSupabaseAdmin} from '@/lib/supabase-admin';
import {cpfDigits,validCpf} from '@/lib/security/cpf';
export const runtime='nodejs';
export const dynamic='force-dynamic';
const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store','Pragma':'no-cache'}});
function sameOrigin(req:Request){const origin=req.headers.get('origin');if(!origin)return false;try{const source=new URL(origin),target=new URL(req.url);return source.origin===target.origin||(source.protocol==='https:'&&source.host===req.headers.get('host'));}catch{return false;}}
function authClient(){const url=process.env.NEXT_PUBLIC_SUPABASE_URL?.trim(),key=(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY??process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)?.trim();if(!url||!key)throw Error('Configuração indisponível');return createClient(url,key,{auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}});}
export async function POST(req:Request){
 if(!sameOrigin(req)||!req.headers.get('content-type')?.startsWith('application/json'))return json({error:'Origem inválida.'},403);
 const data=await req.json().catch(()=>null);if(!data||!['register','status','login','recover'].includes(data.action))return json({error:'Operação inválida.'},400);
 try{
  const admin=createSupabaseAdmin();
  if(data.action==='status'||data.action==='register'){
   const token=req.headers.get('authorization');if(!token?.startsWith('Bearer ')||token.length>9000)return json({error:'Entre novamente.'},401);
   const result=await admin.auth.getUser(token.slice(7));if(result.error||!result.data.user)return json({error:'Entre novamente.'},401);
   const user=result.data.user;let mask:string|null=null;
   if(data.action==='register'){
    if(typeof data.cpf!=='string'||data.cpf.length>32||!validCpf(data.cpf))return json({error:'CPF inválido.'},400);
    const r=await admin.rpc('kyra_cpf_register',{p_user:user.id,p_cpf:cpfDigits(data.cpf)});if(r.error)return json({error:'Não foi possível cadastrar este CPF. Confira se ele já está vinculado a uma conta.'},409);mask=r.data;
   }else{const r=await admin.rpc('kyra_cpf_status',{p_user:user.id});if(r.error)return json({error:'Cadastro de CPF indisponível.'},503);mask=r.data;}
   const name=String(user.user_metadata?.name??user.user_metadata?.full_name??'').trim().split(/\s+/)[0].slice(0,40);
   return json({mask,name});
  }
  // CPF is an account identifier, not proof of identity. The account password is
  // required on a new device; the six digit PIN is only for an enrolled device.
  const invalid=()=>json({error:'CPF ou senha incorretos, ou acesso temporariamente indisponível.'},401);
  if(typeof data.cpf!=='string'||data.cpf.length>32||!validCpf(data.cpf))return data.action==='recover'?json({ok:true}):invalid();
  const found=await admin.rpc('kyra_cpf_lookup',{p_cpf:cpfDigits(data.cpf)});
  if(data.action==='recover'){
   if(!found.error&&typeof found.data==='string'){
    const redirect=new URL('/auth/definir-senha',req.headers.get('origin')!);
    await authClient().auth.resetPasswordForEmail(found.data,{redirectTo:redirect.toString()});
   }
   return json({ok:true});
  }
  if(typeof data.password!=='string'||data.password.length<1||data.password.length>1024||found.error||typeof found.data!=='string')return invalid();
  const result=await authClient().auth.signInWithPassword({email:found.data,password:data.password});
  if(result.error||!result.data.session)return invalid();
  return json({access_token:result.data.session.access_token,refresh_token:result.data.session.refresh_token});
 }catch{return data?.action==='login'?json({error:'CPF ou senha incorretos, ou acesso temporariamente indisponível.'},401):data?.action==='recover'?json({ok:true}):json({error:'Serviço de identidade indisponível.'},503);}
}
