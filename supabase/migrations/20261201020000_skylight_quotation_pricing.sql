begin;

-- Permit the manually priced Skylight lines produced by trusted quotation code.
-- Patch the installed function so branch access, shared-price restrictions,
-- revisions, measurement locks and contract handoff keep their current guards.
do $skylight_pricing$
declare
  definition text;
  previous_check text := $previous$or coalesce(opening->>'opening_type','') not in ('Window','Door','Louver','Curtain Wall')$previous$;
  replacement text := $replacement$or coalesce(opening->>'opening_type','') not in ('Window','Door','Louver','Curtain Wall','Skylight')$replacement$;
  direction_check text := $direction$or (opening->>'opening_type' in ('Curtain Wall','Skylight') and opening->>'opening_direction' is not null)$direction$;
begin
  select pg_get_functiondef('public.advance_sales_flow(uuid,text,integer,jsonb,uuid)'::regprocedure)
    into definition;
  if cardinality(string_to_array(definition,direction_check))<>2
    or position('perform public.require_quotation_action_access(p_project,p_actor,p_action,p_payload);' in definition)=0
    or position('This project changed. Reload before continuing.' in definition)=0
    or position('Signed contracts cannot be changed.' in definition)=0
    or position('insert into quotation_revisions' in definition)=0 then
    raise exception 'Unexpected sales workflow definition; Skylight quotation pricing was not applied.';
  end if;
  if position(replacement in definition)>0 then
    if cardinality(string_to_array(definition,replacement))<>2
      or position(previous_check in definition)>0 then
      raise exception 'Unexpected partial Skylight quotation pricing migration.';
    end if;
    return;
  end if;
  if cardinality(string_to_array(definition,previous_check))<>2 then
    raise exception 'Unexpected sales workflow definition; Skylight quotation pricing was not applied.';
  end if;
  execute replace(definition,previous_check,replacement);
end;
$skylight_pricing$;

notify pgrst, 'reload schema';
commit;
