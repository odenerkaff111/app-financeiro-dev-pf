alter table kyra_bank.entries add column pix_ref text, add column bill_due date;
alter table kyra_bank.accounts add column applied_asof timestamptz;
create index on kyra_bank.entries(ledger) where ledger is not null;
create index on kyra_bank.entries(pix_ref) where pix_ref is not null;
create or replace function public.kyra_pluggy_save(p_run uuid,p_account jsonb,p_entries jsonb,p_from date,p_to date) returns void
language plpgsql security definer set search_path='' as $$
declare aid uuid:=(p_account->>'id')::uuid; iid uuid:=(p_account->>'item')::uuid;
begin
 if not exists(select from kyra_bank.runs where id=p_run and status='running' and started>=now()-interval '8 minutes') then raise exception 'Execução inválida'; end if;
 perform pg_advisory_xact_lock(hashtextextended(aid::text,15));
 insert into kyra_bank.accounts as a(id,item_id,bank,title,kind,subtype,currency,holder_hint,balance,available_credit,snapshot_at,last_fetch)
 values(aid,iid,p_account->>'bank',p_account->>'name',p_account->>'type',p_account->>'subtype',p_account->>'currency',p_account->>'holder',
 (p_account->>'balance')::numeric,(p_account->>'available')::numeric,(p_account->>'asof')::timestamptz,now())
 on conflict(id) do update set bank=excluded.bank,title=excluded.title,holder_hint=excluded.holder_hint,balance=excluded.balance,
 available_credit=excluded.available_credit,snapshot_at=excluded.snapshot_at,last_fetch=now()
 where a.item_id=excluded.item_id and a.kind=excluded.kind and a.currency=excluded.currency;
 if not found then raise exception 'Conta de origem divergente'; end if;
 insert into kyra_bank.entries as e(account,external_id,booked,direction,amount,label,category,operation,status,provider_id,last_run,pix_ref,bill_due)
 select aid,x.id,x.booked,x.direction,x.amount,x.label,x.category,x.operation,x.status,x.provider_id,p_run,x.pix_ref,x.bill_due
 from jsonb_to_recordset(p_entries) x(id text,booked date,direction text,amount numeric,label text,category text,operation text,status text,provider_id text,pix_ref text,bill_due date)
 on conflict(account,external_id) do update set booked=excluded.booked,direction=excluded.direction,amount=excluded.amount,label=excluded.label,
 category=excluded.category,operation=excluded.operation,status=excluded.status,provider_id=excluded.provider_id,last_run=p_run,missing=false,pix_ref=excluded.pix_ref,bill_due=excluded.bill_due,
 decision=case when (e.amount,e.direction,e.booked,e.status,e.label,e.bill_due,e.missing) is distinct from
 (excluded.amount,excluded.direction,excluded.booked,excluded.status,excluded.label,excluded.bill_due,false) and e.ledger is not null then 'changed' when e.missing and e.ledger is null then 'review' else e.decision end;
 update kyra_bank.entries set missing=true,decision='removed' where account=aid and booked between p_from and p_to and last_run<>p_run and not missing;
end $$;

-- Only economically compatible records can be linked to an existing entry.
create function kyra_bank.candidates(p_account uuid,p_external text)
returns table(id uuid,label text,day date,kind text,bank_direction text) language sql stable set search_path='' as $$
 select t.id,t.description,t.occurred_on,t.type,e.direction
 from kyra_bank.entries e join kyra_bank.accounts a on a.id=e.account
 join public.pf_accounts l on l.id=a.local_account
 join public.pf_transactions t on t.household_id=l.household_id and t.amount=e.amount
 left join public.pf_card_statements s on s.id=t.card_statement_id
 where e.account=p_account and e.external_id=p_external and not e.missing
 and t.status<>'cancelled' and abs(t.occurred_on-e.booked)<=3 and (
  (a.kind='CREDIT' and s.account_id=l.id and e.direction='DEBIT' and t.type='expense' and not t.card_forecast)
  or (a.kind='BANK' and t.status='paid' and (
    (e.direction='DEBIT' and t.account_id=l.id and t.type in ('expense','transfer','debt_payment','loan_given','investment_contribution'))
    or (e.direction='CREDIT' and (t.destination_account_id=l.id and t.type in ('transfer','investment_withdrawal','investment_contribution')
      or t.account_id=l.id and t.type in ('income','debt_received','loan_repayment'))))))
 and not exists(select from kyra_bank.entries other where other.ledger=t.id and other.account=a.id and other.external_id<>e.external_id)
