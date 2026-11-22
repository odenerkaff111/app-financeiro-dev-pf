import { billTotals, visibleBills, type CardBill } from '@/lib/card-statements';
import { cents } from '@/lib/dashboard/summary';
import { flag, meta, paidDay, str, validDay, type Row } from '@/lib/family-finance';

export type InvoiceAccount = {
  id: string;
  name: string;
  type: string;
  institution_name: string | null;
  is_active: boolean;
  card_owner_type?: 'own' | 'third_party';
  card_holder_name?: string | null;
  reconciliation_required?: boolean;
};

export type InvoiceCard = {
  id: string;
  title: string;
  name: string;
  institution: string | null;
  thirdParty: boolean;
  bills: CardBill[];
  remaining: number;
  total: number;
  paid: number;
  itemCount: number;
  overdue: boolean;
  state: 'open' | 'paid' | 'empty';
  needsReconciliation?: boolean;
};

/** The statement view owns the amounts. Account balances and credit limits are never invoice values. */
export function cardInvoiceSummary(accounts: InvoiceAccount[], bills: CardBill[], month: string, today: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Selecione um mês válido.');
  const monthly = visibleBills(bills, month);
  const accountMap = new Map(accounts.filter(a => a.type === 'credit_card').map(a => [a.id, a]));
  const ids = new Set(accounts.filter(a => a.type === 'credit_card' && a.is_active).map(a => a.id));
  // An archived card with an unpaid statement must remain visible.
  for (const b of monthly) if (cents(b.remaining_amount) > 0 || accountMap.get(b.account_id)?.is_active) ids.add(b.account_id);
  const cards: InvoiceCard[] = [...ids].map(id => {
    const account = accountMap.get(id);
    const statements = monthly.filter(b => b.account_id === id);
    const first = statements[0];
    const thirdParty = (account?.card_owner_type ?? first?.card_owner_type) === 'third_party';
    const name = account?.name ?? first?.card_name ?? 'Cartão de crédito';
    const institution = account?.institution_name ?? first?.institution_name ?? null;
    const title = thirdParty ? account?.card_holder_name || first?.card_holder_name || name : institution || name;
    const totals = billTotals(statements);
    return {
      id, title, name, institution, thirdParty, bills: statements, ...totals,
      itemCount: statements.reduce((n, b) => n + Number(b.item_count), 0),
      overdue: statements.some(b => cents(b.remaining_amount) > 0 && b.due_date < today),
      state: totals.remaining > 0 ? 'open' : statements.length ? 'paid' : 'empty',
    };
  });
  cards.sort((a, b) => Number(b.state === 'open') - Number(a.state === 'open')
    || (a.bills.find(b => cents(b.remaining_amount) > 0)?.due_date ?? '9999').localeCompare(b.bills.find(b => cents(b.remaining_amount) > 0)?.due_date ?? '9999')
    || a.title.localeCompare(b.title, 'pt-BR'));
  const prior = bills.filter(b => b.due_date.slice(0, 7) < month && cents(b.remaining_amount) > 0)
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
  return { cards, ...billTotals(monthly), previousRemaining: billTotals(prior).remaining, previousMonth: prior[0]?.due_date.slice(0, 7) ?? null };
}

export type BillPaymentState = 'overdue' | 'due_today' | 'upcoming' | 'paid_on_time' | 'paid_late' | 'paid_unknown';
export type CurrentInvoiceCard = InvoiceCard & { paymentState: BillPaymentState | 'empty'; nextDue: string | null; overdueRemaining: number;
  lastPaid: { due: string; state: BillPaymentState; paidOn: string | null } | null };

export function billPaymentState(bill: CardBill, transactions: Row[], today: string): { state: BillPaymentState; paidOn: string | null } {
  if (cents(bill.remaining_amount) > 0) return { state: bill.due_date < today ? 'overdue' : bill.due_date === today ? 'due_today' : 'upcoming', paidOn: null };
  const payments = transactions.filter(t => t.status === 'paid' && !flag(t.card_forecast) && meta(t).origin === 'card_statement_payment'
    && (meta(t).statement_id === bill.id || meta(t).card_statement_id === bill.id));
  const items = transactions.filter(t => t.card_statement_id === bill.id && t.status === 'paid' && str(t.paid_at));
  const dates = [...payments, ...items].map(paidDay).filter(validDay).sort();
  const paidOn = dates.at(-1) ?? null;
  return { state: !paidOn ? 'paid_unknown' : paidOn <= bill.due_date ? 'paid_on_time' : 'paid_late', paidOn };
}

