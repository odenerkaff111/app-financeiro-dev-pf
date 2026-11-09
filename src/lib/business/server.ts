import 'server-only';
import {familyAuthorize,familyRows,FamilyError,familyJson} from '@/lib/family-server';
import type {SupabaseClient} from '@supabase/supabase-js';
import {type Row,type BusinessData,docId,validCnpj} from './core';
export const BUSINESS_BUCKET='kyra-business-private';
export const businessJson=familyJson;
export async function businessAccess(request:Request,write=false){return familyAuthorize(request,new URL(request.url).searchParams.get('household'),write);}
export async function businessData(db:SupabaseClient,household:string):Promise<BusinessData>{
 const tables=['pf_business_companies','pf_accounts','pf_transactions','pf_business_debt_progress_v1','pf_business_invoices','pf_business_files','pf_business_tasks','pf_business_quotes','pf_recurring_templates','pf_card_statement_dashboard'];
 const values=await Promise.all(tables.map(t=>familyRows(db,t,household,'raw')));
 const accounts=values[1].filter(a=>a.account_scope==='business'),ids=new Set(accounts.map(a=>String(a.id)));
 const [sources,items,checks]=await Promise.all([
  db.from('pf_business_sources').select('id,title,url,last_attempt_at,last_success_at,status,last_error,coverage').order('id'),
  db.from('pf_business_official_items').select('*').order('due_on',{ascending:false,nullsFirst:false}).limit(1000),
  db.from('pf_business_source_checks').select('id,source_id,url,status,queued_at,finished_at,error').order('queued_at',{ascending:false}).limit(200),
 ]);
 if(sources.error||items.error||checks.error)throw new FamilyError('O calendário fiscal ainda não está instalado. Confira os SQLs do pacote.',503);
 const health=(sources.data??[]).map(source=>{const start=source.last_attempt_at?new Date(source.last_attempt_at).getTime()-1000:Infinity;const failures=(checks.data??[]).filter(c=>c.source_id===source.id&&new Date(c.queued_at).getTime()>=start&&['error','parse_error','timeout'].includes(c.status));return failures.length?{...source,status:'error',last_error:`Consulta parcial: ${failures.length} página(s) falharam. Último erro: ${String(failures[0].error??'Fonte indisponível.')}`} :source;});
 return{company:values[0][0]??null,accounts,transferTargets:values[1].filter(a=>a.is_active&&['checking','savings','cash','wallet'].includes(String(a.type))).map(a=>({id:a.id,name:a.name,type:a.type,account_scope:a.account_scope})),transactions:values[2].filter(t=>t.financial_scope==='business'),debts:values[3],invoices:values[4],files:values[5],tasks:values[6],quotes:values[7],recurring:values[8].filter(r=>r.financial_scope==='business'),statements:values[9].filter(s=>ids.has(String(s.account_id))),sources:health,officialItems:items.data??[],sourceChecks:checks.data??[]};
}
export function companyInput(p:Row){
 const id=docId(String(p.cnpj??''));if(id&&!validCnpj(id))throw new FamilyError('Confira o CNPJ e seus dígitos verificadores.');
 const name=String(p.name??'').trim();if(!name||name.length>160)throw new FamilyError('Informe o nome da empresa.');
 const regime=String(p.tax_regime??'unknown');if(!['unknown','simples','mei','presumido','real'].includes(regime))throw new FamilyError('Regime inválido.');
 return{name,cnpj:id||null,opened_on:p.opened_on||null,municipality:String(p.municipality??'').trim()||null,state:String(p.state??'').toUpperCase()||null,tax_regime:regime,regime_since:p.regime_since||null,reported_cnpj_status:p.reported_cnpj_status??'unknown',status_source:'user_report',status_checked_on:p.status_checked_on||null,notes:String(p.notes??'').slice(0,4000)};
}
