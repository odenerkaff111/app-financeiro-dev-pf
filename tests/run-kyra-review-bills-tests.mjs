import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
let count=0;
function test(name,fn){fn();count++;console.log('OK '+name);}
const file='src/components/control/DailyFinanceGate.tsx';
const compiled=ts.transpileModule(fs.readFileSync(file,'utf8'),{fileName:file,reportDiagnostics:true,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}});
assert.equal(compiled.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error).length,0);
const state={blocked:false,day:'2026-12-10',slot:'morning',needs_entry:false,has_activity:false};
const children={type:'app',props:{}};
function render({pending=0,daily=state,dismissed=false,viewer=false,pathname='/',busy=false}={}){
 const values=[pending,daily,'',busy,dismissed], setters=[],nav=[];
 const react={useState:()=>{const i=setters.length;setters.push(null);return [values[i],v=>setters[i]=v]},useEffect:()=>{},useCallback:fn=>fn};
 const jsx=(type,props)=>({type,props:props||{}});
 const mod={exports:{}};
 const deps={'react':react,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},'next/navigation':{usePathname:()=>pathname,useRouter:()=>({push:p=>nav.push(p)})},'@/contexts/HouseholdContext':{useHousehold:()=>({household:{id:'test'},isViewer:viewer})},'@/lib/control/client':{rpc:()=>{throw Error('Unexpected write')},errorText:String},'@/lib/push-client':{clearApplicationBadge:()=>{}},'./FinanceControl':{Alert:'alert',button:'button-primary',secondary:'button-secondary'}};
 new Function('module','exports','require',compiled.outputText)(mod,mod.exports,id=>{assert.ok(Object.hasOwn(deps,id),id);return deps[id]});
 const root=mod.exports.DailyFinanceGate({children});
 const nodes=[];function walk(n){if(Array.isArray(n))n.forEach(walk);else if(n&&typeof n==='object'){nodes.push(n);walk(n.props?.children)}}walk(root);
 return {nodes,dialogs:nodes.filter(n=>n.props?.role==='dialog'),buttons:nodes.filter(n=>n.type==='button'),setters,nav};
}
const label=(r,s)=>r.buttons.find(b=>b.props.children===s);
test('Lembrete e conciliacao juntos: exatamente um modal',()=>assert.equal(render({pending:67,daily:{...state,blocked:true,needs_entry:true}}).dialogs.length,1));
test('Lembrete sem pendencias: um modal',()=>assert.equal(render({daily:{...state,blocked:true}}).dialogs.length,1));
test('Pendencias sem lembrete diario: um modal',()=>assert.equal(render({pending:4}).dialogs.length,1));
test('Sem necessidade de revisao: nenhum modal',()=>assert.equal(render().dialogs.length,0));
test('Agora nao: nao deixa um aviso flutuante residual',()=>assert.equal(render({pending:67,dismissed:true}).dialogs.length,0));
test('Nao interrompe a pagina de revisao',()=>assert.equal(render({pending:67,pathname:'/registros/revisao'}).dialogs.length,0));
test('Perfil somente leitura nao recebe cobranca',()=>assert.equal(render({pending:67,viewer:true}).dialogs.length,0));
test('Nao encerra revisao com pendencias',()=>assert.equal(label(render({pending:67}),'Tudo conferido').props.disabled,true));
test('Nao confirma antes de consultar a quantidade',()=>assert.equal(label(render({pending:null,daily:{...state,blocked:true}}),'Tudo conferido').props.disabled,true));
test('Conclusao disponivel sem pendencias',()=>assert.equal(label(render({daily:{...state,blocked:true}}),'Tudo conferido').props.disabled,false));
test('Nao afirma ausencia de movimentos quando ja houve atividade',()=>assert.equal(label(render({daily:{...state,blocked:true,has_activity:true}}),'Hoje nao houve movimentacoes').props.disabled,true));
test('Revisar agora abre revisao sem concluir ou duplicar aviso',()=>{const r=render({pending:2});label(r,'Revisar agora').props.onClick();assert.deepEqual(r.nav,['/registros/revisao']);assert.equal(r.setters[4],true)});
test('Agora nao dispensa o modal',()=>{const r=render({pending:2});label(r,'Agora nao').props.onClick();assert.equal(r.setters[4],true)});
const cache=new Map();
function load(f){const absolute=path.resolve(f);if(cache.has(absolute))return cache.get(absolute).exports;const m={exports:{}};cache.set(absolute,m);const code=ts.transpileModule(fs.readFileSync(absolute,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;new Function('module','exports','require',code)(m,m.exports,id=>{assert.ok(id.startsWith('@/'),id);return load(path.join('src',id.slice(2))+'.ts')});return m.exports;}
const {upcomingCardInvoices,cardInvoiceSummary}=load('src/lib/dashboard/card-invoices.ts');
const accounts=[{id:'a',type:'credit_card',name:'Terceiro',institution_name:'Banco A',is_active:true,card_owner_type:'third_party',card_holder_name:'Titular'},{id:'b',type:'credit_card',name:'Proprio',institution_name:'Banco B',is_active:true,card_owner_type:'own'}];
const bill=(id,account_id,due_date,total_amount,paid_amount=0)=>({id,account_id,due_date,total_amount,paid_amount,remaining_amount:Math.round((total_amount-paid_amount)*100)/100,item_count:1,unallocated_amount:0});
const bills=[bill('dec-a','a','2026-12-09',5900,5900),bill('dec-b','b','2026-12-10',360,360),bill('jan-a','a','2027-01-09',5700),bill('jan-b','b','2027-01-10',440),bill('feb-a','a','2027-02-09',4100)];
const next=()=>upcomingCardInvoices(accounts,bills,[],'2026-12-10');
test('Agora exclui dezembro quitado e apresenta janeiro por cartao',()=>{const s=next();assert.equal(s.remaining,6140);assert.deepEqual(s.cards.flatMap(c=>c.bills.map(b=>b.id)),['jan-a','jan-b']);assert.deepEqual(s.cards.map(c=>c.nextDue),['2027-01-09','2027-01-10'])});
test('Parcelas de fevereiro nao inflam janeiro',()=>assert.equal(next().cards.find(c=>c.id==='a').remaining,5700));
test('Historico de dezembro preserva comprovacao das faturas pagas',()=>{const s=cardInvoiceSummary(accounts,bills,'2026-12','2026-12-10');assert.equal(s.remaining,0);assert.equal(s.paid,6260)});
test('Uma fatura realmente atrasada nao desaparece',()=>{const s=upcomingCardInvoices(accounts,[...bills,bill('old','a','2026-11-09',50)],[],'2026-12-10');assert.equal(s.remaining,6190);assert.equal(s.cards.find(c=>c.id==='a').overdue,true)});
console.log(`${count} verificacoes de revisao e faturas aprovadas.`);
