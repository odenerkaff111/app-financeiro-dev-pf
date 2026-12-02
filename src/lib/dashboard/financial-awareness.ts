import { brazilDay, currency, flag, meta, moneyCents, monthRange, paidDay, str, validDay, type FamilyData, type Row } from '@/lib/family-finance';

const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const live = (t: Row) => t.status !== 'cancelled' && !flag(t.card_forecast) && !flag(meta(t).settlement_completed);
const pending = (t: Row) => live(t) && ['planned', 'overdue'].includes(str(t.status));
const inRange = (day: string, start: string, end: string) => validDay(day) && day >= start && day <= end;
const positive = (value: unknown) => Math.max(0, moneyCents(value));
const addDays = (day: string, count: number) => new Date(Date.parse(day + 'T12:00:00Z') + count * 86400000).toISOString().slice(0, 10);

/** Defense in depth: this indicator must never mix business and personal data. */
export function personalData<T extends FamilyData>(data: T): T {
  const businessAccounts = new Set(data.accounts.filter(a => a.account_scope === 'business').map(a => str(a.id)));
  const accounts = data.accounts.filter(a => a.account_scope !== 'business');
  const statements = data.statements.filter(s => !businessAccounts.has(str(s.account_id)) && s.financial_scope !== 'business');
  const businessBills = new Set(data.statements.filter(s => businessAccounts.has(str(s.account_id))).map(s => str(s.id)));
  return { ...data, accounts, statements,
    transactions: data.transactions.filter(t => t.financial_scope !== 'business' && !businessAccounts.has(str(t.account_id)) && !businessBills.has(str(t.card_statement_id))),
    debts: data.debts.filter(d => d.financial_scope !== 'business'),
  };
}

export type ChargeEntry = { id: string; name: string; amount: number; day: string; due: string; installment: string | null; source: string };
export type ChargeSummary = { paid: number; pending: number; assumed: number; paidEntries: ChargeEntry[]; pendingEntries: ChargeEntry[]; unknownCount: number; month: string };

function optionalMoney(row: Row, key: string): number | null {
  return row[key] == null || row[key] === '' ? null : positive(row[key]);
}

/** Costs are components of existing expenses, never additional expenses. All arithmetic uses cents. */
function chargeComponent(t: Row, categories: Map<string, Row>): { amount: number | null; source: string; uncertain: boolean } {
  const m = meta(t), amount = positive(t.amount);
  if (!['expense', 'debt_payment'].includes(str(t.type))) return { amount: null, source: '', uncertain: false };
  const direct = optionalMoney(m, 'financing_cost_amount');
  if (direct != null) return { amount: Math.min(amount, direct), source: m.financing_cost_kind === 'late_payment' ? 'Encargos por atraso confirmados' : 'Encargos discriminados', uncertain: direct > amount };
  const paidParts = ['interest_paid_amount', 'fee_paid_amount', 'penalty_paid_amount'].map(key => optionalMoney(m, key));
  if (paidParts.some(v => v != null)) {
    const sum = paidParts.reduce<number>((n, v) => n + (v ?? 0), 0);
    return { amount: Math.min(amount, sum), source: 'Encargos apropriados no pagamento', uncertain: sum > amount };
  }
  const total = optionalMoney(m, 'financing_cost_total');
  if (total != null) {
    const n = Number(t.installment_total ?? 1), i = Number(t.installment_number ?? 1);
    if (Number.isInteger(n) && n >= 1 && Number.isInteger(i) && i >= 1 && i <= n) {
      const part = Math.floor(total / n) + (i <= total % n ? 1 : 0);
      return { amount: Math.min(part, amount), source: n > 1 ? 'Encargos totais distribuídos entre as parcelas' : 'Encargos informados', uncertain: part > amount };
    }
    return { amount: null, source: '', uncertain: true };
  }
  const category = normalize(str(categories.get(str(t.category_id))?.name));
  if (category === 'juros e multas' || category === 'juros e encargos') return { amount, source: 'Categoria de juros e encargos', uncertain: false };
  // Capitalizing interest changes the debt balance; it does not prove how much interest was paid.
  const uncertain = positive(m.capitalized_interest) > 0 || positive(m.capitalized_penalty) > 0
    || flag(m.credit_pix) || /pix.*(credito|parcelado)/.test(normalize(str(t.description)))
    || (Number(m.variance_amount) > 0 && m.origin === 'dashboard_obligation_settlement');
  return { amount: null, source: '', uncertain };
}

