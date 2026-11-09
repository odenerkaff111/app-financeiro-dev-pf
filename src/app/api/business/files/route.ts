import {createHash,randomUUID} from 'node:crypto';
import {businessAccess,BUSINESS_BUCKET} from '@/lib/business/server';
import {familyFailure,familyJson,FamilyError,uuid} from '@/lib/family-server';
import {validateFiscalFile} from '@/lib/business/core';
export const runtime='nodejs';
export async function POST(request:Request){try{
 if(Number(request.headers.get('content-length')??0)>11000000)throw new FamilyError('Cada arquivo deve ter até 10 MB.',413);
 const a=await businessAccess(request,true),form=await request.formData(),invoice=form.get('invoiceId'),file=form.get('file');
 if(!uuid(invoice)||!(file instanceof File)||file.name.length>180)throw new FamilyError('Selecione a nota e um arquivo PDF/XML.');
 const inv=await a.db.from('pf_business_invoices').select('id').eq('id',invoice).eq('household_id',a.household).maybeSingle();if(inv.error||!inv.data)throw new FamilyError('Nota fiscal não encontrada.',404);
 const bytes=new Uint8Array(await file.arrayBuffer());let kind;try{kind=validateFiscalFile(file.name,file.type,bytes);}catch(e){throw new FamilyError(e instanceof Error?e.message:'Arquivo inválido.');}
 const hash=createHash('sha256').update(bytes).digest('hex');
 const duplicate=await a.db.from('pf_business_files').select('*').eq('invoice_id',invoice).eq('household_id',a.household).eq('sha256',hash).maybeSingle();if(duplicate.error)throw new FamilyError('Não consegui conferir os anexos.');if(duplicate.data)return familyJson({file:duplicate.data,duplicate:true});
 const id=randomUUID(),path=`${a.household}/${invoice}/${id}.${kind.extension}`;
 const uploaded=await a.db.storage.from(BUSINESS_BUCKET).upload(path,bytes,{contentType:kind.mime,upsert:false});if(uploaded.error)throw new FamilyError('Não foi possível guardar o arquivo privado. Confira as permissões de armazenamento.',503);
 const record={id,household_id:a.household,invoice_id:invoice,name:file.name,path,mime:kind.mime,size:bytes.length,sha256:hash};
 const saved=await a.db.from('pf_business_files').insert(record).select().single();
 if(saved.error){await a.db.storage.from(BUSINESS_BUCKET).remove([path]);throw new FamilyError('Não foi possível vincular o arquivo. A nota foi preservada; tente anexar novamente.',503);}
 return familyJson({file:saved.data});
 }catch(e){return familyFailure(e);}}
export async function GET(request:Request){try{
 const a=await businessAccess(request),id=new URL(request.url).searchParams.get('id');if(!uuid(id))throw new FamilyError('Arquivo inválido.');
 const record=await a.db.from('pf_business_files').select('path,name,mime,sha256').eq('id',id).eq('household_id',a.household).maybeSingle();if(record.error||!record.data)throw new FamilyError('Arquivo não encontrado.',404);
 const file=await a.db.storage.from(BUSINESS_BUCKET).download(record.data.path);if(file.error||!file.data)throw new FamilyError('Não foi possível baixar o arquivo.',503);
 const bytes=new Uint8Array(await file.data.arrayBuffer());if(createHash('sha256').update(bytes).digest('hex')!==record.data.sha256)throw new FamilyError('O arquivo divergiu da integridade registrada. Confira o original.',503);
 return new Response(bytes,{headers:{'Content-Type':record.data.mime,'Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(record.data.name)}`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
 }catch(e){return familyFailure(e);}}
