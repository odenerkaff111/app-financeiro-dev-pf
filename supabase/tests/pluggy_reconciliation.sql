-- A configured project with two mapped BRL personal checking accounts is required.
-- All synthetic entries, ledger events and classifications are rolled back.
begin;
do $$
declare
 cfg kyra_bank.config%rowtype; a uuid; b uuid; rid uuid := gen_random_uuid();
 exp text := gen_random_uuid()::text; outgoing text:= gen_random_uuid()::text; incoming text:= gen_random_uuid()::text;
 posted_on date; receipt uuid; original_total int; exp_count int;
 from_ledger uuid; to_ledger uuid; feed jsonb; accounts uuid[];
begin
 select * into strict cfg from kyra_bank.config;
 perform pg_advisory_xact_lock(hashtextextended(cfg.household::text,38));
 select array_agg(s.id order by s.id) into strict accounts from (select ba.id from kyra_bank.accounts ba join public.pf_accounts l on l.id=ba.local_account
   where ba.kind='BANK' and l.account_scope='personal' and l.household_id=cfg.household order by ba.id limit 2)s;
 a:=accounts[1]; b:=accounts[2];
 if b is null then raise exception 'O teste precisa de duas contas PF'; end if;
 posted_on:=greatest(cfg.automatic_from,(now() at time zone 'America/Sao_Paulo')::date);
 insert into kyra_bank.runs(id,started,status) values(rid,now(),'running');
 select count(*) into original_total from public.pf_transactions where household_id=cfg.household;
 insert into kyra_bank.entries(account,external_id,booked,direction,amount,label,category,operation,status,pix_ref,last_run)
 values(a,exp,posted_on,'DEBIT',13.47,'Padaria do teste','Groceries','CARTAO','POSTED',null,rid),
       (a,outgoing,posted_on,'DEBIT',27.81,'Pix de teste','Transfers','PIX','POSTED',outgoing,rid),
       (b,incoming,posted_on,'CREDIT',27.81,'Crédito de teste','Transfers','PIX','POSTED',outgoing,rid);
 perform kyra_bank.process(rid);
 select ledger into strict from_ledger from kyra_bank.entries where external_id=outgoing;
 select ledger into strict to_ledger from kyra_bank.entries where external_id=incoming;
 if from_ledger is null or from_ledger is distinct from to_ledger or not exists(select from public.pf_transactions where id=from_ledger and type='transfer') then
   raise exception 'O Pix não corresponde a uma única transferência'; end if;
 select ledger into strict receipt from kyra_bank.entries where external_id=exp;
 if not exists(select from public.pf_transactions where id=receipt and type='expense' and source='open_finance' and amount=13.47) then raise exception 'Compra não registrada'; end if;
 perform kyra_bank.process(rid);
 select count(*) into exp_count from public.pf_transactions where household_id=cfg.household;
 if exp_count<>original_total+2 then raise exception 'Repetição duplicou lançamentos'; end if;
 perform set_config('request.jwt.claim.sub',cfg.actor::text,true);
 feed:=public.pf_pluggy_feed(cfg.household,'personal',0,false);
 if jsonb_array_length(feed->'accounts')<2 then raise exception 'Consulta do titular falhou';end if;
 perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 if public.pf_pluggy_feed(cfg.household,'personal',0,false) is not null then raise exception 'Extrato visível para outro usuário';end if;
 if has_function_privilege('anon','public.pf_pluggy_feed(uuid,text,integer,boolean)','EXECUTE')
   or has_function_privilege('authenticated','public.kyra_pluggy_save(uuid,jsonb,jsonb,date,date)','EXECUTE')
   or has_schema_privilege('authenticated','kyra_bank','USAGE') then raise exception 'Permissões amplas demais'; end if;
end $$;
select true as compra_transferencia_reexecucao_e_permissoes;
rollback;
