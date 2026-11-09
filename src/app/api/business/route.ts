import {businessAccess,businessData,businessJson,companyInput} from '@/lib/business/server';
import {familyFailure,FamilyError,uuid} from '@/lib/family-server';
export const runtime='nodejs';
export async function GET(request:Request){try{const a=await businessAccess(request);return businessJson(await businessData(a.db,a.household));}catch(e){return familyFailure(e);}}
export async function POST(request:Request){try{
 if(Number(request.headers.get('content-length')??0)>40000)throw new FamilyError('Dados muito grandes.',413);
 const a=await businessAccess(request,true),body=await request.json();if(!body||typeof body!=='object'||!body.payload||typeof body.payload!=='object'||Array.isArray(body.payload))throw new FamilyError('Dados inválidos.');
 const p=body.payload;
 if(body.action==='company'){
  const existing=await a.db.from('pf_business_companies').select('id').eq('household_id',a.household).maybeSingle();if(existing.error)throw new FamilyError('Não foi possível consultar o perfil.');const payload=companyInput(p);const result=existing.data?await a.db.from('pf_business_companies').update(payload).eq('id',existing.data.id).eq('household_id',a.household).select().single():await a.db.from('pf_business_companies').insert({household_id:a.household,...payload}).select().single();if(result.error)throw new FamilyError('Não foi possível salvar o perfil: '+result.error.message);return businessJson({result:result.data});
 }
 if(body.action==='refresh_sources'){
  const result=await a.db.rpc('pf_business_request_sources_v1',{p_household:a.household});if(result.error)throw new FamilyError(result.error.message);return businessJson({result:result.data});
 }
 if(body.action==='generate_recurring'){
  const result=await a.db.rpc('pf_business_generate_recurring_v1',{p_household:a.household});if(result.error)throw new FamilyError(result.error.message);return businessJson({result:result.data});
 }
 if(body.action==='account'){
  if(!['checking','savings','cash','wallet','credit_card'].includes(p.type)||typeof p.name!=='string'||!p.name.trim())throw new FamilyError('Informe nome e tipo da conta.');
  const balance=Number(p.balance??0),credit=Number(p.credit_limit??0),available=Number(p.available_credit??0);
  if(![balance,credit,available].every(Number.isFinite)||credit<0||available<0||available>credit)throw new FamilyError('Confira saldo e limite.');
  if(p.type==='credit_card'&&(!Number.isInteger(Number(p.closing_day))||!Number.isInteger(Number(p.due_day))||Number(p.closing_day)<1||Number(p.closing_day)>31||Number(p.due_day)<1||Number(p.due_day)>31))throw new FamilyError('Informe fechamento e vencimento entre 1 e 31.');
  if(!uuid(body.requestId))throw new FamilyError('Identificador obrigatório.');
  const result=await a.db.rpc('pf_business_account_v1',{p_household:a.household,p_payload:p,p_request:body.requestId});if(result.error)throw new FamilyError(result.error.message);return businessJson({result:result.data});
 }
 if(!['entry','settle','card_purchase','pay_card','debt','debt_pay','transfer','invoice_save','archive_invoice','quote_save','task_save','task_done','cancel_entry','stop_recurring'].includes(body.action)||!uuid(body.requestId))throw new FamilyError('Operação inválida.');
 const result=await a.db.rpc('pf_business_command_v1',{p_household:a.household,p_action:body.action,p_payload:p,p_request:body.requestId});if(result.error)throw new FamilyError(result.error.message);return businessJson({result:result.data});
 }catch(e){return familyFailure(e);}}
