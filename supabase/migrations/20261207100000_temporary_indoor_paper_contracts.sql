begin;

-- Temporary paper signing is restricted to active Indoor Sales employees while
-- iPads are unavailable. Existing digital signing and the Finance payment gate
-- remain intact. A paper attestation never invents an uploaded signed file.
create or replace function public.require_digital_contract_signature()
returns trigger language plpgsql security definer set search_path=public as $$
declare validate_signature boolean:=false; actor uuid;
begin
 if new.signed_at is not null then
  if tg_op='INSERT' then validate_signature:=true;
  elsif old.signed_at is null or new.evidence is distinct from old.evidence then validate_signature:=true;
  end if;
 end if;
 if validate_signature and new.evidence->>'method' is distinct from 'digital' then
  actor:=public.audit_actor_id();
  if new.evidence->>'method'='hard_copy' and new.evidence->'confirmed'='true'::jsonb
   and jsonb_typeof(new.evidence->'signer')='string' and length(btrim(new.evidence->>'signer')) between 1 and 150
   and new.evidence->>'recordedBy'=actor::text
   and exists(select 1 from public.profiles where id=actor and role::text='Indoor Sales' and is_active and status='Active') then
   perform public.require_indoor_project_branch(new.project_id,actor);
  else
   raise exception using errcode='42501',message='Capture the client signature digitally, or record the temporary signed paper contract through Indoor Sales.';
  end if;
 end if;
 return new;
end;
$$;
revoke all on function public.require_digital_contract_signature() from public,anon,authenticated,service_role;

-- Patch only the signing-method guard. Existing actor, branch, source document,
-- approval, revision, signature-image, and audit checks stay unchanged.
do $temporary_paper_revision_signing$
declare definition text;
  previous text:=$old$method is null or method<>'digital' or signer is null$old$;
  replacement text:=$new$method is null or (method<>'digital' and not (method='hard_copy' and exists(
    select 1 from public.profiles where id=p_actor and role::text='Indoor Sales' and is_active and status='Active'
  ))) or signer is null$new$;
begin
 select pg_get_functiondef('public.sign_contract_document_revision(uuid,integer,jsonb,uuid)'::regprocedure) into definition;
 if cardinality(string_to_array(definition,previous))<>2
  or position('perform public.require_indoor_project_branch(saved.project_id,p_actor);' in definition)=0
  or position('p_evidence->''confirmed'' is distinct from ''true''::jsonb' in definition)=0
  or position('saved.status is distinct from ''approved''' in definition)=0 then
  raise exception 'Unexpected revision signing function; temporary paper signing was not enabled.';
 end if;
 execute replace(definition,previous,replacement);
end;
$temporary_paper_revision_signing$;

notify pgrst,'reload schema';
commit;
