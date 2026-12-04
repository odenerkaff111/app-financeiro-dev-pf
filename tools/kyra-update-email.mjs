// Explicit administrative operation. Never set or expose a password or service key.
import {existsSync} from 'node:fs';
import {createClient} from '@supabase/supabase-js';
const [project,oldInput,newInput,flag]=process.argv.slice(2);
if(!/^[a-z0-9]{20}$/.test(project??'')||!oldInput?.includes('@')||!newInput?.includes('@')||flag!=='--apply')throw Error('Uso: node tools/kyra-update-email.mjs PROJECT_REF EMAIL_ANTIGO EMAIL_NOVO --apply');
for(const name of ['.env.local','.env'])if(existsSync(name))process.loadEnvFile(name);
const url=process.env.NEXT_PUBLIC_SUPABASE_URL?.trim(),key=(process.env.SUPABASE_SECRET_KEY??process.env.SUPABASE_SERVICE_ROLE_KEY)?.trim();
if(!url||new URL(url).hostname!==`${project}.supabase.co`||!key)throw Error('Projeto incorreto ou chave administrativa ausente em .env.local. Nenhum e-mail foi alterado.');
const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
const old=oldInput.trim().toLowerCase(),next=newInput.trim().toLowerCase();let matches=[];
for(let page=1;page<=100;page++){const r=await admin.auth.admin.listUsers({page,perPage:100});if(r.error)throw Error('Não foi possível consultar contas de autenticação.');const users=r.data.users;matches.push(...users.filter(u=>[old,next].includes(u.email?.toLowerCase())));if(users.length<100)break;if(page===100)throw Error('Limite de consulta excedido. Operação interrompida.');}
const before=matches.filter(u=>u.email?.toLowerCase()===old),existing=matches.filter(u=>u.email?.toLowerCase()===next);
if(before.length===0&&existing.length===1){console.log('E-mail novo já cadastrado. Nenhuma alteração aplicada.');process.exit(0);}
if(before.length!==1||existing.length!==0)throw Error('Conta antiga não é única ou novo e-mail está ocupado. Nenhum e-mail foi alterado.');
const id=before[0].id;const change=await admin.auth.admin.updateUserById(id,{email:next,email_confirm:true});if(change.error)throw Error('Não foi possível atualizar o e-mail: '+change.error.message);
const checked=await admin.auth.admin.getUserById(id);if(checked.error||checked.data.user?.id!==id||checked.data.user?.email?.toLowerCase()!==next)throw Error('Alteração enviada, mas não foi possível verificar o resultado. Confira no painel Auth antes de repetir.');
console.log('E-mail alterado e verificado para o mesmo usuário. A senha não foi modificada.');
