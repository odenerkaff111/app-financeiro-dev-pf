-- Limit the privileged implementation to the functions with explicit owner checks.
create schema kyra_bank_ui;
revoke all on schema kyra_bank_ui from public,anon,authenticated;
grant usage on schema kyra_bank_ui to authenticated;
alter function public.pf_pluggy_feed(uuid,text,integer,boolean) set schema kyra_bank_ui;
alter function public.pf_pluggy_resolve(uuid,text,text,uuid,numeric,date,text) set schema kyra_bank_ui;

create function public.pf_pluggy_feed(p_household uuid,p_scope text,p_page integer default 0,p_review boolean default true)
returns jsonb language sql stable security invoker set search_path='' as $$
 select kyra_bank_ui.pf_pluggy_feed(p_household,p_scope,p_page,p_review)
$$;

create function public.pf_pluggy_resolve(p_account uuid,p_external text,p_action text,p_choice uuid,p_amount numeric,p_booked date,p_label text)
returns void language sql security invoker set search_path='' as $$
 select kyra_bank_ui.pf_pluggy_resolve(p_account,p_external,p_action,p_choice,p_amount,p_booked,p_label)
$$;
revoke all on function public.pf_pluggy_feed(uuid,text,integer,boolean),public.pf_pluggy_resolve(uuid,text,text,uuid,numeric,date,text) from public,anon;
grant execute on function public.pf_pluggy_feed(uuid,text,integer,boolean),public.pf_pluggy_resolve(uuid,text,text,uuid,numeric,date,text) to authenticated;
notify pgrst,'reload schema';
