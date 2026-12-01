create schema if not exists kyra_bank;
revoke all on schema kyra_bank from public, anon, authenticated;
create table kyra_bank.config(
 singleton boolean primary key default true check(singleton),
 household uuid not null references public.pf_households(id),
 actor uuid not null references auth.users(id),
 endpoint text not null check(endpoint ~ '^https://[a-z0-9]+[.]supabase[.]co/functions/v1/kyra-pluggy$'),
 start_on date not null, automatic_from date not null
);
create table kyra_bank.runs(
 id uuid primary key default gen_random_uuid(), ticket_hash bytea, requested timestamptz not null default now(),
 started timestamptz, finished timestamptz, status text not null default 'queued', detail jsonb, request_id bigint
);
create table kyra_bank.accounts(
 id uuid primary key, item_id uuid not null, bank text, title text, kind text, subtype text, currency text,
 holder_hint text, balance numeric, available_credit numeric, snapshot_at timestamptz, last_fetch timestamptz not null,
 local_account uuid unique references public.pf_accounts(id)
);
create table kyra_bank.entries(
 account uuid references kyra_bank.accounts(id), external_id text not null, booked date not null,
 direction text not null, amount numeric not null, label text not null, category text, operation text, status text,
 provider_id text, last_run uuid not null references kyra_bank.runs(id), missing boolean not null default false,
 decision text not null default 'review', ledger uuid references public.pf_transactions(id) on delete set null,
 primary key(account,external_id)
);
create index on kyra_bank.entries(account,booked);
create function kyra_bank.dispatch() returns bigint language plpgsql set search_path='' as $$
declare token text:=gen_random_uuid()::text||gen_random_uuid()::text; req bigint; rid uuid; url text;
begin
 perform pg_advisory_xact_lock(hashtextextended('kyra_bank.dispatch',0));
 if exists(select from kyra_bank.runs where status in ('queued','running') and requested>now()-interval '8 minutes') then raise exception 'Sincronização em andamento'; end if;
 select endpoint into strict url from kyra_bank.config;
 insert into kyra_bank.runs(ticket_hash) values(sha256(convert_to(token,'UTF8'))) returning id into rid;
 select net.http_post(url:=url,headers:=jsonb_build_object('Content-Type','application/json','X-Kyra-Job',token),
 body:=jsonb_build_object('run',rid),timeout_milliseconds:=120000) into req;
 update kyra_bank.runs set request_id=req where id=rid;
 return req;
end $$;
create function public.kyra_pluggy_claim(p_run uuid,p_token text) returns date
language plpgsql security definer set search_path='' as $$
begin
 update kyra_bank.runs set started=now(),status='running',ticket_hash=null where id=p_run and status='queued'
 and requested>=now()-interval '4 minutes' and ticket_hash=sha256(convert_to(p_token,'UTF8'));
 if not found then return null; end if;
 return (select start_on from kyra_bank.config);
end $$;
create function public.kyra_pluggy_save(p_run uuid,p_account jsonb,p_entries jsonb,p_from date,p_to date) returns void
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
 insert into kyra_bank.entries as e(account,external_id,booked,direction,amount,label,category,operation,status,provider_id,last_run)
 select aid,x.id,x.booked,x.direction,x.amount,x.label,x.category,x.operation,x.status,x.provider_id,p_run
 from jsonb_to_recordset(p_entries) x(id text,booked date,direction text,amount numeric,label text,category text,operation text,status text,provider_id text)
 on conflict(account,external_id) do update set booked=excluded.booked,direction=excluded.direction,amount=excluded.amount,label=excluded.label,
 category=excluded.category,operation=excluded.operation,status=excluded.status,provider_id=excluded.provider_id,last_run=p_run,missing=false,
 decision=case when (e.amount,e.direction,e.booked,e.status,e.label,e.missing) is distinct from
 (excluded.amount,excluded.direction,excluded.booked,excluded.status,excluded.label,false) and e.ledger is not null then 'changed' else e.decision end;
 update kyra_bank.entries set missing=true,decision='removed' where account=aid and booked between p_from and p_to and last_run<>p_run and not missing;
end $$;
create function public.kyra_pluggy_finish(p_run uuid,p_status text,p_detail jsonb) returns void
language sql security definer set search_path='' as $$
 update kyra_bank.runs set status=p_status,detail=p_detail,finished=now() where id=p_run and status='running'
$$;
revoke all on function public.kyra_pluggy_claim(uuid,text),public.kyra_pluggy_save(uuid,jsonb,jsonb,date,date),public.kyra_pluggy_finish(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.kyra_pluggy_claim(uuid,text),public.kyra_pluggy_save(uuid,jsonb,jsonb,date,date),public.kyra_pluggy_finish(uuid,text,jsonb) to service_role;
revoke all on function kyra_bank.dispatch() from public,anon,authenticated;
notify pgrst,'reload schema';
