-- Separate approval. Retain metadata, objects, receipts and before-images.
begin;
do $$ begin
 if current_setting('wsd.approved_dev_ref',true) is distinct from 'nsneeisugsqdymbadkeh' then
   raise exception 'DEV approval required';
 end if;
end $$;
revoke execute on function public.wsd05_gallery(uuid,bigint,jsonb,jsonb),public.wsd05_atomic(uuid,jsonb,text) from service_role;
commit;
