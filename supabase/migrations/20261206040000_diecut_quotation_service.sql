begin;

-- Diecut is an independent quotation service, priced per entered whole piece.
-- A repeated migration must never rename, reprice or reactivate an existing item.
do $diecut_service$
declare
  matching_count integer;
  service public.product_price_settings;
begin
  lock table public.product_price_settings in share row exclusive mode;
  select count(*) into matching_count from public.product_price_settings
    where lower(regexp_replace(btrim(product_name),'[[:space:]-]','','g')) in ('diecut','طبعة');
  if matching_count>1 then
    raise exception 'Multiple Diecut catalog entries exist. Review the catalog before applying this migration.';
  end if;
  if matching_count=1 then
    select * into service from public.product_price_settings
      where lower(regexp_replace(btrim(product_name),'[[:space:]-]','','g')) in ('diecut','طبعة');
    if service.product_name is distinct from 'Diecut'
      or service.category is distinct from 'service' or service.unit is distinct from 'item'
      or service.unit_price is distinct from 150000::numeric or service.is_active is distinct from true then
      raise exception 'The existing Diecut catalog entry differs. Review it instead of overwriting it.';
    end if;
    return;
  end if;
  insert into public.product_price_settings(product_name,category,unit,unit_price,is_active,created_by)
    values('Diecut','service','item',150000,true,null) returning * into service;
  insert into public.audit_events(actor_id,actor_role,actor_name,action,entity_type,entity_id,previous_value,new_value,changed_fields,reason)
    values(null,null,'System maintenance','diecut_quotation_service_added','catalog_item',service.id,null,
      jsonb_build_object('id',service.id,'product_name','Diecut','arabic_name','طبعة','category','service','unit','item','unit_price',150000,'is_active',true),
      array['product_name','category','unit','unit_price','is_active'],
      'User requested quotation service Diecut / طبعة at 150000 IQD per entered piece. Existing quotations and other catalog items remain unchanged.');
end;
$diecut_service$;

notify pgrst, 'reload schema';
commit;
