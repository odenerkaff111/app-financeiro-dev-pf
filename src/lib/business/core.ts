export type Row=Record<string,unknown>;
export type BusinessData={company:Row|null;accounts:Row[];transferTargets:Row[];transactions:Row[];debts:Row[];invoices:Row[];files:Row[];tasks:Row[];quotes:Row[];recurring:Row[];statements:Row[];sources:Row[];officialItems:Row[];sourceChecks:Row[]};
export const text=(v:unknown)=>typeof v==='string'?v:'';
export function cents(v:unknown){const n=Number(v??0);if(!Number.isFinite(n))throw new Error('Valor financeiro inválido.');return Math.round(n*100);}
export const brl=(v:unknown)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(v??0));
export const moneyInput=(v:string)=>{const s=v.trim().replace(/R\$|\s/g,'');const n=Number(s.includes(',')?s.replace(/\./g,'').replace(',','.'):s);if(!s||!Number.isFinite(n))throw new Error('Informe um valor válido.');return Math.round(n*100)/100;};
export const day=(v:unknown)=>text(v).slice(0,10);
export const dateLabel=(v:unknown)=>day(v)?day(v).split('-').reverse().join('/'):'Não informado';
export const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export const metadata=(r:Row)=>(r.metadata&&typeof r.metadata==='object'?r.metadata:{}) as Row;
export const BANK_TYPES=['checking','savings','cash','wallet'];
export const isPending=(r:Row)=>['planned','overdue'].includes(text(r.status))&&!metadata(r).settlement_completed;
export function businessSummary(data:BusinessData,month:string){
 const active=data.accounts.filter(a=>a.is_active),banks=active.filter(a=>BANK_TYPES.includes(text(a.type)));
 const period=data.transactions.filter(t=>t.status!=='cancelled'&&!metadata(t).settlement_completed);
 const paid=period.filter(t=>t.status==='paid'&&(text(t.paid_at)?new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit'}).format(new Date(text(t.paid_at))):day(t.occurred_on).slice(0,7))===month);
 const forecast=period.filter(t=>isPending(t)&&day(t.due_date).startsWith(month));
 const sum=(rows:Row[])=>rows.reduce((n,r)=>n+cents(r.amount),0)/100;
 const bills=data.statements.filter(s=>day(s.due_date).startsWith(month));
 const debtIds=new Set(data.debts.map(d=>text(d.id)));
 const regular=forecast.filter(t=>!t.card_statement_id&&!debtIds.has(text(t.debt_id)));
 return{balance:banks.reduce((n,r)=>n+cents(r.balance),0)/100,
  credit:active.filter(a=>a.type==='credit_card').reduce((n,a)=>n+cents(a.available_credit),0)/100,
  received:sum(paid.filter(t=>t.type==='income')),paid:sum(paid.filter(t=>(['expense','debt_payment'].includes(text(t.type))&&!t.card_statement_id)||(t.type==='transfer'&&metadata(t).origin==='card_statement_payment'))),transferred:sum(paid.filter(t=>t.type==='transfer'&&metadata(t).origin!=='card_statement_payment'&&!data.accounts.some(a=>a.id===t.destination_account_id))),borrowed:sum(paid.filter(t=>t.type==='debt_received')),
  expected:sum(regular.filter(t=>t.type==='income')),payable:sum(forecast.filter(t=>t.type==='expense'&&!t.card_statement_id))+bills.reduce((n,r)=>n+Number(r.remaining_amount??0),0),
  debt:data.debts.filter(d=>d.status!=='cancelled').reduce((n,d)=>n+cents(d.projected_balance??d.current_balance),0)/100,
  overdue:period.filter(t=>isPending(t)&&day(t.due_date)<today()),
 };
}
export function invoiceState(i:Row,transactions:Row[]){
 if(i.status==='cancelled')return 'Cancelada';if(i.status==='replaced')return 'Substituída';if(i.status==='draft')return 'Rascunho';
 const linked=transactions.find(t=>t.id===i.ledger_transaction_id);if(linked&&cents(linked.amount)!==cents(i.net_amount))return 'Valor a conferir';return linked?.status==='paid'?(i.direction==='issued'?'Recebida':'Paga'):linked?'Pendente':'Sem vínculo financeiro';
}
export function coverage(invoices:Row[],month:string){const docs=invoices.filter(i=>i.direction==='issued'&&i.status==='issued'&&!i.archived_at&&day(i.reference_month).startsWith(month));return{count:docs.length,gross:docs.reduce((n,i)=>n+cents(i.gross_amount),0)/100,net:docs.reduce((n,i)=>n+cents(i.net_amount),0)/100};}
export function safeCsv(rows:unknown[][]){return '\uFEFF'+rows.map(row=>row.map(v=>{let s=String(v??'');if(/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}).join(';')).join('\r\n');}
export function docId(v:string){return v.replace(/[^A-Za-z0-9]/g,'').toUpperCase();}
export function validCnpj(v:string){
 const s=docId(v);if(!/^[A-Z0-9]{12}[0-9]{2}$/.test(s)||/^(.)\1+$/.test(s))return false;
 const digit=(base:string)=>{let w=2,total=0;for(let i=base.length-1;i>=0;i--){total+=(base.charCodeAt(i)-48)*w;w=w===9?2:w+1;}const rest=total%11;return rest<2?'0':String(11-rest);};
 return digit(s.slice(0,12))===s[12]&&digit(s.slice(0,13))===s[13];
}
export function nextCardDue(purchase:string,closing:number,dueDay:number){const date=new Date(purchase+'T12:00:00Z');const y=date.getUTCFullYear(),m=date.getUTCMonth();let target=m+(date.getUTCDate()>closing?1:0)+(dueDay<=closing?1:0);let d=new Date(Date.UTC(y,target,Math.min(dueDay,new Date(Date.UTC(y,target+1,0)).getUTCDate())));if(d.toISOString().slice(0,10)<purchase)d=new Date(Date.UTC(y,target+1,Math.min(dueDay,new Date(Date.UTC(y,target+2,0)).getUTCDate())));return d.toISOString().slice(0,10);}
export function validateFiscalFile(name:string,mime:string,bytes:Uint8Array){
 if(!bytes.length||bytes.length>10485760)throw new Error('Cada arquivo deve ter até 10 MB.');
 const ext=name.split('.').pop()?.toLowerCase();const start=new TextDecoder().decode(bytes.slice(0,500)).replace(/^\uFEFF/,'').trimStart();
 if(ext==='pdf'&&mime==='application/pdf'&&start.startsWith('%PDF-'))return {extension:'pdf',mime:'application/pdf'};
 if(ext==='xml'&&['application/xml','text/xml','application/octet-stream',''].includes(mime)){
  const raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  if(!raw.trimStart().replace(/^\uFEFF/,'').startsWith('<')||/<!DOCTYPE|<!ENTITY/i.test(raw)||!/<(?:[\w.-]+:)?(?:NFe|nfeProc|CompNfse|Nfse|NFSe|NFSeSubstituida|EnviarLoteRpsEnvio|ConsultarNfseResposta|DPS|nfse|infNFSe|CompNfseNacional)\b/i.test(raw))throw new Error('XML fiscal não reconhecido. Envie o XML original da NF-e ou NFS-e, sem DTD ou entidades externas.');
  return{extension:'xml',mime:'application/xml'};
 }
 throw new Error('Envie PDF ou XML fiscal original.');
}