export function chargeSummary(input: FamilyData, month: string, today = brazilDay()): ChargeSummary {
  const data = personalData(input), { start, end } = monthRange(month), categories = new Map(data.categories.map(c => [str(c.id), c]));
  const statements = new Map(data.statements.map(s => [str(s.id), s]));
  const paidEntries: ChargeEntry[] = [], pendingEntries: ChargeEntry[] = [];
  const unknown = new Set<string>();
  let assumed = 0;
  for (const t of data.transactions) {
    if (!live(t)) continue;
    const cost = chargeComponent(t, categories), m = meta(t), due = str(t.due_date), day = paidDay(t);
    const current = t.status === 'paid' ? inRange(day, start, end) : pending(t);
    const key = str(t.installment_group_id) || str(t.id);
    if (cost.uncertain && current) unknown.add(key);
    if (cost.amount == null || cost.amount === 0) continue;
    const statement = statements.get(str(t.card_statement_id));
    // Without an allocation, a partially paid statement cannot say which interest component was paid.
    if (statement && positive(statement.paid_amount) > 0 && positive(statement.remaining_amount) > 0 && t.status !== 'paid') { unknown.add(key); continue; }
    const entry: ChargeEntry = { id: str(t.id), name: str(t.description), amount: cost.amount, day, due,
      installment: Number(t.installment_total) > 1 ? `${t.installment_number}/${t.installment_total}` : null, source: cost.source };
    if (t.status === 'paid' && t.card_statement_id && !str(t.paid_at)) { unknown.add(key); continue; }
    if (t.status === 'paid' && inRange(day, start, end) && day <= today) paidEntries.push(entry);
    else if (pending(t) && (!statement || positive(statement.remaining_amount) > 0)) pendingEntries.push(entry);
    if (inRange(str(t.occurred_on), start, end) && str(t.occurred_on) <= today) assumed += cost.amount;
  }
  paidEntries.sort((a, b) => b.day.localeCompare(a.day) || a.id.localeCompare(b.id));
  pendingEntries.sort((a, b) => a.due.localeCompare(b.due) || a.id.localeCompare(b.id));
  return { month, paidEntries, pendingEntries, assumed, paid: paidEntries.reduce((n, e) => n + e.amount, 0),
    pending: pendingEntries.reduce((n, e) => n + e.amount, 0), unknownCount: unknown.size };
}

export type HealthPillar = { id: string; name: string; max: number; points: number | null; detail: string; rule: string };
export type HealthInsight = { id: string; title: string; detail: string };
export type FinancialHealth = {
  score: number | null; category: string; tone: 'critical' | 'attention' | 'balanced' | 'healthy' | 'unknown';
  pillars: HealthPillar[]; insights: HealthInsight[]; warnings: string[]; coverage: number;
  today: string; since: string; horizon: string; version: string; overdue: number; lateCount: number;
};

export function healthBand(score: number | null): Pick<FinancialHealth, 'category' | 'tone'> {
  if (score == null) return { category: 'Sem base suficiente', tone: 'unknown' };
  if (score < 40) return { category: 'Crítica', tone: 'critical' };
  if (score < 60) return { category: 'Atenção', tone: 'attention' };
  if (score < 80) return { category: 'Em equilíbrio', tone: 'balanced' };
  return { category: 'Saudável', tone: 'healthy' };
}

