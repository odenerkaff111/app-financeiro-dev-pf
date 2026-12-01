alter table public.pf_card_statements
 add column bank_reported_total numeric(14,2) check(bank_reported_total>=0),
 add column bank_observed_on date,
 add column bank_origin text check(bank_origin in ('bank_app','pluggy_bill')),
 add column bank_adjustment numeric(14,2) not null default 0,
 add column bank_reported_future numeric(14,2) check(bank_reported_future>=0);

create or replace view public.pf_card_statement_positions with(security_invoker=true) as
select s.id,s.household_id,s.account_id,s.due_date,s.unallocated_amount,s.paid_amount,s.created_at,
 t.amount::numeric(14,2) as itemized_amount,v.total::numeric(14,2) as total_amount,
 greatest(v.total-s.paid_amount,0)::numeric(14,2) as remaining_amount
from public.pf_card_statements s
cross join lateral(select coalesce(sum(t.amount),0) amount from public.pf_transactions t
 where t.card_statement_id=s.id and t.status<>'cancelled' and not t.card_forecast) t
cross join lateral(select case when s.bank_origin='pluggy_bill' then s.bank_reported_total
 else greatest(0,s.unallocated_amount+t.amount+s.bank_adjustment) end as total) v;

create or replace view public.pf_card_statement_dashboard with(security_invoker=true) as
select s.id,s.household_id,s.account_id,s.due_date,s.unallocated_amount,s.paid_amount,s.created_at,s.itemized_amount,
 s.total_amount,s.remaining_amount,a.name as card_name,a.institution_name,a.card_owner_type,a.card_holder_name,
 coalesce(i.item_count,0)::int as item_count,
 md5(jsonb_build_array(s.id,s.due_date,s.unallocated_amount,s.paid_amount,coalesce(i.snapshot,'[]'::jsonb),
  s.total_amount,o.bank_origin,o.bank_observed_on)::text) as version_token,
 o.bank_origin,o.bank_observed_on,o.bank_reported_total,o.bank_reported_future,
 (s.total_amount-s.unallocated_amount-s.itemized_amount)::numeric(14,2) as bank_difference
from public.pf_card_statement_positions s join public.pf_card_statements o on o.id=s.id
join public.pf_accounts a on a.id=s.account_id and a.household_id=s.household_id
left join lateral(select count(*) filter(where t.status<>'cancelled' and not t.card_forecast) as item_count,
 jsonb_agg(jsonb_build_array(t.id,t.amount,t.status,t.due_date,t.card_forecast,extract(epoch from t.updated_at)) order by t.id) snapshot
 from public.pf_transactions t where t.card_statement_id=s.id and t.household_id=s.household_id)i on true;
create or replace view public.pf_personal_card_statements_v1 with(security_invoker=true) as
 select s.* from public.pf_card_statement_dashboard s join public.pf_accounts a on a.id=s.account_id where a.account_scope='personal';

create function kyra_bank.apply_closed_bills(rid uuid) returns void language plpgsql set search_path='' as $$
declare r record; sid uuid; n integer;
begin
 for r in select a.local_account,l.household_id,b.due,round(b.total,2) as total
  from kyra_bank.bills b join kyra_bank.accounts a on a.id=b.account
  join public.pf_accounts l on l.id=a.local_account and l.is_active
  join kyra_bank.config c on c.household=l.household_id
  where a.last_fetch >= (select started from kyra_bank.runs where id=rid)
   and b.due>=c.automatic_from and b.total>=0 and b.currency='BRL'
   and (select count(*) from kyra_bank.bills b2 where b2.account=b.account and date_trunc('month',b2.due)=date_trunc('month',b.due))=1
 loop
  select id into sid from public.pf_card_statements where account_id=r.local_account and due_date=r.due for update;
  if sid is null then
   select count(*),(array_agg(id))[1] into n,sid from public.pf_card_statement_positions where account_id=r.local_account
    and date_trunc('month',due_date)=date_trunc('month',r.due) and total_amount>0;
   if n>0 then continue; end if;
   insert into public.pf_card_statements(household_id,account_id,due_date) values(r.household_id,r.local_account,r.due) returning id into sid;
  end if;
  update public.pf_card_statements set bank_origin='pluggy_bill',bank_reported_total=r.total,
   bank_observed_on=(now() at time zone 'America/Sao_Paulo')::date,bank_reported_future=null,bank_adjustment=0
   where id=sid and (bank_origin,bank_reported_total) is distinct from ('pluggy_bill'::text,r.total);
  if found then perform public.pf_refresh_card_account(r.local_account); end if;
 end loop;
end $$;
revoke all on function kyra_bank.apply_closed_bills(uuid) from public,anon,authenticated;
notify pgrst,'reload schema';