$$;
create function kyra_bank.same_merchant(left_text text,right_text text) returns boolean
language sql immutable set search_path='' as $$
 select exists(select from regexp_split_to_table(translate(lower(left_text),'áàãâéêíóôõúç','aaaaeeiooouc'),'[^a-z0-9]+') word
 where length(word)>=4 and word not in ('compra','cartao','debito','credito','pix','pagamento','recebido','recebida','enviado','enviada',
 'transferencia','posto','padaria','supermercados','drogaria','loja','supermercado','ltda','pessoa','fisica','banco','conta','saque','para','pelo','pela','spend')
 and word=any(regexp_split_to_array(translate(lower(right_text),'áàãâéêíóôõúç','aaaaeeiooouc'),'[^a-z0-9]+')))
$$;
create function kyra_bank.category_for(c text) returns text language sql immutable set search_path='' as $$
 select case
 when c in ('Groceries','Supermarket') then 'Alimentação'
 when c='Gas stations' then 'Gasolina'
 when c='Pharmacy' then 'Saúde'
 when c in ('Food delivery','Restaurants','Eating out') then 'Restaurantes e delivery'
 when c in ('Pet supplies and vet','Shopping','Shopping malls') then 'Outros'
 when c in ('Salary','Salary payment') then 'Salário'
 end
$$;
-- Post an individual confirmed movement; bank balances come from the separate provider snapshot.
create function kyra_bank.post_entry(aid uuid,eid text,cat uuid,override_due date default null) returns uuid
language plpgsql set search_path='' as $$
declare e kyra_bank.entries%rowtype; a kyra_bank.accounts%rowtype; l public.pf_accounts%rowtype;
 cfg kyra_bank.config%rowtype; tid uuid; sid uuid; due date; card boolean; k text; snap numeric;
begin
 select * into strict e from kyra_bank.entries where account=aid and external_id=eid for update;
 select * into strict a from kyra_bank.accounts where id=aid;
 select * into strict cfg from kyra_bank.config;
 select * into strict l from public.pf_accounts where id=a.local_account and household_id=cfg.household and is_active;
 if e.ledger is not null then return e.ledger; end if;
 if e.missing or a.currency<>'BRL' or e.amount<=0 or e.direction not in ('CREDIT','DEBIT')
 or not exists(select from public.pf_categories where id=cat and household_id=l.household_id)
 then raise exception 'Lançamento indisponível'; end if;
 card:=a.kind='CREDIT'; due:=coalesce(override_due,e.bill_due);
 if card then
   if due is null or e.direction<>'DEBIT' or e.status not in ('POSTED','PENDING') then raise exception 'Confira a fatura e seu vencimento'; end if;
   insert into public.pf_card_statements(household_id,account_id,due_date) values(l.household_id,l.id,due) on conflict(account_id,due_date) do nothing;
   select id,unallocated_amount into sid,snap from public.pf_card_statements where account_id=l.id and due_date=due and paid_amount=0 for update;
   if sid is null or snap>0 then raise exception 'Confira a fatura já paga ou com saldo sem detalhamento'; end if;
 elsif e.status<>'POSTED' then raise exception 'Movimentação bancária em processamento'; end if;
 k:=case e.direction when 'DEBIT' then 'expense' else 'income' end;
 insert into public.pf_transactions(household_id,created_by,responsible_user_id,account_id,type,status,description,amount,original_amount,occurred_on,
 due_date,paid_at,category_id,financial_scope,source,external_id,reconciliation_status,card_statement_id,metadata)
 values(l.household_id,cfg.actor,cfg.actor,case when not card then l.id end,k,case when card then 'planned' else 'paid' end,e.label,e.amount,e.amount,e.booked,
 case when card then due else e.booked end,case when not card then (e.booked+time '12:00') at time zone 'America/Sao_Paulo' end,cat,l.account_scope,'open_finance',
 'pluggy:'||aid||':'||eid,'matched',sid,case when card then jsonb_build_object('origin','open_finance','payment_method','credit_card','credit_card_account_id',l.id,'charge_confirmed',true) else '{"origin":"open_finance"}'::jsonb end)
 returning id into tid;
 if card then perform public.pf_refresh_card_account(l.id); end if;
 update kyra_bank.entries set ledger=tid,decision='imported' where account=aid and external_id=eid;
 return tid;
