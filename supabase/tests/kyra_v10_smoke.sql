-- Checks against the installed database. All changes in this test are rolled back.
begin;
do $$declare h uuid; actor_id uuid; result jsonb;begin
 if not (select relrowsecurity from pg_class where oid='public.pf_financial_rules'::regclass) then raise exception 'Rules RLS missing';end if;
 if not (select relrowsecurity from pg_class where oid='public.pf_projection_deferrals'::regclass) then raise exception 'Projection RLS missing';end if;
 if has_function_privilege('anon','public.pf_kyra_review_queue(uuid,text,integer)','execute') or has_function_privilege('anon','public.pf_kyra_review_apply(uuid,uuid,text,text,text,uuid,text,uuid,boolean,date,numeric)','execute') or has_function_privilege('authenticated','public.kyra_cpf_lookup(text)','execute') or has_function_privilege('authenticated','public.kyra_cpf_register(uuid,text)','execute') then raise exception 'Unexpected public privilege';end if;
 if not has_function_privilege('service_role','public.kyra_cpf_lookup(text)','execute') then raise exception 'CPF service role missing';end if;
 if not kyra_lock.valid_cpf('52998224725') or kyra_lock.valid_cpf('11111111111') or kyra_lock.valid_cpf('52998224724') then raise exception 'CPF validation failed';end if;
 select household,actor into strict h,actor_id from kyra_bank.config;
 if kyra_bank.normalize_label('NF Comércio')<>'NF COMERCIO' then raise exception 'Normalization failed';end if;
 if kyra_bank.rule_for(h,'personal','CREDIT','PIX DIRCE APARECIDA')->>'action' is distinct from 'loan' then raise exception 'Lender seed missing';end if;
 if kyra_bank.rule_for(h,'personal','CREDIT','PIX POWER OF DATA')->>'action' is distinct from 'income' then raise exception 'Income seed missing';end if;
 if kyra_bank.rule_for(h,'personal','DEBIT','NF COMERCIO')->>'alias' is distinct from 'Padaria Pão Doce' then raise exception 'Merchant seed missing';end if;
 perform set_config('request.jwt.claim.sub',actor_id::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor_id,'role','authenticated')::text,true);
 result:=public.pf_kyra_review_queue(h,'personal',1);
 if jsonb_typeof(result->'entries')<>'array' or not result?'pending' then raise exception 'Queue response invalid';end if;
 result:=public.pf_kyra_review_queue(gen_random_uuid(),'personal',1);
 if (result->>'pending')::integer<>0 or jsonb_array_length(result->'entries')<>0 then raise exception 'Cross-household read';end if;
end$$;
select 'KYRA_V10_DATABASE_SMOKE_OK' as result;
rollback;
