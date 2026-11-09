-- Public official sources, no CNPJ, documents or credentials leave the database.
create table public.pf_business_sources(
 id text primary key,title text not null,url text not null,coverage text not null,
 status text not null default 'never',last_attempt_at timestamptz,last_success_at timestamptz,last_error text
);
create table public.pf_business_source_checks(
 id uuid primary key default gen_random_uuid(),source_id text not null references public.pf_business_sources(id),
 url text not null,kind text not null,net_request_id bigint unique,status text not null default 'queued',
 queued_at timestamptz not null default now(),finished_at timestamptz,error text
);
create table public.pf_business_official_items(
 id uuid primary key default gen_random_uuid(),source_id text not null references public.pf_business_sources(id),external_key text not null,
 code text not null,title text not null,due_on date,reference_period text,profile_filter text not null default 'review',
 source_url text not null,evidence text not null,semantic_hash text not null,
 first_seen_at timestamptz not null default now(),verified_at timestamptz not null default now(),previous_due_on date,changed_at timestamptz,
 unique(source_id,external_key)
);
create index pf_business_source_pending_idx on public.pf_business_source_checks(queued_at) where status='queued';
create index pf_business_official_due_idx on public.pf_business_official_items(due_on,profile_filter);
alter table public.pf_business_tasks add constraint pf_business_tasks_official_fk foreign key(official_item_id) references public.pf_business_official_items(id);
do $$declare t text;begin
 foreach t in array array['pf_business_sources','pf_business_source_checks','pf_business_official_items'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('create policy official_read on public.%I for select to authenticated using(true)',t);
  execute format('grant select on public.%I to authenticated',t);
 end loop;
end $$;
insert into public.pf_business_sources(id,title,url,coverage) values
 ('rfb_agenda','Receita Federal · Agenda Tributária','https://www.gov.br/receitafederal/pt-br/assuntos/agenda-tributaria/','Datas publicadas de DAS/PGDAS-D, DEFIS e DCTFWeb. Aplicabilidade depende do perfil e fatos geradores. Não consulta pendências individuais.'),
 ('simples_news','Simples Nacional · Comunicados','https://www8.receita.fazenda.gov.br/SimplesNacional/Noticias/TodasNoticias.aspx','Notícias oficiais e possíveis mudanças de prazo. Não cria imposto ou valor automaticamente.'),
 ('bhiss','Belo Horizonte · BHISS','https://prefeitura.pbh.gov.br/fazenda/bhiss','Referência municipal somente se o município fiscal do CNPJ for Belo Horizonte. Pode exigir acesso manual quando houver bloqueio HTTP.');

create function public.pf_business_html_text_v1(p_text text) returns text language sql immutable set search_path='' as $$
 select btrim(regexp_replace(replace(replace(replace(replace(replace(regexp_replace(coalesce(p_text,''),'<[^>]+>',' ','g'),'&nbsp;',' '),'&#160;',' '),chr(160),' '),'&amp;','&'),'&quot;','"'),'[[:space:]]+',' ','g'))
$$;

create function public.pf_business_queue_source_v1(p_source text,p_url text,p_kind text) returns bigint language plpgsql security definer set search_path='' as $$
declare req bigint;begin
 if not((p_source='rfb_agenda' and p_url ~ '^https://www\.gov\.br/receitafederal/pt-br/assuntos/agenda-tributaria/[A-Za-z0-9/_.çÇ-]*$')
 or(p_source='simples_news' and p_url='https://www8.receita.fazenda.gov.br/SimplesNacional/Noticias/TodasNoticias.aspx')
 or(p_source='bhiss' and p_url='https://prefeitura.pbh.gov.br/fazenda/bhiss')) then raise exception 'Fonte nao autorizada.';end if;
 if exists(select 1 from public.pf_business_source_checks where source_id=p_source and url=p_url and queued_at>now()-interval '30 minutes') then return null;end if;
 req:=net.http_get(url:=p_url,params:='{}'::jsonb,headers:='{"Accept":"text/html,application/atom+xml,application/xml"}'::jsonb,timeout_milliseconds:=15000);
 insert into public.pf_business_source_checks(source_id,url,kind,net_request_id) values(p_source,p_url,p_kind,req);
 return req;
end $$;

create function public.pf_business_schedule_sources_v1() returns integer language plpgsql security definer set search_path='' as $$
declare yr text:=extract(year from(now() at time zone 'America/Sao_Paulo'))::text;n integer:=0;s record;begin
 for s in select * from public.pf_business_sources loop
  if s.id='bhiss' and not exists(select 1 from public.pf_business_companies where lower(municipality) in('belo horizonte','belo-horizonte') and state='MG') then continue;end if;
  if public.pf_business_queue_source_v1(s.id,case when s.id='rfb_agenda' then s.url||yr||'/atom.xml' else s.url end,case when s.id='rfb_agenda' then 'feed' else 'news' end) is not null then
   update public.pf_business_sources set status='queued',last_attempt_at=now(),last_error=null where id=s.id;n:=n+1;
  end if;
 end loop;return n;
end $$;

create function public.pf_business_store_official_v1(p_source text,p_key text,p_code text,p_title text,p_due date,p_period text,p_profile text,p_url text,p_evidence text) returns void language plpgsql security definer set search_path='' as $$
declare hash text:=md5(concat_ws('|',p_code,p_title,p_due,p_period,p_evidence));begin
 insert into public.pf_business_official_items(source_id,external_key,code,title,due_on,reference_period,profile_filter,source_url,evidence,semantic_hash)
 values(p_source,p_key,p_code,left(p_title,500),p_due,left(p_period,150),p_profile,p_url,left(p_evidence,2000),hash)
 on conflict(source_id,external_key) do update set
 previous_due_on=case when pf_business_official_items.due_on is distinct from excluded.due_on then pf_business_official_items.due_on else pf_business_official_items.previous_due_on end,
 changed_at=case when pf_business_official_items.semantic_hash<>excluded.semantic_hash then now() else pf_business_official_items.changed_at end,
 title=excluded.title,due_on=excluded.due_on,reference_period=excluded.reference_period,source_url=excluded.source_url,evidence=excluded.evidence,semantic_hash=excluded.semantic_hash,verified_at=now();
end $$;

create function public.pf_business_parse_day_v1(p_url text,p_body text) returns integer language plpgsql security definer set search_path='' as $$
declare match text[];head text[];dt date;rowbody text[];cell text[];cells text[];previous_cells text[]:=array[]::text[];
 code text;title text;period text;profile text;key text;count_events integer:=0;clean text;body text;
begin
 match:=regexp_match(p_url,'/dia-([0-9]{2})-([0-9]{2})-([0-9]{4})$');
 head:=regexp_match(public.pf_business_html_text_v1(p_body),'Dia[[:space:]]+([0-9]{2})/([0-9]{2})/([0-9]{4})','i');
 if match is null or head is null or match<>head or p_body !~* '<table' then raise exception 'Estrutura ou data da agenda mudou.';end if;
 dt:=make_date(match[3]::int,match[2]::int,match[1]::int);
 -- Work on table rows, not the entire page: DARF origins are not declarations.
 body:=split_part(p_body,'id="parent-fieldname-text"',2);if body='' then raise exception 'Conteudo principal nao encontrado.';end if;
 for rowbody in select regexp_matches(body,'<tr(?:[[:space:]][^>]*)?>((?:(?!</tr>).)*)</tr>','gis') loop
  cells:=array[]::text[];
  for cell in select regexp_matches(rowbody[1],'<t[dh](?:[[:space:]][^>]*)?>((?:(?!</t[dh]>).)*)</t[dh]>','gis') loop cells:=array_append(cells,public.pf_business_html_text_v1(cell[1]));end loop;
  code:=null;period:=null;profile:='review';
  if cardinality(cells)=4 and cells[1] ~ '^PJ(/PF)?$' then
   if cells[2] ~* '^PGDAS-D[[:space:]]*[-–—][[:space:]]*Programa Gerador' then code:='pgdas';title:='PGDAS-D · declaração';profile:='simples';
   elsif cells[2] ~* '^DEFIS[[:space:]]*[-–—]' then code:='defis';title:='DEFIS · declaração';profile:='simples';
   elsif cells[2] ~* '^DCTFWeb[[:space:]]*[-–—][[:space:]]*Declara' then code:='dctfweb';title:='DCTFWeb · confirmar aplicabilidade';end if;
   period:=cells[3];
  elsif cardinality(cells)=3 and cells[1]='DAS' and cells[2] ~* '^PGDAS-D[[:space:]]*/' and cardinality(previous_cells)=4 and previous_cells[2]='Simples Nacional' then
   code:='das';title:='DAS · Simples Nacional';profile:='simples';period:=previous_cells[4];
  end if;
  if code is not null then
   clean:=array_to_string(cells,' | ');if code='das' then clean:=array_to_string(previous_cells,' | ')||' | '||clean;end if;
   key:=code||':'||coalesce(nullif(period,''),to_char(dt,'YYYY-MM'));
   perform public.pf_business_store_official_v1('rfb_agenda',key,code,title,dt,period,profile,p_url,clean);count_events:=count_events+1;
  end if;
  previous_cells:=cells;
 end loop;
 return count_events;
end $$;

create function public.pf_business_process_sources_v1() returns integer language plpgsql security definer set search_path='' as $$
declare c record;resp record;body text;link text[];parts text[];url text;mon integer;month_date date;dt date;n integer:=0;found_links integer;events integer;title text;key text;
 months constant text[]:=array['janeiro','fevereiro','marco','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
begin
 perform pg_advisory_xact_lock(hashtextextended('pf_business_source_processor',41));
 for c in select * from public.pf_business_source_checks where status='queued' order by queued_at limit 80 for update skip locked loop
  select * into resp from net._http_response where id=c.net_request_id;
  if not found then
   if c.queued_at<now()-interval '10 minutes' then
    update public.pf_business_source_checks set status='network_error',error='Sem resposta HTTP; tente novamente.',finished_at=now() where id=c.id;
    update public.pf_business_sources set status='error',last_error='Sem resposta da fonte oficial.' where id=c.source_id;
   end if;continue;
  end if;
  begin
   if coalesce(resp.timed_out,false) or resp.status_code is null or resp.status_code<>200 then
    update public.pf_business_source_checks set status=case when resp.status_code=404 and kind in('feed','month') then 'not_published' else 'http_error' end,error=left(coalesce(resp.error_msg,'HTTP '||resp.status_code),500),finished_at=now() where id=c.id;
    update public.pf_business_sources set status=case when resp.status_code=404 and c.kind='feed' then 'not_published' else 'error' end,last_error=left(coalesce(resp.error_msg,'HTTP '||resp.status_code),500) where id=c.source_id;
    continue;
   end if;
   body:=resp.content;if body is null or length(body)<100 or length(body)>2500000 or body ~* '<title>[^<]*(access denied|forbidden|just a moment)' then raise exception 'Conteudo vazio, bloqueado ou fora do limite.';end if;
   found_links:=0;events:=0;
   if c.kind='feed' then
    if body !~ '<feed[[:space:]>]' then raise exception 'Feed oficial mudou de formato.';end if;
    for link in select regexp_matches(body,'href="(https://www\.gov\.br/receitafederal/pt-br/assuntos/agenda-tributaria/[^"]+)"','gi') loop
     url:=regexp_replace(link[1],'/+$','');parts:=regexp_match(url,'/([0-9]{4})/([^/]+)$');
     if parts is null then continue;end if;mon:=array_position(months,replace(lower(parts[2]),'ç','c'));
     if mon is null then continue;end if;month_date:=make_date(parts[1]::int,mon,1);
     if month_date between(date_trunc('month',current_date)-interval '1 month')::date and(date_trunc('month',current_date)+interval '2 months')::date then
      perform public.pf_business_queue_source_v1(c.source_id,url,'month');found_links:=found_links+1;
     end if;
    end loop;
    if found_links=0 then raise exception 'Nenhum mes publicado na janela consultada.';end if;
   elsif c.kind='month' then
    for link in select regexp_matches(body,'href="(https://www\.gov\.br/receitafederal/pt-br/assuntos/agenda-tributaria/[^"]+/dia-[0-9]{2}-[0-9]{2}-[0-9]{4})"','gi') loop
     url:=link[1];perform public.pf_business_queue_source_v1(c.source_id,url,'day');found_links:=found_links+1;
    end loop;
    if found_links=0 then raise exception 'Agenda mensal sem links de dias reconhecidos.';end if;
   elsif c.kind='day' then
    events:=public.pf_business_parse_day_v1(c.url,body);
   elsif c.source_id='simples_news' then
    for link in select regexp_matches(body,'href="([^"]*LerNoticia\.aspx\?id=[A-Za-z0-9_-]+)"[^>]*>((?:(?!</a>).)*)</a>','gis') loop
     title:=public.pf_business_html_text_v1(link[2]);if length(title)<8 then continue;end if;
     key:=(regexp_match(link[1],'id=([A-Za-z0-9_-]+)'))[1];
     url:='https://www8.receita.fazenda.gov.br/SimplesNacional/Noticias/LerNoticia.aspx?id='||key;
     perform public.pf_business_store_official_v1(c.source_id,key,'news',title,null,null,'review',url,title);events:=events+1;if events>=20 then exit;end if;
    end loop;
    if events=0 then raise exception 'Lista de comunicados mudou de estrutura.';end if;
   elsif c.source_id='bhiss' then
    if body !~* 'BHISS' then raise exception 'Pagina municipal nao reconhecida.';end if;
    perform public.pf_business_store_official_v1(c.source_id,'bhiss_reference','reference','BHISS · consulte os comunicados do município',null,null,'bh_mg',c.url,'Fonte municipal acessivel; prazos individuais continuam sujeitos ao perfil e consulta do documento oficial.');
   end if;
   update public.pf_business_source_checks set status=case when c.kind='day' and events=0 then 'valid_no_supported_events' else 'ok' end,finished_at=now() where id=c.id;
   update public.pf_business_sources set status='ok',last_success_at=now(),last_error=null where id=c.source_id;n:=n+1;
  exception when others then
   update public.pf_business_source_checks set status='parse_error',error=left(sqlerrm,500),finished_at=now() where id=c.id;
   update public.pf_business_sources set status='error',last_error=left(sqlerrm,500) where id=c.source_id;
  end;
 end loop;
 return n;
end $$;

create function public.pf_business_request_sources_v1(p_household uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare n integer;begin
 perform public.pf_control_write(p_household);n:=public.pf_business_schedule_sources_v1();perform public.pf_business_process_sources_v1();
 return jsonb_build_object('queued',n,'message',case when n>0 then 'Consulta solicitada. A coleta pode levar alguns minutos; confira o estado de cada fonte.' else 'As fontes ja foram consultadas ou estao em consulta nos ultimos 30 minutos. Confira a data da ultima leitura e o estado da coleta.' end);
end $$;
revoke all on function public.pf_business_queue_source_v1(text,text,text),public.pf_business_schedule_sources_v1(),public.pf_business_store_official_v1(text,text,text,text,date,text,text,text,text),public.pf_business_parse_day_v1(text,text),public.pf_business_process_sources_v1(),public.pf_business_request_sources_v1(uuid) from public,anon,authenticated;
grant execute on function public.pf_business_request_sources_v1(uuid) to authenticated;
grant execute on function public.pf_business_schedule_sources_v1(),public.pf_business_process_sources_v1() to service_role;
-- These jobs run in Postgres even when the app/browser is closed. 08:00 Brasília.
select cron.schedule('kyra-pj-official-sources-daily','0 11 * * *','select public.pf_business_schedule_sources_v1()');
select cron.schedule('kyra-pj-official-sources-process','*/5 * * * *','select public.pf_business_process_sources_v1()');
