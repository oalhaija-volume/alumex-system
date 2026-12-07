begin;

-- Generate an unsigned contract from a client-approved quotation while a
-- Skylight remains explicitly TBD. Final signing still requires every price.
-- Keep its engineer request active; completion archives and replaces this
-- unsigned contract through the normal quotation approval cycle.
do $tbd_contract_drafts$
declare rewrite record; definition text;
begin
  for rewrite in select * from (values
    ('public.advance_sales_flow(uuid,text,integer,jsonb,uuid)',
     $previous$  if public.quotation_has_pending_skylights(f.quotation) then raise exception 'Enter all skylight prices before generating a contract.'; end if;$previous$,
     $replacement$  perform public.quotation_has_pending_skylights(f.quotation);$replacement$),
    ('public.advance_sales_flow(uuid,text,integer,jsonb,uuid)',
     $previous$  if f.stage <> 'contract' or f.stage is null then raise exception 'Generate the contract first'; end if;$previous$,
     $replacement$  if f.stage <> 'contract' or f.stage is null then raise exception 'Generate the contract first'; end if;
  if public.quotation_has_pending_skylights(f.quotation)
    or public.quotation_has_pending_skylights(f.contract->'quotation') then
    raise exception 'Complete all TBD skylight prices before signing the contract.';
  end if;$replacement$),
    ('public.sync_pending_skylight_requests(uuid)',
     $previous$    and flow.stage in ('quotation','approved') and flow.signed_at is null
    and flow.contract is null and flow.evidence is null and flow.accepted_at is null and flow.accepted_by is null;$previous$,
     $replacement$    and flow.stage in ('quotation','approved','contract') and flow.signed_at is null
    and (flow.contract is null or flow.stage='contract') and flow.evidence is null and flow.accepted_at is null and flow.accepted_by is null;$replacement$),
    ('public.require_pending_skylight(uuid,uuid,integer)',
     $previous$    or site.additional_openings_state is not null or flow.stage not in ('quotation','approved')
    or flow.signed_at is not null or flow.contract is not null or flow.evidence is not null$previous$,
     $replacement$    or site.additional_openings_state is not null or flow.stage not in ('quotation','approved','contract')
    or flow.signed_at is not null or (flow.contract is not null and flow.stage<>'contract') or flow.evidence is not null$replacement$),
    ('public.complete_skylight_calculation(uuid,uuid,integer,integer,jsonb,uuid,numeric,text)',
     $previous$  update public.sales_workflows set quotation=next_quotation,revision=flow.revision+1,stage='quotation',
    approved_by=null,approved_at=null,updated_at=now() where project_id=p_project;$previous$,
     $replacement$  update public.sales_workflows set quotation=next_quotation,revision=flow.revision+1,stage='quotation',
    contract=null,approved_by=null,approved_at=null,updated_at=now() where project_id=p_project;
  -- A name-corrected copy can reference the earlier names. The complete saved
  -- quotation (including its version) still identifies the obsolete pricing.
  -- Supersede only unsigned copies of that exact quote, preserving signed
  -- history and copies of any other quotation.
  update public.contract_document_revisions set superseded_at=now(),revision=revision+1
    where project_id=p_project and flow.contract is not null and source_workflow_revision<=flow.revision
      and source_contract->'quotation' is not distinct from flow.contract->'quotation'
      and status in ('pending_approval','approved') and superseded_at is null
      and source_signed_at is null and signed_at is null and evidence is null;$replacement$),
    ('public.sign_contract_document_revision(uuid,integer,jsonb,uuid)',
     $previous$ if saved.status is distinct from 'approved' then raise exception using errcode='22023',message='New client approval is required before signing this revision.'; end if;$previous$,
     $replacement$ if saved.status is distinct from 'approved' then raise exception using errcode='22023',message='New client approval is required before signing this revision.'; end if;
 if public.quotation_has_pending_skylights(saved.contract->'quotation') then
  raise exception 'Complete all TBD skylight prices before signing the contract.';
 end if;$replacement$),
    ('public.apply_skylight_engineer_routing(uuid)',
     $previous$  if not found or flow.stage not in ('quotation','approved') or flow.signed_at is not null
    or flow.contract is not null or flow.evidence is not null or flow.accepted_at is not null or flow.accepted_by is not null$previous$,
     $replacement$  if not found or flow.stage not in ('quotation','approved','contract') or flow.signed_at is not null
    or (flow.contract is not null and flow.stage<>'contract') or flow.evidence is not null or flow.accepted_at is not null or flow.accepted_by is not null$replacement$),
    ('public.require_project_employee_branch()',
     $previous$        and flow.stage in ('quotation','approved') and public.quotation_has_pending_skylights(flow.quotation)) then$previous$,
     $replacement$        and flow.stage in ('quotation','approved','contract') and flow.signed_at is null
        and flow.evidence is null and flow.accepted_at is null and flow.accepted_by is null
        and (flow.contract is null or flow.stage='contract')
        and current_row->>'archived_at' is null
        and coalesce(current_row->>'sales_status','') not in ('cancelled','lost','closed','contract_signed','transferred_to_operations')
        and public.quotation_has_pending_skylights(flow.quotation)) then$replacement$)
  ) as patches(signature,previous,replacement) loop
    select pg_get_functiondef(to_regprocedure(rewrite.signature)) into definition;
    if definition is null then
      raise exception 'A required TBD Skylight contract function is missing: %',rewrite.signature;
    end if;
    if cardinality(string_to_array(definition,rewrite.replacement))=2 then
      -- The signing replacement includes the previous stage guard, so checking
      -- its exact full replacement is the idempotence condition.
      continue;
    end if;
    if cardinality(string_to_array(definition,rewrite.previous))<>2 then
      raise exception 'Unexpected workflow definition; TBD Skylight contract drafts were not applied: %',rewrite.signature;
    end if;
    execute replace(definition,rewrite.previous,rewrite.replacement);
  end loop;
end;
$tbd_contract_drafts$;

notify pgrst,'reload schema';
commit;
