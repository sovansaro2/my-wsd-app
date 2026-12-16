begin read only;
-- Expect two functions, service execution only. No table access for API roles.
select p.proname,p.prosecdef,p.proconfig,
 has_function_privilege('anon',p.oid,'EXECUTE') as anonymous_access,
 has_function_privilege('authenticated',p.oid,'EXECUTE') as member_access,
 has_function_privilege('service_role',p.oid,'EXECUTE') as server_access
from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in ('wsd05_gallery','wsd05_atomic');
select c.relname,c.relrowsecurity,r,
 has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE') as direct_access
from pg_class c cross join unnest(array['anon','authenticated','service_role']) r
where relnamespace='public'::regnamespace and relname in ('wsd05_receipts','wsd05_catalog');
select version,jsonb_array_length(state->'albums') as albums,jsonb_array_length(state->'pending') as pending from public.wsd05_catalog;
select count(*) as receipts from public.wsd05_receipts;
select id,public,file_size_limit,allowed_mime_types from storage.buckets where id='wsd-gallery-dev';
rollback;
