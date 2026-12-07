-- Sales captures new signatures on the iPad. Preserve historical uploaded and
-- paper signatures, including Finance's later workflow handover updates.
begin;

create or replace function public.require_digital_contract_signature()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.signed_at is not null then
  if tg_op='INSERT' then
   if new.evidence->>'method' is distinct from 'digital' then
    raise exception using errcode='42501',message='Capture the client signature digitally on the iPad.';
   end if;
  elsif old.signed_at is null or new.evidence is distinct from old.evidence then
   if new.evidence->>'method' is distinct from 'digital' then
    raise exception using errcode='42501',message='Capture the client signature digitally on the iPad.';
   end if;
  end if;
 end if;
 return new;
end;
$$;
revoke all on function public.require_digital_contract_signature() from public,anon,authenticated,service_role;

do $$
begin
 if not exists(select 1 from pg_trigger where tgrelid='public.sales_workflows'::regclass and tgname='sales_workflows_digital_signature') then
  create trigger sales_workflows_digital_signature before insert or update of evidence,signed_at on public.sales_workflows
   for each row execute function public.require_digital_contract_signature();
 end if;
end;
$$;

notify pgrst,'reload schema';
commit;