function basicCoverage(data: FamilyData, today: string): HealthPillar {
  const month = today.slice(0, 7), end = monthRange(month).end;
  const categories = new Map(data.categories.map(row => [str(row.id), row]));
  const isBasic = (row: Row) => {
    const category = categories.get(str(row.category_id));
    if (row.type !== 'expense' || row.debt_id || category?.group_type === 'debt' ||
        /financiament|empr[eé]stimo|pix parcelado/i.test(str(row.description))) return false;
    return category?.group_type === 'essential' || flag(category?.is_essential) ||
      (category?.group_type !== 'lifestyle' && (flag(row.is_essential) || flag(meta(row).is_essential)));
  };
  const cycle = (t: Row) => str(meta(t).recurrence_charge_month || meta(t).generated_for ||
    str(t.due_date || t.occurred_on).slice(0, 7));
  const confirmed = new Set(data.transactions.filter(t => t.status !== 'cancelled' && t.recurrence_key &&
    !flag(t.card_forecast)).map(t => str(t.recurrence_key) + ':' + cycle(t)));
  let paid = 0, outstanding = 0;
  for (const t of data.transactions) {
    if (!isBasic(t) || t.status === 'cancelled' || flag(meta(t).settlement_completed)) continue;
    if (flag(t.card_forecast) && confirmed.has(str(t.recurrence_key) + ':' + cycle(t))) continue;
    const due = str(t.due_date || t.occurred_on);
    if (!due.startsWith(month)) continue;
    if (t.status === 'paid' && paidDay(t) <= today) paid += positive(t.amount);
    else if (['planned','overdue'].includes(str(t.status))) outstanding += positive(t.amount);
  }
  for (const r of data.recurring ?? []) {
    if (!isBasic(r) || !flag(r.is_active) || !flag(r.auto_generate) || flag(r.is_variable)) continue;
    // Card cycles have their own charge/bill months. The item is counted at its invoice due date.
    if (r.credit_card_account_id) continue;
    const due = month + '-' + String(Math.min(Number(end.slice(8)), Math.max(1, Number(r.day_of_month) || 1))).padStart(2,'0');
    if (due < str(r.starts_on) || r.ends_on && due > str(r.ends_on)) continue;
    const recorded = data.transactions.some(t => t.recurrence_key === r.id && cycle(t) === month ||
      t.status === 'paid' && t.description === r.description && t.category_id === r.category_id &&
      t.account_id === r.account_id && paidDay(t).startsWith(month) && moneyCents(t.amount) === moneyCents(r.amount));
    if (!recorded) outstanding += positive(r.amount);
  }
  const total = paid + outstanding;
  return { id:'basic', name:'Essenciais do mês', max:40, points:total ? 40 * paid / total : null,
    detail:total ? currency(paid) + ' pagos e ' + currency(outstanding) + ' pendentes entre os essenciais do mês.' : 'Ainda faltam despesas essenciais registradas para este mês.',
    rule:'A proporção dos essenciais do mês efetivamente pagos vale até 40 pontos. Com todos os essenciais registrados quitados, esses 40 pontos ficam garantidos.' };
}

