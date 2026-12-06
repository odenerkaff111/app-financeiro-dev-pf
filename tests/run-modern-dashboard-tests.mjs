import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
const cache=new Map();
function load(file){
  const absolute=path.resolve(file);if(cache.has(absolute))return cache.get(absolute).exports;
  const module={exports:{}};cache.set(absolute,module);
  const code=ts.transpileModule(fs.readFileSync(absolute,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  new Function('module','exports','require',code)(module,module.exports,id=>{
    if(!id.startsWith('@/'))throw new Error('Unexpected dependency '+id);
    return load(path.join('src',id.slice(2))+'.ts');
  });return module.exports;
}
const {debtDashboard,investmentDashboard,minimumLivingCost,spendingDistribution,buildModernDashboard,annualDashboard}=load('src/lib/dashboard/modern-model.ts');
let count=0;const test=(name,fn)=>{fn();count++;console.log('OK '+name);};
const a=(id,type,balance,extra={})=>({id,type,balance,name:id,is_active:true,...extra});
const t=(id,amount,extra={})=>({id,amount,type:'expense',status:'paid',description:id,occurred_on:'2026-11-05',account_id:'bank',...extra});
const empty=()=>({accounts:[],transactions:[],statements:[],categories:[],debts:[],loans:[],budgets:[],preferences:[],recurring:[],investmentPositions:[],essentialMonths:[]});
const base=()=>({...empty(),accounts:[a('bank','checking',21.80),a('cash','cash',0),a('card','credit_card',307.56,{available_credit:.86}),a('third','credit_card',4845.67,{available_credit:5000,card_owner_type:'third_party',card_holder_name:'Vanda'})]});
const model=d=>buildModernDashboard(d,'2026-11','2026-11-05');
const bill=(extra={})=>({id:'bill',account_id:'third',card_name:'Vanda',card_owner_type:'third_party',due_date:'2026-11-09',total_amount:100,paid_amount:0,remaining_amount:100,unallocated_amount:0,item_count:1,...extra});
test('Saldo é apenas dinheiro; crédito próprio e de terceiros ficam separados',()=>{const m=model(base());assert.equal(m.totalMoney,2180);assert.equal(m.creditAvailable,86);assert.equal(m.view.credit,86);assert.equal(m.ownCards.length,1);});
test('Dinheiro físico entra no saldo PF e a conta PJ fica separada',()=>{const d=base();d.accounts.push(a('business','checking',5,{account_scope:'business'}));d.accounts[1].balance=20;assert.equal(model(d).totalMoney,4180);});
test('Investimentos permanecem no seu card e contas arquivadas ficam fora',()=>{const d=base();d.accounts.push(a('invest','investment',110),a('old','checking',999,{is_active:false}));d.investmentPositions=[{id:'invest',name:'Reserva',is_active:true,current_value:110,cost_basis:100,estimated_return:10}];assert.equal(model(d).totalMoney,2180);});
test('Limite próprio negativo é preservado sem reduzir o dinheiro disponível',()=>{
 const d=base();d.accounts[0].balance=1.66;d.accounts[2].available_credit=-23.29;
 const m=model(d);assert.equal(m.totalMoney,166);assert.equal(m.creditAvailable,-2329);assert.equal(m.view.cash,166);
});
test('Reproduz o saldo da Kyra: 8,04 em dinheiro e -23,29 de crédito separados',()=>{
 const d=base();d.accounts[0].balance=8.03;d.accounts.push(a('nu','checking',0.01));d.accounts[2].available_credit=-23.29;
 const m=model(d);assert.equal(m.totalMoney,804);assert.equal(m.creditAvailable,-2329);assert.equal(m.view.cash,804);
});
test('Cenário completo inclui dívida do mês, fatura e despesa mesmo com adiamento registrado',()=>{
 const d=base();d.accounts[0].balance=8.04;
 d.categories=[{id:'debtcat',name:'Dívidas',kind:'expense',group_type:'debt'}];
 d.transactions=[t('salario',13000,{type:'income',status:'planned',due_date:'2026-11-06'}),t('divida',3088.23,{status:'planned',category_id:'debtcat',due_date:'2026-11-14'}),t('contas',7354.33,{status:'planned',due_date:'2026-11-20'})];
 d.statements=[bill({total_amount:6313.28,remaining_amount:6313.28,unallocated_amount:6313.28})];
 d.projectionDeferrals=[{reference_month:'2026-11-01',item_key:'divida'}];
 const m=model(d);assert.equal(m.pendingIn,1300000);assert.equal(m.pendingOut,1675584);assert.equal(m.result,-375584);assert.equal(m.scenarioResults.full,m.result);assert.ok(m.scenarioResults.planned>m.result);
});
test('Repasse entre PJ e PF aparece só no fluxo da pessoa física e transferência interna é neutra',()=>{
 const d=base();d.transactions=[t('interna',77,{type:'transfer'})];
 d.scopeTransfers=[{id:'repasse',occurred_on:'2026-11-06',direction:'in',amount:8000},
   {id:'aporte-pj',occurred_on:'2026-11-07',direction:'out',amount:100}];
 const m=model(d);assert.equal(m.realized.cashIn,800000);assert.equal(m.realized.cashOut,10000);
 assert.equal(annualDashboard(d,2026,'2026-11-30')[10].incoming,8000);
});
test('Pendência anterior é explícita e não distorce o resultado exclusivo do mês',()=>{
 const d=base();d.transactions=[t('antiga',450,{status:'overdue',due_date:'2026-10-01'}),t('atual',100,{status:'planned',due_date:'2026-11-14'}),t('receita',500,{type:'income',status:'planned',due_date:'2026-11-20'})];
 const m=model(d);assert.equal(m.priorOverdue,45000);assert.equal(m.pendingOut,10000);assert.equal(m.result,40000);
});
test('Limite não informado fica nulo por cartão',()=>{const d=base();d.accounts[2].available_credit=null;assert.equal(model(d).ownCards[0].credit,null);assert.equal(model(d).view.unknownCredit,1);});
test('Pagamentos importados de dívida não duplicam o saldo histórico',()=>{const s=debtDashboard([{id:'d',creditor:'Credor',original_amount:950,paid_amount:480,baseline_paid_amount:480,current_balance:470,projected_balance:470,installment_amount:80,total_installments:12,paid_installments:6}]);assert.equal(s.paid,48000);assert.equal(s.rows[0].paidInstallments,6);assert.equal(s.rows[0].progress,480/950*100);});
test('Encargos atualizados compõem o restante sem reescrever valor original',()=>{const s=debtDashboard([{original_amount:100,current_balance:90,projected_balance:95,paid_amount:10,accrued_interest:3,projected_penalty:2}]);assert.equal(s.original,10000);assert.equal(s.remaining,9500);assert.equal(s.charges,500);});
test('Empréstimos tomados usam o saldo a devolver e excluem cancelados',()=>{const s=debtDashboard([{type:'loan',original_amount:200,current_balance:150,paid_amount:50},{type:'informal',current_balance:20},{type:'loan',current_balance:90,status:'cancelled'}]);assert.equal(s.borrowed,17000);});
test('Quitadas não acrescentam parcela futura e progresso zero não divide por zero',()=>{const s=debtDashboard([{current_balance:0,paid_amount:100,installment_amount:20},{current_balance:0,paid_amount:0}]);assert.equal(s.installmentTotal,0);assert.equal(s.rows[1].progress,0);});
test('Investimentos usam o valor e a base da posição oficial',()=>{const i=investmentDashboard([{id:'i',is_active:true,current_value:1050,cost_basis:1000,estimated_return:50},{is_active:false,current_value:9000}]);assert.equal(i.total,105000);assert.equal(i.principal,100000);assert.equal(i.gain,5000);assert.equal(i.percent,5);});
test('Base de investimento desconhecida não cria rentabilidade fictícia',()=>{const i=investmentDashboard([{is_active:true,current_value:100,cost_basis:null,estimated_return:null}]);assert.equal(i.principal,null);assert.equal(i.gain,null);assert.equal(i.percent,null);});
test('Conta de investimento zerada não esconde o rendimento dos ativos',()=>{
 const i=investmentDashboard([{is_active:true,current_value:0,cost_basis:0,estimated_return:null},
  {is_active:true,current_value:12,cost_basis:10,estimated_return:2},{is_active:false,current_value:90,cost_basis:80}]);
 assert.equal(i.total,1200);assert.equal(i.principal,1000);assert.equal(i.gain,200);
});
test('Saldo importado sem custo de aquisição mantém o capital desconhecido',()=>{
 const i=investmentDashboard([{is_active:true,current_value:12,cost_basis:0,estimated_return:null}]);
 assert.equal(i.total,1200);assert.equal(i.principal,null);assert.equal(i.gain,null);
});
test('Rendimento negativo continua negativo',()=>{const i=investmentDashboard([{is_active:true,current_value:90,cost_basis:100,estimated_return:-10}]);assert.equal(i.gain,-1000);assert.equal(i.percent,-10);});
test('Custo essencial exclui mês corrente, futuro e meses com mais de seis meses',()=>{const c=minimumLivingCost([{reference_month:'2026-04-01',essential_amount:9000},{reference_month:'2026-09-01',essential_amount:100},{reference_month:'2026-10-01',essential_amount:200},{reference_month:'2026-11-01',essential_amount:9000},{reference_month:'2026-12-01',essential_amount:9000}],'2026-11-05');assert.equal(c.average,15000);assert.equal(c.months,2);assert.equal(c.basis,'average');});
test('Custo essencial sem histórico distingue base atual de média',()=>{assert.equal(minimumLivingCost([{reference_month:'2026-11-01',essential_amount:120}],'2026-11-05').basis,'current');assert.equal(minimumLivingCost([],'2026-11-05').average,null);});
test('Gráfico separa vida pessoal, formação, dívidas e outras compras em centavos',()=>{const d=empty();d.categories=[{id:'food',name:'Alimentação',group_type:'essential'}];d.transactions=[t('feira',10.01,{category_id:'food'}),t('curso',20.02),t('parcela',30.03,{type:'debt_payment'}),t('presente',40.04)];const s=spendingDistribution(d,'2026-11');assert.deepEqual(s.groups.map(g=>g.amount),[1001,2002,3003,4004]);assert.equal(s.total,10010);});
test('Compra em cartão é classificada pelo vencimento, sem duplicar pagamento',()=>{const d=base();d.statements=[bill({paid_amount:100,remaining_amount:0})];d.transactions=[t('mercado',100,{card_statement_id:'bill',occurred_on:'2026-10-20',due_date:'2026-11-09'}),t('pagamento',100,{type:'transfer',destination_account_id:'third',metadata:{origin:'card_statement_payment',statement_id:'bill'}})];assert.equal(spendingDistribution(d,'2026-11').total,10000);assert.equal(model(d).view.cashOut,10000);assert.equal(spendingDistribution(d,'2026-10').total,0);});
test('Fatura em aberto é compromisso único sem somar os itens no fluxo',()=>{const d=base();d.statements=[bill()];d.transactions=[t('mercado',100,{status:'planned',card_statement_id:'bill',due_date:'2026-11-09'})];const m=model(d);assert.equal(m.pendingOut,10000);assert.equal(m.bills.remaining,100);assert.equal(m.result,-10000);});
test('Parte não detalhada da fatura entra somente em Outros',()=>{const d=empty();d.statements=[bill({unallocated_amount:11.99})];assert.equal(spendingDistribution(d,'2026-11').groups.at(-1).amount,1199);});
test('Previsão recorrente confirmada por item de cartão não duplica a pizza',()=>{const d=empty();d.transactions=[t('prev',100,{status:'planned',card_forecast:true,recurrence_key:'r',due_date:'2026-11-09',metadata:{recurrence_charge_month:'2026-11'}}),t('confirmado',100,{status:'planned',card_statement_id:'bill',recurrence_key:'r',due_date:'2026-11-09',metadata:{recurrence_charge_month:'2026-11'}})];assert.equal(spendingDistribution(d,'2026-11').total,10000);});
test('Transferências, resgates e cancelamentos não viram consumo',()=>{const d=empty();d.transactions=[t('transfer',10,{type:'transfer'}),t('resgate',20,{type:'investment_withdrawal'}),t('cancel',30,{status:'cancelled'}),t('encerrado',50,{metadata:{settlement_completed:true}})];assert.equal(spendingDistribution(d,'2026-11').total,0);});
test('Aporte aparece como investimento sem virar despesa de vida pessoal',()=>{const d=empty();d.transactions=[t('reserva',20,{type:'investment_contribution'})];assert.equal(spendingDistribution(d,'2026-11').groups[1].amount,2000);});
test('Empréstimo recebido é entrada, não renda ganha',()=>{const d=base();d.transactions=[t('Dirce',200,{type:'debt_received'})];const m=model(d);assert.equal(m.view.cashIn,20000);assert.equal(m.view.income,0);});
test('Empréstimos concedidos mostram saldo ainda a receber',()=>{const d=base();d.loans=[{id:'l',borrower:'Pessoa',remaining_amount:80,due_date:'2026-12-06'},{id:'c',remaining_amount:900,cancelled_at:'2026-11-01'}];const m=model(d);assert.equal(m.lent,8000);assert.equal(m.pendingIn,0);});
test('Meses anteriores mostram resultado realizado sem usar saldo de hoje',()=>{const d=base();d.transactions=[t('renda',100,{type:'income',occurred_on:'2026-10-01'}),t('compra',30,{occurred_on:'2026-10-02'})];const m=buildModernDashboard(d,'2026-10','2026-11-05');assert.equal(m.past,true);assert.equal(m.result,7000);});
test('Previsões canceladas não duplicam receitas futuras',()=>{const d=base();d.transactions=[t('renda',8000,{type:'income',status:'planned',due_date:'2026-11-06'}),t('cancel',8000,{type:'income',status:'cancelled',due_date:'2026-11-06'})];assert.equal(model(d).pendingIn,800000);assert.equal(model(d).result,800000);});
test('Dívida sem pagamento agendado marca projeção parcial',()=>{const d=empty();d.accounts=[a('bank','checking',21.80)];d.debts=[{id:'d',creditor:'Credor',type:'loan',current_balance:200}];assert.equal(model(d).partial,true);d.transactions=[t('pagar',200,{type:'debt_payment',debt_id:'d',status:'planned',due_date:'2026-11-10'})];assert.equal(model(d).partial,false);});
test('Ano mantém doze pontos e usa vencimento de receitas pendentes',()=>{const d=base();d.transactions=[t('renda',8000,{type:'income',status:'planned',due_date:'2026-11-06'}),t('compra',20)];const annual=annualDashboard(d,2026,'2026-11-05');assert.equal(annual.length,12);assert.equal(annual[10].incoming,8000);assert.equal(annual[10].outgoing,20);assert.equal(annual[9].incoming,0);});
test('Ano seguinte fica dentro do horizonte de projeção',()=>assert.equal(annualDashboard(base(),2027,'2026-11-05').length,12));
test('Nenhum cálculo aceita dinheiro inválido como zero',()=>{const d=base();d.accounts[0].balance='NaN';assert.throws(()=>model(d),/inválido/);});
test('Modelo não altera o conjunto de dados recebido',()=>{const d=base();d.transactions=[t('renda',8000,{type:'income',status:'planned',due_date:'2026-11-06'})];const before=JSON.stringify(d);model(d);annualDashboard(d,2026,'2026-11-05');assert.equal(JSON.stringify(d),before);});
console.log(`\n${count} testes do dashboard moderno aprovados.`);
