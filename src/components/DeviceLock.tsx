'use client';
import {useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import Image from 'next/image';
import {usePathname,useRouter} from 'next/navigation';
import {supabase} from '@/lib/supabase';
import {validCpf} from '@/lib/security/cpf';
import {clearMemory,deviceAction,discardVault,hasVault,isVaultOpen,rememberedIdentity,saveIdentity,sealSession,tabKey,vaultStorage} from '@/lib/security/device-vault';
type Mode='checking'|'login'|'enroll'|'locked'|'open';
const pinValid=(s:string)=>/^\d{6}$/.test(s);
export function DeviceLock({children}:{children:ReactNode}){
 const path=usePathname(),router=useRouter();const [mode,setMode]=useState<Mode>('checking'),[pin,setPin]=useState(''),[confirm,setConfirm]=useState(''),[cpf,setCpf]=useState(''),[identity,setIdentity]=useState({mask:'',name:''}),[error,setError]=useState(''),[busy,setBusy]=useState(false),[identityReady,setIdentityReady]=useState(false);
 const busyRef=useRef(false),lockedRef=useRef(false),attempt=useRef(0);
 useEffect(()=>{const login=()=>router.replace('/');window.addEventListener('kyra:authenticated',login);return()=>window.removeEventListener('kyra:authenticated',login);},[router]);
 useEffect(()=>{let mounted=true;async function inspect(){
  if(path.startsWith('/auth/definir-senha')){if(mounted)setMode('login');return;}
  if(hasVault()&&!isVaultOpen()){if(mounted){setIdentity(rememberedIdentity());setMode('locked');}return;}
  const {data}=await supabase.auth.getSession();if(!mounted)return;
  if(data.session){if(isVaultOpen()&&hasVault()){setMode('open');return;}setMode('enroll');setIdentityReady(false);try{const res=await fetch('/api/identity',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+data.session.access_token},body:JSON.stringify({action:'status'})});const v=await res.json();if(mounted){if(res.ok)setIdentity({mask:v.mask||'',name:v.name||''});else setError(v.error||'Não foi possível consultar o CPF.');}}catch{if(mounted)setError('Não foi possível consultar o CPF.');}finally{if(mounted)setIdentityReady(true);}}
  else if(path.startsWith('/auth'))setMode('login');else window.location.replace('/auth');
 }void inspect().catch(()=>{if(mounted){setError('Não foi possível ler o dispositivo. Use a recuperação.');setMode(hasVault()?'locked':'login');}});return()=>{mounted=false;};},[path]);
 useEffect(()=>{if(mode!=='open')return;let timer=0;
  const lock=(reload=false)=>{if(lockedRef.current)return;lockedRef.current=true;attempt.current++;document.documentElement.dataset.kyraLocked='true';clearMemory();setMode('locked');void supabase.auth.stopAutoRefresh();if(reload&&!document.hidden)window.location.reload();};
  const touch=()=>{window.clearTimeout(timer);timer=window.setTimeout(()=>lock(true),5*60000);};
  const visibility=()=>{if(document.hidden)lock();else if(lockedRef.current)window.location.reload();};
  const hide=()=>lock();const wake=(e:PageTransitionEvent)=>{if(e.persisted)lock(true);};const storage=(e:StorageEvent)=>{if(e.key==='kyra:device:session:v1'&&e.oldValue!==null)lock(true);};
  touch();document.addEventListener('visibilitychange',visibility);window.addEventListener('pagehide',hide);window.addEventListener('pageshow',wake);window.addEventListener('storage',storage);for(const e of ['pointerdown','keydown','scroll'])window.addEventListener(e,touch,{capture:true,passive:true});
  return()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',visibility);window.removeEventListener('pagehide',hide);window.removeEventListener('pageshow',wake);window.removeEventListener('storage',storage);for(const e of ['pointerdown','keydown','scroll'])window.removeEventListener(e,touch,true);};},[mode]);
 useEffect(()=>{const restore=()=>{if(lockedRef.current&&!document.hidden)window.location.reload();};document.addEventListener('visibilitychange',restore);window.addEventListener('pageshow',restore);return()=>{document.removeEventListener('visibilitychange',restore);window.removeEventListener('pageshow',restore);};},[]);
 const submit=useCallback(async(p:string,c:string)=>{
  if(busyRef.current||!pinValid(p))return;if(mode==='enroll'&&p!==c){setError('Os PINs não coincidem.');setConfirm('');return;}busyRef.current=true;setBusy(true);setError('');const serial=++attempt.current;
  let stage='account_session';
  try{
   if(mode==='enroll'){
    const {data}=await supabase.auth.getSession();if(!data.session)throw Error('Entre novamente com sua conta.');let saved=identity;
    if(!identity.mask){if(!validCpf(cpf))throw Error('Informe um CPF válido.');const response=await fetch('/api/identity',{method:'POST',cache:'no-store',credentials:'same-origin',headers:{'Content-Type':'application/json',Authorization:'Bearer '+data.session.access_token},body:JSON.stringify({action:'register',cpf})});const v=await response.json();if(!response.ok)throw Error(v.error||'Não foi possível cadastrar CPF.');saved={mask:v.mask,name:v.name||''};}
    stage='device_enroll';await deviceAction('enroll',p,data.session.access_token);stage='session_seal';await sealSession('',JSON.stringify(data.session));saveIdentity(saved.mask,saved.name);setIdentity(saved);setCpf('');
   }else{
    stage='device_open';await deviceAction('open',p);stage='vault_decrypt';const saved=await vaultStorage.getItem(tabKey);if(!saved)throw Error('Sessão ausente. Use a recuperação.');const session=JSON.parse(saved);
    if(!session.access_token||!session.refresh_token)throw Error('Sessão inválida. Use a recuperação.');
    stage='session_restore';const {data,error}=await supabase.auth.setSession({access_token:session.access_token,refresh_token:session.refresh_token});if(error||!data.session)throw Error('Sessão expirada. Entre novamente para recuperar o dispositivo.');
    stage='session_seal';await sealSession('',JSON.stringify(data.session));
    if(!rememberedIdentity().mask){try{const response=await fetch('/api/identity',{method:'POST',cache:'no-store',credentials:'same-origin',headers:{'Content-Type':'application/json',Authorization:'Bearer '+data.session.access_token},body:JSON.stringify({action:'status'})});const v=await response.json();if(response.ok&&v.mask)saveIdentity(v.mask,v.name||'');}catch{/* Existing PIN remains usable; CPF can be registered in Settings. */}}
   }
   if(document.hidden||serial!==attempt.current){clearMemory();setMode('locked');return;}
   delete document.documentElement.dataset.kyraLocked;lockedRef.current=false;setPin('');setConfirm('');setMode('open');await supabase.auth.startAutoRefresh();if(path==='/auth')router.replace('/');
  }catch(e){console.warn('[kyra-device]',{action:mode==='enroll'?'enroll':'open',stage});if(mode==='locked'||isVaultOpen())clearMemory();setError(e instanceof Error?e.message:'Não foi possível desbloquear.');setPin('');setConfirm('');if(hasVault())setMode('locked');
  }finally{busyRef.current=false;setBusy(false);}
 },[mode,cpf,identity,path,router]);
 function nextDigit(value:string){if(busyRef.current)return;setError('');if(mode==='enroll'&&pin.length===6){const v=(confirm+value).slice(0,6);setConfirm(v);if(v.length===6)void submit(pin,v);}else{const v=(pin+value).slice(0,6);setPin(v);if(mode==='locked'&&v.length===6)void submit(v,'');}}
 function erase(){if(busyRef.current)return;if(confirm)setConfirm(v=>v.slice(0,-1));else setPin(v=>v.slice(0,-1));}
 async function switchAccount(recovery=false){if(busyRef.current)return;busyRef.current=true;setBusy(true);try{if(isVaultOpen()){const {data}=await supabase.auth.getSession();if(data.session)await deviceAction('forget',undefined,data.session.access_token).catch(()=>{});}await deviceAction('detach');}catch{/* local removal remains explicit */}finally{discardVault();window.location.replace('/auth'+(recovery?'?recovery=1':''));}}
 if(mode==='open'||(mode==='login'&&path.startsWith('/auth')))return <div data-kyra-private="true">{children}</div>;
 if(mode==='checking'||mode==='login')return <main className="device-lock" aria-busy="true"/>;
 const enroll=mode==='enroll',value=enroll&&pin.length===6?confirm:pin;
 return <main className="device-lock"><form className="kyra-pin-form" onSubmit={e=>{e.preventDefault();if(mode==='enroll')void submit(pin,confirm);}}><Image src="/icons/icon-192.png" width={68} height={68} alt="Kyra" priority className="mx-auto rounded-2xl"/><h1 className="text-center">{enroll?'Cadastre sua senha':identity.name?`Bem-vindo, ${identity.name}`:'Bem-vindo à Kyra'}</h1>
 {enroll&&!identity.mask?<label>CPF<input type="text" inputMode="numeric" autoComplete="off" maxLength={14} value={cpf} onChange={e=>setCpf(e.target.value.replace(/\D/g,'').slice(0,11))} disabled={busy||!identityReady}/></label>:<p className="my-3 text-center">CPF {identity.mask||'cadastrado neste dispositivo'}</p>}
 <p className="text-center font-medium">{enroll&&pin.length===6?'Confirme a senha':'Senha de seis dígitos'}</p><div aria-label={`${value.length} de 6 dígitos preenchidos`} className="my-3 flex justify-center gap-3">{Array.from({length:6},(_,i)=><span key={i} className={'h-3 w-3 rounded-full border border-slate-500 '+(i<value.length?'bg-slate-900':'bg-white')}/>)}</div>
 <div className="grid grid-cols-3 gap-2" role="group" aria-label="Teclado numérico" onKeyDown={e=>{if(/^\d$/.test(e.key)){e.preventDefault();nextDigit(e.key);}else if(e.key==='Backspace'){e.preventDefault();erase();}}}>{['1','2','3','4','5','6','7','8','9','limpar','0','apagar'].map(v=><button type="button" key={v} aria-label={v==='limpar'?'Limpar senha':v==='apagar'?'Apagar último dígito':v} disabled={busy||(enroll&&(!identityReady||!identity.mask&&!validCpf(cpf)))} onClick={()=>v==='apagar'?erase():v==='limpar'?(setPin(''),setConfirm('')):nextDigit(v)} className="kyra-keypad-key">{v==='apagar'?'⌫':v==='limpar'?'C':v}</button>)}</div>{busy&&<p role="status" className="mt-2 text-center">Validando…</p>}{error&&<p role="alert">{error}</p>}<button type="button" disabled={busy} onClick={()=>void switchAccount(true)}>Esqueci minha senha</button><button type="button" disabled={busy} onClick={()=>void switchAccount()}>Entrar com outro CPF</button></form></main>;
}