/** Personal, explainable heuristic. It is not a bank credit score or a validated predictive model. */
export function financialHealth(input: FamilyData, today: string, essentialMonthly: number | null): FinancialHealth {
  if (!validDay(today)) throw new Error('Data de referência inválida.');
  const data = personalData(input), since = addDays(today, -89), horizon = addDays(today, 30), month = today.slice(0, 7);
  const transactions = data.transactions.filter(live), statements = data.statements.filter(s => positive(s.total_amount) > 0);
  const accounts = data.accounts.filter(a => flag(a.is_active));
  const cash = accounts.filter(a => ['checking', 'savings', 'wallet', 'cash'].includes(str(a.type))).reduce((n, a) => n + moneyCents(a.balance), 0);
  const reserve = accounts.filter(a => a.type === 'investment').reduce((n, a) => n + positive(a.balance), 0);
  const settled = (t: Row) => t.status === 'paid' && paidDay(t) <= today;
  const recent = transactions.filter(t => inRange(settled(t) ? paidDay(t) : str(t.occurred_on), since, today));
  const pendingBills = statements.filter(s => positive(s.remaining_amount) > 0);
  const lateBills = pendingBills.filter(s => str(s.due_date) < today);
  const isBillExpense = (t: Row) => {
    const m = meta(t);
    return t.type === 'expense' && !t.card_statement_id && m.payment_method !== 'credit_card' && !flag(m.date_unknown)
      && validDay(str(t.due_date)) && (str(t.due_date) !== str(t.occurred_on)
        || ['recurring_template', 'dashboard_obligation_settlement', 'debt_obligation'].includes(str(m.origin)) || m.date_source === 'reported_bill_due_date');
  };
  const obligations = transactions.filter(t => isBillExpense(t) && str(t.due_date) <= today
    && (str(t.due_date) >= since || pending(t) || (settled(t) && paidDay(t) >= since)));
  const openLate = obligations.filter(t => pending(t) && str(t.due_date) < today);
  let onTime = 0, lateCount = openLate.length + lateBills.length, knownTiming = 0;
  for (const t of obligations) {
    if (pending(t) && str(t.due_date) < today) { knownTiming++; continue; }
    if (!settled(t) || !str(t.paid_at)) continue;
    knownTiming++;
    if (paidDay(t) <= str(t.due_date)) onTime++; else lateCount++;
  }
  for (const s of statements) {
    if (str(s.due_date) > today || str(s.due_date) < since && positive(s.remaining_amount) === 0) continue;
    if (positive(s.remaining_amount) > 0) { if (str(s.due_date) < today) knownTiming++; continue; }
    const payments = transactions.filter(t => t.status === 'paid' && meta(t).origin === 'card_statement_payment' && (meta(t).statement_id === s.id || meta(t).card_statement_id === s.id));
    const paidItems = transactions.filter(t => t.card_statement_id === s.id && t.status === 'paid' && str(t.paid_at));
    const dates = [...payments, ...paidItems].map(paidDay).filter(d => validDay(d) && d <= today).sort();
    if (dates.length) { knownTiming++; if (dates.at(-1)! <= str(s.due_date)) onTime++; else lateCount++; }
  }
  const requiredRows = transactions.filter(t => pending(t) && !t.card_statement_id && meta(t).payment_method !== 'credit_card'
    && ['expense', 'debt_payment'].includes(str(t.type)) && validDay(str(t.due_date)) && str(t.due_date) <= horizon);
  const required = requiredRows.reduce((n, t) => n + positive(t.amount), 0)
    + pendingBills.filter(s => str(s.due_date) <= horizon).reduce((n, s) => n + positive(s.remaining_amount), 0);
  const expectedIncome = transactions.filter(t => pending(t) && t.type === 'income' && inRange(str(t.due_date), today, horizon)).reduce((n, t) => n + positive(t.amount), 0);
  const expensiveGroups = new Set(recent.filter(t => ['expense', 'debt_payment'].includes(str(t.type))
    && (flag(meta(t).credit_pix) || /pix.*(credito|parcelado)/.test(normalize(str(t.description))))).map(t => str(t.installment_group_id) || str(t.id)));
  const borrowed = recent.filter(t => settled(t) && t.type === 'debt_received').reduce((n, t) => n + positive(t.amount), 0);
  const earned = recent.filter(t => settled(t) && t.type === 'income').reduce((n, t) => n + positive(t.amount), 0);
  const contribution = recent.filter(t => settled(t) && t.type === 'investment_contribution' && paidDay(t).startsWith(month)).reduce((n, t) => n + positive(t.amount), 0);
  const monthActivity = recent.some(t => (settled(t) ? paidDay(t) : str(t.occurred_on)).startsWith(month));
  const activeDebts = data.debts.filter(d => d.status !== 'cancelled' && positive(d.projected_balance ?? d.current_balance) > 0);
  const missingSchedule = activeDebts.some(d => !transactions.some(t => t.debt_id === d.id && pending(t)));
  const unknownDue = transactions.some(t => pending(t) && ['expense', 'debt_payment'].includes(str(t.type)) && !validDay(str(t.due_date)));
  const overdue = openLate.reduce((n, t) => n + positive(t.amount), 0) + lateBills.reduce((n, s) => n + positive(s.remaining_amount), 0);
  const resources = Math.max(0, cash + expectedIncome);
  const pillars: HealthPillar[] = [
    basicCoverage(data, today),
    { id: 'timing', name: 'Pagamentos em dia', max: 15, points: knownTiming ? 15 * onTime / knownTiming : null,
      detail: knownTiming ? `${onTime} de ${knownTiming} vencimentos conhecidos em dia; ${lateCount} em atraso ou pagos com atraso.` : 'Sem pagamentos com vencimento e baixa suficientes para avaliar.',
      rule: '15 × proporção de contas e faturas pagas no prazo nos últimos 90 dias. Pendências antigas em atraso também entram. Compras do dia a dia não são tratadas como boletos.' },
    { id: 'reserve', name: 'Fôlego financeiro', max: 15, points: essentialMonthly != null && essentialMonthly > 0 ? 15 * Math.min(1, Math.max(0, cash + reserve) / (essentialMonthly * 3)) : null,
      detail: essentialMonthly != null && essentialMonthly > 0 ? `${currency(Math.max(0, cash + reserve))} em contas e investimentos para ${currency(essentialMonthly)} de custo essencial mensal.` : 'Custo essencial ainda sem base para medir o fôlego.',
      rule: '15 × patrimônio positivo em contas e investimentos ÷ três meses de custo essencial, limitado a 15. Investimentos podem exigir resgate; crédito e dinheiro emprestado a receber não são reserva disponível.' },
    { id: 'coverage', name: 'Compromissos próximos', max: 15, points: required > 0 ? 15 * Math.min(1, resources / required) : recent.length ? 15 : null,
      detail: `${currency(resources)} de saldo e entradas previstas para ${currency(required)} pendentes até ${horizon.split('-').reverse().join('/')}.`,
      rule: '15 × (saldo em contas + renda prevista nos próximos 30 dias) ÷ compromissos vencidos e a vencer nesse prazo, limitado a 15. Entradas previstas ainda podem atrasar. Itens do cartão são substituídos pela fatura.' },
    { id: 'credit', name: 'Dependência de crédito', max: 9, points: recent.length ? expensiveGroups.size ? 0 : borrowed > 0 ? 9 * (1 - borrowed / (earned + borrowed)) : 9 : null,
      detail: expensiveGroups.size ? `${expensiveGroups.size} operação(ões) de Pix no crédito ou parcelado nos últimos 90 dias.` : borrowed > 0 ? `${currency(borrowed)} recebidos como empréstimo nos últimos 90 dias.` : 'Nenhum empréstimo ou Pix parcelado identificado nos últimos 90 dias.',
      rule: 'Pix no crédito/parcelado nos últimos 90 dias: 0 de 9. Sem esses Pix, reduz a nota pela proporção de empréstimos entre as entradas de renda e empréstimo. Transferências próprias não são renda.' },
    { id: 'saving', name: 'Hábito de guardar', max: 6, points: monthActivity ? contribution > 0 ? 6 : 0 : null,
      detail: contribution > 0 ? `${currency(contribution)} destinados a investimentos neste mês até hoje.` : 'Nenhum aporte registrado neste mês até hoje.',
      rule: '6 pontos se há aporte efetivo em investimento no mês atual; 0 se há movimentações no mês e nenhum aporte. Esse sinal tem peso menor e não pressupõe que investir seja prioridade diante de contas essenciais atrasadas.' },
  ];
  const basics = pillars[0].points;
  const coverage = pillars.filter(p => p.points != null).reduce((n, p) => n + p.max, 0);
  const enough = accounts.length > 0 && (basics === 40 || recent.length >= 3 && coverage >= 30);
  let score = enough ? Math.round(pillars.reduce((sum, p) => sum + (p.points ?? 0), 0)) : null;
  const warnings: string[] = [];
  const oldest = [...openLate.map(t => str(t.due_date)), ...lateBills.map(s => str(s.due_date))].sort()[0];
  const negativeCredit = accounts.some(a => a.type === 'credit_card' && a.card_owner_type !== 'third_party' && a.available_credit != null && moneyCents(a.available_credit) < 0);
  if (score != null && (negativeCredit || oldest && oldest <= addDays(today, -30))) {
    score = Math.max(basics === 40 ? 40 : 0, Math.min(score, 39)); warnings.push('Atraso de 30 dias ou mais ou limite próprio negativo restringe a nota a 39, com piso de 40 quando os essenciais do mês estão todos pagos.');
  } else if (score != null && (overdue > 0 || resources < required)) {
    score = Math.min(score, 59); warnings.push('Pendências vencidas ou saldo projetado insuficiente limitam a classificação à faixa Atenção.');
  }
  if (missingSchedule || unknownDue) warnings.push('Há dívidas sem agenda completa ou compromissos sem data; a cobertura dos próximos dias está incompleta.');
  if (accounts.some(a => flag(a.reconciliation_required))) warnings.push('Há conta ou cartão com conciliação pendente; confira o extrato para melhorar a precisão.');
  if (coverage < 100) warnings.push('Há regras sem dados. Seus pontos ficam em aberto até haver registro suficiente.');
  if (expectedIncome > 0) warnings.push('A cobertura considera entradas previstas, que ainda não estão disponíveis.');
  const insights: HealthInsight[] = [];
  if (overdue > 0) insights.push({ id: 'late', title: 'Comece pelos vencimentos em atraso', detail: `Há ${currency(overdue)} pendentes vencidos. Confira as contas essenciais e organize as datas e os valores a negociar.` });
  if (resources < required) insights.push({ id: 'gap', title: 'Os próximos 30 dias pedem um ajuste', detail: `Faltam ${currency(required - resources)} para cobrir os compromissos cadastrados. Revise o que pode ser reduzido ou renegociado antes de assumir novas parcelas.` });
  if (expensiveGroups.size) insights.push({ id: 'cost', title: 'Veja o preço de antecipar dinheiro', detail: 'Confira os encargos já contratados antes de usar outro Pix parcelado. Compare o valor recebido com o total que vai devolver.' });
  if (essentialMonthly != null && cash + reserve < essentialMonthly) insights.push({ id: 'reserve', title: 'Construa uma margem para os imprevistos', detail: 'Depois de organizar as contas essenciais e os créditos mais caros, defina um valor pequeno e possível de guardar.' });
  if (!insights.length && score != null) insights.push({ id: 'maintain', title: 'Mantenha o que está funcionando', detail: 'Continue conferindo os vencimentos e reservando parte das entradas. A nota acompanha apenas o que está registrado.' });
  if (score == null) insights.unshift({ id: 'data', title: 'Complete a visão antes de tirar conclusões', detail: 'Cadastre saldos, vencimentos e movimentações. Poucos dados não significam saúde financeira boa nem ruim.' });
  return { score, ...healthBand(score), pillars, insights: insights.slice(0, 3), warnings, coverage, today, since, horizon, version: 'Kyra 2.0', overdue, lateCount };
}
