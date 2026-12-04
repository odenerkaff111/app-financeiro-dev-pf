// Browser storage contains only a server-key-encrypted session and a masked identifier.
// The PIN is never stored and cannot be tested offline against the ciphertext.
const record='kyra:device:session:v1',emailKey='kyra:device:email',identityKey='kyra:device:identity:v2';
const memory=new Map<string,string>();let key:CryptoKey|null=null,generation=0;let queue:Promise<unknown>=Promise.resolve();
export const tabKey='kyra-auth-'+(typeof window==='undefined'?'server':crypto.randomUUID());
const sessionKey=(name:string)=>name===tabKey;
const bytes=(encoded:string)=>Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
const base64=(array:ArrayBuffer|Uint8Array)=>btoa(Array.from(new Uint8Array(array as ArrayBuffer),b=>String.fromCharCode(b)).join(''));
export const hasVault=()=>typeof window!=='undefined'&&localStorage.getItem(record)!==null;
export const rememberedEmail=()=>typeof window==='undefined'?'':localStorage.getItem(emailKey)||'';
export const isVaultOpen=()=>key!==null;
export function rememberedIdentity():{mask:string;name:string}{try{const v=JSON.parse(localStorage.getItem(identityKey)||'{}');return {mask:typeof v.mask==='string'?v.mask:'',name:typeof v.name==='string'?v.name:''};}catch{return {mask:'',name:''};}}
export function saveIdentity(mask:string,name:string){localStorage.setItem(identityKey,JSON.stringify({mask:/^\*\*\*\.\*\*\*\.\*\*\*-\d{2}$/.test(mask)?mask:'',name:name.slice(0,40)}));localStorage.removeItem(emailKey);}
export function clearMemory(){key=null;generation++;memory.clear();}
export function discardVault(){clearMemory();localStorage.removeItem(record);localStorage.removeItem(identityKey);localStorage.removeItem(emailKey);}
export function removeLegacySession(url:string){const old='sb-'+new URL(url).hostname.split('.')[0]+'-auth-token';localStorage.removeItem(old);localStorage.removeItem(old+'-user');}
export async function deviceAction(action:'enroll'|'open'|'forget'|'detach',pin?:string,token?:string){
 const response=await fetch('/api/device-pin',{method:'POST',cache:'no-store',credentials:'same-origin',headers:{'Content-Type':'application/json',...(token&&{Authorization:'Bearer '+token})},body:JSON.stringify({action,pin})});
 const data=await response.json().catch(()=>null);
 const requestId=response.headers.get('X-Kyra-Request-Id');
 if(!response.ok||!data){const code=typeof data?.code==='string'&&/^[A-Z_]{3,50}$/.test(data.code)?data.code:'DEVICE_RESPONSE_ERROR';const ref=requestId&&/^[a-f0-9-]{36}$/.test(requestId)?requestId:null;console.warn('[kyra-device]',{action,code,status:response.status,request_id:ref});throw Error((typeof data?.error==='string'?data.error:'Desbloqueio indisponível.')+(ref?' (Ref. '+ref.slice(0,8)+')':''));}
 if(action==='open'||action==='enroll'){
  if(typeof data.key!=='string'||!/^[a-f0-9]{64}$/.test(data.key))throw Error('Chave de dispositivo inválida.');
  const raw=Uint8Array.from(data.key.match(/../g)!,(x:string)=>parseInt(x,16));
  try{key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);generation++;}catch{console.warn('[kyra-device]',{action,code:'KEY_IMPORT_FAILED'});throw Error('Não foi possível preparar a sessão segura neste navegador.');}finally{raw.fill(0);}
 }
}
export const vaultStorage={
 async getItem(name:string){if(!sessionKey(name)||!key)return memory.get(name)??null;await queue.catch(()=>{});if(!key)return null;const sealed=localStorage.getItem(record);if(!sealed)return memory.get(name)??null;const data=JSON.parse(sealed);const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(data.iv)},key,bytes(data.cipher));return new TextDecoder().decode(clear);},
 async setItem(name:string,value:string){
  if(!sessionKey(name)||!key){memory.set(name,value);return;}
  const sequence=generation,wrapping=key;const task=queue.catch(()=>{}).then(async()=>{if(sequence!==generation)return;const iv=crypto.getRandomValues(new Uint8Array(12));const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv},wrapping,new TextEncoder().encode(value));if(sequence!==generation)return;localStorage.setItem(record,JSON.stringify({iv:base64(iv),cipher:base64(cipher)}));memory.delete(name);});queue=task;await task;
 },
 async removeItem(name:string){memory.delete(name);if(sessionKey(name)&&key){clearMemory();/* Keep encrypted device record until explicit switch/recovery. */}}
};
export async function sealSession(_email:string,session:string){if(!isVaultOpen())throw Error('Dispositivo bloqueado.');await vaultStorage.setItem(tabKey,session);if(!hasVault()||!isVaultOpen()||await vaultStorage.getItem(tabKey)!==session)throw Error('Não foi possível preservar o dispositivo.');localStorage.removeItem(emailKey);}
