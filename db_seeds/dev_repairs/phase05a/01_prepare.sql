-- REVIEW ONLY. Owner must confirm the DEV dashboard ref and set the session guard.
begin;
do $$ begin
 if current_setting('wsd.approved_dev_ref',true) is distinct from 'nsneeisugsqdymbadkeh' then
   raise exception 'DEV approval required';
 end if;
end $$;

create table public.wsd05_catalog (
 singleton boolean primary key default true check(singleton),
 version bigint not null default 0,
 state jsonb not null default '{"albums":[],"pending":[]}' check(octet_length(state::text)<=8388608)
);
insert into public.wsd05_catalog default values;
create table public.wsd05_receipts (
 ticket text primary key, actor uuid not null, fingerprint text not null,
 result jsonb not null, prior jsonb not null, committed_at timestamptz not null default now()
);
alter table public.wsd05_catalog enable row level security;
alter table public.wsd05_receipts enable row level security;
revoke all on public.wsd05_catalog, public.wsd05_receipts from public, anon, authenticated, service_role;

create function public.wsd05_gallery(p_actor uuid default null,p_version bigint default null,p_next jsonb default null,p_media jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v bigint;
begin
 -- Return only the authorization decision per image, never transfer the catalogue per thumbnail.
 if p_media is not null then
   if p_actor is not null and not exists(select from public.profiles where id=p_actor and role='admin')
    then return 'false'::jsonb; end if;
   return (select to_jsonb(
     coalesce(state->>'provider','supabase')=coalesce(p_media->>'provider','supabase') and (exists(select from jsonb_array_elements(state->'albums') e
       where e->'album'->>'id'=p_media->>'album' and not coalesce((e->>'archived')::boolean,false)
       and (p_actor is not null or e->'album'->>'status'='published')
       and exists(select from jsonb_array_elements(e->'album'->'photos') f where f->>'id'=p_media->>'id'))
     or (p_actor is not null and exists(select from jsonb_array_elements(state->'pending') m
       where m->>'owner'=p_actor::text and m->>'album'=p_media->>'album' and m->>'id'=p_media->>'id')))
   ) from public.wsd05_catalog);
 end if;
 if p_next is null then
   return (select jsonb_build_object('version',version,'state',state) from public.wsd05_catalog);
 end if;
 perform 1 from public.profiles where id=p_actor and role='admin' for share;
 if not found or jsonb_typeof(p_next->'albums') is distinct from 'array'
    or jsonb_typeof(p_next->'pending') is distinct from 'array' then raise exception 'invalid edit'; end if;
 update public.wsd05_catalog set state=p_next, version=version+1 where version=p_version returning version into v;
 return jsonb_build_object('version',v);
end $$;

create function public.wsd05_atomic(p_actor uuid,p_plan jsonb,p_confirm text default null)
returns jsonb language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare
 op text:=p_plan->>'action'; kind text:=p_plan->>'kind'; target uuid:=(p_plan->>'target')::uuid;
 label text:=p_plan->>'label'; payload jsonb:=p_plan->'data'; prior jsonb; result_doc jsonb;
 plan_hash text:=encode(sha256(convert_to(jsonb_build_array(p_actor,p_plan)::text,'UTF8')),'hex');
 token text; old_count int:=0; new_count int:=0; actual int; t text; incoming jsonb;
 business regclass[]:=array['public.seil_periods'::regclass,'public.financial_records'::regclass,
 'public.name_list_categories'::regclass,'public.name_list_records'::regclass];
begin
 perform 1 from public.profiles where id=p_actor and role='admin' for share;
 if not found then raise exception 'admin required'; end if;
 if op is null or op not in ('restore','replace_existing','create_new') or octet_length(p_plan::text)>10485760 then
   raise exception 'invalid operation';
 end if;
 -- Serialize previews and commits with ordinary ledger writes for the small DEV dataset.
 lock table public.seil_periods,public.financial_records,public.name_list_categories,public.name_list_records in share row exclusive mode;
 if p_confirm is not null then
  select r.result into result_doc from public.wsd05_receipts r
   where r.ticket=p_confirm and r.actor=p_actor and r.fingerprint=plan_hash;
  if found then return result_doc; end if;
 end if;
 -- Reject schema drift that could cascade beyond the four reviewed tables.
 if exists(select from pg_catalog.pg_constraint where contype='f' and confrelid=any(business)
   and not ((conrelid=business[2] and confrelid=business[1]) or (conrelid=business[4] and confrelid=business[3])))
   or exists(select from pg_catalog.pg_trigger where tgrelid=any(business) and not tgisinternal and tgenabled<>'D')
 then raise exception 'unreviewed dependencies'; end if;
 if exists(
   select from pg_catalog.pg_attribute a where a.attrelid=any(business) and a.attnum>0 and not a.attisdropped
   and not (a.attname=any(case a.attrelid
    when business[1] then array['id','name','date_range_text','previous_balance','created_at','updated_at']
    when business[2] then array['id','seil_id','type','description','amount','record_date','note','is_high_level','notify_public','created_at']
    when business[3] then array['id','name','description','created_at','updated_at']
    else array['id','category_id','name','amount','note','referrer','is_100k_donor','metadata','created_at'] end))
 ) then raise exception 'unreviewed column'; end if;
 if op='restore' then
   prior:='{}';
   foreach t in array array['seil_periods','financial_records','name_list_categories','name_list_records'] loop
    execute format('select coalesce(jsonb_agg(r order by r.id),''[]'') from public.%I r',t) into incoming;
    prior:=prior||jsonb_build_object(t,incoming);
    if jsonb_typeof(payload->t) is distinct from 'array'
      or (jsonb_array_length(payload->t)=0 and jsonb_array_length(incoming)>0) then raise exception 'incomplete restore'; end if;
    old_count:=old_count+jsonb_array_length(incoming);
    new_count:=new_count+jsonb_array_length(payload->t);
   end loop;
   if new_count=0 then raise exception 'empty restore'; end if;
 else
   if kind is null or kind not in ('seil','category') or nullif(trim(label),'') is null
    or jsonb_typeof(payload) is distinct from 'array' or jsonb_array_length(payload) not between 1 and 3000
    or (select count(distinct x->>'identity') from jsonb_array_elements(payload) x)<>jsonb_array_length(payload)
    then raise exception 'invalid import'; end if;
   new_count:=jsonb_array_length(payload);
   if op='create_new' then
    if target is not null or exists(
      select from (select name from public.seil_periods where kind='seil' union all
                   select name from public.name_list_categories where kind='category') folders
      where lower(trim(regexp_replace(translate(normalize(name),chr(8203)||chr(65279),''),'[[:space:]]+',' ','g')))=
            lower(trim(regexp_replace(translate(normalize(label),chr(8203)||chr(65279),''),'[[:space:]]+',' ','g'))))
    then raise exception 'duplicate folder'; end if;
    prior:='{}';
   elsif kind='seil' then
    select jsonb_build_object('folder',s,'rows',coalesce((select jsonb_agg(f order by f.id) from public.financial_records f where f.seil_id=s.id),'[]'))
     into prior from public.seil_periods s where s.id=target and s.name=label;
   else
    select jsonb_build_object('folder',c,'rows',coalesce((select jsonb_agg(r order by r.id) from public.name_list_records r where r.category_id=c.id),'[]'))
     into prior from public.name_list_categories c where c.id=target and c.name=label;
   end if;
   if prior is null then raise exception 'destination changed'; end if;
   old_count:=coalesce(jsonb_array_length(prior->'rows'),0);
 end if;
 token:=encode(sha256(convert_to(jsonb_build_array(plan_hash,prior,(select count(*) from public.wsd05_receipts))::text,'UTF8')),'hex');
 result_doc:=jsonb_build_object('ticket',token,'action',op,'oldCount',old_count,'insertedCount',new_count,'label',label,'applied',false);
 if p_confirm is null then return result_doc; end if;
 if token<>p_confirm then raise exception 'stale preview'; end if;

 if op='restore' then
   delete from public.financial_records;
   delete from public.name_list_records;
   delete from public.seil_periods;
   delete from public.name_list_categories;
   foreach t in array array['seil_periods','financial_records','name_list_categories','name_list_records'] loop
    execute format('insert into public.%I select * from jsonb_populate_recordset(null::public.%I,$1)',t,t) using payload->t;
    get diagnostics actual=row_count;
    if actual<>jsonb_array_length(payload->t) then raise exception 'incomplete restore'; end if;
   end loop;
 else
   if op='create_new' then
    if kind='seil' then
     insert into public.seil_periods(name,date_range_text,previous_balance)
       values(label,p_plan->>'range',coalesce((p_plan->>'balance')::numeric,0)) returning id into target;
    else
     insert into public.name_list_categories(name,description) values(label,p_plan->>'description') returning id into target;
    end if;
   elsif kind='seil' then delete from public.financial_records where seil_id=target;
   else delete from public.name_list_records where category_id=target;
   end if;
   if kind='seil' then
    insert into public.financial_records(seil_id,type,description,amount,record_date,note,is_high_level,notify_public,created_at)
    select target,x->>'type',x->>'name',(x->>'amount')::numeric,(x->>'record_date')::date,x->>'note',
     (x->>'type'='income' and (x->>'amount')::numeric>=100000),false,now()-n*interval '1 ms'
    from jsonb_array_elements(payload) with ordinality as items(x,n);
   else
    insert into public.name_list_records(category_id,name,amount,note,referrer,is_100k_donor,metadata,created_at)
    select target,x->>'name',(x->>'amount')::numeric,x->>'note',x->>'referrer',(x->>'high')::boolean,
     jsonb_build_object('_cells',coalesce(x->'cells','{}'),'_record_date',x->'record_date','_table_schema',p_plan->'columns'),now()-n*interval '1 ms'
    from jsonb_array_elements(payload) with ordinality as items(x,n);
   end if;
   get diagnostics actual=row_count;
   if actual<>new_count then raise exception 'incomplete import'; end if;
 end if;
 result_doc:=result_doc||jsonb_build_object('applied',true,'folderId',target);
 insert into public.wsd05_receipts(ticket,actor,fingerprint,result,prior) values(token,p_actor,plan_hash,result_doc,prior);
 return result_doc;
end $$;
revoke all on function public.wsd05_gallery(uuid,bigint,jsonb,jsonb), public.wsd05_atomic(uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.wsd05_gallery(uuid,bigint,jsonb,jsonb), public.wsd05_atomic(uuid,jsonb,text) to service_role;
commit;
