import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
const cache = new Map();
function load(file) {
  const absolute = path.resolve(file);
  if (cache.has(absolute)) return cache.get(absolute).exports;
  const module = { exports: {} }; cache.set(absolute, module);
  const code = ts.transpileModule(fs.readFileSync(absolute, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function('module', 'exports', 'require', code)(module, module.exports, id => {
    if (!id.startsWith('@/')) throw new Error('Unexpected dependency ' + id);
    return load(path.join('src', id.slice(2)) + '.ts');
  }); return module.exports;
}
const { chargeSummary, financialHealth, healthBand } = load('src/lib/dashboard/financial-awareness.ts');
const { upcomingCardInvoices, billPaymentState } = load('src/lib/dashboard/card-invoices.ts');
const { buildModernDashboard } = load('src/lib/dashboard/modern-model.ts');
let count = 0;
const test = (label, fn) => { fn(); count++; console.log('OK ' + label); };
const empty = () => ({ accounts: [], transactions: [], categories: [], statements: [], debts: [], loans: [], budgets: [], preferences: [], recurring: [], essentialMonths: [], investmentPositions: [] });
const account = (id = 'bank', extra = {}) => ({ id, name: id, type: 'checking', is_active: true, balance: 1000, ...extra });
const tx = (id, amount, extra = {}) => ({ id, amount, type: 'expense', status: 'paid', account_id: 'bank', description: id, occurred_on: '2026-11-19', due_date: '2026-11-19', paid_at: '2026-11-19T15:00:00Z', metadata: {}, ...extra });
const bill = (id = 'dec', extra = {}) => ({ id, account_id: 'card', card_name: 'Cartão de teste', due_date: '2026-12-09', total_amount: 100, remaining_amount: 100, paid_amount: 0, unallocated_amount: 0, item_count: 1, version_token: 'v1', ...extra });
const costs = d => chargeSummary(d, '2026-11', '2026-11-22');
const base = () => ({ ...empty(), accounts: [account(), account('reserve', { type: 'investment', balance: 2000 })], transactions: [
  tx('renda', 2000, { type: 'income', occurred_on: '2026-11-01', paid_at: '2026-11-01T15:00:00Z' }),
  tx('mensalidade', 100, { is_essential: true, due_date: '2026-11-10', paid_at: '2026-11-10T15:00:00Z', metadata: { origin: 'dashboard_obligation_settlement' } }),
  tx('aporte', 100, { type: 'investment_contribution' }),
  tx('conta-futura', 500, { status: 'planned', due_date: '2026-12-05', paid_at: null }),
] });
const health = d => financialHealth(d, '2026-11-22', 100000);

test('Encargos confirmados da escola são componente do pagamento, sem criar despesa', () => { const d = empty(); d.transactions = [tx('escola', 1300.20, { original_amount: 1271, metadata: { financing_cost_amount: 29.20 } })]; assert.equal(costs(d).paid, 2920); assert.equal(costs(d).pending, 0); });
test('Diferença de preço não é presumida como juros', () => { const d = empty(); d.transactions = [tx('escola', 1300.20, { metadata: { origin: 'dashboard_obligation_settlement', variance_amount: 29.20 } })]; assert.equal(costs(d).paid, 0); assert.equal(costs(d).unknownCount, 1); });
test('Seis parcelas e recebimento do Pix não multiplicam o encargo total', () => { const d = empty(); d.statements = [bill()]; d.transactions = Array.from({ length: 6 }, (_, i) => tx('pix' + i, 396.19, { status: 'planned', paid_at: null, installment_group_id: 'g', installment_total: 6, installment_number: i + 1, metadata: { financing_cost_total: 377.14 }, due_date: '2027-01-09' })); d.transactions.push(tx('recebido', 2000, { type: 'debt_received', metadata: { financing_cost_total: 377.14 } })); assert.equal(costs(d).paid, 0); assert.equal(costs(d).pending, 37714); assert.equal(costs(d).assumed, 37714); });
test('Distribuição exata dos centavos e preferência pela alocação informada', () => { const d = empty(); d.transactions = [tx('p1', 396.19, { status: 'planned', metadata: { financing_cost_amount: 62.85, financing_cost_total: 377.14 }, installment_total: 6, installment_number: 1 })]; assert.equal(costs(d).pending, 6285); });
test('Encargo total de um centavo é distribuído sem desaparecer nem multiplicar', () => { const d = empty(); d.transactions = [1, 2, 3].map(i => tx('p' + i, 1, { installment_number: i, installment_total: 3, metadata: { financing_cost_total: 0.01 } })); assert.equal(costs(d).paid, 1); });
test('Parcela já paga e parcelas futuras separam realizado de contratado', () => { const d = empty(); d.transactions = [1, 2, 3, 4].map(i => tx('p' + i, 477.73, { status: i === 1 ? 'paid' : 'planned', paid_at: i === 1 ? '2026-11-06T15:00:00Z' : null, installment_total: 4, installment_number: i, metadata: { financing_cost_total: 210.92 } })); assert.equal(costs(d).paid, 5273); assert.equal(costs(d).pending, 15819); });
test('Pagamento integral da fatura não é somado novamente aos juros dos itens', () => { const d = empty(); d.transactions = [tx('item', 100, { card_statement_id: 'paid', metadata: { financing_cost_amount: 10 } }), tx('fatura', 100, { type: 'transfer', metadata: { origin: 'card_statement_payment', financing_cost_total: 10 } })]; assert.equal(costs(d).paid, 1000); });
test('Cancelamentos e previsões de cobrança não entram nos encargos', () => { const d = empty(); d.transactions = [tx('cancel', 100, { status: 'cancelled', metadata: { financing_cost_amount: 20 } }), tx('prev', 100, { card_forecast: true, metadata: { financing_cost_amount: 20 } })]; assert.equal(costs(d).paid, 0); });
test('Pagamento usa o dia de São Paulo mesmo depois da meia-noite UTC', () => { const d = empty(); d.transactions = [tx('encargo', 10, { occurred_on: '2026-12-01', paid_at: '2026-12-01T01:00:00Z', metadata: { financing_cost_amount: 10 } })]; assert.equal(chargeSummary(d, '2026-11', '2026-12-02').paid, 1000); });
test('Capitalização de juros não comprova juros efetivamente pagos', () => { const d = empty(); d.transactions = [tx('dívida', 50, { type: 'debt_payment', metadata: { capitalized_interest: 200 } })]; assert.equal(costs(d).paid, 0); assert.equal(costs(d).unknownCount, 1); });
test('Apropriação efetiva de juros, multa e tarifa é somada', () => { const d = empty(); d.transactions = [tx('dívida', 50, { type: 'debt_payment', metadata: { interest_paid_amount: 5, penalty_paid_amount: 2, fee_paid_amount: 1 } })]; assert.equal(costs(d).paid, 800); });
test('Categoria explícita de juros e multas usa o valor do lançamento', () => { const d = empty(); d.categories = [{ id: 'j', name: 'Juros e multas' }]; d.transactions = [tx('juros', 7, { category_id: 'j' })]; assert.equal(costs(d).paid, 700); });
test('Valor explícito zero não cai no total do contrato', () => { const d = empty(); d.transactions = [tx('isento', 100, { metadata: { financing_cost_amount: 0, financing_cost_total: 90 } })]; assert.equal(costs(d).paid, 0); });
test('Encargo inconsistente nunca supera o pagamento e sinaliza a divergência', () => { const d = empty(); d.transactions = [tx('erro', 5, { metadata: { financing_cost_amount: 10 } })]; assert.equal(costs(d).paid, 500); assert.equal(costs(d).unknownCount, 1); });
test('Fatura parcialmente paga sem alocação fica pendente de conferência', () => { const d = empty(); d.statements = [bill('partial', { paid_amount: 10, remaining_amount: 90 })]; d.transactions = [tx('item', 100, { status: 'planned', card_statement_id: 'partial', metadata: { financing_cost_amount: 10 } })]; assert.equal(costs(d).paid, 0); assert.equal(costs(d).pending, 0); assert.equal(costs(d).unknownCount, 1); });
test('Item de cartão pago sem data não vira juros pagos na data da compra', () => { const d = empty(); d.transactions = [tx('item', 100, { paid_at: null, card_statement_id: 'b', metadata: { financing_cost_amount: 10 } })]; assert.equal(costs(d).paid, 0); assert.equal(costs(d).unknownCount, 1); });
test('Encargo futuro em aberto aparece independentemente do mês selecionado', () => { const d = empty(); d.transactions = [tx('futuro', 100, { status: 'planned', due_date: '2027-05-09', metadata: { financing_cost_amount: 10 } })]; assert.equal(chargeSummary(d, '2026-09', '2026-11-22').pending, 1000); });
test('Dado monetário inválido não passa como zero', () => { const d = empty(); d.transactions = [tx('erro', 100, { metadata: { financing_cost_amount: 'NaN' } })]; assert.throws(() => costs(d), /inválido/); });
test('Base completa e organizada pode chegar a 100 pontos', () => { assert.equal(health(base()).score, 100); assert.equal(health(base()).category, 'Saudável'); });
test('Sem dados a classificação é desconhecida, não verde', () => { assert.equal(health(empty()).score, null); assert.equal(health(empty()).tone, 'unknown'); });
test('Faixas de classificação respeitam os limites', () => { assert.equal(healthBand(39).tone, 'critical'); assert.equal(healthBand(40).tone, 'attention'); assert.equal(healthBand(59).tone, 'attention'); assert.equal(healthBand(60).tone, 'balanced'); assert.equal(healthBand(79).tone, 'balanced'); assert.equal(healthBand(80).tone, 'healthy'); });
test('Limite de crédito não vira saldo ou reserva', () => { const d = base(); d.accounts[0].balance = 0; d.accounts[1].balance = 0; d.accounts.push(account('cc', { type: 'credit_card', available_credit: 999999 })); assert.equal(health(d).pillars.find(p => p.id === 'reserve').points, 0); });
test('Atraso em conta mantém a faixa no máximo em Atenção', () => { const d = base(); d.transactions.push(tx('atraso', 1, { status: 'planned', occurred_on: '2026-11-01', due_date: '2026-11-21' })); assert.ok(health(d).score <= 59); assert.ok(health(d).overdue > 0); });
test('Atraso e limite negativo preservam o piso quando os essenciais estão pagos', () => { const d = base(); d.transactions.push(tx('atraso', 1, { status: 'planned', occurred_on: '2026-10-01', due_date: '2026-10-20' })); assert.equal(health(d).score, 40); const e = base(); e.accounts.push(account('cc', { type: 'credit_card', available_credit: -0.01 })); assert.equal(health(e).score, 40); });
test('Pagamento de conta após vencimento não é considerado pontual', () => { const d = base(); d.transactions[1].paid_at = '2026-11-19T15:00:00Z'; assert.equal(health(d).pillars.find(p => p.id === 'timing').points, 0); });
test('Compras de padaria não diluem os atrasos dos boletos', () => { const d = base(); d.transactions[1].paid_at = '2026-11-19T15:00:00Z'; d.transactions.push(...Array.from({ length: 20 }, (_, i) => tx('pão' + i, 1))); assert.equal(health(d).pillars.find(p => p.id === 'timing').points, 0); });
test('Pix parcelado em seis linhas é uma operação para o score', () => { const d = base(); d.transactions.push(...Array.from({ length: 6 }, (_, i) => tx('pix' + i, 100, { status: 'planned', installment_group_id: 'g', metadata: { credit_pix: true } }))); const p = health(d).pillars.find(p => p.id === 'credit'); assert.equal(p.points, 0); assert.match(p.detail, /^1 operação/); });
test('Empréstimo familiar reduz dependência sem inventar renda', () => { const d = base(); d.transactions.push(tx('empréstimo', 2000, { type: 'debt_received' })); assert.equal(health(d).pillars.find(p => p.id === 'credit').points, 4.5); });
test('Transferência própria não compensa a dependência de empréstimo', () => { const d = base(); d.transactions.push(tx('empréstimo', 2000, { type: 'debt_received' }), tx('transfer', 999999, { type: 'transfer' })); assert.equal(health(d).pillars.find(p => p.id === 'credit').points, 4.5); });
test('Sem aporte no mês o peso perdido é apenas o hábito de guardar', () => { const d = base(); d.transactions = d.transactions.filter(t => t.type !== 'investment_contribution'); d.transactions.push(tx('compra', 1)); assert.equal(health(d).pillars.find(p => p.id === 'saving').points, 0); assert.equal(health(d).score, 94); });
test('Parcela de cartão não duplica a fatura nos próximos compromissos', () => { const d = base(); d.statements = [bill()]; d.transactions.push(tx('item', 100, { status: 'planned', due_date: '2026-12-09', card_statement_id: 'dec' })); const before = health(d).pillars.find(p => p.id === 'coverage').detail; d.transactions.pop(); assert.equal(health(d).pillars.find(p => p.id === 'coverage').detail, before); });
test('Dívida sem agenda é limitação explícita', () => { const d = base(); d.debts = [{ id: 'd', current_balance: 1000 }]; assert.ok(health(d).warnings.some(w => /agenda completa/.test(w))); });
test('Ausência de custo essencial não inventa pontos de reserva', () => { const h = financialHealth(base(), '2026-11-22', null); assert.equal(h.coverage, 85); assert.equal(h.score, 85); assert.ok(h.warnings.some(w => /sem dados/.test(w))); });
test('PF não incorpora dinheiro, juros ou compromissos da PJ', () => { const d = base(); d.accounts.push(account('pj', { account_scope: 'business', balance: 999999 })); d.transactions.push(tx('pj', 100000, { account_id: 'pj', financial_scope: 'business', metadata: { financing_cost_amount: 10000 } })); assert.equal(health(d).score, 100); assert.equal(costs(d).paid, 0); });
test('Com metade dos essenciais pagos a base vale 20 e um limite negativo ainda pode deixar a nota abaixo de 40', () => {
 const d=base();d.accounts.push(account('cc',{type:'credit_card',available_credit:-2}));
 d.transactions.push(tx('conta a pagar',100,{is_essential:true,status:'planned',due_date:'2026-11-27'}));
 const h=health(d);assert.equal(h.pillars[0].points,20);assert.ok(h.score<40);
});
test('Recorrência essencial ainda não gerada entra na cobertura e um registro cancelado não a recria', () => {
 const d=base();d.recurring=[{id:'agua',type:'expense',amount:100,is_active:true,auto_generate:true,is_essential:true,day_of_month:25,starts_on:'2026-01-01'}];
 assert.equal(health(d).pillars[0].points,20);d.transactions.push(tx('dispensada',100,{status:'cancelled',recurrence_key:'agua',due_date:'2026-11-25'}));
 assert.equal(health(d).pillars[0].points,40);
});
test('Dívida e aporte não são requisitos para a base e falta de registros não concede o piso', () => {
 const d=base();d.transactions=d.transactions.filter(t=>t.type!=='investment_contribution');
 d.transactions.push(tx('financiamento',500,{debt_id:'banco',status:'overdue',is_essential:true}));
 assert.equal(health(d).pillars[0].points,40);assert.ok(health(d).score>=40);
 d.transactions=d.transactions.filter(t=>t.id!=='mensalidade');assert.equal(health(d).pillars[0].points,null);
});
test('Modelo é determinístico e não altera a entrada', () => { const d = base(), copy = JSON.stringify(d); assert.deepEqual(health(d), health(d)); costs(d); assert.equal(JSON.stringify(d), copy); });
test('Mudar filtro para setembro não reescreve score da posição atual', () => { const d = base(); d.essentialMonths = [{ reference_month: '2026-10-01', essential_amount: 1000 }]; assert.deepEqual(buildModernDashboard(d, '2026-09', '2026-11-22').awareness.health, buildModernDashboard(d, '2026-11', '2026-11-22').awareness.health); });
const cards = () => [account('card', { type: 'credit_card', institution_name: 'Banco', balance: 99999, available_credit: 99999 })];
const invoices = (b, date = '2026-11-22', t = []) => upcomingCardInvoices(cards(), b, t, date);
test('Novembro já mostra a fatura de dezembro, sem somar janeiro', () => { const s = invoices([bill(), bill('jan', { due_date: '2027-01-09', total_amount: 200, remaining_amount: 200 })]); assert.equal(s.remaining, 100); assert.equal(s.cards[0].nextDue, '2026-12-09'); });
test('Filtros de mês não alteram as próximas faturas no dashboard', () => { const d = base(); d.accounts.push(...cards()); d.statements = [bill()]; assert.equal(buildModernDashboard(d, '2026-09', '2026-11-22').bills.remaining, 100); assert.equal(buildModernDashboard(d, '2026-11', '2026-11-22').bills.remaining, 100); });
test('Dia do vencimento sinaliza Vence hoje, sem atraso antecipado', () => assert.equal(invoices([bill()], '2026-12-09').cards[0].paymentState, 'due_today'));
test('Após o vencimento a fatura continua e passa a Em atraso', () => assert.equal(invoices([bill()], '2026-12-10').cards[0].paymentState, 'overdue'));
test('Vencidas e próxima fatura ficam juntas; parcelas posteriores ficam fora', () => { const s = invoices([bill('old', { due_date: '2026-10-09' }), bill(), bill('jan', { due_date: '2027-01-09' })]); assert.equal(s.cards[0].bills.length, 2); assert.equal(s.remaining, 200); assert.equal(s.previousRemaining, 100); });
test('Pagamento da fatura libera a próxima para ocupar o resumo', () => { const s = invoices([bill('paid', { remaining_amount: 0, paid_amount: 100 }), bill('jan', { due_date: '2027-01-09', total_amount: 200, remaining_amount: 200 })], '2026-12-10'); assert.equal(s.remaining, 200); assert.equal(s.cards[0].nextDue, '2027-01-09'); });
test('Pagamento em dia e com atraso usa data de baixa real', () => { const b = bill('paid', { remaining_amount: 0, paid_amount: 100 }); assert.equal(billPaymentState(b, [tx('item', 100, { card_statement_id: 'paid', paid_at: '2026-12-09T15:00:00Z' })], '2026-12-11').state, 'paid_on_time'); assert.equal(billPaymentState(b, [tx('item', 100, { card_statement_id: 'paid', paid_at: '2026-12-10T15:00:00Z' })], '2026-12-11').state, 'paid_late'); });
test('Fatura paga sem data não é declarada em dia', () => assert.equal(billPaymentState(bill('paid', { remaining_amount: 0, paid_amount: 100 }), [], '2026-12-11').state, 'paid_unknown'));
test('Fatura quitada antecipadamente continua identificada como paga', () => { const s = invoices([bill('paid', { remaining_amount: 0, paid_amount: 100 })], '2026-11-22', [tx('item', 100, { card_statement_id: 'paid' })]); assert.equal(s.cards[0].paymentState, 'paid_on_time'); });
test('Cartão arquivado com cobrança pendente não some', () => { const s = upcomingCardInvoices([account('card', { type: 'credit_card', is_active: false })], [bill()], [], '2026-11-22'); assert.equal(s.remaining, 100); });
test('Faturas zeradas antigas não aparecem', () => { assert.equal(invoices([bill('empty', { total_amount: 0, remaining_amount: 0 })]).cards[0].state, 'empty'); });
test('Próxima fatura usa valor da fatura, nunca saldo do cartão ou limite', () => assert.equal(invoices([bill()]).cards[0].remaining, 100));
test('Cálculo da saúde rejeita data impossível', () => assert.throws(() => financialHealth(base(), '2026-02-30', 100), /inválida/));
console.log(`\n${count} testes de saúde financeira, encargos e próximas faturas aprovados.`);
