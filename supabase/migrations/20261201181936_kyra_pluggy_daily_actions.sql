create function kyra_bank.process_daily(rid uuid) returns void language plpgsql set search_path='' as $$
declare cfg kyra_bank.config%rowtype; r record; cash public.pf_accounts%rowtype;
 n int; tid uuid; due date; cat uuid; category_name text;
begin
 select * into strict cfg from kyra_bank.config;
 perform pg_advisory_xact_lock(hashtextextended(cfg.household::text,38));
 perform set_config('pf.trusted_finance','on',true);
 for r in select e.*,a.local_account,a.kind,a.item_id,l.account_scope,l.closing_day,l.due_day
  from kyra_bank.entries e join kyra_bank.accounts a on a.id=e.account
  join public.pf_accounts l on l.id=a.local_account and l.household_id=cfg.household and l.is_active
  where e.last_run=rid and e.decision='review' and not e.missing and e.ledger is null and e.amount>0 and a.currency='BRL'
  order by e.booked,e.external_id loop
  if r.kind='CREDIT' and r.direction='CREDIT' and r.operation='PAGAMENTO_FATURA' then
   select count(*),(array_agg(t.id))[1] into n,tid from public.pf_transactions t
    where t.household_id=cfg.household and t.type='transfer' and t.status='paid' and t.destination_account_id=r.local_account
    and t.metadata->>'origin'='card_statement_payment' and t.amount=r.amount and abs(t.occurred_on-r.booked)<=3;
   if n=1 and not exists(select from kyra_bank.entries e where e.account=r.account and e.external_id<>r.external_id
     and not e.missing and e.direction='CREDIT' and e.operation=r.operation and e.amount=r.amount and abs(e.booked-r.booked)<=6) then
    update kyra_bank.entries set decision='matched',ledger=tid where account=r.account and external_id=r.external_id;
   end if;
   continue;
  end if;
  if r.kind='BANK' and r.operation='SAQUE' and r.status='POSTED' and r.direction='DEBIT' then
   select count(*),(array_agg(id))[1] into n,tid from public.pf_accounts where household_id=cfg.household
    and account_scope=r.account_scope and type='cash' and is_active;
   if n<>1 then continue; end if;
   select * into strict cash from public.pf_accounts where id=tid for update;
   -- Prefer a unique same-day withdrawal. Nearby evidence is usable only in both directions.
   select count(*),(array_agg(c.id))[1] into n,tid from kyra_bank.candidates(r.account,r.external_id)c
    join public.pf_transactions t on t.id=c.id where c.kind='transfer' and t.destination_account_id=cash.id and c.day=r.booked;
   if n=1 and (select count(*) from kyra_bank.entries e where e.account=r.account and e.booked=r.booked and e.amount=r.amount
       and e.operation='SAQUE' and not e.missing)=1 then
    update kyra_bank.entries set decision='matched',ledger=tid where account=r.account and external_id=r.external_id;
    continue;
   end if;
   select count(*),(array_agg(c.id))[1] into n,tid from kyra_bank.candidates(r.account,r.external_id)c
    join public.pf_transactions t on t.id=c.id where c.kind='transfer' and t.destination_account_id=cash.id;
   if n=1 and (select count(*) from kyra_bank.entries e join public.pf_transactions t on t.id=tid where e.account=r.account
      and abs(e.booked-t.occurred_on)<=3 and e.amount=r.amount and e.operation='SAQUE' and not e.missing and e.ledger is null)=1 then
    update kyra_bank.entries set decision='matched',ledger=tid where account=r.account and external_id=r.external_id;
   end if;
   if r.booked<cfg.automatic_from or n>0 or exists(select from kyra_bank.candidates(r.account,r.external_id))
    or r.booked<=coalesce((cash.balance_updated_at at time zone 'America/Sao_Paulo')::date,'-infinity'::date)
    or exists(select from kyra_bank.entries e where e.account=r.account and e.external_id<>r.external_id and e.amount=r.amount and e.direction=r.direction and e.booked=r.booked and (e.missing or e.provider_id=r.provider_id))
   then continue; end if;
   insert into public.pf_transactions(household_id,created_by,account_id,destination_account_id,type,status,amount,original_amount,occurred_on,paid_at,
    description,source,external_id,financial_scope,reconciliation_status,metadata)
   values(cfg.household,cfg.actor,r.local_account,cash.id,'transfer','paid',r.amount,r.amount,r.booked,
    (r.booked+time '12:00') at time zone 'America/Sao_Paulo','Saque em espécie','open_finance','pluggy:'||r.account||':'||r.external_id,
    r.account_scope,'matched','{"origin":"open_finance","cash_withdrawal":true}') returning id into tid;
   -- The imported transfer is neutral on bank balances; only physical cash has no provider snapshot.
   update public.pf_accounts set balance=balance+r.amount,updated_at=now() where id=cash.id;
   update kyra_bank.entries set decision='imported',ledger=tid where account=r.account and external_id=r.external_id;
   continue;
  end if;
  if r.booked<cfg.automatic_from or r.direction<>'DEBIT' or exists(select from kyra_bank.candidates(r.account,r.external_id))
   or exists(select from kyra_bank.entries e where e.account=r.account and e.external_id<>r.external_id
     and e.direction=r.direction and e.booked=r.booked and e.amount=r.amount and (e.missing or e.provider_id=r.provider_id))
   or exists(select from public.pf_transactions t where t.household_id=cfg.household and t.financial_scope=r.account_scope and t.status in ('planned','overdue')
    and (t.account_id=r.local_account or t.account_id is null) and (t.amount=r.amount or t.card_forecast and kyra_bank.same_merchant(r.label,t.description))
    and abs(coalesce(t.due_date,t.occurred_on)-r.booked)<=7) then continue; end if;
  category_name:=coalesce(kyra_bank.category_for(r.category),case
    when r.category='Digital services' then 'Assinaturas' when r.category in ('School','Kindergarten') then 'Educação'
    when r.category in ('Clothing','Clothing and accessories') then 'Roupa' when r.category='Gym' then 'Academia' end);
  if r.kind='BANK' and r.status='POSTED' then
   if r.operation='PIX' and (category_name is null or
      exists(select from kyra_bank.accounts a where a.owner_key=r.peer_key) or
      exists(select from kyra_bank.entries e join kyra_bank.accounts a on a.id=e.account where a.kind='BANK' and e.account<>r.account
       and e.amount=r.amount and e.direction='CREDIT' and not e.missing and abs(e.booked-r.booked)<=1)) then continue; end if;
   if r.operation='CARTAO' then category_name:=coalesce(category_name,'Outros');
   elsif r.operation not in ('PIX','OUTROS','BOLETO','PAGAMENTO') or r.operation is null then continue; end if;
   if category_name is null then continue; end if;
   due:=null;
  elsif r.kind='CREDIT' and r.status in ('POSTED','PENDING') and r.operation='PAGAMENTO' then
   category_name:=coalesce(category_name,'Outros'); due:=r.bill_due;
   if due is null then
    if r.closing_day is null or r.due_day is null or extract(day from r.booked)=r.closing_day then continue; end if;
    due:=public.pf_card_due_for_charge(r.local_account,r.booked);
   end if;
   if exists(select from public.pf_card_statements where account_id=r.local_account and due_date=due and
     (paid_amount>0 or unallocated_amount>0 or bank_origin='bank_app' and r.booked<=bank_observed_on))
    or exists(select from public.pf_transactions t where t.household_id=cfg.household and t.card_forecast and t.status in ('planned','overdue')
     and t.metadata->>'credit_card_account_id'=r.local_account::text and t.due_date=due
     and (t.amount=r.amount or kyra_bank.same_merchant(r.label,t.description))) then continue; end if;
  else continue; end if;
  select id into cat from public.pf_categories where household_id=cfg.household and name=category_name and kind='expense';
  if cat is not null then perform kyra_bank.post_entry(r.account,r.external_id,cat,due); end if;
 end loop;
end $$;

create or replace function public.kyra_pluggy_finish(p_run uuid,p_status text,p_detail jsonb) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform id from kyra_bank.runs where id=p_run and status='running' for update;
 if not found then return; end if;
 if p_status in ('ok','partial') then
  perform kyra_bank.process(p_run);
  perform kyra_bank.process_daily(p_run);
  perform kyra_bank.apply_closed_bills(p_run);
 end if;
 update public.pf_bank_connections c set status='error',updated_at=now()
 from jsonb_array_elements(coalesce(p_detail->'problems','[]')) x
 where c.household_id=(select household from kyra_bank.config) and c.provider='pluggy' and c.external_item_id=x->>'item_id';
 update kyra_bank.runs set status=p_status,detail=p_detail,finished=now() where id=p_run;
end $$;
revoke all on function kyra_bank.process_daily(uuid) from public,anon,authenticated;
