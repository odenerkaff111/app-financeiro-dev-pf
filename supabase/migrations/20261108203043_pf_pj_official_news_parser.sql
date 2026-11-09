-- Accept the actual public Simples Nacional article links. Original fiscal records are unchanged.
create or replace function public.pf_business_process_sources_v1() returns integer language plpgsql security definer set search_path='' as $$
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
    for link in select regexp_matches(body,'href="([^"]*NoticiaCompleta\.aspx\?id=[A-Za-z0-9_-]+)"[^>]*>((?:(?!</a>).)*)</a>','gis') loop
     title:=public.pf_business_html_text_v1(link[2]);if length(title)<8 then continue;end if;
     key:=(regexp_match(link[1],'id=([A-Za-z0-9_-]+)'))[1];
     url:='https://www8.receita.fazenda.gov.br/SimplesNacional/Noticias/NoticiaCompleta.aspx?id='||key;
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

