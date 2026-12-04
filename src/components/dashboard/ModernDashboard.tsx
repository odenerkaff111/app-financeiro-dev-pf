'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowDownLeft, ArrowUpRight, Banknote, ChevronDown, ChevronRight, CreditCard, Eye, EyeOff, CalendarDays, Home, Info, Loader2, RefreshCw, TrendingUp, X } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useHousehold } from '@/contexts/HouseholdContext';
import { supabase, getSessionOnce } from '@/lib/supabase';
import { rows, errorText, today, dateLabel } from '@/lib/control/client';
import { currency, str, type Row } from '@/lib/family-finance';
import { monthLabel, shiftMonth, statementItems, type CardBillItem, type CardBill } from '@/lib/card-statements';
import { buildModernDashboard, annualDashboard, type DashboardData } from '@/lib/dashboard/modern-model';
import { ProjectionPanel } from '@/components/dashboard/ProjectionPanel';
import type { ProjectionMode } from '@/lib/family-finance';
import { billPaymentState, billStateLabel, type InvoiceCard, type CurrentInvoiceCard, cardInvoiceSummary, type InvoiceAccount } from '@/lib/dashboard/card-invoices';
import { FinancialAwareness, HealthDetails } from './FinancialAwareness';
import { BankBillObservation, CardBillsPanel } from '@/components/finance/CardBillsPanel';
import styles from './modern-dashboard.module.css';

type Loaded = { data: DashboardData; name: string };
type Money = (cents: number | null) => string;

function AnnualTooltip({point,money}:{point:ReturnType<typeof annualDashboard>[number];money:Money}) {
  return <div className={styles.tooltip}><strong>{point.month}</strong><dl>
    <dt>Entrou</dt><dd>{money(point.received)}</dd><dt>Previsto a entrar</dt><dd>{money(point.expectedIn)}</dd>
    <dt>Saiu</dt><dd>{money(point.paid)}</dd><dt>Pendente a pagar</dt><dd>{money(point.expectedOut)}</dd>
  </dl>{point.estimatedOut>0 && <small>As saídas incluem {money(point.estimatedOut)} de ajuste histórico estimado já cadastrado.</small>}</div>;
}

function BankMark({ name, cash = false, third = false }: { name: string; cash?: boolean; third?: boolean }) {
  const n = name.toLowerCase();
  const brand = cash ? 'cash' : third ? 'third' : n.includes('nubank') ? 'nu' : /itau|itaú/.test(n) ? 'itau' : n.includes('santander') ? 'santander' : /\bc6\b/.test(n) ? 'c6' : '';
  return <span aria-hidden="true" className={`${styles.bankMark} ${brand ? styles[brand] : ''}`}>{cash ? <Banknote size={16}/> : third ? <CreditCard size={14}/> : brand === 'nu' ? 'nu' : brand === 'itau' ? 'itaú' : brand === 'santander' ? 'S' : brand === 'c6' ? 'C6' : name.slice(0,1).toUpperCase()}</span>;
}

export function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current, previous = document.body.style.overflow;
    dialog?.showModal(); document.body.style.overflow = 'hidden';
    return () => { dialog?.close(); document.body.style.overflow = previous; };
  }, []);
  return <dialog ref={ref} aria-label={title} className={styles.dialog} onCancel={e => { if (e.target === e.currentTarget) { e.preventDefault(); close(); } }}>
    <div className={styles.dialogHeader}><h2>{title}</h2><button type="button" className={styles.iconButton} onClick={close} aria-label="Fechar detalhes"><X size={17}/></button></div>{children}
  </dialog>;
}

