-- Kyra V10. Additive, transactional migration. Requires the existing Pluggy/PIN migrations.
-- No live balance, historical transaction, credential, schedule or provider call is changed here.
begin;
set local lock_timeout='5s';
do $$begin
 if to_regclass('kyra_bank.entries') is null or to_regclass('kyra_lock.devices') is null or to_regprocedure('kyra_bank_ui.pf_pluggy_resolve(uuid,text,text,uuid,numeric,date,text)') is null then
  raise exception 'Kyra: instale primeiro as migracoes Pluggy/PIN da versao main';
 end if;
end$$;

create table if not exists public.pf_projection_deferrals(
 id uuid primary key default gen_random_uuid(), household_id uuid not null references public.pf_households(id) on delete cascade,
 reference_month date not null check(extract(day from reference_month)=1), item_key text not null check(length(item_key) between 1 and 180),
 created_at timestamptz not null default now(), unique(household_id,reference_month,item_key)
);
alter table public.pf_projection_deferrals enable row level security;
revoke all on public.pf_projection_deferrals from public,anon,authenticated;
grant select,insert,delete on public.pf_projection_deferrals to authenticated;
drop policy if exists kyra_projection_read on public.pf_projection_deferrals;
create policy kyra_projection_read on public.pf_projection_deferrals for select to authenticated using(public.pf_is_member(household_id));
drop policy if exists kyra_projection_add on public.pf_projection_deferrals;
create policy kyra_projection_add on public.pf_projection_deferrals for insert to authenticated with check(public.pf_can_write(household_id));
drop policy if exists kyra_projection_remove on public.pf_projection_deferrals;
create policy kyra_projection_remove on public.pf_projection_deferrals for delete to authenticated using(public.pf_can_write(household_id));

create table if not exists public.pf_financial_rules(
 id uuid primary key default gen_random_uuid(), household_id uuid not null references public.pf_households(id) on delete cascade,
 financial_scope text not null check(financial_scope in ('personal','business')),
 direction text not null check(direction in ('DEBIT','CREDIT')), pattern text not null check(length(btrim(pattern)) between 3 and 240),
 match_mode text not null check(match_mode in ('exact','contains')), action text not null check(action in ('expense','income','loan','review')),
 alias text not null check(length(btrim(alias)) between 1 and 160), category_id uuid references public.pf_categories(id) on delete set null,
 priority integer not null default 0 check(priority between 0 and 1000), enabled boolean not null default true,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 check((direction='DEBIT' and action in ('expense','review')) or (direction='CREDIT' and action in ('income','loan','review'))),
 unique(household_id,financial_scope,direction,match_mode,pattern)
);
alter table public.pf_financial_rules enable row level security;
revoke all on public.pf_financial_rules from public,anon,authenticated;
grant select,insert,update,delete on public.pf_financial_rules to authenticated;
drop policy if exists kyra_rules_read on public.pf_financial_rules;
create policy kyra_rules_read on public.pf_financial_rules for select to authenticated using(public.pf_is_member(household_id));
drop policy if exists kyra_rules_insert on public.pf_financial_rules;
create policy kyra_rules_insert on public.pf_financial_rules for insert to authenticated with check(public.pf_can_write(household_id) and (category_id is null or exists(select 1 from public.pf_categories c where c.id=pf_financial_rules.category_id and c.household_id=pf_financial_rules.household_id and c.kind=pf_financial_rules.action)));
drop policy if exists kyra_rules_update on public.pf_financial_rules;
create policy kyra_rules_update on public.pf_financial_rules for update to authenticated using(public.pf_can_write(household_id)) with check(public.pf_can_write(household_id) and (category_id is null or exists(select 1 from public.pf_categories c where c.id=pf_financial_rules.category_id and c.household_id=pf_financial_rules.household_id and c.kind=pf_financial_rules.action)));
drop policy if exists kyra_rules_delete on public.pf_financial_rules;
create policy kyra_rules_delete on public.pf_financial_rules for delete to authenticated using(public.pf_can_write(household_id));

create table if not exists kyra_bank.review_state(
 account uuid not null, external_id text not null, fingerprint text not null, reviewed_by uuid not null,
 reviewed_at timestamptz not null default now(), primary key(account,external_id)
);
create table if not exists kyra_bank.review_activation(household uuid primary key, from_day date not null);
insert into kyra_bank.review_activation(household,from_day) select household,automatic_from from kyra_bank.config on conflict do nothing;
alter table kyra_bank.review_state enable row level security;
alter table kyra_bank.review_activation enable row level security;
revoke all on kyra_bank.review_state,kyra_bank.review_activation from public,anon,authenticated;
create or replace function kyra_bank.normalize_label(p text) returns text language sql immutable set search_path='' as $$
 select btrim(regexp_replace(upper(translate(coalesce(p,''),'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ','aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC')),'[^A-Z0-9]+',' ','g'))
