begin;

-- Once the latest signed scope document is the name correction's source, its
-- own source_contract is intentionally an earlier document. That difference
-- alone must not create a new unsigned copy when the saved names are unchanged.
do $scope_name_idempotence$
declare definition text;
 predecessor text:=$previous$   needs_copy:=(contract_changed or site.project_name is distinct from renamed_project or customer.client_name is distinct from renamed_client or has_latest)
    and (not has_latest or latest.source_workflow_revision is distinct from flow.revision or latest.source_contract is distinct from scope_revision_source
     or latest.contract-array['number','createdAt','createdBy','approvedAt'] is distinct from candidate-array['number','createdAt','createdBy','approvedAt']);$previous$;
 replacement text:=$replacement$   needs_copy:=(contract_changed or site.project_name is distinct from renamed_project or customer.client_name is distinct from renamed_client or has_latest)
    and (not has_latest or (latest.id is distinct from latest_scope.id and
      (latest.source_workflow_revision is distinct from flow.revision or latest.source_contract is distinct from scope_revision_source))
     or latest.contract-array['number','createdAt','createdBy','approvedAt'] is distinct from candidate-array['number','createdAt','createdBy','approvedAt']);$replacement$;
begin
 select pg_get_functiondef('public.rename_project_client(uuid,uuid,text,text)'::regprocedure) into definition;
 if position('scope_revision_source:=latest_scope.contract; scope_revision_signed_at:=latest_scope.signed_at;' in definition)=0
  or position('revision_reason=''skylight_removal'' and superseded_at is null and status in (''pending_approval'',''approved'')' in definition)=0
  or position('public.contract_with_corrected_names(scope_revision_source,renamed_client,renamed_project,customer.client_name)' in definition)=0 then
  raise exception 'The reviewed Skylight scope name composition is required.';
 end if;
 if cardinality(string_to_array(definition,predecessor))=1 and cardinality(string_to_array(definition,replacement))=2 then return; end if;
 if cardinality(string_to_array(definition,predecessor))<>2 or cardinality(string_to_array(definition,replacement))<>1 then
  raise exception 'Unexpected scope-backed name correction comparison.';
 end if;
 execute replace(definition,predecessor,replacement);
end;
$scope_name_idempotence$;

notify pgrst,'reload schema';
commit;
