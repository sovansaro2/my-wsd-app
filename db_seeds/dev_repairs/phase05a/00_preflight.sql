-- Read-only. Compare with db_seeds/00_master_schema_and_rls.sql before approval.
begin read only;
select table_name,column_name,data_type,is_nullable,column_default from information_schema.columns
where table_schema='public' and table_name in ('seil_periods','financial_records','name_list_categories','name_list_records','profiles')
order by table_name,ordinal_position;
select conrelid::regclass as source,pg_get_constraintdef(oid) as definition
from pg_constraint where contype='f' and confrelid in ('public.seil_periods'::regclass,
 'public.financial_records'::regclass,'public.name_list_categories'::regclass,'public.name_list_records'::regclass);
select tgrelid::regclass, tgname,tgenabled from pg_trigger where not tgisinternal and tgrelid in
 ('public.seil_periods'::regclass,'public.financial_records'::regclass,'public.name_list_categories'::regclass,'public.name_list_records'::regclass);
select relname from pg_class where relnamespace='public'::regnamespace and relname like 'wsd05%';
select proname from pg_proc where pronamespace='public'::regnamespace and proname like 'wsd05%';
select id,public,file_size_limit,allowed_mime_types from storage.buckets where id='wsd-gallery-dev';
select policyname,roles,cmd,qual,with_check from pg_policies where schemaname='storage' and tablename in ('objects','buckets');
select count(*) as admins from public.profiles where role='admin';
rollback;