$$;
create or replace function kyra_bank.rule_for(h uuid,s text,d text,l text) returns jsonb language sql stable set search_path='' as $$
 with ranked as (
 select r.*,kyra_bank.normalize_label(r.pattern) as normalized,
 dense_rank() over(order by (r.match_mode='exact') desc,r.priority desc,length(kyra_bank.normalize_label(r.pattern)) desc) as ranking
 from public.pf_financial_rules r where r.household_id=h and r.financial_scope=s and r.direction=d and r.enabled
 and length(kyra_bank.normalize_label(r.pattern))>=3 and (case r.match_mode when 'exact' then kyra_bank.normalize_label(l)=kyra_bank.normalize_label(r.pattern)
 else position(' '||kyra_bank.normalize_label(r.pattern)||' ' in ' '||kyra_bank.normalize_label(l)||' ')>0 end)
 and (r.category_id is null or exists(select 1 from public.pf_categories c where c.id=r.category_id and c.household_id=h and c.kind=r.action))
 ), top_rule as(select * from ranked where ranking=1)
 select case when (select count(distinct (action,alias,category_id)) from top_rule)=1 then (select jsonb_build_object('id',id,'action',action,'alias',alias,'category_id',category_id,'match_mode',match_mode) from top_rule order by id limit 1) end
$$;
create or replace function kyra_bank.review_fingerprint(e kyra_bank.entries) returns text language sql immutable set search_path='' as $$
 select encode(sha256(convert_to(jsonb_build_array(e.booked,e.amount,e.label,e.direction,e.status,e.decision,e.ledger,e.missing,e.bill_due)::text,'UTF8')),'hex')
$$;
create or replace function kyra_bank_ui.review_queue(h uuid,s text,lim integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; cfg kyra_bank.config%rowtype;
begin
 if auth.uid() is null or not public.pf_can_write(h) or s not in ('personal','business','all') or lim not between 0 and 100 then return jsonb_build_object('pending',0,'entries','[]'::jsonb);end if;
 select * into cfg from kyra_bank.config where household=h and actor=auth.uid();
 if not found then return jsonb_build_object('pending',0,'entries','[]'::jsonb);end if;
 with eligible as(
 select e.*,a.kind,a.local_account,l.name as account_name,l.account_scope,kyra_bank.review_fingerprint(e) fingerprint
 from kyra_bank.entries e join kyra_bank.accounts a on a.id=e.account join public.pf_accounts l on l.id=a.local_account
 left join kyra_bank.review_state rs on rs.account=e.account and rs.external_id=e.external_id
 where l.household_id=h and l.is_active and (s='all' or l.account_scope=s) and a.currency='BRL'
 and (e.decision in ('changed','removed') or (not e.missing and e.booked>=coalesce((select from_day from kyra_bank.review_activation where household=h),cfg.automatic_from)))
 and e.decision in ('review','changed','removed','matched','imported','kept','ignored') and rs.fingerprint is distinct from kyra_bank.review_fingerprint(e)
 ), page as(select * from eligible order by booked desc,account,external_id limit lim)
 select jsonb_build_object('pending',(select count(*) from eligible),'entries',coalesce((select jsonb_agg(jsonb_build_object(
 'account',p.account,'external',p.external_id,'day',p.booked,'label',p.label,'amount',p.amount,'direction',p.direction,'status',p.status,'decision',p.decision,'kind',p.kind,'scope',p.account_scope,'accountName',p.account_name,'fingerprint',p.fingerprint,'ledger',p.ledger,
 'registeredName',t.description,'registeredType',t.type,'categoryId',t.category_id,'categoryName',c.name,'suggestion',kyra_bank.rule_for(h,p.account_scope,p.direction,p.label),
 'candidates',case when p.ledger is null and not p.missing and p.decision='review' then (select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'label',x.label,'day',x.day,'kind',x.kind)),'[]') from kyra_bank.candidates(p.account,p.external_id)x) else '[]'::jsonb end,
 'planned',case when p.ledger is null and p.kind='BANK' and p.status='POSTED' then (select coalesce(jsonb_agg(jsonb_build_object('id',z.id,'label',z.description,'day',coalesce(z.due_date,z.occurred_on))),'[]') from public.pf_transactions z where z.household_id=h and z.financial_scope=p.account_scope and z.status in ('planned','overdue') and z.type=case p.direction when 'CREDIT' then 'income' else 'expense' end and z.amount=p.amount and abs(coalesce(z.due_date,z.occurred_on)-p.booked)<=7 and (z.account_id=p.local_account or z.account_id is null) and z.debt_id is null and z.card_statement_id is null and not z.card_forecast) else '[]'::jsonb end,
 'loans',case when p.ledger is null and p.direction='CREDIT' and p.kind='BANK' and p.account_scope='personal' then (select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'label',x.borrower,'amount',x.remaining_amount)),'[]') from public.pf_personal_loan_positions x where x.household_id=h and x.cancelled_at is null and x.remaining_amount>=p.amount) else '[]'::jsonb end,
 'debts',case when p.ledger is null and p.direction='DEBIT' and p.kind='BANK' and p.account_scope='personal' then (select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'label',x.creditor||' · '||x.description,'amount',x.current_balance)),'[]') from public.pf_debts x where x.household_id=h and x.financial_scope='personal' and x.status not in ('paid','cancelled') and x.current_balance>=p.amount) else '[]'::jsonb end
 ) order by p.booked desc,p.account,p.external_id) from page p left join public.pf_transactions t on t.id=p.ledger and t.household_id=h left join public.pf_categories c on c.id=t.category_id and c.household_id=h),'[]'::jsonb),
 'lastRun',(select jsonb_build_object('status',status,'time',finished) from kyra_bank.runs order by requested desc limit 1)) into result;
 return result;
