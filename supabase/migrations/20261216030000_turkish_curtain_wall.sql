begin;

-- Add a separate Turkish curtain-wall product without changing existing catalog
-- prices, issued quotations, or signed contracts.
do $turkish_curtain_wall$
declare installed text; definition text; previous_catalog jsonb; catalog_after jsonb;
 product public.product_price_settings;
begin
 select coalesce(jsonb_agg(to_jsonb(p) order by p.id),'[]'::jsonb) into previous_catalog
 from public.product_price_settings p where p.product_name<>'Turkish Curtain Wall';
 select md5(prosrc) into installed from pg_proc
 where oid=to_regprocedure('public.hybered_payment_schedules(jsonb)');
 if installed is null or installed not in ('e1c9ed2731a5bc7b6f215fa49a55c27a','098c2fcce4dd3d53652c98e23693a08d') then
  raise exception 'The installed curtain-wall payment helper differs from the reviewed baseline.';
 end if;
 if installed='e1c9ed2731a5bc7b6f215fa49a55c27a' then
  select pg_get_functiondef(to_regprocedure('public.hybered_payment_schedules(jsonb)')) into definition;
  definition:=replace(definition,$before_measured$product_key in('curtain wall','curtain wall ex')$before_measured$,$after_measured$product_key in('curtain wall','curtain wall ex','turkish curtain wall')$after_measured$);
  definition:=replace(definition,$before_service$product_key in('curtain wall','curtain wall ex','curtain wall arch','curtain wall pushout')$before_service$,$after_service$product_key in('curtain wall','curtain wall ex','turkish curtain wall','curtain wall arch','curtain wall pushout')$after_service$);
  execute definition;
 end if;
 if (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.hybered_payment_schedules(jsonb)')) is distinct from '098c2fcce4dd3d53652c98e23693a08d' then
  raise exception 'The Turkish curtain-wall payment helper did not match the reviewed result.';
 end if;
 insert into public.product_price_settings(product_name,category,unit,unit_price,is_active)
 values('Turkish Curtain Wall','facade_service','sqm',220000,true)
 on conflict(product_name) do nothing;
 select * into strict product from public.product_price_settings where product_name='Turkish Curtain Wall';
 if product.category is distinct from 'facade_service' or product.unit is distinct from 'sqm'
  or product.unit_price is distinct from 220000::numeric or product.is_active is distinct from true then
  raise exception 'An existing Turkish curtain-wall catalog entry needs review; it was not overwritten.';
 end if;
 select coalesce(jsonb_agg(to_jsonb(p) order by p.id),'[]'::jsonb) into catalog_after
 from public.product_price_settings p where p.product_name<>'Turkish Curtain Wall';
 if catalog_after is distinct from previous_catalog then
  raise exception 'An unrelated catalog product changed while adding Turkish curtain wall.';
 end if;
end;
$turkish_curtain_wall$;

commit;
