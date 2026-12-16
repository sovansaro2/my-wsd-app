-- Fresh installation only. For precommit use, run the body in the migration transaction.
begin read only;
do $verify$
declare
  receipt_count bigint;
begin
  if (
    select count(*) from pg_proc p
    where p.oid in ('public.wsd05_gallery(uuid,bigint,jsonb,jsonb)'::regprocedure,
                    'public.wsd05_atomic(uuid,jsonb,text)'::regprocedure)
      and p.prosecdef and 'search_path=""' = any(p.proconfig)
      and has_function_privilege('service_role',p.oid,'EXECUTE')
      and not has_function_privilege('anon',p.oid,'EXECUTE')
      and not has_function_privilege('authenticated',p.oid,'EXECUTE')
  ) <> 2 then
    raise exception 'Phase 05 verifier: unexpected RPC grants or security settings';
  end if;

  if (
    select count(*) from pg_class c
    cross join unnest(array['anon','authenticated','service_role']) as roles(role_name)
    where c.oid in ('public.wsd05_receipts'::regclass,'public.wsd05_catalog'::regclass)
      and c.relrowsecurity
      and not has_table_privilege(roles.role_name,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  ) <> 6 then
    raise exception 'Phase 05 verifier: unexpected table grants or RLS settings';
  end if;

  if (select count(*) from public.wsd05_catalog) <> 1
    or not exists (
      select from public.wsd05_catalog
      where singleton and version=0 and state='{"albums":[],"pending":[]}'::jsonb
    ) then
    raise exception 'Phase 05 verifier: catalogue is not in its fresh state';
  end if;

  select count(*) into receipt_count from public.wsd05_receipts;
  if receipt_count <> 0 then
    raise exception 'Phase 05 verifier: receipts table is not empty';
  end if;
end
$verify$;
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