end$$;

-- A human-confirmed bank entry is the idempotency key; use its immutable amount/date.
create or replace function kyra_bank_ui.review_apply(h uuid, aid uuid,eid text, version text, act text, choice uuid, new_name text, cat uuid, learn boolean, repay_due date, repay_total numeric) returns void language plpgsql security definer set search_path='' as $$
declare cfg kyra_bank.config%rowtype; e kyra_bank.entries%rowtype; a kyra_bank.accounts%rowtype; l public.pf_accounts%rowtype; t public.pf_transactions%rowtype; tid uuid; did uuid; debtcat uuid; balance_before numeric; balance_after numeric; label text; rule_action text; rule_pattern text; current_tx uuid;
begin
 if auth.uid() is null or not public.pf_can_write(h) then raise exception 'Acesso negado';end if;
 select * into strict cfg from kyra_bank.config where household=h and actor=auth.uid();
 perform pg_advisory_xact_lock(hashtextextended(h::text,38));
 perform public.pf_control_write(h);
 select * into strict a from kyra_bank.accounts where id=aid and currency='BRL';
 select * into strict l from public.pf_accounts where id=a.local_account and household_id=h and is_active;
 select * into strict e from kyra_bank.entries where account=aid and external_id=eid for update;
 if version is distinct from kyra_bank.review_fingerprint(e) then raise exception 'O extrato mudou. Recarregue antes de confirmar.';end if;
 if exists(select 1 from kyra_bank.review_state where account=aid and external_id=eid and fingerprint=version) then return;end if;
 if e.amount<=0 or length(coalesce(new_name,''))>160 then raise exception 'Dados invalidos';end if;
 label:=coalesce(nullif(btrim(new_name),''),e.label);
 if e.decision in ('changed','removed') then
  if act<>'keep' then raise exception 'Confira a alteracao do banco antes de prosseguir';end if;
  perform kyra_bank_ui.pf_pluggy_resolve(aid,eid,'keep',null,e.amount,e.booked,e.label);
 elsif e.ledger is not null then
  select * into strict t from public.pf_transactions where id=e.ledger and household_id=h for update;
  if act not in ('confirm','rename') or e.missing then raise exception 'Item ja conciliado; somente confirmacao ou nome/categoria compativel';end if;
  tid:=t.id;
  if act='rename' then
   if t.type not in ('expense','income') or t.debt_id is not null or t.status='cancelled' then raise exception 'Use o gerenciamento especifico para modificar esta movimentacao';end if;
   if cat is not null and not exists(select 1 from public.pf_categories c where c.id=cat and c.household_id=h and c.kind=t.type) then raise exception 'Categoria invalida';end if;
   perform set_config('pf.trusted_finance','on',true);
   cat:=coalesce(cat,t.category_id);
   update public.pf_transactions set description=label,merchant=label,category_id=cat,updated_at=now() where id=tid;
   rule_action:=t.type;
  end if;
 elsif e.decision='ignored' and act='confirm' then null;
 else
  if e.decision<>'review' or e.missing or e.status<>'POSTED' then raise exception 'Movimentacao indisponivel';end if;
  if act in ('link','ignore') then
   perform kyra_bank_ui.pf_pluggy_resolve(aid,eid,act,choice,e.amount,e.booked,e.label);
  else
   if a.kind<>'BANK' then raise exception 'Use gerenciamento de faturas para este item';end if;
   select balance into strict balance_before from public.pf_accounts where id=l.id for update;
   perform set_config('pf.trusted_finance','on',true);
   if act='settle' then
    select * into strict t from public.pf_transactions where id=choice and household_id=h and financial_scope=l.account_scope for update;
    if t.status not in ('planned','overdue') or t.amount<>e.amount or t.type<>(case e.direction when 'CREDIT' then 'income' else 'expense' end) or t.debt_id is not null or t.card_statement_id is not null or t.card_forecast or (t.account_id is not null and t.account_id<>l.id) or abs(coalesce(t.due_date,t.occurred_on)-e.booked)>7 or exists(select 1 from public.pf_transaction_settlements z where z.planned_transaction_id=t.id) or exists(select 1 from kyra_bank.entries z where z.ledger=t.id) then raise exception 'Previsao divergente ou ja conciliada';end if;
    if exists(select 1 from kyra_bank.candidates(aid,eid)) then raise exception 'Ha um registro pago candidato; vincule-o antes';end if;
    update public.pf_transactions set status='paid',account_id=l.id,occurred_on=e.booked,paid_at=(e.booked+time '12:00') at time zone 'America/Sao_Paulo',source='open_finance',external_id='pluggy:'||aid||':'||eid,reconciliation_status='matched',metadata=coalesce(metadata,'{}')||jsonb_build_object('origin','open_finance','settled_by_bank_review',true,'time_unknown',true),updated_at=now() where id=t.id returning id into tid;
    rule_action:=t.type; cat:=t.category_id;
   elsif act in ('expense','income') then
    if act<>(case e.direction when 'DEBIT' then 'expense' else 'income' end) or not exists(select 1 from public.pf_categories c where c.id=cat and c.household_id=h and c.kind=act) then raise exception 'Categoria ou direcao invalida';end if;
    if exists(select 1 from kyra_bank.candidates(aid,eid)) or exists(select 1 from public.pf_transactions z where z.household_id=h and z.financial_scope=l.account_scope and z.status in ('planned','overdue') and z.type=act and z.amount=e.amount and abs(coalesce(z.due_date,z.occurred_on)-e.booked)<=7 and (z.account_id=l.id or z.account_id is null)) then raise exception 'Vincule o registro ou a previsao existente para nao duplicar';end if;
    if act='income' and (kyra_bank.rule_for(h,l.account_scope,e.direction,e.label)->>'action')='loan' then raise exception 'Remetente de emprestimo: confirme a finalidade antes de registrar como receita; ajuste a regra se necessario';end if;
    tid:=kyra_bank.post_entry(aid,eid,cat);
    update public.pf_transactions set description=label,merchant=label,category_id=cat,updated_at=now() where id=tid;
    rule_action:=act;
   elsif act='loan' then
    if l.account_scope<>'personal' or e.direction<>'CREDIT' or repay_due is null or repay_due<e.booked or repay_total is null or repay_total::text in ('NaN','Infinity','-Infinity') or repay_total<e.amount or repay_total>1000000 or repay_total<>round(repay_total,2) or length(btrim(coalesce(new_name,''))) not between 1 and 120 then raise exception 'Informe credor, total e vencimento da devolucao';end if;
    if exists(select 1 from kyra_bank.candidates(aid,eid)) or exists(select 1 from public.pf_transactions z where z.household_id=h and z.account_id=l.id and z.type='debt_received' and z.status<>'cancelled' and z.amount=e.amount and z.occurred_on=e.booked) then raise exception 'Possivel emprestimo duplicado; use Vincular';end if;
    select id into strict debtcat from public.pf_categories where household_id=h and name='Dívidas' and kind='expense';
    insert into public.pf_debts(household_id,created_by,responsible_user_id,creditor,description,type,original_amount,current_balance,start_date,due_date,status,linked_account_id,installment_amount,total_installments,paid_installments,interest_free,debt_group,visibility_scope,interest_enabled,auto_accrue_interest,interest_rate,financial_scope,import_key)
    values(h,auth.uid(),auth.uid(),label,'Empréstimo recebido pelo banco','loan',repay_total,repay_total,e.booked,repay_due,'active',l.id,repay_total,1,0,true,'personal','family',false,false,0,'personal','kyra-bank-loan:'||aid||':'||eid) returning id into did;
    insert into public.pf_transactions(household_id,created_by,responsible_user_id,account_id,debt_id,type,status,description,merchant,amount,original_amount,occurred_on,due_date,paid_at,source,external_id,financial_scope,reconciliation_status,metadata)
    values(h,auth.uid(),auth.uid(),l.id,did,'debt_received','paid','Empréstimo recebido · '||label,label,e.amount,e.amount,e.booked,e.booked,(e.booked+time '12:00') at time zone 'America/Sao_Paulo','open_finance','pluggy:'||aid||':'||eid,'personal','matched',jsonb_build_object('origin','open_finance','principal_already_created',true,'repayment_due_on',repay_due,'repayment_total',repay_total,'not_service_income',true,'time_unknown',true)) returning id into tid;
    update public.pf_debt_movements set transaction_id=tid where debt_id=did and movement_type='principal';
    insert into public.pf_transactions(household_id,created_by,responsible_user_id,debt_id,category_id,type,status,description,merchant,amount,original_amount,occurred_on,due_date,source,financial_scope,reconciliation_status,metadata)
    values(h,auth.uid(),auth.uid(),did,debtcat,'expense','planned','Devolução do empréstimo · '||label,label,repay_total,repay_total,e.booked,repay_due,'manual','personal','pending',jsonb_build_object('origin','debt_obligation','debt_group','personal','receipt_transaction_id',tid,'repayment_total',repay_total,'settlement_is_full_payoff',true));
    rule_action:='loan';cat:=null;
   elsif act in ('loan_return','debt_payment','loan_given') then
    if l.account_scope<>'personal' or exists(select 1 from kyra_bank.candidates(aid,eid)) then raise exception 'Use o registro candidato ou a revisao PF';end if;
    if act='loan_return' and e.direction='CREDIT' then
     if not exists(select 1 from public.pf_personal_loans x where x.id=choice and x.household_id=h and x.cancelled_at is null) then raise exception 'Emprestimo invalido';end if;
     tid:=public.pf_receive_personal_loan_v1(choice,l.id,e.amount,e.booked,gen_random_uuid());
    elsif act='debt_payment' and e.direction='DEBIT' then
     if not exists(select 1 from public.pf_debts x where x.id=choice and x.household_id=h and x.financial_scope='personal') then raise exception 'Divida invalida';end if;
     tid:=public.pf_register_debt_payment(choice,l.id,e.amount,e.booked,false,'Confirmado no extrato Kyra');
    elsif act='loan_given' and e.direction='DEBIT' then
     if length(btrim(coalesce(new_name,''))) not between 1 and 120 or repay_due is null or repay_due<e.booked then raise exception 'Informe a pessoa e a data de devolucao';end if;
     did:=public.pf_create_personal_loan_v1(h,label,e.amount,l.id,e.booked,repay_due,false,'Confirmado no extrato Kyra',gen_random_uuid());
     select id into strict tid from public.pf_transactions where household_id=h and type='loan_given' and metadata->>'loan_id'=did::text;
    else raise exception 'Direcao invalida';end if;
    -- Existing financial RPCs perform the authoritative loan/debt accounting.
    -- Switching the newly inserted bank transaction to open_finance reverses only its manual balance effect, atomically.
    update public.pf_transactions set source='open_finance',external_id='pluggy:'||aid||':'||eid,reconciliation_status='matched',metadata=coalesce(metadata,'{}')||jsonb_build_object('bank_review',true,'time_unknown',true),updated_at=now() where id=tid and household_id=h;
   else raise exception 'Acao invalida';end if;
   if tid is null then raise exception 'Lancamento nao criado';end if;
   update kyra_bank.entries set ledger=tid,decision='imported' where account=aid and external_id=eid and ledger is null;
   select balance into strict balance_after from public.pf_accounts where id=l.id;
   if balance_before is distinct from balance_after then raise exception 'Saldo bancario nao pode ser duplicado';end if;
  end if;
 end if;
 if learn and rule_action is not null then
  rule_pattern:=kyra_bank.normalize_label(e.label);
  if length(rule_pattern) between 3 and 240 then
   insert into public.pf_financial_rules(household_id,financial_scope,direction,pattern,match_mode,action,alias,category_id,priority,enabled)
   values(h,l.account_scope,e.direction,rule_pattern,'exact',rule_action,label,cat,100,true)
   on conflict(household_id,financial_scope,direction,match_mode,pattern) do update set action=excluded.action,alias=excluded.alias,category_id=excluded.category_id,priority=excluded.priority,enabled=true,updated_at=now();
  end if;
 end if;
 select * into strict e from kyra_bank.entries where account=aid and external_id=eid;
 insert into kyra_bank.review_state(account,external_id,fingerprint,reviewed_by) values(aid,eid,kyra_bank.review_fingerprint(e),auth.uid()) on conflict(account,external_id) do update set fingerprint=excluded.fingerprint,reviewed_by=excluded.reviewed_by,reviewed_at=now();
