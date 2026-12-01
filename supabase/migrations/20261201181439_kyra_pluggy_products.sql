-- Provider snapshots are observations, not cash transactions.
create table kyra_bank.assets(
 item uuid not null, external_id uuid not null, title text not null, currency text not null,
 status text, net numeric, basis numeric, product text, valued_on date,
 present boolean not null default true, local_account uuid unique references public.pf_accounts(id),
 primary key(item,external_id)
);
create table kyra_bank.bills(
 account uuid references kyra_bank.accounts(id), external_id text not null,
 due date not null, total numeric, currency text, primary key(account,external_id)
);
revoke all on kyra_bank.assets,kyra_bank.bills from public,anon,authenticated;
create function public.kyra_pluggy_products(p_run uuid,p_item uuid,p_assets jsonb,p_card uuid,p_bills jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare r record; bank record; acct uuid; cfg kyra_bank.config%rowtype;
begin
 if not exists(select from kyra_bank.runs where id=p_run and status='running' and started>=now()-interval '8 minutes')
 then raise exception 'Execução inválida'; end if;
 select * into strict cfg from kyra_bank.config;
 perform pg_advisory_xact_lock(hashtextextended(cfg.household::text,38));
 if p_card is not null then
  if not exists(select from kyra_bank.accounts where id=p_card and item_id=p_item and kind='CREDIT') then raise exception 'Cartão divergente'; end if;
  insert into kyra_bank.bills(account,external_id,due,total,currency)
   select p_card,x.id,x.due,x.total,x.currency from jsonb_to_recordset(p_bills) x(id text,due date,total numeric,currency text)
   on conflict(account,external_id) do update set due=excluded.due,total=excluded.total,currency=excluded.currency;
 end if;
 if p_assets is null then return; end if;
 select l.account_scope,l.institution_name,l.owner_user_id into bank from kyra_bank.accounts a
  join public.pf_accounts l on a.local_account=l.id and l.household_id=cfg.household
  where a.item_id=p_item and a.kind='BANK' and l.is_active order by a.id limit 1;
 if not found or exists(select from kyra_bank.accounts a join public.pf_accounts l on l.id=a.local_account
    where a.item_id=p_item and (l.account_scope<>bank.account_scope or l.household_id<>cfg.household)) then
   if jsonb_array_length(p_assets)>0 then raise exception 'Confira o vínculo da instituição'; end if;
   return;
 end if;
 insert into kyra_bank.assets(item,external_id,title,currency,status,net,basis,product,valued_on)
 select p_item,x.id,x.title,x.currency,x.status,x.net,x.basis,x.product,x.valued_on from jsonb_to_recordset(p_assets)
 x(id uuid,title text,currency text,status text,net numeric,basis numeric,product text,valued_on date)
 on conflict(item,external_id) do update set title=excluded.title,currency=excluded.currency,status=excluded.status,net=excluded.net,
 basis=excluded.basis,product=excluded.product,valued_on=excluded.valued_on,present=true;
 update kyra_bank.assets a set present=false where item=p_item and present and not exists
 (select from jsonb_array_elements(p_assets) x where (x->>'id')::uuid=a.external_id);
 for r in select * from kyra_bank.assets where item=p_item and currency='BRL' loop
  if not r.present or r.status='INACTIVE' then
   if r.local_account is not null then update public.pf_accounts set is_active=false,balance=0 where id=r.local_account and (is_active or balance<>0); end if;
   continue;
  end if;
  if r.net is null or r.net<0 then continue; end if;
  if r.status is distinct from 'ACTIVE' and (r.status is not null or r.net=0) then continue; end if;
  if r.local_account is null then
   if exists(select from public.pf_accounts a where a.household_id=cfg.household and a.account_scope=bank.account_scope
    and a.type='investment' and a.source='manual' and a.is_active and a.balance>0 and lower(a.institution_name)=lower(bank.institution_name))
   then raise exception 'Aplicação manual existente precisa de vínculo'; end if;
   insert into public.pf_accounts(household_id,owner_user_id,account_scope,name,institution_name,type,source,external_id,balance,
    investment_asset_type,investment_cost_basis,investment_last_valued_at,balance_updated_at)
   values(cfg.household,bank.owner_user_id,bank.account_scope,r.title,bank.institution_name,'investment','open_finance',
    'pluggy:asset:'||r.external_id,r.net,r.product,coalesce(r.basis,0),r.valued_on,now()) returning id into acct;
   update kyra_bank.assets set local_account=acct where item=r.item and external_id=r.external_id;
  else
   update public.pf_accounts set name=r.title,balance=r.net,investment_cost_basis=coalesce(r.basis,0),investment_last_valued_at=r.valued_on,
     is_active=true,balance_updated_at=now(),updated_at=now() where id=r.local_account and
     (name,balance,investment_cost_basis,investment_last_valued_at,is_active) is distinct from (r.title,r.net,coalesce(r.basis,0),r.valued_on,true);
  end if;
 end loop;
end $$;
revoke all on function public.kyra_pluggy_products(uuid,uuid,jsonb,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.kyra_pluggy_products(uuid,uuid,jsonb,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
