create or replace function kyra_bank.apply_closed_bills(rid uuid) returns void language plpgsql set search_path='' as $$
declare r record; sid uuid; existing_due date; n integer;
begin
 for r in select a.local_account,l.household_id,b.due,round(b.total,2) as total
  from kyra_bank.bills b join kyra_bank.accounts a on a.id=b.account
  join public.pf_accounts l on l.id=a.local_account and l.is_active
  join kyra_bank.config c on c.household=l.household_id
  where a.last_fetch >= (select started from kyra_bank.runs where id=rid)
   and b.due>=c.automatic_from and b.total>=0 and b.currency='BRL'
   and (select count(*) from kyra_bank.bills b2 where b2.account=b.account and date_trunc('month',b2.due)=date_trunc('month',b.due))=1
 loop
  -- Do not bill the same cycle twice when the issuer moves its due date over a weekend.
  select count(*),(array_agg(id))[1],min(due_date) into n,sid,existing_due
   from public.pf_card_statement_positions where account_id=r.local_account
   and date_trunc('month',due_date)=date_trunc('month',r.due) and total_amount>0;
  if n>1 then continue; end if;
  if n=1 and existing_due<>r.due then
   if abs(existing_due-r.due)>3 or exists(select from public.pf_card_statements where account_id=r.local_account and due_date=r.due)
    or exists(select from public.pf_card_statements where id=sid and (bank_origin='pluggy_bill' or paid_amount>0))
    then continue; end if;
   update public.pf_card_statements set due_date=r.due where id=sid;
   update public.pf_transactions set due_date=r.due,updated_at=now() where card_statement_id=sid and due_date=existing_due and status in ('planned','overdue');
  elsif n=0 then
   select id into sid from public.pf_card_statements where account_id=r.local_account and due_date=r.due for update;
   if sid is null then
    insert into public.pf_card_statements(household_id,account_id,due_date) values(r.household_id,r.local_account,r.due) returning id into sid;
   end if;
  end if;
  update public.pf_card_statements set bank_origin='pluggy_bill',bank_reported_total=r.total,
   bank_observed_on=(now() at time zone 'America/Sao_Paulo')::date,bank_reported_future=null,bank_adjustment=0
   where id=sid and (bank_origin,bank_reported_total) is distinct from ('pluggy_bill'::text,r.total);
  if found then perform public.pf_refresh_card_account(r.local_account); end if;
 end loop;
end $$;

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
 decision=case
 when e.ledger is not null and (
   (e.amount,e.direction,e.booked,e.label,e.missing) is distinct from (excluded.amount,excluded.direction,excluded.booked,excluded.label,false)
   or (e.status is distinct from excluded.status and not (p_account->>'type'='CREDIT' and e.status is not distinct from 'PENDING' and excluded.status is not distinct from 'POSTED'))
   or (e.bill_due is distinct from excluded.bill_due and not exists(select from public.pf_transactions t
     join public.pf_card_statements s on s.id=t.card_statement_id where t.id=e.ledger and s.due_date=excluded.bill_due)))
 then 'changed' when e.missing and e.ledger is null then 'review' else e.decision end;
 update kyra_bank.entries set missing=true,decision='removed' where account=aid and booked between p_from and p_to and last_run<>p_run and not missing;
end $$;
