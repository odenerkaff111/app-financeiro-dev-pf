import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
const nativeRequire = createRequire(import.meta.url), cache = new Map();
function load(file) {
  const absolute = path.resolve(file); if (cache.has(absolute)) return cache.get(absolute).exports;
  const module = { exports: {} }; cache.set(absolute, module);
  const code = ts.transpileModule(fs.readFileSync(absolute, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  new Function('module', 'exports', 'require', code)(module, module.exports, id => {
    if (id.endsWith('.module.css')) return { __esModule: true, default: new Proxy({}, { get: (_, key) => String(key) }) };
    if (id === '@/lib/control/client') return { dateLabel: d => d ? d.slice(0, 10).split('-').reverse().join('/') : 'Não informado', today: () => '2026-11-22' };
    if (id === '@/components/finance/CardBillsPanel') return { BankBillObservation: () => null };
    if (id === '@/lib/supabase' || id === '@/contexts/HouseholdContext') return {};
    if (id.startsWith('@/') || id.startsWith('./')) {
      const stem = id.startsWith('@/') ? path.resolve('src', id.slice(2)) : path.resolve(path.dirname(absolute), id);
      return load(fs.existsSync(stem + '.tsx') ? stem + '.tsx' : stem + '.ts');
    }
    return nativeRequire(id);
  }); return module.exports;
}
const { FinancialAwareness, HealthDetails, ChargeCard, ChargeDetails } = load('src/components/dashboard/FinancialAwareness.tsx');
const { UpcomingInvoiceStrip, InvoiceDetails } = load('src/components/dashboard/ModernDashboard.tsx');
const { financialHealth, chargeSummary } = load('src/lib/dashboard/financial-awareness.ts');
const { upcomingCardInvoices } = load('src/lib/dashboard/card-invoices.ts');
const { currency } = load('src/lib/family-finance.ts');
const data = { accounts: [{ id: 'bank', name: 'Banco', balance: 1000, is_active: true, type: 'checking' }, { id: 'cc', name: 'Cartão', is_active: true, type: 'credit_card' }], transactions: [
  { id: 'income', type: 'income', amount: 2000, status: 'paid', occurred_on: '2026-11-01' },
  { id: 'school', description: 'Escola de teste', type: 'expense', amount: 520, status: 'paid', occurred_on: '2026-11-19', due_date: '2026-11-10', paid_at: '2026-11-19T15:00:00Z', metadata: { origin: 'dashboard_obligation_settlement', financing_cost_amount: 20 } },
  { id: 'pix', description: 'Pix de teste', type: 'expense', amount: 200, status: 'planned', occurred_on: '2026-11-19', due_date: '2026-12-09', card_statement_id: 'dec', metadata: { credit_pix: true, financing_cost_amount: 35 } },
], statements: [{ id: 'dec', account_id: 'cc', card_name: 'Cartão', due_date: '2026-12-09', total_amount: 1234.56, remaining_amount: 1234.56, paid_amount: 0, unallocated_amount: 1034.56, item_count: 1 }], categories: [], debts: [], loans: [], budgets: [], preferences: [] };
const health = financialHealth(data, '2026-11-22', 100000), charges = chargeSummary(data, '2026-11', '2026-11-22');
const render = (component, props) => renderToStaticMarkup(React.createElement(component, props));
let count = 0; const test = (label, fn) => { fn(); count++; console.log('OK ' + label); };
test('Painel exibe o monitor com nota simples e mantém encargos fora da tela', () => { const html = render(FinancialAwareness, { health, charges, hidden: false, money: currency, explain() {}, showCharges() {} }); assert.match(html, /Saúde financeira/); assert.match(html, /role="img"/); assert.doesNotMatch(html, /Juros e encargos|20,00|35,00|Posição atual|Leitura parcial|\/100/); assert.match(html, /Entender minha nota/); });
test('Card de encargos preserva valores pagos e contratados quando usado isoladamente', () => {
 const html=render(ChargeCard,{charges,hidden:false,money:currency,showCharges(){}});
 assert.match(html,/20,00/);assert.match(html,/35,00/);
});
test('Privacidade oculta valores, agulha, score e sugestões derivadas', () => { const html = render(FinancialAwareness, { health, charges, hidden: true, money: () => '••••', explain() {}, showCharges() {} }); assert.doesNotMatch(html, /20,00|35,00|<line /); assert.match(html, /Saúde financeira oculta/); assert.match(html, /disabled=""/); assert.match(html, /Valores ocultos/); });
test('Explicação renderiza regras, limites e avisos de cobertura', () => { const html = render(HealthDetails, { health }); assert.match(html, /não é|Não é/); assert.match(html, /três meses/); assert.match(html, /30 dias/); assert.match(html, /limita|limitam/); });
test('Detalhe mostra despesas originais e separa pagos de contratados', () => { const html = render(ChargeDetails, { charges, money: currency }); assert.match(html, /Escola de teste/); assert.match(html, /Pix de teste/); assert.match(html, /não cria outra despesa/); assert.match(html, /não é contado como juros/); });
test('Resumo usa próxima fatura e exibe vencimento futuro', () => { const s = upcomingCardInvoices(data.accounts, data.statements, data.transactions, '2026-11-22'); const html = render(UpcomingInvoiceStrip, { ...s, hidden: false, money: currency, onOpen() {}, onManage() {} }); assert.match(html, /1\.234,56/); assert.match(html, /09\/12/); assert.doesNotMatch(html, /independentemente do mês|Posição atual/); });
test('Situação de atraso e conciliação são visíveis no resumo', () => { const s = upcomingCardInvoices(data.accounts.map(a => ({ ...a, reconciliation_required: true })), data.statements, data.transactions, '2026-12-10'); const html = render(UpcomingInvoiceStrip, { ...s, hidden: false, money: currency, onOpen() {}, onManage() {} }); assert.match(html, /Em atraso/); assert.match(html, /Valor a conferir no banco/); });
test('Detalhe da fatura conserva itens e aviso de conciliação', () => { const s = upcomingCardInvoices(data.accounts.map(a => ({ ...a, reconciliation_required: true })), data.statements, data.transactions, '2026-11-22'); const html = render(InvoiceDetails, { card: s.cards[0], transactions: data.transactions, money: currency, asOf: '2026-11-22' }); assert.match(html, /Pix de teste/); assert.match(html, /conciliação pendente/); assert.match(html, /09\/12\/2026/); });
console.log(`\n${count} testes de renderização dos indicadores aprovados.`);
