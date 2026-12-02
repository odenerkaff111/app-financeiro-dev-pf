create schema if not exists kyra_lock;
revoke all on schema kyra_lock from public, anon, authenticated;
create table kyra_lock.devices (
 handle bytea primary key, owner_id uuid not null references auth.users(id) on delete cascade,
 pin_hash text not null, wrapping_key text not null, failures smallint not null default 0,
 expires_at timestamptz not null
);
alter table kyra_lock.devices enable row level security;
revoke all on kyra_lock.devices from public, anon, authenticated;
create index kyra_lock_device_owner on kyra_lock.devices(owner_id);
create function public.kyra_device_enroll(p_handle text,p_pin text,p_previous text) returns text
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); wrapping text:=encode(extensions.gen_random_bytes(32),'hex');
begin
 if who is null or p_handle is null or p_handle !~ '^[a-f0-9]{64}$' or p_pin is null or p_pin !~ '^[0-9]{6}$' then raise exception 'Cadastro inválido'; end if;
 perform pg_advisory_xact_lock(hashtextextended(who::text,68));
 delete from kyra_lock.devices where owner_id=who and (expires_at<now() or handle=sha256(convert_to(p_previous,'UTF8')));
 if (select count(*) from kyra_lock.devices where owner_id=who)>=30 then raise exception 'Limite de dispositivos atingido'; end if;
 insert into kyra_lock.devices(handle,owner_id,pin_hash,wrapping_key,expires_at) values
 (sha256(convert_to(p_handle,'UTF8')),who,extensions.crypt(p_pin,extensions.gen_salt('bf',11)),wrapping,now()+interval '90 days');
 return wrapping;
end $$;
create function public.kyra_device_open(p_handle text,p_pin text) returns text
language plpgsql security definer set search_path='' as $$
declare d kyra_lock.devices%rowtype;
begin
 if p_handle is null or p_pin is null or p_handle !~ '^[a-f0-9]{64}$' or p_pin !~ '^[0-9]{6}$' then return null; end if;
 select * into d from kyra_lock.devices where handle=sha256(convert_to(p_handle,'UTF8')) for update;
 if not found or d.failures>=5 or d.expires_at<=now() then return null; end if;
 if extensions.crypt(p_pin,d.pin_hash)<>d.pin_hash then
  update kyra_lock.devices set failures=failures+1 where handle=d.handle;
  return null;
 end if;
 update kyra_lock.devices set failures=0,expires_at=now()+interval '90 days' where handle=d.handle;
 return d.wrapping_key;
end $$;
create function public.kyra_device_forget(p_handle text) returns void
language sql security definer set search_path='' as $$
 delete from kyra_lock.devices where handle=sha256(convert_to(p_handle,'UTF8')) and owner_id=auth.uid()
$$;
revoke all on function public.kyra_device_enroll(text,text,text),public.kyra_device_open(text,text),public.kyra_device_forget(text) from public, anon, authenticated;
grant execute on function public.kyra_device_enroll(text,text,text),public.kyra_device_forget(text) to authenticated;
grant execute on function public.kyra_device_open(text,text) to anon,authenticated;
notify pgrst,'reload schema';
