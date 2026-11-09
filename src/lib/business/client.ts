'use client';
import {getSessionOnce} from '@/lib/supabase';
const pending=new Map<string,string>();
async function headers(){const{data:{session}}=await getSessionOnce();if(!session)throw new Error('Entre novamente para continuar.');return{Authorization:`Bearer ${session.access_token}`};}
export async function businessGet(household:string){const r=await fetch(`/api/business?household=${encodeURIComponent(household)}`,{headers:await headers(),cache:'no-store'});const value=await r.json();if(!r.ok)throw new Error(value.error??'Não foi possível carregar a empresa.');return value;}
export async function businessCommand(household:string,action:string,payload:Record<string,unknown>){
 const raw=JSON.stringify({household,action,payload}),hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw));
 const key='pj:pending:'+Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
 let requestId=pending.get(key);try{requestId=requestId??sessionStorage.getItem(key)??undefined;}catch{}
 requestId=requestId??crypto.randomUUID();pending.set(key,requestId);try{sessionStorage.setItem(key,requestId);}catch{}
 const r=await fetch(`/api/business?household=${encodeURIComponent(household)}`,{method:'POST',headers:{...await headers(),'Content-Type':'application/json'},body:JSON.stringify({action,payload,requestId})});
 const value=await r.json();if(r.ok||r.status===400||r.status===403){pending.delete(key);try{sessionStorage.removeItem(key);}catch{}}
 if(!r.ok)throw new Error(value.error??'Não foi possível salvar.');window.dispatchEvent(new Event('pf:financial-data-changed'));return value.result;
}
export async function uploadFiscal(household:string,invoice:string,file:File){const form=new FormData();form.set('invoiceId',invoice);form.set('file',file);const r=await fetch(`/api/business/files?household=${encodeURIComponent(household)}`,{method:'POST',headers:await headers(),body:form});const value=await r.json();if(!r.ok)throw new Error(value.error??'Não foi possível guardar o arquivo.');return value.file;}
export async function businessDownload(household:string,path:string,fallback:string){const r=await fetch(`${path}${path.includes('?')?'&':'?'}household=${encodeURIComponent(household)}`,{headers:await headers(),cache:'no-store'});if(!r.ok){const v=await r.json();throw new Error(v.error??'Não foi possível baixar.');}const blob=await r.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=fallback;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
