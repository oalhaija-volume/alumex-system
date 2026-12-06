begin;

-- Saved Skylights use the same explicit quotation exclusions as other openings.
-- Retain the legacy Skylight completeness exemption: older quotations may have
-- recorded their Skylight prices separately. Measurements are never deleted.
do $skylight_removal$
declare
  definition text;
  required_guard text;
  predecessor text := $previous$where not exists(select 1 from openings o where o.project_id=p_project and o.id::text=entry
       and o.opening_type is distinct from 'Skylight' and o.opening_type is distinct from 'Facade')$previous$;
  replacement text := $replacement$where not exists(select 1 from openings o where o.project_id=p_project and o.id::text=entry
       and o.opening_type is distinct from 'Facade')$replacement$;
  expected_header text := $header$CREATE OR REPLACE FUNCTION public.advance_sales_flow(p_project uuid, p_action text, p_revision integer, p_payload jsonb, p_actor uuid)
 RETURNS sales_workflows
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$$header$;
begin
  if to_regprocedure('public.advance_sales_flow(uuid,text,integer,jsonb,uuid)') is null then
    raise exception 'The sales workflow function is required before saved Skylight removal can be applied.';
  end if;
  select pg_get_functiondef('public.advance_sales_flow(uuid,text,integer,jsonb,uuid)'::regprocedure) into definition;
  if left(definition,length(expected_header))<>expected_header
    or right(rtrim(definition,chr(9)||chr(10)||chr(13)||' '),length('end $function$'))<>'end $function$' then
    raise exception 'Unexpected sales workflow definition; saved Skylight removal was not applied.';
  end if;
  foreach required_guard in array array[
    $guard$perform public.set_audit_actor(p_actor);$guard$,
    $guard$perform public.require_quotation_action_access(p_project,p_actor,p_action,p_payload);$guard$,
    $guard$select * into project from projects where id=p_project for update;$guard$,
    $guard$select * into f from sales_workflows where project_id=p_project for update;$guard$,
    $guard$if coalesce(f.revision,0) <> p_revision then raise exception 'This project changed. Reload before continuing.'; end if;$guard$,
    $guard$if project.additional_openings_state='requested' or (project.additional_openings_state='submitted' and p_action<>'save') then raise exception 'Complete the additional measurements and save a quotation revision before continuing.'; end if;$guard$,
    $guard$Signed contracts cannot be changed.$guard$,
    $guard$if p_action='save' then$guard$,
    $guard$perform public.quotation_has_pending_skylights(p_payload);$guard$,
    $guard$if p_payload ? 'excludedOpeningIds' then$guard$,
    $guard$if jsonb_typeof(p_payload->'excludedOpeningIds') is distinct from 'array' then$guard$,
    $guard$where jsonb_typeof(entry) is distinct from 'string')$guard$,
    $guard$or (select count(distinct entry#>>'{}') from jsonb_array_elements(p_payload->'excludedOpeningIds') entry)
      <> jsonb_array_length(p_payload->'excludedOpeningIds') then$guard$,
    $guard$or exists(select 1 from jsonb_array_elements(p_payload->'lines') quoted_line where quoted_line.value#>>'{opening,id}'=entry)) then$guard$,
    $guard$if exists(select 1 from openings o where o.project_id=p_project
    and o.opening_type is distinct from 'Skylight' and o.opening_type is distinct from 'Facade'
    and not exists(select 1 from jsonb_array_elements(p_payload->'lines') x where x#>>'{opening,id}'=o.id::text)
    and not exists(select 1 from jsonb_array_elements_text(coalesce(p_payload->'excludedOpeningIds','[]'::jsonb)) entry where entry=o.id::text)) then$guard$,
    $guard$insert into quotation_revisions(project_id,version,workflow_revision,quotation,contract,previous_stage,approved_by,approved_at,superseded_by)$guard$,
    $guard$p_payload=p_payload || jsonb_build_object('version',quote_version,'preparedBy',p_actor,'createdAt',now());$guard$,
    $guard$quotation=p_payload,approved_by=null,approved_at=null,contract=null,evidence=null,updated_at=now()$guard$,
    $guard$on conflict(project_id) do update set revision=p_revision+1,stage='quotation'$guard$
  ] loop
    if position(required_guard in definition)=0 then
      raise exception 'Unexpected sales workflow definition; saved Skylight removal was not applied.';
    end if;
  end loop;
  if cardinality(string_to_array(definition,predecessor))=1
    and cardinality(string_to_array(definition,replacement))=2 then
    return;
  end if;
  if cardinality(string_to_array(definition,predecessor))<>2
    or cardinality(string_to_array(definition,replacement))<>1 then
    raise exception 'Ambiguous quotation exclusion eligibility; saved Skylight removal was not applied.';
  end if;
  execute replace(definition,predecessor,replacement);
end;
$skylight_removal$;

notify pgrst, 'reload schema';
commit;
