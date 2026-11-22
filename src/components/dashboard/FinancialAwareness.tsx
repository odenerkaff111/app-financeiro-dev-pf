'use client';

import { Info, ReceiptText, ShieldCheck } from 'lucide-react';
import { dateLabel } from '@/lib/control/client';
import { monthLabel } from '@/lib/card-statements';
import type { ChargeEntry, ChargeSummary, FinancialHealth } from '@/lib/dashboard/financial-awareness';
import styles from './financial-awareness.module.css';

type Money = (cents: number | null) => string;
const colors = { critical: '#b34843', attention: '#a87516', balanced: '#53815a', healthy: '#23755c', unknown: '#788492' };

function Gauge({ health, hidden }: { health: FinancialHealth; hidden: boolean }) {
  const score = hidden ? null : health.score;
  const point = (value: number, r = 108) => {
    const angle = Math.PI * (1 - value / 100);
    return [140 + r * Math.cos(angle), 140 - r * Math.sin(angle)];
  };
  const tip = score == null ? null : point(score, 79);
  return <div className={styles.gauge}>
    <svg viewBox="0 0 280 160" role="img" aria-label={hidden ? 'Saúde financeira oculta' : score == null ? 'Saúde financeira sem dados suficientes' : `Saúde financeira ${score} de 100, ${health.category}`}>
      <path d="M32 140 A108 108 0 0 1 248 140" fill="none" stroke="#edf0f3" strokeWidth="26" strokeLinecap="round"/>
      {!hidden && [
        { from: 0, to: 40, color: '#dfaaa7' }, { from: 40, to: 60, color: '#eac46d' },
        { from: 60, to: 80, color: '#c3d79e' }, { from: 80, to: 100, color: '#8bbba9' },
      ].map(s => { const a = point(s.from + 1), b = point(s.to - 1); return <path key={s.from} d={`M${a.join(' ')} A108 108 0 0 1 ${b.join(' ')}`} fill="none" stroke={s.color} strokeWidth="17"/>; })}
      {tip && <><line x1="140" y1="140" x2={tip[0]} y2={tip[1]} stroke="#172331" strokeWidth="4" strokeLinecap="round"/><circle cx="140" cy="140" r="12" fill="white" stroke="#e8e9ec" strokeWidth="2"/><circle cx="140" cy="140" r="6" fill="#172331"/><circle cx="140" cy="140" r="2" fill="#c8a15a"/></>}
    </svg>
    <p className={styles.scoreNumber}>{hidden ? '••' : score ?? '—'}<span>/100</span></p>
    <p className={styles.band} style={{ color: hidden ? colors.unknown : colors[health.tone] }}>{hidden ? 'Valores ocultos' : health.category}</p>
  </div>;
}

export function FinancialAwareness({ health, charges, hidden, money, explain, showCharges }: {
  health: FinancialHealth; charges: ChargeSummary; hidden: boolean; money: Money; explain: () => void; showCharges: () => void;
}) {
  return <div className={styles.grid}>
    <section className={styles.panel} aria-label="Saúde financeira">
      <div className={styles.heading}><div><h2>Saúde financeira</h2><p>Posição atual · {dateLabel(health.today)}</p></div><ShieldCheck size={18}/></div>
      <div className={styles.healthBody}><Gauge health={health} hidden={hidden}/><div className={styles.insights}>
        {hidden ? <p>Mostre os valores para conferir a classificação e os próximos passos.</p> : health.insights.slice(0, 2).map(i => <div key={i.id}><h3>{i.title}</h3><p>{i.detail}</p></div>)}
      </div></div>
      <div className={styles.foot}><span>{health.warnings.length ? 'Leitura parcial dos registros' : 'Baseado nos seus registros'}</span><button type="button" onClick={explain} disabled={hidden}><Info size={14}/>Entender minha nota</button></div>
    </section>
    <section className={styles.panel} aria-label="Juros e encargos">
      <div className={styles.heading}><div><h2>Juros e encargos</h2><p>O custo extra de antecipar ou atrasar pagamentos</p></div><ReceiptText size={18}/></div>
      <div className={styles.costBody}><p className={styles.period}>Já pagos em {monthLabel(charges.month)}</p><p className={styles.costNumber} data-testid="interest-paid">{money(charges.paid)}</p><p className={styles.costCaption}>Dinheiro que saiu em encargos identificados.</p>
        <div className={styles.futureCost}><span>Contratados, ainda a pagar<small>Todos os vencimentos em aberto</small></span><strong data-testid="interest-pending">{money(charges.pending)}</strong></div>
      </div>
      <div className={styles.foot}><span>{charges.unknownCount ? 'Há operações sem encargos discriminados' : 'Componentes das despesas registradas'}</span><button type="button" onClick={showCharges} disabled={hidden}>Conferir valores</button></div>
    </section>
  </div>;
}

