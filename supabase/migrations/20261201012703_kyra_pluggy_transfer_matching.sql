alter table kyra_bank.accounts add column owner_key text;
alter table kyra_bank.entries add column peer_key text;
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
 update kyra_bank.accounts set owner_key=p_account->>'owner_key' where id=aid;
 insert into kyra_bank.entries as e(account,external_id,booked,direction,amount,label,category,operation,status,provider_id,last_run,pix_ref,bill_due,peer_key)
 select aid,x.id,x.booked,x.direction,x.amount,x.label,x.category,x.operation,x.status,x.provider_id,p_run,x.pix_ref,x.bill_due,x.peer_key
 from jsonb_to_recordset(p_entries) x(id text,booked date,direction text,amount numeric,label text,category text,operation text,status text,provider_id text,pix_ref text,bill_due date,peer_key text)
 on conflict(account,external_id) do update set booked=excluded.booked,direction=excluded.direction,amount=excluded.amount,label=excluded.label,
 category=excluded.category,operation=excluded.operation,status=excluded.status,provider_id=excluded.provider_id,last_run=p_run,missing=false,pix_ref=excluded.pix_ref,bill_due=excluded.bill_due,peer_key=excluded.peer_key,
 decision=case when (e.amount,e.direction,e.booked,e.status,e.label,e.bill_due,e.missing) is distinct from
 (excluded.amount,excluded.direction,excluded.booked,excluded.status,excluded.label,excluded.bill_due,false) and e.ledger is not null then 'changed' when e.missing and e.ledger is null then 'review' else e.decision end;
 update kyra_bank.entries set missing=true,decision='removed' where account=aid and booked between p_from and p_to and last_run<>p_run and not missing;
end $$;

create or replace function kyra_bank.process(rid uuid) returns void language plpgsql set search_path='' as $$
declare cfg kyra_bank.config%rowtype; r record; n integer; strong boolean; tid uuid; twin record; cat uuid;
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
 for r in select e.*,a.local_account,a.kind,a.owner_key,l.account_scope from kyra_bank.entries e join kyra_bank.accounts a on a.id=e.account
  join public.pf_accounts l on l.id=a.local_account and l.household_id=cfg.household and l.is_active
  where e.last_run=rid and not e.missing and e.ledger is null and e.decision='review' and e.amount>0 and a.currency='BRL'
  order by e.booked,e.external_id loop
  if exists(select from kyra_bank.entries where account=r.account and external_id=r.external_id and ledger is not null) then continue; end if;
  select count(*),(array_agg(id))[1],bool_or(kyra_bank.same_merchant(r.label,label)) into n,tid,strong from kyra_bank.candidates(r.account,r.external_id);
  if n=1 and strong and 1=(select count(*) from kyra_bank.entries e where e.account=r.account and e.amount=r.amount and e.direction=r.direction and not e.missing and e.ledger is null and abs(e.booked-r.booked)<=6) then
    update kyra_bank.entries set ledger=tid,decision='matched' where account=r.account and external_id=r.external_id;
    continue;
  end if;
  if r.kind='BANK' and (r.pix_ref is not null or r.peer_key is not null) and r.status='POSTED' and r.direction='DEBIT' then
    select e.*,a.local_account,count(*) over() as cnt into twin from kyra_bank.entries e join kyra_bank.accounts a on a.id=e.account join public.pf_accounts l on l.id=a.local_account
    where ((r.pix_ref is not null and e.pix_ref=r.pix_ref) or (r.peer_key=a.owner_key and e.peer_key=r.owner_key and r.booked=e.booked and e.operation='PIX')) and e.direction='CREDIT' and e.amount=r.amount and e.account<>r.account and e.status='POSTED'
      and e.last_run=rid and e.ledger is null and e.decision='review' and not e.missing and a.kind='BANK' and a.currency='BRL'
      and l.household_id=cfg.household and l.account_scope=r.account_scope and l.is_active;
    if found and twin.cnt=1 and (select count(*) from kyra_bank.entries other join kyra_bank.accounts src on src.id=other.account where other.direction='DEBIT' and other.status='POSTED' and other.amount=r.amount and not other.missing and ((r.pix_ref is not null and other.pix_ref=r.pix_ref) or (other.booked=r.booked and other.operation='PIX' and other.peer_key=r.peer_key and src.owner_key=r.owner_key)))=1
       then
      select count(*),(array_agg(c.id))[1] into n,tid from kyra_bank.candidates(r.account,r.external_id)c join kyra_bank.candidates(twin.account,twin.external_id)d on c.id=d.id where c.kind='transfer';
      if n=1 then
        update kyra_bank.entries set decision='matched',ledger=tid where (account,external_id) in ((r.account,r.external_id),(twin.account,twin.external_id));
        continue;
      end if;
      if r.booked<cfg.automatic_from or exists(select from kyra_bank.candidates(r.account,r.external_id)) or exists(select from kyra_bank.candidates(twin.account,twin.external_id)) then continue; end if;
      insert into public.pf_transactions(household_id,created_by,responsible_user_id,account_id,destination_account_id,type,status,description,amount,original_amount,
       occurred_on,paid_at,source,external_id,reconciliation_status,financial_scope,metadata)
      values(cfg.household,cfg.actor,cfg.actor,r.local_account,twin.local_account,'transfer','paid','Pix entre contas próprias',r.amount,r.amount,r.booked,
       (r.booked+time '12:00') at time zone 'America/Sao_Paulo','open_finance','pluggy:'||r.account||':'||r.external_id,'matched',r.account_scope,'{"internal_transfer":true}')
      returning id into tid;
      update kyra_bank.entries set decision='imported',ledger=tid where (account,external_id) in ((r.account,r.external_id),(twin.account,twin.external_id));
    end if;
    if r.operation='PIX' then continue; end if;
  end if;
  select count(*) into n from kyra_bank.candidates(r.account,r.external_id);
  if n>0 or r.booked<cfg.automatic_from or exists(select from kyra_bank.entries other where other.account=r.account and other.external_id<>r.external_id and other.ledger is not null and other.amount=r.amount and other.booked=r.booked and other.direction=r.direction and (other.missing or other.provider_id is not null and other.provider_id=r.provider_id)) then continue; end if;
  if exists(select from public.pf_transactions p where p.household_id=cfg.household and p.financial_scope=r.account_scope and p.status in ('planned','overdue')
    and p.amount=r.amount and abs(coalesce(p.due_date,p.occurred_on)-r.booked)<=7 and (p.account_id=r.local_account or p.account_id is null))
    then continue; end if;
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
 if p_status in ('ok','partial') then perform kyra_bank.process(p_run); end if;
 update public.pf_bank_connections c set status='error',updated_at=now()
 from jsonb_array_elements(coalesce(p_detail->'problems','[]')) x
 where c.household_id=(select household from kyra_bank.config) and c.provider='pluggy' and c.external_item_id=x->>'item_id';
 update kyra_bank.runs set status=p_status,detail=p_detail,finished=now() where id=p_run;
end $$;