end$$;

-- Only exact, explicitly learned expense rules may alter a freshly imported item.
-- Credits, loans, transfers and conflicting rules remain for human confirmation.
create or replace function kyra_bank.apply_learned_rule() returns trigger language plpgsql security definer set search_path='' as $$
declare rule jsonb; l public.pf_accounts%rowtype; t public.pf_transactions%rowtype; category uuid;
begin
 if new.ledger is null or new.decision<>'imported' or (tg_op='UPDATE' and old.ledger is not null) then return new;end if;
 select p.* into l from kyra_bank.accounts a join public.pf_accounts p on p.id=a.local_account where a.id=new.account;
 if not found then return new;end if;
 rule:=kyra_bank.rule_for(l.household_id,l.account_scope,new.direction,new.label);
 if rule is null or rule->>'match_mode'<>'exact' or rule->>'action'<>'expense' or rule->>'category_id' is null then return new;end if;
 category:=(rule->>'category_id')::uuid;
 select * into t from public.pf_transactions where id=new.ledger and household_id=l.household_id and type='expense' and source='open_finance' and debt_id is null and external_id='pluggy:'||new.account||':'||new.external_id;
 if not found then return new;end if;
 perform set_config('pf.trusted_finance','on',true);
 update public.pf_transactions set description=rule->>'alias',merchant=rule->>'alias',category_id=category,updated_at=now() where id=t.id;
 return new;
