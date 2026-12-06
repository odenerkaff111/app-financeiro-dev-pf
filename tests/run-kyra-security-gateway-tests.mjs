import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import ts from 'typescript';
const mod={exports:{}};new Function('module','exports',ts.transpileModule(fs.readFileSync('src/lib/security/gateway-policy.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(mod,mod.exports);
const {routes,policy,allowedPushEndpoint,monthlyResult}=mod.exports;let count=0;function check(name,fn){fn();count++;console.log('OK '+name);}
for(const [route,methods] of Object.entries(routes)){for(const method of methods.split(' '))check(route+' '+method,()=>assert.ok(policy('/api/'+route,method)));check(route+' rejects TRACE',()=>assert.equal(policy('/api/'+route,'TRACE'),null));}
check('unknown denied',()=>assert.equal(policy('/api/new','GET'),null));check('prototype denied',()=>assert.equal(policy('/api/toString','GET'),null));
check('identity public, business private',()=>{assert.equal(policy('/api/identity','POST').kind,'public');assert.equal(policy('/api/business','GET').kind,'user');assert.equal(policy('/api/reminders/dispatch','POST').kind,'cron');});
for(const s of ['http://web.push.apple.com/a','https://127.0.0.1/a','https://169.254.169.254/a','https://web.push.apple.com.evil.test/a','https://evil.test@web.push.apple.com/a','https://web.push.apple.com:444/a','https://[::1]/a'])check('reject unsafe push endpoint '+s,()=>assert.equal(allowedPushEndpoint(s),false));
for(const s of ['https://web.push.apple.com/a','https://fcm.googleapis.com/fcm/send/a','https://updates.push.services.mozilla.com/wpush/v2/a'])check('allow '+s,()=>assert.equal(allowedPushEndpoint(s),true));
check('monthly projection does not reuse balance',()=>assert.equal(monthlyResult(820000,168304,500000,1556084),-404388));
check('same cash flows, same result',()=>assert.equal(monthlyResult(800000,200000,500000,1500000),-400000));
function walk(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(x=>x.isDirectory()?walk(path.join(dir,x.name)):x.name==='route.ts'?[path.join(dir,x.name)]:[]);}
check('all routes classified',()=>assert.deepEqual(walk('src/app/api').map(p=>p.replaceAll('\\','/').slice('src/app/api/'.length,-'/route.ts'.length)).sort(),Object.keys(routes).sort()));
console.log(count+' gateway and monthly checks passed');