export function InvoiceDetails({ card, transactions, money, asOf }: { card: InvoiceCard; transactions: Row[]; money: Money; asOf: string }) {
  return <div className={styles.billDetails}>
    <p className={styles.billContext}>Posição de {dateLabel(asOf)}. </p>
    {card.needsReconciliation && !card.bills.some(b => b.bank_origin) && <p className={styles.billContext}>Há uma conciliação pendente neste cartão. O valor exibido é o total dos itens cadastrados; confira a diferença com a fatura do banco antes de registrar o pagamento.</p>}
    {card.bills.length === 0 ? <p className={styles.empty}>Nenhuma fatura aberta.</p> : card.bills.map(b => {
      const payment = billPaymentState(b, transactions, asOf);
      return <div key={b.id}>
        <h3>Vencimento {dateLabel(b.due_date)} · {money(Math.round(Number(b.remaining_amount)*100))} a pagar</h3>
        <p className={`${styles.billStatus} ${payment.state === 'overdue' || payment.state === 'paid_late' ? styles.red : payment.state === 'paid_on_time' ? styles.green : ''}`}>{billStateLabel[payment.state]}{payment.paidOn ? ` em ${dateLabel(payment.paidOn)}` : ''}{Number(b.paid_amount)>0 ? ` · Pago: ${money(Math.round(Number(b.paid_amount)*100))}` : ''}</p>
        <BankBillObservation bill={b}/>
        <ul>{statementItems(transactions as unknown as CardBillItem[],b.id).map(t => <li key={t.id}><div>{t.description}<small>{t.merchant ? `${t.merchant} · ` : ''}{t.installment_total && t.installment_total>1 ? `Parcela ${t.installment_number}/${t.installment_total}` : 'Parcela única'} · {t.metadata?.date_unknown ? 'Data da compra não informada' : dateLabel(t.occurred_on)}</small></div><strong>{money(Math.round(Number(t.amount)*100))}</strong></li>)}
          {Number(b.unallocated_amount)>0 && <li>Valor sem detalhamento<strong>{money(Math.round(Number(b.unallocated_amount)*100))}</strong></li>}
        </ul>
      </div>;
    })}
  </div>;
}

export function UpcomingInvoiceStrip({ cards, remaining, hidden, money, onOpen, onManage, periodControl }: { cards: CurrentInvoiceCard[]; remaining: number; hidden: boolean; money: Money; onOpen: (id: string) => void; onManage: () => void; periodControl?: ReactNode }) {
  return <>
      <section className={`${styles.panel} ${styles.billStrip}`} aria-label="Próximas faturas">
        <div className={styles.billHeading}><p>Próximas faturas</p><strong data-testid="bills-total">{money(Math.round(remaining*100))}</strong>{periodControl}</div>
        <div className={styles.bills}>{cards.map(card => <button type="button" key={card.id} className={styles.bill} onClick={() => onOpen(card.id)} disabled={hidden} aria-label={`Ver fatura ${card.title}`}>
          <BankMark name={card.institution || card.name} third={card.thirdParty}/><div><strong>{card.title}</strong><small className={card.overdue ? styles.red : card.paymentState === 'paid_on_time' ? styles.green : ''}>{billStateLabel[card.paymentState]}{card.nextDue ? ` · ${dateLabel(card.nextDue).slice(0,5)}` : ''}</small>{card.overdue && card.bills.length>1 && <small>{card.bills.length} vencimentos para conferir</small>}{card.needsReconciliation && !card.bills.some(b => b.bank_origin) && <small>Valor a conferir no banco</small>}{card.state==='open' && card.lastPaid?.state==='paid_late' && <small className={styles.red}>Anterior paga com atraso</small>}</div><span className={styles.billPrice}>{money(Math.round(card.remaining*100))}</span>
        </button>)}{cards.length===0 && <p className={styles.empty}>Nenhum cartão cadastrado.</p>}</div><button type="button" className={styles.textButton} onClick={() => onManage()} disabled={hidden}>Gerenciar</button>
      </section>

  </>;
}

export function ModernDashboard() {
  const { household } = useHousehold();
  return <DashboardContent key={household.id}/>;
}