end$$;
drop trigger if exists kyra_learned_rule on kyra_bank.entries;
create trigger kyra_learned_rule after insert or update of ledger on kyra_bank.entries for each row execute function kyra_bank.apply_learned_rule();
-- Prevent the existing provider-salary heuristic from auto-posting a known lender as revenue.
do $$declare body text; old text:='and r.category in (''Salary'',''Salary payment'') then'; new text:='and r.category in (''Salary'',''Salary payment'') and coalesce(kyra_bank.rule_for(cfg.household,r.account_scope,r.direction,r.label)->>''action'',''income'')=''income'' then';begin
 select pg_get_functiondef('kyra_bank.process(uuid)'::regprocedure) into body;
 if position(new in body)>0 then return;end if;
 if position(old in body)=0 then raise exception 'Versao inesperada do processador Pluggy';end if;
 execute replace(body,old,new);
end$$;

-- Public wrappers are invoker; the private implementations verify group and actor.
create or replace function public.pf_kyra_review_queue(p_household uuid,p_scope text default 'personal',p_limit integer default 50) returns jsonb language sql stable security invoker set search_path='' as $$select kyra_bank_ui.review_queue(p_household,p_scope,p_limit)$$;
create or replace function public.pf_kyra_review_count(p_household uuid) returns jsonb language sql stable security invoker set search_path='' as $$select kyra_bank_ui.review_queue(p_household,'all',0)$$;
create or replace function public.pf_kyra_review_apply(p_household uuid,p_account uuid,p_external text,p_version text,p_action text,p_choice uuid,p_name text,p_category uuid,p_learn boolean,p_repay_due date,p_repay_total numeric) returns void language sql security invoker set search_path='' as $$select kyra_bank_ui.review_apply(p_household,p_account,p_external,p_version,p_action,p_choice,p_name,p_category,p_learn,p_repay_due,p_repay_total)$$;
revoke all on function kyra_bank.normalize_label(text),kyra_bank.rule_for(uuid,text,text,text),kyra_bank.review_fingerprint(kyra_bank.entries),kyra_bank.apply_learned_rule() from public,anon,authenticated;
revoke all on function kyra_bank_ui.review_queue(uuid,text,integer),kyra_bank_ui.review_apply(uuid,uuid,text,text,text,uuid,text,uuid,boolean,date,numeric),public.pf_kyra_review_queue(uuid,text,integer),public.pf_kyra_review_count(uuid),public.pf_kyra_review_apply(uuid,uuid,text,text,text,uuid,text,uuid,boolean,date,numeric) from public,anon,authenticated;
grant execute on function kyra_bank_ui.review_queue(uuid,text,integer),kyra_bank_ui.review_apply(uuid,uuid,text,text,text,uuid,text,uuid,boolean,date,numeric),public.pf_kyra_review_queue(uuid,text,integer),public.pf_kyra_review_count(uuid),public.pf_kyra_review_apply(uuid,uuid,text,text,text,uuid,text,uuid,boolean,date,numeric) to authenticated;

