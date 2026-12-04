import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const ts=require('typescript');
const root=new URL('../',import.meta.url);
function compile(path, overrides={}) {
 const source=readFileSync(new URL(path,root),'utf8');
 const result=ts.transpileModule(source,{reportDiagnostics:true,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}});
 assert.equal(result.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0,path);
 const mod={exports:{}};
 new Function('module','exports','require',result.outputText)(mod,mod.exports,x=>Object.hasOwn(overrides,x)?overrides[x]:require(x));
 return mod.exports;
}
const captured=[];const saved={info:console.info,warn:console.warn,error:console.error};
for(const level of Object.keys(saved))console[level]=(...args)=>captured.push({level,args});
let count=0;
const test=(name)=>{count++;saved.info('OK '+name);};
try{
 // Minimal adapter lets the same route logic run offline; real NextRequest/NextResponse
 // are used on installed workstations when the dependency is available.
 let next;
 try{next=require('next/server');}catch{
  class NextRequest extends Request{constructor(url,init){super(url,init);this.nextUrl=new URL(url);this.cookies={get:name=>{const row=(this.headers.get('cookie')||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(name+'='));return row?{value:row.slice(name.length+1)}:undefined;}};}}
  class NextResponse{static json(data,init){const r=Response.json(data,init);r.cookies={set:(name,value,o)=>r.headers.append('set-cookie',`${name}=${value}; Path=${o.path}; HttpOnly; ${o.secure?'Secure; ':''}SameSite=${o.sameSite}; Max-Age=${o.maxAge}`)};return r;}}
  next={NextRequest,NextResponse};
 }
 process.env.NODE_ENV='production';
 process.env.NEXT_PUBLIC_SUPABASE_URL='https://bank.example.test';
 process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY='sb_publishable_synthetic';
 process.env.SUPABASE_SECRET_KEY='sb_secret_synthetic';
 delete process.env.SUPABASE_SERVICE_ROLE_KEY;
 const {POST}=compile('src/app/api/device-pin/route.ts',{'next/server':next});
 const origin='https://kyra.example.test',cookie='__Host-kyra-device='+('12'.repeat(32)),wrapping='ab'.repeat(32),pin='123456',jwt='Bearer synthetic-user-token';
 const invoke=(action,headers={},p=pin)=>POST(new next.NextRequest(origin+'/api/device-pin',{method:'POST',headers:{origin,'Content-Type':'application/json',...headers},body:JSON.stringify({action,pin:p})}));
 globalThis.fetch=async()=>{throw Error('Unexpected RPC');};
 assert.equal((await invoke('open')).status,401);test('Missing device cookie rejected');
 assert.equal((await invoke('open',{cookie},'invalid')).status,400);test('PIN format validation');
 assert.equal((await invoke('open',{cookie,origin:'https://other.test'})).status,403);test('Cross-origin rejection');
 assert.equal((await invoke('enroll')).status,401);test('Enrollment requires user JWT');
 assert.equal((await invoke('forget',{cookie})).status,401);test('Forget requires user JWT');
 assert.equal((await invoke('detach',{cookie})).status,200);test('Detach does not call database');
 globalThis.fetch=async(url,init)=>{assert.equal(url,'https://bank.example.test/rest/v1/rpc/kyra_device_open');assert.equal(init.headers.apikey,'sb_secret_synthetic');assert.equal(init.headers.Authorization,undefined);assert.deepEqual(JSON.parse(init.body),{p_handle:cookie.split('=')[1],p_pin:pin});return Response.json(wrapping);};
 const opened=await invoke('open',{cookie,authorization:'Bearer untrusted'});assert.equal(opened.status,200);assert.equal((await opened.json()).key,wrapping);assert.ok(opened.headers.get('X-Kyra-Request-Id'));assert.equal(opened.headers.get('Cache-Control'),'no-store');assert.match(opened.headers.get('set-cookie'),/HttpOnly/i);test('Open uses server key, ignores untrusted Authorization, preserves cookie and wrapping key');
 delete process.env.SUPABASE_SECRET_KEY;process.env.SUPABASE_SERVICE_ROLE_KEY='eyJsynthetic-legacy-secret';
 globalThis.fetch=async(url,init)=>{assert.equal(init.headers.apikey,'eyJsynthetic-legacy-secret');assert.equal(init.headers.Authorization,'Bearer eyJsynthetic-legacy-secret');return Response.json(wrapping);};
 assert.equal((await invoke('open',{cookie})).status,200);test('Legacy service role JWT supported');
 delete process.env.SUPABASE_SERVICE_ROLE_KEY;
 assert.equal((await invoke('open',{cookie})).status,503);test('Missing secret fails closed');
 process.env.SUPABASE_SECRET_KEY='sb_secret_synthetic';
 globalThis.fetch=async(url,init)=>{assert.equal(url,'https://bank.example.test/rest/v1/rpc/kyra_device_enroll');assert.equal(init.headers.apikey,'sb_publishable_synthetic');assert.equal(init.headers.Authorization,jwt);const b=JSON.parse(init.body);assert.match(b.p_handle,/^[a-f0-9]{64}$/);assert.equal(b.p_previous,null);return Response.json(wrapping);};
 assert.equal((await invoke('enroll',{authorization:jwt})).status,200);test('Enrollment continues with user credential, not server key');
 globalThis.fetch=async(url,init)=>{assert.equal(url,'https://bank.example.test/rest/v1/rpc/kyra_device_forget');assert.equal(init.headers.apikey,'sb_publishable_synthetic');assert.equal(init.headers.Authorization,jwt);return new Response(null,{status:204});};
 assert.equal((await invoke('forget',{cookie,authorization:jwt})).status,200);test('Forget continues with user credential');
 globalThis.fetch=async()=>Response.json(null);let r=await invoke('open',{cookie});assert.equal(r.status,401);assert.equal((await r.json()).code,'PIN_OR_DEVICE_REJECTED');test('Null RPC remains invalid PIN/device; no bypass');
 globalThis.fetch=async()=>Response.json({code:'42501',message:'private '+pin+' '+wrapping},{status:401});r=await invoke('open',{cookie});assert.equal(r.status,503);assert.equal((await r.json()).code,'RPC_REJECTED');assert.ok(captured.some(x=>JSON.stringify(x).includes('42501')));test('Upstream permission error separated from incorrect PIN');
 globalThis.fetch=async()=>Response.json({code:'PIN '+pin,message:wrapping},{status:401});r=await invoke('open',{cookie});assert.equal(r.status,503);test('Unexpected error codes redacted');
 globalThis.fetch=async()=>{throw Error('secret '+wrapping);};assert.equal((await invoke('open',{cookie})).status,503);test('Network failure logged without exception text');
 globalThis.fetch=async()=>new Response('invalid JSON');assert.equal((await invoke('open',{cookie})).status,503);test('Malformed RPC result fails closed');
 const values=new Map();globalThis.window={};globalThis.localStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
 const vault=compile('src/lib/security/device-vault.ts');
 globalThis.fetch=async()=>Response.json({key:wrapping});
 await vault.deviceAction('enroll',pin,'synthetic');await vault.sealSession('','synthetic-refresh-token');assert.ok(!JSON.stringify([...values.values()]).includes('synthetic-refresh-token'));vault.clearMemory();assert.equal(await vault.vaultStorage.getItem(vault.tabKey),null);await vault.deviceAction('open',pin);assert.equal(await vault.vaultStorage.getItem(vault.tabKey),'synthetic-refresh-token');test('Existing AES-GCM vault remains decryptable after unlock');
 globalThis.fetch=async()=>Response.json({code:'RPC_REJECTED',error:'Unavailable'},{status:503,headers:{'X-Kyra-Request-Id':'abcdefab-abcd-abcd-abcd-abcdefabcdef'}});await assert.rejects(vault.deviceAction('open',pin),/Ref\. abcdefab/);test('Client displays diagnostic reference');
 const logs=JSON.stringify(captured);for(const sensitive of [pin,wrapping,cookie.split('=')[1],jwt,'sb_secret_synthetic','eyJsynthetic-legacy-secret','synthetic-refresh-token'])assert.ok(!logs.includes(sensitive),`Log leaked ${sensitive.length} character credential`);test('Logs omit PIN, keys, cookie, tokens, ciphertext contents and raw upstream message');
 const ui=ts.transpileModule(readFileSync(new URL('src/components/DeviceLock.tsx',root),'utf8'),{reportDiagnostics:true,compilerOptions:{jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}});assert.equal(ui.diagnostics.filter(x=>x.category===ts.DiagnosticCategory.Error).length,0);test('DeviceLock TSX syntax');
}finally{Object.assign(console,saved);}
console.log(`${count} PIN hotfix tests passed.`);