export function HealthDetails({ health }: { health: FinancialHealth }) {
  return <div className={styles.details}>
    <p>Este indicador pessoal ajuda a acompanhar os hábitos e compromissos registrados. Não é um score de crédito bancário nem uma previsão de inadimplência.</p>
    <p><strong>{health.version}</strong> · posição de {dateLabel(health.today)} · histórico desde {dateLabel(health.since)} · compromissos até {dateLabel(health.horizon)}.</p>
    <div className={styles.bands}><span>0–39 · Crítica</span><span>40–59 · Atenção</span><span>60–79 · Em equilíbrio</span><span>80–100 · Saudável</span></div>
    <ul className={styles.rules}>{health.pillars.map(p => <li key={p.id}><div><strong>{p.name}</strong><span>{p.points == null ? 'Sem base' : new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(p.points)} / {p.max} pontos</span></div><p>{p.detail}</p><small>{p.rule}</small></li>)}</ul>
    <p>A nota é a soma dos pontos, de 0 a 100. Quando falta base para uma regra, os pesos conhecidos são normalizados. São necessários pelo menos 70 pontos de pesos com dados, três movimentações recentes e uma conta ativa para mostrar a nota.</p>
    <p>Pendências vencidas ou cobertura insuficiente limitam a nota a 59. Um atraso de 30 dias ou mais, ou limite de cartão próprio negativo, limita a nota a 39. A ausência de lançamentos não comprova ausência de dívida.</p>
    {health.warnings.length > 0 && <div className={styles.notice}><strong>O que pode afetar esta leitura</strong><ul>{health.warnings.map(w => <li key={w}>{w}</li>)}</ul></div>}
    <h3>Próximos passos</h3><ul className={styles.steps}>{health.insights.map(i => <li key={i.id}><strong>{i.title}</strong><p>{i.detail}</p></li>)}</ul>
    <p className={styles.small}>A nota usa a posição de hoje mesmo quando você consulta outro mês. O mês selecionado controla os encargos pagos e os demais indicadores mensais.</p>
  </div>;
}

function ChargeList({ entries, money, paid }: { entries: ChargeEntry[]; money: Money; paid: boolean }) {
  return entries.length ? <ul className={styles.chargeList}>{entries.map(e => <li key={e.id}><div><strong>{e.name}</strong><small>{paid ? 'Pago em ' + dateLabel(e.day) : 'Vence ' + dateLabel(e.due)}{e.installment ? ` · Parcela ${e.installment}` : ''}</small><small>{e.source}</small></div><span>{money(e.amount)}</span></li>)}</ul> : <p className={styles.empty}>Nenhum encargo identificado nesta seleção.</p>;
}

export function ChargeDetails({ charges, money }: { charges: ChargeSummary; money: Money }) {
  return <div className={styles.details}>
    <p>Os valores abaixo já estão dentro das compras, parcelas ou contas. Este indicador não cria outra despesa.</p>
    <h3>Pagos em {monthLabel(charges.month)} · {money(charges.paid)}</h3><ChargeList entries={charges.paidEntries} money={money} paid/>
    <h3>Contratados, ainda a pagar · {money(charges.pending)}</h3><p>Inclui os encargos das parcelas futuras e vencidas ainda abertas, independentemente do filtro mensal. O valor emprestado não é contado como juros.</p><ChargeList entries={charges.pendingEntries} money={money} paid={false}/>
    <div className={styles.notice}><strong>Como os valores são identificados</strong><p>Usamos encargos discriminados, valores confirmados de atraso e lançamentos na categoria de juros e multas. Encargos totais de um parcelamento são divididos entre as parcelas, com ajuste de centavos. O pagamento da fatura não é somado novamente aos seus itens.</p><p>Juros, multas, tarifas e IOF podem aparecer juntos quando o comprovante informa apenas o custo total. A diferença entre o valor previsto e o pago não é presumida como juros sem confirmação.</p>{charges.unknownCount > 0 && <p>{charges.unknownCount} operação(ões) relevantes não têm uma separação suficiente dos encargos. O total real pode ser maior; confira o comprovante e registre a composição.</p>}</div>
  </div>;
}
