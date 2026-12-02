-- A transfer across PF/PJ is cash flow on the personal side. Only expose the
-- personal household's direction and amount. All underlying RLS policies apply.
create view public.pf_dashboard_transfers_v1 with (security_invoker=true) as
select t.id, t.household_id, t.amount, t.occurred_on, t.paid_at,
       case when dest.account_scope='personal' then 'in' else 'out' end as direction
  from public.pf_transactions t
  join public.pf_accounts src on src.id=t.account_id and src.household_id=t.household_id
  join public.pf_accounts dest on dest.id=t.destination_account_id and dest.household_id=t.household_id
 where t.type='transfer' and t.status='paid' and src.account_scope<>dest.account_scope
   and src.type in ('checking','savings','wallet','cash') and dest.type in ('checking','savings','wallet','cash');
revoke all on public.pf_dashboard_transfers_v1 from public,anon,authenticated;
grant select on public.pf_dashboard_transfers_v1 to authenticated;
notify pgrst,'reload schema';