end $$;

create function kyra_bank.process(rid uuid) returns void language plpgsql set search_path='' as $$
declare cfg kyra_bank.config%rowtype; r record; t record; prev numeric; n integer; strong boolean; tid uuid; twin record; cat uuid;
begin
 select * into strict cfg from kyra_bank.config;
 perform pg_advisory_xact_lock(hashtextextended(cfg.household::text,38));
 perform set_config('pf.trusted_finance','on',true);
 -- Private mapping is registered only after comparing account, holder, product type and PF/PJ.
 for r in select a.*,l.institution_name,l.balance_updated_at,l.balance as book_balance,l.available_credit as book_limit
  from kyra_bank.accounts a join public.pf_accounts l on l.id=a.local_account and l.household_id=cfg.household and l.is_active
  where a.currency='BRL' and a.last_fetch>=(select started from kyra_bank.runs where id=rid)
  order by a.id for update of l loop
   insert into public.pf_bank_connections(household_id,owner_user_id,provider,external_item_id,institution_name,status,last_sync_at)
   values(cfg.household,cfg.actor,'pluggy',r.item_id::text,r.institution_name,'active',r.last_fetch)
   on conflict(provider,external_item_id) do update set last_sync_at=excluded.last_sync_at,status='active',updated_at=now()
    where pf_bank_connections.household_id=excluded.household_id;
   if r.snapshot_at is not null and r.snapshot_at>coalesce(r.applied_asof,'-infinity'::timestamptz)
      and r.snapshot_at>=coalesce(r.balance_updated_at,'-infinity'::timestamptz) then
     if r.kind='BANK' and r.balance is not null and r.balance is distinct from r.book_balance then
        insert into public.pf_balance_reconciliations(household_id,account_id,previous_balance,confirmed_balance,reason,created_by,metadata)
        values(cfg.household,r.local_account,r.book_balance,r.balance,'Saldo do extrato Pluggy',cfg.actor,jsonb_build_object('asof',r.snapshot_at,'origin','open_finance'));
        -- Freeze only settled manual sides already reflected in this snapshot, once per account.
        perform set_config('pf.reconciliation_batch','on',true);
        update public.pf_transactions p set metadata=jsonb_set(p.metadata,'{balance_snapshot_accounts}',coalesce(p.metadata->'balance_snapshot_accounts','[]'::jsonb)||to_jsonb(r.local_account::text))
          where p.household_id=cfg.household and p.status='paid' and p.source not in ('open_finance','import')
          and (p.account_id=r.local_account or p.destination_account_id=r.local_account) and p.created_at<=r.snapshot_at and p.occurred_on<=(r.snapshot_at at time zone 'America/Sao_Paulo')::date
          and not(coalesce(p.metadata->'balance_snapshot_accounts','[]'::jsonb) ? r.local_account::text);
        perform set_config('pf.reconciliation_batch','off',true);
        update public.pf_accounts set balance=r.balance,balance_updated_at=r.snapshot_at,updated_at=now() where id=r.local_account;
     elsif r.kind='CREDIT' and r.available_credit is not null and r.available_credit is distinct from r.book_limit then
        update public.pf_accounts set available_credit=r.available_credit,balance_updated_at=r.snapshot_at,updated_at=now() where id=r.local_account;
     end if;
     update kyra_bank.accounts set applied_asof=r.snapshot_at where id=r.id;
   end if;
 end loop;
 for r in select e.*,a.local_account,a.kind,l.account_scope from kyra_bank.entries e join kyra_bank.accounts a on a.id=e.account
  join public.pf_accounts l on l.id=a.local_account and l.household_id=cfg.household and l.is_active
  where e.last_run=rid and not e.missing and e.ledger is null and e.decision='review' and e.amount>0 and a.currency='BRL'
  order by e.booked,e.external_id loop
  if exists(select from kyra_bank.entries where account=r.account and external_id=r.external_id and ledger is not null) then continue; end if;
  select count(*),(array_agg(id))[1],bool_or(kyra_bank.same_merchant(r.label,label)) into n,tid,strong from kyra_bank.candidates(r.account,r.external_id);
  if n=1 and strong and 1=(select count(*) from kyra_bank.entries e where e.account=r.account and e.amount=r.amount and e.direction=r.direction and not e.missing and e.ledger is null and abs(e.booked-r.booked)<=6) then
    update kyra_bank.entries set ledger=tid,decision='matched' where account=r.account and external_id=r.external_id;
    continue;
  end if;
  if n>0 or r.booked<cfg.automatic_from then continue; end if;
  if exists(select from public.pf_transactions p where p.household_id=cfg.household and p.financial_scope=r.account_scope and p.status in ('planned','overdue')
    and p.amount=r.amount and abs(coalesce(p.due_date,p.occurred_on)-r.booked)<=7 and (p.account_id=r.local_account or p.account_id is null))
    then continue; end if;
  if r.kind='BANK' and r.pix_ref is not null and r.status='POSTED' and r.direction='DEBIT' then
    select e.*,a.local_account into twin from kyra_bank.entries e join kyra_bank.accounts a on a.id=e.account join public.pf_accounts l on l.id=a.local_account
    where e.pix_ref=r.pix_ref and e.direction='CREDIT' and e.amount=r.amount and e.account<>r.account and e.status='POSTED'
      and e.last_run=rid and e.ledger is null and e.decision='review' and not e.missing and a.kind='BANK' and a.currency='BRL'
      and l.household_id=cfg.household and l.account_scope=r.account_scope and l.is_active;
    if found and (select count(*) from kyra_bank.entries e where e.pix_ref=r.pix_ref and not e.missing)=2
       and not exists(select from kyra_bank.candidates(twin.account,twin.external_id)) then
      insert into public.pf_transactions(household_id,created_by,responsible_user_id,account_id,destination_account_id,type,status,description,amount,original_amount,
       occurred_on,paid_at,source,external_id,reconciliation_status,financial_scope,metadata)
      values(cfg.household,cfg.actor,cfg.actor,r.local_account,twin.local_account,'transfer','paid','Pix entre contas próprias',r.amount,r.amount,r.booked,
       (r.booked+time '12:00') at time zone 'America/Sao_Paulo','open_finance','pluggy:'||r.account||':'||r.external_id,'matched',r.account_scope,'{"internal_transfer":true}')
      returning id into tid;
      update kyra_bank.entries set decision='imported',ledger=tid where (account,external_id) in ((r.account,r.external_id),(twin.account,twin.external_id));
    end if;
    continue;
  end if;
  select id into cat from public.pf_categories where household_id=cfg.household and name=kyra_bank.category_for(r.category);
  if cat is null then continue; end if;
  if (r.kind='BANK' and r.status='POSTED' and ((r.direction='DEBIT' and r.operation in ('CARTAO','OUTROS','PAGAMENTO') and r.category not in ('Salary','Salary payment'))
   or (r.direction='CREDIT' and r.category in ('Salary','Salary payment'))))
   or (r.kind='CREDIT' and r.direction='DEBIT' and r.operation='PAGAMENTO' and r.bill_due is not null and r.status in ('POSTED','PENDING')
      and not exists(select from public.pf_card_statements where account_id=r.local_account and due_date=r.bill_due and (paid_amount>0 or unallocated_amount>0))) then
     perform kyra_bank.post_entry(r.account,r.external_id,cat);
  end if;
 end loop;
