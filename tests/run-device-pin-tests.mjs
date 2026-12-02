import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
const require=createRequire(import.meta.url);
function compile(path) {
  const code=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const module={exports:{}};
  new Function('module','exports','require',code)(module,module.exports,require);
  return module.exports;
}
const {NextRequest}=require('next/server');
process.env.NODE_ENV='production';
process.env.NEXT_PUBLIC_SUPABASE_URL='https://bank.example.test';
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY='synthetic-publishable';
const {POST}=compile('src/app/api/device-pin/route.ts');
const origin='https://kyra.example.test';
function invoke(input,headers={}) {
  return POST(new NextRequest(origin+'/api/device-pin',{method:'POST',
    headers:{'Content-Type':'application/json',origin,...headers},body:JSON.stringify(input)}));
}
globalThis.fetch=async()=>{throw Error('Unexpected RPC');};
assert.equal((await invoke({action:'enroll',pin:'123456'})).status,401);
assert.equal((await invoke({action:'open',pin:'123456'})).status,401);
assert.equal((await invoke({action:'open',pin:'12345a'})).status,400);
assert.equal((await invoke({action:'open',pin:'123456'},{origin:'https://other.test'})).status,403);
const key='ab'.repeat(32);
globalThis.fetch=async(url,init)=>{
  assert.equal(url,'https://bank.example.test/rest/v1/rpc/kyra_device_enroll');
  assert.equal(init.headers.Authorization,'Bearer synthetic');
  assert.match(JSON.parse(init.body).p_handle,/^[0-9a-f]{64}$/);
  return Response.json(key);
};
const response=await invoke({action:'enroll',pin:'123456'},{authorization:'Bearer synthetic'});
assert.equal(response.status,200);
assert.equal(response.headers.get('cache-control'),'no-store');
const cookie=response.headers.get('set-cookie');
for (const flag of ['__Host-kyra-device=','HttpOnly','Secure','SameSite=strict']) assert.ok(cookie.toLowerCase().includes(flag.toLowerCase()));
const handle=cookie.split(';')[0];
globalThis.fetch=async(url,init)=>{
  assert.equal(url,'https://bank.example.test/rest/v1/rpc/kyra_device_open');
  assert.equal(init.headers.Authorization,undefined);
  assert.equal(JSON.parse(init.body).p_handle,handle.split('=')[1]);
  return Response.json(null);
};
assert.equal((await invoke({action:'open',pin:'543210'},{cookie:handle})).status,401);
const values=new Map();
globalThis.window={};
globalThis.localStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
const vault=compile('src/lib/security/device-vault.ts');
globalThis.fetch=async()=>Response.json({key});
await vault.deviceAction('enroll','123456','synthetic');
await vault.sealSession('example@example.test','synthetic-refresh-token');
assert.ok(!JSON.stringify([...values.values()]).includes('synthetic-refresh-token'));
assert.equal(await vault.vaultStorage.getItem(vault.tabKey),'synthetic-refresh-token');
vault.clearMemory();
assert.equal(await vault.vaultStorage.getItem(vault.tabKey),null);
await vault.deviceAction('open','123456');
assert.equal(await vault.vaultStorage.getItem(vault.tabKey),'synthetic-refresh-token');
vault.discardVault();
assert.equal(vault.hasVault(),false);
console.log('OK origem, credenciais, PIN numérico, cookie de dispositivo, sessão cifrada e bloqueio');