export const billStateLabel: Record<BillPaymentState | 'empty', string> = {
  overdue: 'Em atraso', due_today: 'Vence hoje', upcoming: 'A vencer',
  paid_on_time: 'Pago em dia', paid_late: 'Pago com atraso', paid_unknown: 'Pago · data não informada', empty: 'Sem fatura aberta',
};

/** Live bills intentionally ignore the dashboard month. Keep overdue bills + the next open cycle per card.
 * Later installment cycles remain available in management, without inflating the next bill amount.
 */
export function upcomingCardInvoices(accounts: InvoiceAccount[], bills: CardBill[], transactions: Row[], today: string) {
  if (!validDay(today)) throw new Error('Data de referência inválida.');
  const nonempty = bills.filter(b => cents(b.total_amount) > 0).sort((a, b) => a.due_date.localeCompare(b.due_date) || a.id.localeCompare(b.id));
  const accountMap = new Map(accounts.filter(a => a.type === 'credit_card').map(a => [a.id, a]));
  const ids = new Set(accounts.filter(a => a.type === 'credit_card' && a.is_active).map(a => a.id));
  for (const b of nonempty) if (cents(b.remaining_amount) > 0) ids.add(b.account_id);
  const cards: CurrentInvoiceCard[] = [...ids].map(id => {
    const all = nonempty.filter(b => b.account_id === id), open = all.filter(b => cents(b.remaining_amount) > 0);
    const overdue = open.filter(b => b.due_date < today), next = open.find(b => b.due_date >= today);
    const recentPaid = all.filter(b => cents(b.remaining_amount) === 0 && (b.due_date <= today || (billPaymentState(b, transactions, today).paidOn ?? '9999') <= today)).at(-1);
    const lastPayment = recentPaid ? billPaymentState(recentPaid, transactions, today) : null;
    const selected = [...overdue, ...(next ? [next] : [])];
    if (!selected.length && recentPaid) selected.push(recentPaid);
    const a = accountMap.get(id), first = selected[0] ?? all[0];
    const thirdParty = (a?.card_owner_type ?? first?.card_owner_type) === 'third_party';
    const name = a?.name ?? first?.card_name ?? 'Cartão de crédito', institution = a?.institution_name ?? first?.institution_name ?? null;
    const totals = billTotals(selected), paymentState = first && selected.length ? billPaymentState(first, transactions, today).state : 'empty';
    return { id, name, institution, thirdParty, title: thirdParty ? a?.card_holder_name || first?.card_holder_name || name : institution || name,
      bills: selected, ...totals, itemCount: selected.reduce((n, b) => n + Number(b.item_count), 0),
      needsReconciliation: flag(a?.reconciliation_required),
      overdue: overdue.length > 0, overdueRemaining: billTotals(overdue).remaining, nextDue: next?.due_date ?? overdue[0]?.due_date ?? null,
      state: totals.remaining > 0 ? 'open' : selected.length ? 'paid' : 'empty', paymentState,
      lastPaid: recentPaid && lastPayment ? { due: recentPaid.due_date, state: lastPayment.state, paidOn: lastPayment.paidOn } : null };
  });
  cards.sort((a, b) => Number(b.overdue) - Number(a.overdue) || Number(b.state === 'open') - Number(a.state === 'open')
    || (a.nextDue ?? '9999').localeCompare(b.nextDue ?? '9999') || a.title.localeCompare(b.title, 'pt-BR'));
  const shown = cards.flatMap(c => c.bills);
  return { cards, ...billTotals(shown), previousRemaining: billTotals(nonempty.filter(b => b.due_date < today && cents(b.remaining_amount) > 0)).remaining,
    previousMonth: nonempty.find(b => b.due_date < today && cents(b.remaining_amount) > 0)?.due_date.slice(0, 7) ?? null, asOf: today };
}