-- CPF lookup: never expose a CPF or email mapping to the browser. Only a masked identifier is returned after authentication.
create table if not exists kyra_lock.cpf_secret(singleton boolean primary key default true check(singleton),key bytea not null);
insert into kyra_lock.cpf_secret(key) values(extensions.gen_random_bytes(32)) on conflict do nothing;
create table if not exists kyra_lock.cpf_accounts(user_id uuid primary key references auth.users(id) on delete cascade,cpf_hash bytea not null unique,mask text not null,created_at timestamptz not null default now());
create table if not exists kyra_lock.cpf_attempts(cpf_hash bytea primary key,window_start timestamptz not null,attempts integer not null check(attempts>=0));
alter table kyra_lock.cpf_secret enable row level security;
alter table kyra_lock.cpf_accounts enable row level security;
alter table kyra_lock.cpf_attempts enable row level security;
revoke all on kyra_lock.cpf_secret,kyra_lock.cpf_accounts,kyra_lock.cpf_attempts from public,anon,authenticated;
create or replace function kyra_lock.valid_cpf(p text) returns boolean language plpgsql immutable set search_path='' as $$declare n integer; i integer; total integer; digit integer;begin
 if p is null or p!~'^[0-9]{11}$' or p=repeat(substr(p,1,1),11) then return false;end if;
 foreach n in array array[9,10] loop total:=0;for i in 1..n loop total:=total+substr(p,i,1)::integer*(n+2-i);end loop;digit:=(total*10)%11;if digit=10 then digit:=0;end if;if digit<>substr(p,n+1,1)::integer then return false;end if;end loop;return true;
