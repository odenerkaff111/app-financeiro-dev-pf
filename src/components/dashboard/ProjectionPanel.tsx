'use client';
import {useState} from 'react';
import {useHousehold} from '@/contexts/HouseholdContext';
import {supabase} from '@/lib/supabase';
import {changed,errorText} from '@/lib/control/client';
import type {MonthlyProjection,ProjectionMode,Row} from '@/lib/family-finance';
const labels:Record<ProjectionMode,string>={full:'Completo',planned:'Planejado',without_debts:'Sem dívidas comuns'};
const buckets={current:'Do mês',carry:'Atrasado essencial/fatura',variable:'Estimativa variável',budget:'Orçamento restante'};
export function ProjectionPanel({projection,results,mode,onMode,month,household,deferrals,money,onSaved}:{projection:MonthlyProjection;results:Record<ProjectionMode,number>;mode:ProjectionMode;onMode:(v:ProjectionMode)=>void;month:string;household:string;deferrals:Row[];money:(v:number|null)=>string;onSaved:()=>void}){
 const {canWrite}=useHousehold();const [busy,setBusy]=useState(''),[error,setError]=useState('');
 const deferred=new Set(deferrals.filter(d=>String(d.reference_month).slice(0,7)===month).map(d=>String(d.item_key)));
 async function toggle(id:string){if(busy||!canWrite)return;setBusy(id);setError('');try{
  const q=deferred.has(id)?await supabase.from('pf_projection_deferrals').delete().eq('household_id',household).eq('reference_month',month+'-01').eq('item_key',id):await supabase.from('pf_projection_deferrals').upsert({household_id:household,reference_month:month+'-01',item_key:id},{onConflict:'household_id,reference_month,item_key',ignoreDuplicates:true});
  if(q.error)throw q.error;onSaved();changed();
 }catch(e){setError(errorText(e));}finally{setBusy('');}}
 return <div className="mt-3 space-y-3 text-xs">
  <div className="flex flex-wrap gap-1" aria-label="Cenário da projeção">{(Object.keys(labels) as ProjectionMode[]).map(key=><button key={key} type="button" aria-pressed={mode===key} onClick={()=>onMode(key)} className={'rounded-full border px-2 py-2 '+(mode===key?'bg-[#172333] text-white':'bg-white text-slate-700')}>{labels[key]}</button>)}</div>
  {mode!=='full'&&<p className="text-slate-600">Simulação — completo: <strong>{money(results.full)}</strong>. Nenhuma dívida é apagada ou marcada como paga.</p>}
  <div className="grid grid-cols-2 gap-2 text-slate-600"><span>Atrasados incluídos <strong className="block text-slate-900">{money(projection.carry)}</strong></span><span>Variáveis estimadas <strong className="block text-slate-900">{money(projection.variable)}</strong></span><span>Dívidas comuns do mês <strong className="block text-slate-900">{money(projection.ordinaryDebt)}</strong></span><span>Antigos não incluídos <strong className="block text-slate-900">{money(projection.excludedOverdue)}</strong></span></div>
  {projection.missingVariableHistory.length>0&&<p className="text-amber-800">Sem histórico suficiente: {projection.missingVariableHistory.join(', ')}. A estimativa pode estar incompleta.</p>}
  <details className="rounded-xl border p-2"><summary className="cursor-pointer font-medium">Conferir e planejar pagamentos ({projection.items.length})</summary><p className="mt-2 text-slate-500">O completo sempre inclui as obrigações atuais. Adiar só afeta o cenário planejado deste mês; não altera o vencimento nem o saldo da dívida. Estimativas não são lançamentos bancários.</p>
  {error&&<p role="alert" className="text-red-700">{error}</p>}
  <ul className="mt-2 max-h-80 overflow-auto divide-y">{projection.items.map(i=><li key={i.id} className="flex items-center gap-2 py-2"><div className="min-w-0 flex-1"><strong className="block break-words">{i.name}</strong><span className="text-slate-500">{buckets[i.bucket]} · {i.due?.split('-').reverse().join('/')}{deferred.has(i.id)?' · adiado no planejado':''}</span></div><span className="font-medium whitespace-nowrap">{money(i.amount)}</span>{canWrite&&i.deferrable&&<button type="button" disabled={!!busy} onClick={()=>void toggle(i.id)} className="rounded-md border px-2 py-2">{deferred.has(i.id)?'Incluir':'Adiar'}</button>}</li>)}</ul></details>
 </div>;
}
