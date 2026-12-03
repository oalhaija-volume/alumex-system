begin;

-- Extend the shared room presets without replacing the current transaction or
-- disturbing its historical dates, branch/employee guards, or sync receipts.
do $opening_room_options$
declare
  definition text;
  previous_options text := $previous$coalesce(edit->>'room','') not in ('Living room','Bedroom','Kitchen','Bathroom','Dining room','Office','Hallway','Staircase','Balcony','Storage room','Hall','Lightwell','Laundry room','Rooftop','Cold kitchen','Hot kitchen','Facade hall','Facade room','Lightwell kitchen','Lightwell room','Hawli','Other')$previous$;
  expanded_options text := $expanded$coalesce(edit->>'room','') not in ('Living room','Bedroom','Kitchen','Bathroom','Dining room','Office','Hallway','Staircase','Balcony','Storage room','Hall','Lightwell','Laundry room','Rooftop','Cold kitchen','Hot kitchen','Facade hall','Facade room','Lightwell kitchen','Lightwell room','Hawli','Front facade','Side facade','Facade kitchen','Other')$expanded$;
begin
  select pg_get_functiondef('public.sync_field_change(uuid,uuid,uuid,text,jsonb,timestamptz,timestamptz)'::regprocedure)
    into definition;
  if position(expanded_options in definition)>0 then
    if cardinality(string_to_array(definition,expanded_options))<>2 or position(previous_options in definition)>0 then
      raise exception 'Unexpected partial opening room options migration.';
    end if;
    return;
  end if;
  if cardinality(string_to_array(definition,previous_options))<>2
    or position('public.require_indoor_project_branch' in definition)=0
    or position('public.require_outdoor_project_creation_branch' in definition)=0
    or position('return saved.result;' in definition)=0
    or position('This opening changed on another device. Reload measurements before editing it again.' in definition)=0
    or position('You can edit only openings you recorded.' in definition)=0
    or position('original_project_date:=public.old_project_registration_date(' in definition)=0 then
    raise exception 'Unexpected sync definition; opening room options were not applied.';
  end if;
  execute replace(definition,previous_options,expanded_options);
end;
$opening_room_options$;

notify pgrst,'reload schema';
commit;