end $$;
create or replace function public.kyra_pluggy_finish(p_run uuid,p_status text,p_detail jsonb) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform id from kyra_bank.runs where id=p_run and status='running' for update;
 if not found then return; end if;
 if p_status='ok' then perform kyra_bank.process(p_run); end if;
 update kyra_bank.runs set status=p_status,detail=p_detail,finished=now() where id=p_run;
end $$;
revoke all on all functions in schema kyra_bank from public,anon,authenticated;

create function public.pf_pluggy_feed(p_household uuid,p_scope text,p_page integer default 0,p_review boolean default true)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if not exists(select from kyra_bank.config where household=p_household and actor=auth.uid()) or not public.pf_is_member(p_household) then return null; end if;
 if p_scope not in ('personal','business') or p_page<0 then raise exception 'Filtro inválido'; end if;
 with accounts as (
  select a.id,l.name,a.kind,a.last_fetch from kyra_bank.accounts a join public.pf_accounts l on l.id=a.local_account
  where l.household_id=p_household and l.account_scope=p_scope and l.is_active
 ), feed as (
  select e.*,a.name,a.kind from kyra_bank.entries e join accounts a on a.id=e.account
  where not p_review or e.decision in ('review','changed','removed')
 ), page as (select * from feed order by booked desc,account,external_id limit 20 offset p_page*20)
 select jsonb_build_object(
  'total',(select count(*) from feed),'pending',(select count(*) from kyra_bank.entries e join accounts a on a.id=e.account where e.decision in ('review','changed','removed')),
  'accounts',(select coalesce(jsonb_agg(jsonb_build_object('name',name,'last',last_fetch) order by name),'[]') from accounts),
  'lastRun',(select jsonb_build_object('status',status,'time',requested) from kyra_bank.runs order by requested desc limit 1),
  'entries',(select coalesce(jsonb_agg(jsonb_build_object('account',p.account,'name',p.name,'external',p.external_id,'day',p.booked,
   'label',p.label,'amount',p.amount,'direction',p.direction,'kind',p.kind,'decision',p.decision,'status',p.status,'due',p.bill_due,
   'candidates',case when p.ledger is null and not p.missing and p.decision='review' then
    (select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'day',c.day,'label',c.label)),'[]') from kyra_bank.candidates(p.account,p.external_id)c) else '[]'::jsonb end)
   order by p.booked desc,p.account,p.external_id),'[]') from page p))
 into result;
 return result;
