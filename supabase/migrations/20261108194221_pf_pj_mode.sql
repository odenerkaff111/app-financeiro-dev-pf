-- PF and PJ share authentication, never a consolidated financial dashboard.
alter table public.pf_debts add column if not exists financial_scope text not null default 'personal' check(financial_scope in ('personal','business'));
alter table public.pf_recurring_templates add column if not exists financial_scope text not null default 'personal' check(financial_scope in ('personal','business'));
update public.pf_recurring_templates r set financial_scope='business' where r.account_id in(select id from public.pf_accounts where account_scope='business');

create table public.pf_business_companies(
 id uuid primary key default gen_random_uuid(), household_id uuid not null unique references public.pf_households(id),
 created_by uuid not null default auth.uid(), name text not null default 'Minha empresa' check(length(name) between 1 and 160),
 cnpj text check(cnpj is null or cnpj ~ '^[A-Z0-9]{12}[0-9]{2}$'), opened_on date, municipality text, state text check(state is null or state ~ '^[A-Z]{2}$'),
 tax_regime text not null default 'unknown' check(tax_regime in('unknown','simples','mei','presumido','real')),
 regime_since date, reported_cnpj_status text not null default 'unknown' check(reported_cnpj_status in('unknown','active','inapt','suspended','closed')),
 status_source text not null default 'user_report', status_checked_on date, notes text,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create table public.pf_business_invoices(
 id uuid primary key default gen_random_uuid(),household_id uuid not null references public.pf_households(id),created_by uuid not null default auth.uid(),
 direction text not null check(direction in('issued','received')),model text not null default 'NFS-e' check(length(model)<=30),
 number text not null check(length(number) between 1 and 80),series text not null default '' check(length(series)<=40),
 issuer_tax_id text not null default '' check(length(issuer_tax_id)<=14),counterparty text not null check(length(counterparty) between 1 and 180),
 counterparty_tax_id text check(counterparty_tax_id is null or counterparty_tax_id ~ '^([0-9]{11}|[A-Z0-9]{12}[0-9]{2})$'),
 issued_on date not null,reference_month date not null check(extract(day from reference_month)=1),due_on date,
 gross_amount numeric(14,2) not null check(gross_amount>0),withheld_amount numeric(14,2) not null default 0 check(withheld_amount>=0 and withheld_amount<=gross_amount),
 net_amount numeric(14,2) generated always as(gross_amount-withheld_amount) stored,
 status text not null default 'issued' check(status in('draft','issued','cancelled','replaced')),
 access_key text check(access_key is null or length(access_key)<=100),service_description text,
 ledger_transaction_id uuid references public.pf_transactions(id),notes text,archived_at timestamptz,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 unique(id,household_id),unique(household_id,direction,model,number,series,issuer_tax_id)
);
create table public.pf_business_files(
 id uuid primary key default gen_random_uuid(),household_id uuid not null,invoice_id uuid not null,
 created_by uuid not null default auth.uid(),name text not null check(length(name) between 1 and 180),
 path text not null unique,mime text not null check(mime in('application/pdf','application/xml','text/xml')),
 size integer not null check(size>0 and size<=10485760),sha256 text not null check(sha256 ~ '^[a-f0-9]{64}$'),
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 foreign key(invoice_id,household_id) references public.pf_business_invoices(id,household_id),unique(invoice_id,sha256)
);
create table public.pf_business_tasks(
 id uuid primary key default gen_random_uuid(),household_id uuid not null references public.pf_households(id),created_by uuid not null default auth.uid(),
 title text not null check(length(title) between 1 and 200),kind text not null default 'other' check(kind in('tax','declaration','regularization','other')),
 due_on date not null,status text not null default 'open' check(status in('open','done','cancelled')),
 amount numeric(14,2) check(amount is null or amount>=0),ledger_transaction_id uuid references public.pf_transactions(id),
 source_url text,notes text,official_item_id uuid,completed_at timestamptz,created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create table public.pf_business_quotes(
 id uuid primary key default gen_random_uuid(),household_id uuid not null references public.pf_households(id),created_by uuid not null default auth.uid(),
 supplier text not null check(length(supplier) between 1 and 160),description text not null check(length(description) between 1 and 500),
 amount numeric(14,2) not null check(amount>=0),status text not null default 'quoted' check(status in('quoted','contracted','declined')),
 due_on date,installments integer not null default 1 check(installments between 1 and 120),
 notes text,ledger_transaction_id uuid references public.pf_transactions(id),debt_id uuid references public.pf_debts(id),created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);

create index pf_business_invoice_period_idx on public.pf_business_invoices(household_id,reference_month,issued_on);
create index pf_business_files_invoice_idx on public.pf_business_files(household_id,invoice_id);
create index pf_business_task_due_idx on public.pf_business_tasks(household_id,due_on) where status='open';
create index pf_business_quote_scope_idx on public.pf_business_quotes(household_id,status);

create function public.pf_business_row_guard() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='INSERT' then
  if auth.uid() is null then raise exception 'Sessao obrigatoria.';end if;
  new.created_by:=auth.uid();
 elsif new.id is distinct from old.id or new.household_id is distinct from old.household_id or new.created_by is distinct from old.created_by then
  raise exception 'A origem do registro nao pode ser alterada.';
 end if;
 new.updated_at:=now();
 if tg_table_name in('pf_business_invoices','pf_business_tasks','pf_business_quotes') then
 if new.ledger_transaction_id is not null then
  if not exists(select 1 from public.pf_transactions t where t.id=new.ledger_transaction_id and t.household_id=new.household_id and t.financial_scope='business') then
   raise exception 'Selecione uma movimentacao da empresa.';
  end if;
 end if;
 end if;
 if tg_table_name='pf_business_quotes' then
  if new.debt_id is not null and not exists(select 1 from public.pf_debts d where d.id=new.debt_id and d.household_id=new.household_id and d.financial_scope='business') then raise exception 'Divida fora da empresa.';end if;
 end if;
 if tg_table_name='pf_business_files' then
  if tg_op='UPDATE' then raise exception 'Os metadados do arquivo original sao imutaveis.';end if;
 if new.path !~ ('^'||new.household_id::text||'/'||new.invoice_id::text||'/'||new.id::text||'\.(pdf|xml)$') then raise exception 'Arquivo fora da nota fiscal.';end if;
 end if;
 return new;
end $$;
do $$declare t text;begin
 foreach t in array array['pf_business_companies','pf_business_invoices','pf_business_files','pf_business_tasks','pf_business_quotes'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('create policy business_read on public.%I for select to authenticated using((select public.pf_is_member(household_id)))',t);
  execute format('create policy business_insert on public.%I for insert to authenticated with check((select public.pf_can_write(household_id)))',t);
  execute format('create policy business_update on public.%I for update to authenticated using((select public.pf_can_write(household_id))) with check((select public.pf_can_write(household_id)))',t);
  execute format('grant select,insert,update on public.%I to authenticated',t);
  execute format('create trigger business_row_guard before insert or update on public.%I for each row execute function public.pf_business_row_guard()',t);
  execute format('create trigger business_audit after insert or update on public.%I for each row execute function public.pf_capture_audit()',t);
 end loop;
end $$;

-- Inherit the company's scope for debt installments and recurring forecasts.
create function public.pf_business_inherit_scope() returns trigger language plpgsql set search_path='' as $$
declare sc text;
begin
 if new.debt_id is not null then select financial_scope into sc from public.pf_debts where id=new.debt_id and household_id=new.household_id;end if;
 if sc is null and new.recurrence_key is not null then select financial_scope into sc from public.pf_recurring_templates where id=new.recurrence_key and household_id=new.household_id;end if;
 if sc='business' then
  if new.account_id is not null and not exists(select 1 from public.pf_accounts where id=new.account_id and household_id=new.household_id and account_scope='business') then raise exception 'Use uma conta PJ para esta obrigacao.';end if;
  new.financial_scope:='business';
 end if;
 return new;
end $$;
create trigger zy_business_inherit_scope before insert or update on public.pf_transactions for each row execute function public.pf_business_inherit_scope();

-- Personal reads/writes use filtered, updatable views with underlying RLS.
create view public.pf_personal_accounts_v1 with(security_invoker=true) as select * from public.pf_accounts where account_scope='personal' with local check option;
create view public.pf_personal_transactions_v1 with(security_invoker=true) as select * from public.pf_transactions where financial_scope='personal' with local check option;
create view public.pf_personal_recurring_v1 with(security_invoker=true) as select * from public.pf_recurring_templates where financial_scope='personal' with local check option;
create view public.pf_personal_debts_v1 with(security_invoker=true) as select * from public.pf_debts where financial_scope='personal' with local check option;
create view public.pf_personal_card_statements_v1 with(security_invoker=true) as select s.* from public.pf_card_statement_dashboard s join public.pf_accounts a on a.id=s.account_id where a.account_scope='personal';
create view public.pf_personal_debt_progress_v1 with(security_invoker=true) as select v.* from public.pf_debt_progress v join public.pf_debts d on d.id=v.id where d.financial_scope='personal';
create view public.pf_personal_debt_positions_v1 with(security_invoker=true) as select v.* from public.pf_debt_positions v join public.pf_debts d on d.id=v.id where d.financial_scope='personal';
create view public.pf_personal_unlinked_debts_v1 with(security_invoker=true) as select v.* from public.pf_unlinked_debt_obligations v join public.pf_transactions t on t.id=v.id where t.financial_scope='personal';
create view public.pf_personal_obligations_v1 with(security_invoker=true) as select v.* from public.pf_obligations_v2 v where not exists(select 1 from public.pf_transactions t where t.id=v.source_id and t.financial_scope='business');
create view public.pf_personal_investments_v1 with(security_invoker=true) as select v.* from public.pf_investment_positions v join public.pf_accounts a on a.id=v.id where a.account_scope='personal';
create view public.pf_personal_living_cost_v1 with(security_invoker=true) as
 select household_id,reference_month,round(sum(amount),2)::numeric(14,2) essential_amount from(
 select household_id,date_trunc('month',coalesce(due_date,issued_on))::date reference_month,total_amount amount from public.pf_commitments where direction='payable' and is_essential and status<>'cancelled'
 union all select household_id,date_trunc('month',coalesce(due_date,occurred_on))::date,amount from public.pf_transactions where financial_scope='personal' and type='expense' and is_essential and status in('paid','planned','overdue'))s group by household_id,reference_month;
create view public.pf_business_debt_progress_v1 with(security_invoker=true) as select v.*,d.financial_scope from public.pf_debt_progress v join public.pf_debts d on d.id=v.id where d.financial_scope='business';
grant select,insert,update,delete on public.pf_personal_accounts_v1,public.pf_personal_transactions_v1,public.pf_personal_recurring_v1,public.pf_personal_debts_v1 to authenticated;
grant select on public.pf_personal_card_statements_v1,public.pf_personal_debt_progress_v1,public.pf_personal_debt_positions_v1,public.pf_personal_unlinked_debts_v1,public.pf_personal_obligations_v1,public.pf_personal_investments_v1,public.pf_personal_living_cost_v1,public.pf_business_debt_progress_v1 to authenticated;

create function public.pf_business_command_v1(p_household uuid,p_action text,p_payload jsonb,p_request uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 p jsonb:=coalesce(p_payload,'{}'::jsonb);old_result public.pf_control_operations%rowtype;
 tx public.pf_transactions%rowtype;bank public.pf_accounts%rowtype;debt public.pf_debts%rowtype;inv public.pf_business_invoices%rowtype;qt public.pf_business_quotes%rowtype;tsk public.pf_business_tasks%rowtype;
 v numeric;d date;result_id uuid;template_id uuid;rid uuid;category uuid;newdebt record;receipt jsonb;entry_kind text;
begin
 perform public.pf_control_write(p_household);
 if p_request is null then raise exception 'Identificador obrigatorio.';end if;
 select * into old_result from public.pf_control_operations where household_id=p_household and request_id=p_request;
 if found then
  if old_result.operation<>'business_'||p_action or old_result.result->'input' is distinct from p then raise exception 'Requisicao ja usada.';end if;
  return old_result.result;
 end if;
 if jsonb_typeof(p)<>'object' then raise exception 'Dados invalidos.';end if;
 if p_action in('entry','invoice_receivable','debt','debt_pay','settle','transfer','pay_card') then
  v:=round((p->>'amount')::numeric,2);d:=coalesce((p->>'date')::date,(now() at time zone 'America/Sao_Paulo')::date);
  if v is null or v<=0 or v>999999999 or v::text in('NaN','Infinity','-Infinity') then raise exception 'Informe um valor positivo valido.';end if;
 end if;
 if p->>'account_id' is not null then
  select * into bank from public.pf_accounts where id=(p->>'account_id')::uuid and household_id=p_household and account_scope='business' and is_active for update;
  if not found then raise exception 'Selecione uma conta PJ ativa.';end if;
 end if;
 if p_action='entry' then
  entry_kind:=p->>'type';if entry_kind not in('income','expense') or length(btrim(coalesce(p->>'description','')))<2 then raise exception 'Informe tipo e descricao.';end if;
  if coalesce(p->>'status','planned') not in('planned','paid') then raise exception 'Situacao invalida.';end if;
  if p->>'status'='paid' and (bank.id is null or bank.type='credit_card' or d>(now() at time zone 'America/Sao_Paulo')::date) then raise exception 'Confirme a conta PJ e a data real do pagamento.';end if;
  select c.id into category from public.pf_categories c where c.household_id=p_household and c.kind=entry_kind order by c.is_system desc,c.created_at limit 1;
  if coalesce((p->>'monthly')::boolean,false) then
   if (p->>'due_date')::date is null then raise exception 'Informe o primeiro vencimento.';end if;
   insert into public.pf_recurring_templates(household_id,created_by,account_id,category_id,type,description,merchant,amount,day_of_month,starts_on,is_active,auto_generate,notes,financial_scope)
   values(p_household,auth.uid(),null,category,entry_kind,left(p->>'description',200),left(p->>'merchant',180),v,extract(day from(p->>'due_date')::date)::int,date_trunc('month',(p->>'due_date')::date)::date,true,true,left(p->>'notes',4000),'business') returning id into template_id;
  end if;
  insert into public.pf_transactions(household_id,account_id,category_id,created_by,responsible_user_id,type,status,description,merchant,amount,original_amount,occurred_on,due_date,paid_at,financial_scope,recurrence_key,notes,metadata)
  values(p_household,bank.id,category,auth.uid(),auth.uid(),entry_kind,coalesce(p->>'status','planned'),left(p->>'description',200),left(p->>'merchant',180),v,v,d,coalesce((p->>'due_date')::date,d),case when p->>'status'='paid' then(d+time '12:00') at time zone 'America/Sao_Paulo' end,'business',template_id,left(p->>'notes',4000),jsonb_build_object('origin','business_entry','business_kind',coalesce(p->>'business_kind','other'),'generated_for',to_char(coalesce((p->>'due_date')::date,d),'YYYY-MM'),'time_unknown',true)) returning id into result_id;
 elsif p_action='card_purchase' then
  if bank.type<>'credit_card' then raise exception 'Selecione um cartao PJ.';end if;
  select c.id into category from public.pf_categories c where c.household_id=p_household and c.kind='expense' order by c.is_system desc,c.created_at limit 1;
  result_id:=public.pf_create_card_purchase_v2(p_household,bank.id,p->>'description',p->>'merchant',(p->>'amount')::numeric,coalesce((p->>'installments')::int,1),(p->>'due_date')::date,category,null,(p->>'date')::date,false,false,null,p->>'notes',false,md5(p_request::text||':card')::uuid);
 elsif p_action='pay_card' then
  if bank.id is null or bank.type='credit_card' or not exists(select 1 from public.pf_card_statements s join public.pf_accounts c on c.id=s.account_id where s.id=(p->>'statement_id')::uuid and s.household_id=p_household and c.account_scope='business') then raise exception 'Selecione uma fatura PJ e a conta PJ pagadora.';end if;
  if not exists(select 1 from public.pf_card_statement_dashboard where id=(p->>'statement_id')::uuid and remaining_amount=v) then raise exception 'O valor da fatura mudou.';end if;
  receipt:=public.pf_pay_card_statement_v2((p->>'statement_id')::uuid,bank.id,d,md5(p_request::text||':bill')::uuid,p->>'statement_version');result_id:=(receipt->>'id')::uuid;
 elsif p_action='settle' then
  select * into tx from public.pf_transactions where id=(p->>'id')::uuid and household_id=p_household and financial_scope='business' for update;
  if not found or tx.status not in('planned','overdue') or tx.type not in('income','expense') or tx.card_statement_id is not null then raise exception 'Movimentacao PJ pendente nao encontrada.';end if;
  if tx.debt_id is not null then raise exception 'Pague pelo controle de dividas.';end if;
  if bank.id is null or bank.type='credit_card' or v<>tx.amount or d>(now() at time zone 'America/Sao_Paulo')::date then raise exception 'Confira conta, valor integral e data real.';end if;
  if p->>'version' is null or tx.updated_at is distinct from(p->>'version')::timestamptz then raise exception 'O registro mudou. Atualize antes de confirmar.';end if;
  update public.pf_transactions set account_id=bank.id,status='paid',paid_at=(d+time '12:00') at time zone 'America/Sao_Paulo',metadata=metadata||jsonb_build_object('business_settled_on',d),updated_at=now() where id=tx.id;
  result_id:=tx.id;
 elsif p_action='debt' then
  select * into newdebt from public.pf_create_debt_obligation_v2(p_household,left(p->>'creditor',180),v,'other',(p->>'due_date')::date,nullif(p->>'installment_amount','')::numeric,nullif(p->>'installments','')::int,coalesce((p->>'paid_installments')::int,0),coalesce((p->>'interest_rate')::numeric,0)>0,coalesce((p->>'interest_rate')::numeric,0)>0,coalesce((p->>'interest_rate')::numeric,0),coalesce(p->>'interest_period','monthly'),coalesce(p->>'interest_method','simple'));
  update public.pf_debts set financial_scope='business',description=coalesce(nullif(p->>'description',''),'Divida da empresa'),debt_kind=coalesce(p->>'debt_kind','other') where id=newdebt.debt_id;
  update public.pf_transactions set financial_scope='business',metadata=metadata||jsonb_build_object('business_kind','debt') where debt_id=newdebt.debt_id and household_id=p_household;
  if coalesce((p->>'received_now')::boolean,false) then
   if bank.id is null or bank.type='credit_card' then raise exception 'Selecione a conta PJ que recebeu o emprestimo.';end if;
   insert into public.pf_transactions(household_id,account_id,debt_id,type,status,description,merchant,amount,original_amount,occurred_on,due_date,paid_at,financial_scope,created_by,metadata)
   values(p_household,bank.id,newdebt.debt_id,'debt_received','paid','Emprestimo recebido - '||left(p->>'creditor',160),left(p->>'creditor',180),v,v,d,d,(d+time '12:00') at time zone 'America/Sao_Paulo','business',auth.uid(),jsonb_build_object('origin','business_loan_disbursement','principal_already_registered',true));
  end if;
  result_id:=newdebt.debt_id;
 elsif p_action='debt_pay' then
  select * into debt from public.pf_debts where id=(p->>'id')::uuid and household_id=p_household and financial_scope='business' for update;
  if not found or bank.id is null or bank.type='credit_card' or d>(now() at time zone 'America/Sao_Paulo')::date then raise exception 'Confira divida, conta PJ e data real.';end if;
  result_id:=public.pf_register_debt_payment(debt.id,bank.id,v,d,true,left(p->>'notes',4000));
 elsif p_action='transfer' then
  if bank.id is null or bank.type='credit_card' or d>(now() at time zone 'America/Sao_Paulo')::date then raise exception 'Selecione a origem PJ e a data real.';end if;
  if not exists(select 1 from public.pf_accounts where household_id=p_household and id=(p->>'destination_id')::uuid and id<>bank.id and is_active and type in('checking','savings','cash','wallet')) then raise exception 'Conta de destino invalida.';end if;
  insert into public.pf_transactions(household_id,account_id,destination_account_id,created_by,type,status,description,amount,original_amount,occurred_on,paid_at,financial_scope,metadata)
  values(p_household,bank.id,(p->>'destination_id')::uuid,auth.uid(),'transfer','paid',coalesce(nullif(p->>'description',''),'Transferencia da empresa'),v,v,d,(d+time '12:00') at time zone 'America/Sao_Paulo','business',jsonb_build_object('origin','business_transfer','time_unknown',true)) returning id into result_id;
 elsif p_action='invoice_save' then
  if p->>'id' is not null then
   select * into inv from public.pf_business_invoices where household_id=p_household and id=(p->>'id')::uuid for update;
   if not found or inv.updated_at is distinct from(p->>'version')::timestamptz then raise exception 'A nota mudou. Atualize antes de editar.';end if;
  end if;
  rid:=coalesce(inv.ledger_transaction_id,nullif(p->>'ledger_transaction_id','')::uuid);
  if rid is not null and not exists(select 1 from public.pf_transactions where id=rid and household_id=p_household and financial_scope='business' and type=case when p->>'direction'='issued' then 'income' else 'expense' end) then raise exception 'Selecione uma receita ou despesa PJ compativel.';end if;
  if coalesce((p->>'create_receivable')::boolean,false) then
   if rid is not null or p->>'direction'<>'issued' or p->>'status'<>'issued' then raise exception 'Esta nota ja tem vinculo ou nao e uma nota emitida ativa.';end if;
   receipt:=public.pf_business_command_v1(p_household,'entry',jsonb_build_object('type','income','amount',(p->>'gross_amount')::numeric-coalesce((p->>'withheld_amount')::numeric,0),'description','NF '||(p->>'number')||' - '||(p->>'counterparty'),'merchant',p->>'counterparty','date',p->>'issued_on','due_date',p->>'due_on','status','planned','business_kind','service'),md5(p_request::text||':receivable')::uuid);
   rid:=(receipt->>'id')::uuid;
  end if;
  if inv.id is null then
   insert into public.pf_business_invoices(household_id,direction,model,number,series,issuer_tax_id,counterparty,counterparty_tax_id,issued_on,reference_month,due_on,gross_amount,withheld_amount,status,access_key,service_description,ledger_transaction_id,notes)
   values(p_household,p->>'direction',coalesce(p->>'model','NFS-e'),p->>'number',coalesce(p->>'series',''),coalesce(p->>'issuer_tax_id',''),p->>'counterparty',nullif(p->>'counterparty_tax_id',''),(p->>'issued_on')::date,(p->>'reference_month')::date,nullif(p->>'due_on','')::date,(p->>'gross_amount')::numeric,coalesce((p->>'withheld_amount')::numeric,0),coalesce(p->>'status','issued'),nullif(p->>'access_key',''),p->>'service_description',rid,p->>'notes') returning id into result_id;
  else
   update public.pf_business_invoices set number=p->>'number',series=coalesce(p->>'series',''),model=coalesce(p->>'model','NFS-e'),counterparty=p->>'counterparty',counterparty_tax_id=nullif(p->>'counterparty_tax_id',''),issued_on=(p->>'issued_on')::date,reference_month=(p->>'reference_month')::date,due_on=nullif(p->>'due_on','')::date,gross_amount=(p->>'gross_amount')::numeric,withheld_amount=coalesce((p->>'withheld_amount')::numeric,0),status=coalesce(p->>'status','issued'),access_key=nullif(p->>'access_key',''),service_description=p->>'service_description',notes=p->>'notes',ledger_transaction_id=rid where id=inv.id;
   result_id:=inv.id;
  end if;
 elsif p_action='archive_invoice' then
  update public.pf_business_invoices set archived_at=case when coalesce((p->>'restore')::boolean,false) then null else now() end where id=(p->>'id')::uuid and household_id=p_household returning id into result_id;
  if result_id is null then raise exception 'Nota nao encontrada.';end if;
 elsif p_action='quote_save' then
  if p->>'id' is not null then
   select * into qt from public.pf_business_quotes where id=(p->>'id')::uuid and household_id=p_household for update;
   if not found then raise exception 'Orcamento nao encontrado.';end if;
   if (qt.ledger_transaction_id is not null or qt.debt_id is not null) and ((p->>'amount')::numeric is distinct from qt.amount or coalesce((p->>'installments')::int,1) is distinct from qt.installments or p->>'status' is distinct from 'contracted') then raise exception 'Contrato com obrigacao vinculada: confira a divida antes de alterar valor, parcelas ou situacao.';end if;
  end if;
  if p->>'status'='contracted' and coalesce((p->>'create_payable')::boolean,false) and qt.ledger_transaction_id is null and qt.debt_id is null then
   if coalesce((p->>'installments')::int,1)>1 then
    receipt:=public.pf_business_command_v1(p_household,'debt',jsonb_build_object('amount',p->>'amount','creditor',p->>'supplier','description',p->>'description','due_date',p->>'due_on','installment_amount',ceil((p->>'amount')::numeric*100/(p->>'installments')::int)/100,'installments',p->>'installments','debt_kind','bill'),md5(p_request::text||':contract')::uuid);
    qt.debt_id:=(receipt->>'id')::uuid;
   else
    receipt:=public.pf_business_command_v1(p_household,'entry',jsonb_build_object('type','expense','amount',p->>'amount','description',p->>'description','merchant',p->>'supplier','date',current_date,'due_date',p->>'due_on','status','planned','business_kind','accounting'),md5(p_request::text||':contract')::uuid);
    qt.ledger_transaction_id:=(receipt->>'id')::uuid;
   end if;
  end if;
  if qt.id is null then
   insert into public.pf_business_quotes(household_id,supplier,description,amount,status,due_on,installments,notes,ledger_transaction_id,debt_id)
   values(p_household,p->>'supplier',p->>'description',(p->>'amount')::numeric,coalesce(p->>'status','quoted'),nullif(p->>'due_on','')::date,coalesce((p->>'installments')::int,1),p->>'notes',qt.ledger_transaction_id,qt.debt_id) returning id into result_id;
  else
   update public.pf_business_quotes set supplier=p->>'supplier',description=p->>'description',amount=(p->>'amount')::numeric,status=p->>'status',due_on=nullif(p->>'due_on','')::date,installments=coalesce((p->>'installments')::int,1),notes=p->>'notes',ledger_transaction_id=qt.ledger_transaction_id,debt_id=qt.debt_id where id=qt.id;result_id:=qt.id;
  end if;
 elsif p_action='task_save' then
  if p->>'id' is not null then
   select * into tsk from public.pf_business_tasks where id=(p->>'id')::uuid and household_id=p_household for update;
   if not found then raise exception 'Prazo nao encontrado.';end if;
  end if;
  if coalesce((p->>'create_payable')::boolean,false) and tsk.ledger_transaction_id is null then
   receipt:=public.pf_business_command_v1(p_household,'entry',jsonb_build_object('type','expense','amount',p->>'amount','description',p->>'title','date',current_date,'due_date',p->>'due_on','status','planned','business_kind',coalesce(p->>'kind','tax')),md5(p_request::text||':payable')::uuid);
   tsk.ledger_transaction_id:=(receipt->>'id')::uuid;
  end if;
  if tsk.id is null then
   insert into public.pf_business_tasks(household_id,title,kind,due_on,amount,source_url,notes,ledger_transaction_id)
   values(p_household,p->>'title',coalesce(p->>'kind','other'),(p->>'due_on')::date,nullif(p->>'amount','')::numeric,p->>'source_url',p->>'notes',tsk.ledger_transaction_id) returning id into result_id;
  else
   update public.pf_business_tasks set title=p->>'title',kind=p->>'kind',due_on=(p->>'due_on')::date,amount=nullif(p->>'amount','')::numeric,source_url=p->>'source_url',notes=p->>'notes',ledger_transaction_id=tsk.ledger_transaction_id where id=tsk.id;result_id:=tsk.id;
  end if;
  if p->>'official_item_id' is not null then update public.pf_business_tasks set official_item_id=(p->>'official_item_id')::uuid where id=result_id;end if;
 elsif p_action='task_done' then
  update public.pf_business_tasks set status=case when coalesce((p->>'done')::boolean,true) then 'done' else 'open' end,completed_at=case when coalesce((p->>'done')::boolean,true) then now() end where id=(p->>'id')::uuid and household_id=p_household returning id into result_id;
  if result_id is null then raise exception 'Prazo nao encontrado.';end if;
 elsif p_action='cancel_entry' then
  select * into tx from public.pf_transactions where id=(p->>'id')::uuid and household_id=p_household and financial_scope='business' for update;
  if not found or tx.status not in('planned','overdue') or tx.debt_id is not null or tx.card_statement_id is not null then raise exception 'Somente uma previsao PJ simples pode ser cancelada aqui.';end if;
  update public.pf_transactions set status='cancelled',updated_at=now() where id=tx.id;result_id:=tx.id;
 elsif p_action='stop_recurring' then
  update public.pf_recurring_templates set is_active=false,ends_on=(now() at time zone 'America/Sao_Paulo')::date,updated_at=now() where id=(p->>'id')::uuid and household_id=p_household and financial_scope='business' returning id into result_id;
  if result_id is null then raise exception 'Assinatura PJ nao encontrada.';end if;
  update public.pf_transactions set status='cancelled',updated_at=now() where household_id=p_household and recurrence_key=result_id and status in('planned','overdue') and due_date>(now() at time zone 'America/Sao_Paulo')::date;
 else raise exception 'Operacao PJ invalida.';
 end if;
 receipt:=jsonb_build_object('id',result_id,'input',p);
 insert into public.pf_control_operations(household_id,request_id,operation,result) values(p_household,p_request,'business_'||p_action,receipt);
 return receipt;
end $$;
revoke all on function public.pf_business_command_v1(uuid,text,jsonb,uuid) from public,anon;
grant execute on function public.pf_business_command_v1(uuid,text,jsonb,uuid) to authenticated;

create function public.pf_business_generate_recurring_v1(p_household uuid) returns integer language plpgsql security definer set search_path='' as $$
declare r public.pf_recurring_templates%rowtype;m date;due date;n integer:=0;begin
 perform public.pf_control_write(p_household);
 for r in select * from public.pf_recurring_templates where household_id=p_household and financial_scope='business' and is_active and auto_generate loop
  -- Generate only the next 3 months; opening the app never creates unbounded history.
  for m in select generate_series(greatest(date_trunc('month',r.starts_on),date_trunc('month',current_date)),date_trunc('month',current_date)+interval '2 months',interval '1 month')::date loop
   due:=public.pf_recurring_due_date(r.day_of_month,m);
   if due<r.starts_on or (r.ends_on is not null and due>r.ends_on) then continue;end if;
   if not exists(select 1 from public.pf_transactions where household_id=p_household and recurrence_key=r.id and date_trunc('month',due_date)=m) then
    insert into public.pf_transactions(household_id,category_id,created_by,type,status,description,merchant,amount,original_amount,occurred_on,due_date,recurrence_key,financial_scope,metadata)
    values(p_household,r.category_id,auth.uid(),r.type,'planned',r.description,r.merchant,r.amount,r.amount,due,due,r.id,'business',jsonb_build_object('origin','recurring_template','template_id',r.id,'generated_for',to_char(m,'YYYY-MM'),'business_kind','subscription'));
    n:=n+1;
   end if;
  end loop;
 end loop;return n;
end $$;
revoke all on function public.pf_business_generate_recurring_v1(uuid) from public,anon;
grant execute on function public.pf_business_generate_recurring_v1(uuid) to authenticated;

create function public.pf_business_account_v1(p_household uuid,p_payload jsonb,p_request uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare p jsonb:=p_payload;a public.pf_accounts%rowtype;prior public.pf_control_operations%rowtype;aid uuid;b numeric;c numeric;av numeric;r jsonb;begin
 perform public.pf_control_write(p_household);
 if p_request is null then raise exception 'Identificador obrigatorio.';end if;
 select * into prior from public.pf_control_operations where household_id=p_household and request_id=p_request;
 if found then if prior.operation<>'business_account' or prior.result->'input' is distinct from p then raise exception 'Requisicao ja usada.';end if;return prior.result;end if;
 b:=(p->>'balance')::numeric;c:=coalesce((p->>'credit_limit')::numeric,0);av:=coalesce((p->>'available_credit')::numeric,0);
 if b is null or b::text in('NaN','Infinity','-Infinity') or c<0 or av<0 or av>c or c::text in('NaN','Infinity','-Infinity') or av::text in('NaN','Infinity','-Infinity') or nullif(btrim(p->>'name'),'') is null or p->>'type' not in('checking','savings','cash','wallet','credit_card') then raise exception 'Confira os dados da conta PJ.';end if;
 if p->>'id' is not null then
  select * into a from public.pf_accounts where id=(p->>'id')::uuid and household_id=p_household and account_scope='business' for update;
  if not found or a.type<>p->>'type' then raise exception 'Conta PJ nao encontrada ou tipo alterado.';end if;
  if a.balance is distinct from(p->>'expected_balance')::numeric then raise exception 'O saldo mudou. Atualize a tela.';end if;
  update public.pf_accounts set name=left(p->>'name',180),institution_name=left(p->>'institution_name',100),credit_limit=case when a.type='credit_card' then c end,closing_day=case when a.type='credit_card' then(p->>'closing_day')::int end,due_day=case when a.type='credit_card' then(p->>'due_day')::int end where id=a.id;aid:=a.id;
 else
  insert into public.pf_accounts(household_id,name,institution_name,type,account_scope,owner_user_id,balance,credit_limit,available_credit,closing_day,due_day)
  values(p_household,left(p->>'name',180),left(p->>'institution_name',100),p->>'type','business',auth.uid(),0,case when p->>'type'='credit_card' then c end,case when p->>'type'='credit_card' then av end,case when p->>'type'='credit_card' then(p->>'closing_day')::int end,case when p->>'type'='credit_card' then(p->>'due_day')::int end) returning id into aid;
 end if;
 if p->>'type'='credit_card' then perform public.pf_reconcile_card_v1(aid,(p->>'due_date')::date,b,av,'Saldo e credito PJ informados pelo usuario.');
 else perform public.pf_reconcile_account_v1(aid,b,'Saldo PJ informado pelo usuario.',coalesce(a.balance,0));end if;
 r:=jsonb_build_object('id',aid,'input',p);insert into public.pf_control_operations(household_id,request_id,operation,result) values(p_household,p_request,'business_account',r);return r;
end $$;
revoke all on function public.pf_business_account_v1(uuid,jsonb,uuid) from public,anon;
grant execute on function public.pf_business_account_v1(uuid,jsonb,uuid) to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('kyra-business-private','kyra-business-private',false,10485760,array['application/pdf','application/xml','text/xml']) on conflict(id) do nothing;
create policy business_document_read on storage.objects for select to authenticated using(bucket_id='kyra-business-private' and exists(select 1 from public.pf_business_files f where f.path=name and public.pf_is_member(f.household_id)));
create policy business_document_upload on storage.objects for insert to authenticated with check(bucket_id='kyra-business-private' and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|xml)$' and exists(select 1 from public.pf_business_invoices i where i.household_id::text=(storage.foldername(name))[1] and i.id::text=(storage.foldername(name))[2] and public.pf_can_write(i.household_id)));
-- Only unlinked failed uploads can be removed. Registered originals remain archived.
create policy business_orphan_cleanup on storage.objects for delete to authenticated using(bucket_id='kyra-business-private' and owner_id=auth.uid()::text and not exists(select 1 from public.pf_business_files f where f.path=name));