function DashboardContent() {
  const { household } = useHousehold();
  const [snapshot,setSnapshot] = useState<Loaded|null>(null);
  const [month,setMonth] = useState(() => today().slice(0,7));
  const [projectionMode,setProjectionMode] = useState<ProjectionMode>('full');
  const [asOf,setAsOf] = useState(today);
  const [year,setYear] = useState(() => Number(today().slice(0,4)));
  const [hidden,setHidden] = useState(false);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState('');
  const [showAllDebts,setShowAllDebts] = useState(false);
  const [invoicePeriod,setInvoicePeriod] = useState('current');
  const [dialog,setDialog] = useState<'manage'|string|null>(null);
  const sequence = useRef(0);
  const close = useCallback(() => setDialog(null),[]);
  const invalidate = useCallback(() => { sequence.current++; },[]);

  const load = useCallback(async () => {
    const request = ++sequence.current; setLoading(true);
    try {
      const session = await getSessionOnce();
      const user = session.data.session?.user;
      const profile = user ? supabase.from('pf_profiles').select('name').eq('id',user.id).maybeSingle() : Promise.resolve({data:null});
      const tables = ['pf_accounts','pf_transactions','pf_card_statement_dashboard','pf_categories','pf_debt_progress','pf_personal_loan_positions','pf_budgets','pf_recurring_templates','pf_investment_positions','pf_cost_of_living_monthly','pf_dashboard_transfers_v1','pf_projection_deferrals'] as const;
      const [values,pref,person] = await Promise.all([
        Promise.all(tables.map(table => rows<Row>(table,household.id,'*',table==='pf_cost_of_living_monthly' ? 'reference_month' : 'id'))),
        supabase.from('pf_family_preferences').select('minimum_reserve').eq('household_id',household.id).maybeSingle(),profile,
      ]);
      if(pref.error && !['42P01','PGRST205'].includes(pref.error.code))throw pref.error;
      if(request!==sequence.current)return;
      const data: DashboardData = {accounts:values[0],transactions:values[1],statements:values[2],categories:values[3],debts:values[4],loans:values[5],budgets:values[6],recurring:values[7],investmentPositions:values[8],essentialMonths:values[9],scopeTransfers:values[10],projectionDeferrals:values[11],preferences:pref.data ? [pref.data] : []};
      const rawName = str(person.data?.name) || str(user?.user_metadata?.name) || str(user?.user_metadata?.full_name) || str(user?.user_metadata?.display_name);
      setSnapshot({data,name:rawName.trim()});
      setError('');
    } catch(e) { if(request===sequence.current) { setError(errorText(e)); setSnapshot(null); } }
    finally { if(request===sequence.current)setLoading(false); }
  },[household.id]);

  useEffect(() => {
    const task=window.setTimeout(() => { try {setHidden(localStorage.getItem(`pf:dashboard-values-hidden:${household.id}`)==='true');}catch{} void load(); },0);
    const refresh=()=>{void load();};
    const storage=(e:StorageEvent)=>{if(e.key==='pf:financial-data-version')refresh();};
    const poll=window.setInterval(()=>{if(document.visibilityState==='visible')refresh();},120_000);
    window.addEventListener('pf:financial-data-changed',refresh);window.addEventListener('focus',refresh);window.addEventListener('storage',storage);
    return()=>{clearTimeout(task);window.clearInterval(poll);invalidate();window.removeEventListener('pf:financial-data-changed',refresh);window.removeEventListener('focus',refresh);window.removeEventListener('storage',storage);};
  },[load,invalidate,household.id]);

  useEffect(() => {
    const tick = () => setAsOf(today());
    const timer = window.setInterval(tick, 30_000);
    window.addEventListener('focus', tick);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', tick); };
  }, []);

  const model=useMemo(()=>{if(!snapshot)return null;try{return {value:buildModernDashboard(snapshot.data,month,asOf),error:''};}catch(e){return {value:null,error:errorText(e)};}},[snapshot,month,asOf]);
  const dashboard=model?.value;
  const annualState=useMemo(()=>{try{return {rows:snapshot ? annualDashboard(snapshot.data,year,asOf) : [],error:''};}catch(e){return {rows:[],error:errorText(e)};}},[snapshot,year,asOf]);
  const annual=annualState.rows;
  const m:Money=value=>hidden ? '••••' : value==null ? '—' : currency(value);
  const pct=(value:number|null)=>hidden ? '•••' : value==null ? '—' : new Intl.NumberFormat('pt-BR',{maximumFractionDigits:1}).format(value)+'%';
  function togglePrivacy(){setHidden(value=>{const next=!value;try{localStorage.setItem(`pf:dashboard-values-hidden:${household.id}`,String(next));}catch{}return next;});setDialog(null);}
  function chooseMonth(value:string){if(/^20\d\d-(0[1-9]|1[0-2])$/.test(value) && value<=shiftMonth(today().slice(0,7),12))setMonth(value);}
  const invoiceMonths = [...new Set((snapshot?.data.statements ?? []).filter(b=>Number(b.total_amount)>0)
    .map(b=>str(b.due_date).slice(0,7)).filter(b=>b>=asOf.slice(0,7)))].sort();
  const monthlyBills = snapshot && invoicePeriod!=='current' ? cardInvoiceSummary(snapshot.data.accounts as unknown as InvoiceAccount[],
    snapshot.data.statements as unknown as CardBill[],invoicePeriod,asOf) : null;
  const displayedBills = monthlyBills ? {remaining:monthlyBills.remaining,cards: monthlyBills.cards.map(card=>{
    const bill=card.bills.find(b=>Number(b.remaining_amount)>0) ?? card.bills.at(-1);
    return {...card, paymentState:bill ? billPaymentState(bill,snapshot!.data.transactions,asOf).state : 'empty' as const,
      nextDue:bill?.due_date ?? null,lastPaid:null,overdueRemaining:0};
  })} : dashboard?.bills;
  const selectedCard=displayedBills?.cards.find(c=>c.id===dialog);
  const debtRows=dashboard?.debts.rows.filter(d=>!d.paidOff) ?? [];
  const visibleDebts=showAllDebts ? debtRows : debtRows.slice(0,3);
  const yearOptions=snapshot ? [...new Set([Number(today().slice(0,4)),Number(today().slice(0,4))+1,...snapshot.data.transactions.map(t=>Number(str(t.occurred_on).slice(0,4))).filter(y=>y>=2000 && y<=Number(today().slice(0,4))+1)])].sort((a,b)=>b-a) : [year];
  const displayedResult=dashboard?.scenarioResults[projectionMode]??0;
  const displayedOut=dashboard?(projectionMode==='planned'?dashboard.projection.plannedOut:projectionMode==='without_debts'?dashboard.projection.withoutDebtsOut:dashboard.pendingOut):0;
  const outRatio=dashboard && dashboard.view.cashIn+dashboard.pendingIn>0 ? (dashboard.view.cashOut+displayedOut)/(dashboard.view.cashIn+dashboard.pendingIn)*100 : 0;

  return <div className={styles.root}>
    <header className={styles.header}><h1>{snapshot?.name ? `Bem-vindo, ${snapshot.name}` : 'Bem-vindo à Kyra'}</h1>
      <div className={styles.controls}>
        <button type="button" className={styles.iconButton} onClick={togglePrivacy} aria-label={hidden ? 'Mostrar valores do dashboard' : 'Ocultar valores do dashboard'}>{hidden ? <Eye size={17}/> : <EyeOff size={17}/>}</button>
        <button type="button" className={styles.iconButton} aria-label="Atualizar dashboard" disabled={loading} onClick={()=>void load()}>{loading ? <Loader2 size={17} className="animate-spin"/> : <RefreshCw size={16}/>}</button>
        <button type="button" className={styles.iconButton} aria-label={`Filtrar período, ${monthLabel(month)}`} onClick={()=>setDialog('period')}><CalendarDays size={17}/></button>
      </div>
    </header>
    {dialog==='period' && <Dialog title="Período do painel" close={close}><label>Mês de referência <input aria-label="Período do dashboard" type="month" value={month} min="2000-01" max={shiftMonth(asOf.slice(0,7),12)} onChange={e=>chooseMonth(e.target.value)}/></label><button className={styles.textButton} onClick={close}>Concluir</button></Dialog>}
    {(error || model?.error || annualState.error) && <div role="alert" className={styles.error}><strong>Não foi possível atualizar sua visão financeira.</strong><p>{error || model?.error || annualState.error}</p><button type="button" className={styles.textButton} onClick={()=>void load()}>Tentar novamente</button></div>}
    {loading && !snapshot && <div role="status" className={styles.loading}><Loader2 size={23}/>Carregando suas finanças…</div>}
    {dashboard && snapshot && <>
      <div className={styles.topGrid}>
        <section className={styles.panel} aria-label="Saldos por conta"><div className={styles.balanceTop}><p className={styles.balanceAmount} data-testid="total-money">{m(dashboard.totalMoney)}</p><p className={styles.balanceCaption}>Dinheiro em conta + crédito disponível</p><div className={styles.balanceMeta}><span>Disponível em contas<strong>{m(dashboard.view.cash)}</strong></span><span>Crédito disponível<strong>{m(dashboard.creditAvailable)}</strong></span></div></div>
          <div className={styles.accounts}>{dashboard.accounts.map(a=><Link href="/contas" key={a.id} className={styles.account} aria-label={`Conta ${a.name}`}><BankMark name={a.institution || a.name} cash={a.type==='cash'}/><div className={styles.accountName}><strong>{a.type==='cash' ? 'Em espécie' : a.institution || a.name.split(' - ')[0]}</strong><small>{a.type==='cash' ? 'Dinheiro físico' : a.scope==='business' ? 'Conta PJ' : a.name.includes(' - ') ? a.name.split(' - ').slice(1).join(' - ') : 'Conta pessoal'}</small></div><span className={styles.accountValue}>{m(a.balance)}</span></Link>)}{dashboard.accounts.length===0 && <p className={styles.empty}>Nenhuma conta ativa.</p>}</div>
        </section>
        <section className={`${styles.panel} ${styles.health}`} aria-label="Resultado do mês"><div className={styles.healthHead}><h2>Seu mês</h2><small>{monthLabel(month)}</small></div>
          <p className={`${styles.result} ${displayedResult>=0 ? styles.green : styles.red}`} data-testid="month-result">{m(displayedResult)}</p><p className={styles.resultCaption}>{dashboard.past ? 'Resultado das entradas e saídas realizadas' : `${displayedResult>=0 ? 'Sobra prevista' : 'Falta prevista'} até o fim de ${monthLabel(month).split(' de ')[0]}`}</p>
          <div className={styles.runway}><div className={styles.runwayTrack}><div className={styles.runwayFill} style={{width:Math.min(100,outRatio)+'%',background:displayedResult<0 ? '#d97f6d' : '#6558e8'}}/></div><div className={styles.runwayLabels}><span>Saídas realizadas e previstas</span><span>{dashboard.view.cashIn+dashboard.pendingIn>0 ? pct(outRatio)+' das entradas' : 'Sem entradas cadastradas'}</span></div></div>
          <div className={styles.flowGrid}><div className={styles.flowItem}><span><ArrowDownLeft size={13} className={styles.green}/>Entrou</span><strong>{m(dashboard.view.cashIn)}</strong></div><div className={styles.flowItem}><span><ArrowDownLeft size={13} className={styles.green}/>Vai entrar</span><strong>{m(dashboard.pendingIn)}</strong></div><div className={styles.flowItem}><span><ArrowUpRight size={13} className={styles.red}/>Saiu</span><strong>{m(dashboard.view.cashOut)}</strong></div><div className={styles.flowItem}><span><ArrowUpRight size={13} className={styles.red}/>Vai sair</span><strong>{m(displayedOut)}</strong></div></div>
          
          {!dashboard.past && <ProjectionPanel projection={dashboard.projection} results={dashboard.scenarioResults} mode={projectionMode} onMode={setProjectionMode} month={month} household={household.id} deferrals={snapshot.data.projectionDeferrals??[]} money={m} onSaved={()=>void load()} />}
        </section>
      </div>

      {displayedBills && <UpcomingInvoiceStrip cards={displayedBills.cards} remaining={displayedBills.remaining} hidden={hidden} money={m} onOpen={setDialog} onManage={()=>setDialog('manage')}
        periodControl={<select className={styles.billPeriod} aria-label="Mês das faturas" value={invoicePeriod} onChange={e=>setInvoicePeriod(e.target.value)}>
          <option value="current">Agora</option>{invoiceMonths.map(period=><option key={period} value={period}>{new Intl.DateTimeFormat('pt-BR',{month:'short',year:'2-digit',timeZone:'UTC'}).format(new Date(period+'-01T12:00Z'))}</option>)}
        </select>}/>}
      <FinancialAwareness health={dashboard.awareness.health} hidden={hidden} explain={()=>setDialog('health-rules')}/>

      <div className={styles.middleGrid}>
        <section className={styles.panel} aria-label="Distribuição dos gastos"><div className={styles.panelHead}><div><h2>Para onde vai seu dinheiro</h2></div><button className={styles.textButton} aria-label="Entender categorias" onClick={()=>setDialog('categories')}><Info size={15}/></button></div>
          <div className={styles.donutWrap}><div className={styles.donut}>{dashboard.spending.total>0 ? <ResponsiveContainer width="100%" height="100%" minWidth={0}><PieChart><Pie data={dashboard.spending.groups.filter(g=>g.amount>0)} dataKey="amount" nameKey="name" innerRadius="70%" outerRadius="88%" paddingAngle={3} stroke="none" isAnimationActive={false}>{dashboard.spending.groups.filter(g=>g.amount>0).map(g=><Cell key={g.id} fill={g.color}/>)}</Pie><Tooltip formatter={v=>m(Number(v))} contentStyle={{borderRadius:12,fontSize:10,border:'1px solid #e9ecf1'}}/></PieChart></ResponsiveContainer> : <div style={{width:140,height:140,border:'18px solid #eceff5',borderRadius:'50%',position:'absolute',left:'50%',top:'50%',transform:'translate(-50%,-50%)'}}/>}<div className={styles.donutCenter}><small>NO MÊS</small><strong>{m(dashboard.spending.total)}</strong></div></div><div className={styles.legend}>{dashboard.spending.groups.map(g=><div key={g.id}><div className={styles.legendLabel}><i className={styles.dot} style={{background:g.color}}/>{g.name}</div><div className={styles.legendValue}>{m(g.amount)}<span>{pct(g.percent)}</span></div></div>)}</div></div>
          <div className={styles.cost}><Home size={18} className={styles.neutral}/><div><p>Custo essencial para viver</p><small>{dashboard.cost.basis==='average' ? `Média de ${dashboard.cost.months} meses encerrados` : dashboard.cost.basis==='current' ? 'Essenciais cadastrados neste mês · sem média histórica' : 'Sem base de despesas essenciais'}</small></div><strong>{m(dashboard.cost.average)}</strong></div>
        </section>
        <div className={styles.rightStack}>
          <section className={styles.panel} aria-label="Investimentos"><div className={styles.panelHead}><h2>Investimentos</h2><TrendingUp size={17} className={styles.green}/></div><div className={styles.investmentTop}><div><small>Patrimônio investido</small><strong>{m(dashboard.investments.total)}</strong></div><div className={styles.investmentReturn}><small>Rendimento registrado</small><strong className={dashboard.investments.gain!=null && dashboard.investments.gain<0 ? styles.red : styles.green}>{m(dashboard.investments.gain)}</strong><small>{pct(dashboard.investments.percent)}</small></div></div><div className={styles.investmentMeta}><span>Capital aplicado <strong>{m(dashboard.investments.principal)}</strong></span><Link href="/contas" className={styles.textButton}>Ver aplicações<ChevronRight size={12}/></Link></div>{dashboard.investments.total>0 && !hidden && <div className={styles.allocation} role="img" aria-label="Distribuição do patrimônio por aplicação">{dashboard.investments.positions.filter(p=>p.value>0).map((p,i)=><span key={p.id} title={p.name+' · '+pct(p.value/dashboard.investments.total*100)} style={{flex:p.value,background:['#2a917c','#b39356','#6961c4','#637992'][i%4]}}/>)}</div>}<div className={styles.investmentItems}>{dashboard.investments.positions.map(p=><p key={p.id}><span>{p.name}</span><strong>{m(p.value)}</strong></p>)}{dashboard.investments.positions.length===0 && <p>Nenhuma aplicação ativa cadastrada.</p>}</div></section>
        </div>
      </div>

      <section className={`${styles.panel} ${styles.debtSection}`} aria-label="Detalhamento das dívidas"><div className={styles.panelHead}><div><h2>Dívidas</h2><p className={styles.sectionHint}>Valores registrados e encargos calculados até hoje</p></div></div>
        <div className={styles.debtSummary}><div><small>Total a pagar</small><strong>{m(dashboard.debts.remaining)}</strong></div><div><small>Total já pago</small><strong className={styles.green}>{m(dashboard.debts.paid)}</strong></div><div><small>Parcelas cadastradas</small><strong>{m(dashboard.debts.installmentTotal)}</strong></div><div className={styles.debtProgress}><small>{pct(dashboard.debts.progress)} quitado · base: pago + saldo</small><div className={styles.progress}><i style={{width:dashboard.debts.progress+'%'}}/></div></div></div>
        <div className={styles.debtTable}><div className={styles.debtColumns} aria-hidden="true"><span>Dívida / credor</span><span>Valor original</span><span>Parcela</span><span>Já pago</span><span>A pagar / progresso</span><span/></div>{visibleDebts.map(d=><details key={d.id} className={styles.debtRow}><summary><span><strong>{d.name}</strong><small>{d.description}</small></span><span>{m(d.original)}</span><span>{d.installment>0 ? m(d.installment) : 'A definir'}</span><span>{m(d.paid)}</span><span><strong>{m(d.remaining)}</strong><small>{pct(d.progress)} pago</small><span className={styles.progress} style={{display:'block'}}><i style={{width:d.progress+'%'}}/></span></span><ChevronDown size={13}/></summary><dl className={styles.debtBreakdown}><div><dt>Valor original</dt><dd>{m(d.original)}</dd></div><div><dt>Valor da parcela</dt><dd>{d.installment>0 ? m(d.installment) : 'A definir'}</dd></div><div><dt>Já pago</dt><dd>{m(d.paid)}</dd></div><div><dt>Falta pagar</dt><dd>{m(d.remaining)} · {pct(100-d.progress)}</dd></div><div><dt>Parcelas pagas / total</dt><dd>{hidden ? '•••' : d.totalInstallments ? `${d.paidInstallments ?? 0} / ${d.totalInstallments}` : 'Não informado'}</dd></div><div><dt>Juros e encargos projetados</dt><dd>{m(d.charges)}</dd></div><div><dt>Crescimento por dia</dt><dd>{m(d.dailyGrowth)}</dd></div><div><dt>Vencimento cadastrado</dt><dd>{dateLabel(d.due)}</dd></div></dl></details>)}{visibleDebts.length===0 && <p className={styles.empty}>Nenhuma dívida nesta seleção.</p>}</div><div className={styles.debtBottom}><span>{debtRows.length} {debtRows.length===1 ? 'dívida' : 'dívidas'}</span>{debtRows.length>3 ? <button type="button" className={styles.textButton} onClick={()=>setShowAllDebts(v=>!v)}>{showAllDebts ? 'Mostrar menos' : 'Ver todas as dívidas'}<ChevronDown size={13}/></button> : <Link href="/dividas" className={styles.textButton}>Gerenciar<ChevronRight size={12}/></Link>}</div>
      </section>

      <section className={`${styles.panel} ${styles.annual}`} aria-label="Visão anual"><div className={styles.panelHead}><div><h2>Seu dinheiro ao longo do ano</h2><p className={styles.sectionHint}>Entradas e saídas realizadas + previstas</p></div><label><span className={styles.screenReader}>Ano da visão anual</span><select aria-label="Ano da visão anual" className={styles.smallSelect} value={year} onChange={e=>setYear(Number(e.target.value))}>{yearOptions.map(y=><option key={y} value={y}>{y}</option>)}</select></label></div><div className={styles.annualChart}><ResponsiveContainer width="100%" height="100%" minWidth={0}><BarChart data={annual} margin={{top:15,right:8,bottom:0,left:0}}><CartesianGrid vertical={false} stroke="#eff1f5"/><XAxis dataKey="month" axisLine={false} tickLine={false} tick={{fontSize:10,fill:'#84909e'}}/><YAxis axisLine={false} tickLine={false} tick={{fontSize:9,fill:'#84909e'}} width={48} tickFormatter={v=>hidden ? '•••' : new Intl.NumberFormat('pt-BR',{notation:'compact',maximumFractionDigits:0}).format(Number(v))}/><Tooltip content={({active,payload})=>active && payload?.length ? <AnnualTooltip point={payload[0].payload as ReturnType<typeof annualDashboard>[number]} money={m}/> : null} cursor={{fill:'#f2f3f8'}}/><Bar dataKey="incoming" name="Entradas" fill="#6558e8" radius={[4,4,0,0]} maxBarSize={19} isAnimationActive={false}/><Bar dataKey="outgoing" name="Saídas" fill="#aeb8cb" radius={[4,4,0,0]} maxBarSize={19} isAnimationActive={false}/></BarChart></ResponsiveContainer></div><div className={styles.chartKeys}><span><i className={styles.dot} style={{background:'#6558e8'}}/>Entradas</span><span><i className={styles.dot} style={{background:'#aeb8cb'}}/>Saídas</span></div><p className={styles.chartNote}><Info size={13}/><span>Realizado pela data do pagamento + pendências pelo vencimento. Passe sobre as barras para conferir cada parte.{annual.some(p=>p.estimatedOut>0) ? ' O histórico inclui ajustes estimados identificados no detalhamento.' : ''}</span></p></section>

      <section className={`${styles.panel} ${styles.upcoming}`} aria-label="Próximos compromissos"><div className={styles.panelHead}><h2>No seu radar</h2><span className={styles.tinyLink}>A receber e a pagar no mês</span></div><div className={styles.upcomingGrid}>{dashboard.next.slice(0,6).map(i=><div key={i.id} className={styles.upcomingItem}><span className={styles.day}>{i.due?.slice(8,10)}<small>{i.due?.slice(5,7)}</small></span><div className={styles.upcomingName}><strong title={i.name}>{i.name}</strong><span className={i.direction==='in' ? styles.green : ''}>{i.direction==='in' ? '+ ' : ''}{m(i.amount)}</span><small>{i.direction==='in' ? 'A receber' : i.due && i.due<today() ? 'Em atraso' : 'A pagar'}</small></div></div>)}{dashboard.next.length===0 && <p className={styles.empty}>Nenhum compromisso pendente neste mês.</p>}</div></section>
      {selectedCard && !hidden && <Dialog title={`Fatura ${selectedCard.title}`} close={close}><InvoiceDetails card={selectedCard} transactions={snapshot.data.transactions} money={m} asOf={asOf}/></Dialog>}
      {dialog==='health-rules' && !hidden && <Dialog title="Entender minha saúde financeira" close={close}><HealthDetails health={dashboard.awareness.health}/></Dialog>}
      {dialog==='categories' && <Dialog title="Categorias dos gastos" close={close}><dl className={styles.groupHelp}>
        <dt>Vida pessoal</dt><dd>Moradia, alimentação, saúde, transporte e outras despesas essenciais.</dd>
        <dt>Educação e investimentos</dt><dd>Escola, cursos, livros e aportes em aplicações.</dd>
        <dt>Dívidas e juros</dt><dd>Parcelas de dívidas, financiamentos, Pix parcelado, multas e juros.</dd>
        <dt>Outros gastos</dt><dd>Demais compras e partes da fatura ainda sem detalhamento.</dd>
      </dl></Dialog>}
      {dialog==='manage' && !hidden && <Dialog title="Gerenciar faturas" close={close}><CardBillsPanel/></Dialog>}
    </>}
  </div>;
}