end$$;
-- These functions can only be called with the server's service-role key. The route verifies the end-user token before registration/status.
create or replace function public.kyra_cpf_register(p_user uuid,p_cpf text) returns text language plpgsql security invoker set search_path='' as $$
declare digest bytea; mask text; existing bytea;begin
 if not kyra_lock.valid_cpf(p_cpf) then raise exception 'CPF invalido';end if;
 select extensions.hmac(convert_to(p_cpf,'UTF8'),key,'sha256') into strict digest from kyra_lock.cpf_secret;
 mask:='***.***.***-'||right(p_cpf,2);
 perform pg_advisory_xact_lock(hashtextextended(p_user::text,69));
 select cpf_hash into existing from kyra_lock.cpf_accounts where user_id=p_user;
 if found then if existing<>digest then raise exception 'CPF ja cadastrado; use o suporte para alterar';end if;return mask;end if;
 insert into kyra_lock.cpf_accounts(user_id,cpf_hash,mask) values(p_user,digest,mask);
 return mask;
end$$;
create or replace function public.kyra_cpf_status(p_user uuid) returns text language sql stable security invoker set search_path='' as $$select mask from kyra_lock.cpf_accounts where user_id=p_user$$;
create or replace function public.kyra_cpf_lookup(p_cpf text) returns text language plpgsql security invoker set search_path='' as $$
declare digest bytea; n integer; target text; global_key bytea:=sha256(convert_to('kyra-cpf-global-rate-v1','UTF8'));begin
 if not kyra_lock.valid_cpf(p_cpf) then return null;end if;
 insert into kyra_lock.cpf_attempts(cpf_hash,window_start,attempts) values(global_key,now(),1)
 on conflict(cpf_hash) do update set attempts=case when cpf_attempts.window_start<now()-interval '1 minute' then 1 else least(cpf_attempts.attempts+1,100000) end,window_start=case when cpf_attempts.window_start<now()-interval '1 minute' then now() else cpf_attempts.window_start end returning attempts into n;
 if n>150 then return null;end if;
 select extensions.hmac(convert_to(p_cpf,'UTF8'),key,'sha256') into strict digest from kyra_lock.cpf_secret;
 delete from kyra_lock.cpf_attempts where window_start<now()-interval '1 day';
 insert into kyra_lock.cpf_attempts(cpf_hash,window_start,attempts) values(digest,now(),1)
 on conflict(cpf_hash) do update set attempts=case when cpf_attempts.window_start<now()-interval '15 minutes' then 1 else cpf_attempts.attempts+1 end,window_start=case when cpf_attempts.window_start<now()-interval '15 minutes' then now() else cpf_attempts.window_start end returning attempts into n;
 if n>8 then return null;end if;
 select u.email into target from kyra_lock.cpf_accounts a join auth.users u on u.id=a.user_id where a.cpf_hash=digest;
 return target;
