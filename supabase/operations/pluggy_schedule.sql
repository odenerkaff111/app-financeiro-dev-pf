-- Run after mapping the accounts and verifying the first two imports.
-- With Supabase Cron in UTC, 11:00 UTC corresponds to 08:00 in São Paulo.
do $$
begin
  if current_setting('cron.timezone', true) not in ('GMT', 'UTC', 'Etc/UTC') then
    raise exception 'Confira o fuso horário do Cron antes de agendar.';
  end if;
  if not exists(select from kyra_bank.config)
     or not exists(select from kyra_bank.accounts where local_account is not null) then
    raise exception 'Cadastre e confira as contas antes de agendar.';
  end if;
  perform cron.schedule('kyra-pluggy-diario', '0 11 * * *', 'select kyra_bank.dispatch();');
end $$;
