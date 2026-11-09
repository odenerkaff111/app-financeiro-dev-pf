import {createHash} from 'node:crypto';
import {businessAccess,BUSINESS_BUCKET} from '@/lib/business/server';
import {familyFailure,FamilyError} from '@/lib/family-server';
import {safeCsv} from '@/lib/business/core';
import {zipFiles} from '@/lib/business/zip';
export const runtime='nodejs';
export async function GET(request:Request){try{
 const a=await businessAccess(request),q=new URL(request.url).searchParams,month=q.get('month'),format=q.get('format')??'csv';
 if(month&&!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw new FamilyError('Período inválido.');if(!['csv','zip','ledger'].includes(format))throw new FamilyError('Formato inválido.');
 const decimal=(v:unknown)=>Number(v??0).toFixed(2).replace('.',',');
 const ledger=async()=>{let request=a.db.from('pf_transactions').select('*').eq('household_id',a.household).eq('financial_scope','business').order('occurred_on').limit(10001);if(month){const end=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).toISOString().slice(0,10);request=request.gte('occurred_on',month+'-01').lte('occurred_on',end);}const r=await request;if(r.error)throw new FamilyError('Não consegui consultar as movimentações.');if((r.data??[]).length>10000)throw new FamilyError('Selecione um período menor.',413);return safeCsv([['ID','Tipo','Situação','Descrição','Fornecedor/cliente','Data do registro','Data do pagamento','Vencimento','Valor','Conta de origem','Conta de destino','Dívida','Fatura'],...(r.data??[]).map(t=>[t.id,t.type,t.status,t.description,t.merchant,t.occurred_on,t.paid_at,t.due_date,decimal(t.amount),t.account_id,t.destination_account_id,t.debt_id,t.card_statement_id])]);};
 if(format==='ledger')return new Response(await ledger(),{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="movimentacoes-pj-${month??'historico'}.csv"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
 let query=a.db.from('pf_business_invoices').select('*').eq('household_id',a.household).order('issued_on').limit(10001);
 if(month)query=query.gte('reference_month',month+'-01').lte('reference_month',month+'-28');
 const result=await query;if(result.error)throw new FamilyError('Não consegui consultar as notas.');const notes=result.data??[];if(notes.length>10000)throw new FamilyError('Selecione um período menor para exportar.',413);
 const csv=safeCsv([['Direção','Modelo','Número','Série','Emissão','Competência','Contraparte','CPF/CNPJ','Valor bruto','Retenções','Valor líquido','Situação','Arquivada','Movimentação vinculada'],...notes.map(n=>[n.direction,n.model,n.number,n.series,n.issued_on,n.reference_month,n.counterparty,n.counterparty_tax_id,decimal(n.gross_amount),decimal(n.withheld_amount),decimal(n.net_amount),n.status,n.archived_at?'Sim':'Não',n.ledger_transaction_id])]);
 let bytes:Uint8Array=new TextEncoder().encode(csv),name=`notas-pj-${month??'historico'}.csv`,mime='text/csv; charset=utf-8';
 if(format==='zip'){
  const files=notes.length?await a.db.from('pf_business_files').select('*').eq('household_id',a.household).in('invoice_id',notes.map(n=>n.id)):{data:[],error:null};if(files.error)throw new FamilyError('Não consegui consultar os arquivos.');
  if((files.data??[]).length>100||(files.data??[]).reduce((n,f)=>n+Number(f.size),0)>50*1024*1024)throw new FamilyError('Selecione um período menor: cada ZIP comporta até 100 arquivos e 50 MB.',413);
  const entries:{name:string;bytes:Uint8Array}[]=[{name:'notas.csv',bytes:new TextEncoder().encode(csv)},{name:'movimentacoes.csv',bytes:new TextEncoder().encode(await ledger())},{name:'LEIA-ME.txt',bytes:new TextEncoder().encode('Arquivo fiscal PJ. PDFs e XMLs preservam os bytes originais. Notas são filtradas pela competência; movimentações, pela data do registro, com pagamento e vencimento em colunas próprias. Inclui notas canceladas e arquivadas e movimentos cancelados para conferência histórica. Não representa certidão de regularidade nem comprova entrega de declarações. Meses sem arquivos precisam ser conferidos nas fontes oficiais.')}];
  for(const f of files.data??[]){const file=await a.db.storage.from(BUSINESS_BUCKET).download(f.path);if(file.error||!file.data)throw new FamilyError('Um arquivo não pôde ser baixado. O ZIP não foi entregue incompleto.',503);const b=new Uint8Array(await file.data.arrayBuffer());if(createHash('sha256').update(b).digest('hex')!==f.sha256)throw new FamilyError('A integridade de um arquivo divergiu. Confira o original.',503);const inv=notes.find(n=>n.id===f.invoice_id);entries.push({name:`${inv?.reference_month.slice(0,7)??'sem-competencia'}/${String(inv?.number??f.invoice_id).replace(/[^A-Za-z0-9_-]/g,'_')}/${f.id}-${String(f.name).replace(/[^A-Za-z0-9._-]/g,'_')}`,bytes:b});}
  bytes=new Uint8Array(zipFiles(entries));name=`arquivo-fiscal-pj-${month??'historico'}.zip`;mime='application/zip';
 }
 return new Response(new Uint8Array(bytes),{headers:{'Content-Type':mime,'Content-Disposition':`attachment; filename="${name}"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
 }catch(e){return familyFailure(e);}}