end$$;
-- service_role may not have implicit access to a private schema. Grant only required operations.
grant usage on schema kyra_lock to service_role;
grant select on kyra_lock.cpf_secret to service_role;
grant select,insert on kyra_lock.cpf_accounts to service_role;
grant select,insert,update,delete on kyra_lock.cpf_attempts to service_role;
grant select(id,email) on auth.users to service_role;
revoke all on function kyra_lock.valid_cpf(text),public.kyra_cpf_register(uuid,text),public.kyra_cpf_status(uuid),public.kyra_cpf_lookup(text) from public,anon,authenticated;
grant execute on function kyra_lock.valid_cpf(text),public.kyra_cpf_register(uuid,text),public.kyra_cpf_status(uuid),public.kyra_cpf_lookup(text) to service_role;
-- The older bank-feed UI remains usable for historic entries, but cannot post a known loan as income.
do $$declare definition text; updated text;begin
 definition:=pg_get_functiondef('kyra_bank_ui.pf_pluggy_resolve(uuid,text,text,uuid,numeric,date,text)'::regprocedure);
 if position('kyra_bank.rule_for' in definition)=0 then
  updated:=replace(definition,'perform kyra_bank.post_entry(a.id,p_external,p_choice);','if e.direction=''CREDIT'' and (kyra_bank.rule_for(cfg.household,(select account_scope from public.pf_accounts where id=a.local_account),e.direction,e.label)->>''action'')=''loan'' then raise exception ''Confirme o emprestimo na Revisao diaria''; end if; perform kyra_bank.post_entry(a.id,p_external,p_choice);');
  if updated=definition then raise exception 'Versao inesperada da conciliacao Pluggy';end if;
  execute updated;
 end if;
end$$;
-- Daily completion must check the queue again on the server; late imports reopen the review.
create or replace function public.pf_kyra_finish_review(p_household uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
begin
 if auth.uid() is null or not public.pf_can_write(p_household) then raise exception 'Acesso negado';end if;
 if coalesce((public.pf_kyra_review_count(p_household)->>'pending')::integer,0)>0 then raise exception 'Ainda existem movimentacoes para conferir';end if;
 return public.pf_daily_answer_v1(p_household,'registered');
end$$;
create or replace function kyra_bank_ui.cash_expense(h uuid,request_id uuid,n text,v numeric,d date,c uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare a uuid; tid uuid; balance numeric; old public.pf_transactions%rowtype;
begin
 if auth.uid() is null or not public.pf_can_write(h) then raise exception 'Acesso negado';end if;
 perform pg_advisory_xact_lock(hashtextextended(h::text,38));
 if request_id is null or v is null or v::text in ('NaN','Infinity','-Infinity') or v<=0 or v>1000000 or v<>round(v,2) or d is null or d>(now() at time zone 'America/Sao_Paulo')::date or length(btrim(coalesce(n,''))) not between 1 and 160 then raise exception 'Dados invalidos';end if;
 perform public.pf_control_write(h);
 select * into old from public.pf_transactions where household_id=h and external_id='kyra-cash:'||request_id;
 if found then if (old.description,old.amount,old.occurred_on,old.category_id) is distinct from (btrim(n),v,d,c) then raise exception 'Pedido reutilizado com dados diferentes';end if;return old.id;end if;
 select id into strict a from public.pf_accounts where household_id=h and account_scope='personal' and type='cash' and is_active;
 select a1.balance into strict balance from public.pf_accounts a1 where id=a for update;
 if balance<v then raise exception 'Saldo fisico insuficiente; confira os saques e a carteira antes de registrar';end if;
 if not exists(select 1 from public.pf_categories x where x.id=c and x.household_id=h and x.kind='expense') then raise exception 'Categoria invalida';end if;
 insert into public.pf_transactions(household_id,created_by,responsible_user_id,account_id,category_id,type,status,amount,original_amount,description,occurred_on,due_date,paid_at,source,external_id,financial_scope,reconciliation_status,metadata)
 values(h,auth.uid(),auth.uid(),a,c,'expense','paid',v,v,btrim(n),d,d,(d+time '12:00') at time zone 'America/Sao_Paulo','manual','kyra-cash:'||request_id,'personal','matched',jsonb_build_object('origin','daily_review_cash','time_unknown',true)) returning id into tid;
 return tid;
end$$;
create or replace function public.pf_kyra_cash_expense(p_household uuid,p_request uuid,p_name text,p_amount numeric,p_day date,p_category uuid) returns uuid language sql security invoker set search_path='' as $$select kyra_bank_ui.cash_expense(p_household,p_request,p_name,p_amount,p_day,p_category)$$;
revoke all on function public.pf_kyra_finish_review(uuid),kyra_bank_ui.cash_expense(uuid,uuid,text,numeric,date,uuid),public.pf_kyra_cash_expense(uuid,uuid,text,numeric,date,uuid) from public,anon,authenticated;
grant execute on function public.pf_kyra_finish_review(uuid),kyra_bank_ui.cash_expense(uuid,uuid,text,numeric,date,uuid),public.pf_kyra_cash_expense(uuid,uuid,text,numeric,date,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