end $$;
create function public.pf_pluggy_resolve(p_account uuid,p_external text,p_action text,p_choice uuid,p_amount numeric,p_booked date,p_label text) returns void
language plpgsql security definer set search_path='' as $$
declare cfg kyra_bank.config%rowtype; e kyra_bank.entries%rowtype; a kyra_bank.accounts%rowtype;
begin
 select * into cfg from kyra_bank.config where actor=auth.uid();
 if not found or not public.pf_can_write(cfg.household) then raise exception 'Acesso negado'; end if;
 perform pg_advisory_xact_lock(hashtextextended(cfg.household::text,38));
 select ba.* into strict a from kyra_bank.accounts ba join public.pf_accounts l on l.id=ba.local_account where ba.id=p_account and l.household_id=cfg.household and l.is_active;
 select * into strict e from kyra_bank.entries where account=a.id and external_id=p_external for update;
 if (e.amount,e.booked,e.label) is distinct from (p_amount,p_booked,p_label) then raise exception 'O banco atualizou a movimentação. Recarregue o extrato.'; end if;
 if p_action='keep' and e.decision in ('removed','changed') then
   update kyra_bank.entries set decision=case when e.ledger is null then 'ignored' else 'kept' end where account=a.id and external_id=p_external;
   return;
 end if;
 if e.decision<>'review' or e.ledger is not null or e.missing then raise exception 'Este item já foi revisado'; end if;
 case p_action
 when 'link' then
   if not exists(select from kyra_bank.candidates(a.id,p_external) where id=p_choice) then raise exception 'Lançamento não corresponde ao extrato'; end if;
   update kyra_bank.entries set ledger=p_choice,decision='matched' where account=a.id and external_id=p_external;
 when 'ignore' then update kyra_bank.entries set decision='ignored' where account=a.id and external_id=p_external;
 when 'post' then
   if a.kind<>'BANK' or e.status<>'POSTED' or p_choice is null then raise exception 'Confira a fatura ou a categoria'; end if;
   perform kyra_bank.post_entry(a.id,p_external,p_choice);
 else raise exception 'Ação inválida';
 end case;
end $$;
revoke all on function public.pf_pluggy_feed(uuid,text,integer,boolean),public.pf_pluggy_resolve(uuid,text,text,uuid,numeric,date,text) from public,anon;
grant execute on function public.pf_pluggy_feed(uuid,text,integer,boolean),public.pf_pluggy_resolve(uuid,text,text,uuid,numeric,date,text) to authenticated;
notify pgrst,'reload schema';
