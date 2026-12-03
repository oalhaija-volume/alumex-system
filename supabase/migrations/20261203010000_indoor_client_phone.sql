begin;

-- A project grants access to its shared client contact details. Keep this
-- server-only transaction limited to the phone field and its audit event.
create function public.update_project_client_phone(
  p_project uuid,
  p_actor uuid,
  p_mobile text,
  p_expected_mobile text
)
returns jsonb language plpgsql security definer set search_path=public as $$
declare
  employee public.profiles;
  project public.projects;
  customer public.clients;
  updated_mobile text;
  digit_count integer;
begin
  perform public.set_audit_actor(p_actor);
  if coalesce(auth.role(),'')<>'service_role'
    and (auth.role() is distinct from 'authenticated' or p_actor is distinct from auth.uid()) then
    raise exception using errcode='42501',message='The actor does not match the authenticated user.';
  end if;
  select * into employee from public.profiles where id=p_actor for share;
  if employee.id is null or employee.is_active is not true or employee.status is distinct from 'Active'
    or (employee.role is distinct from 'Admin' and public.sales_permission_role(employee.role) is distinct from 'Indoor Sales') then
    raise exception using errcode='42501',message='Only Admin, Indoor Sales and Sales Managers can change client phone numbers.';
  end if;
  select * into project from public.projects where id=p_project;
  if not found or project.archived_at is not null or not public.employee_can_access_project_row(p_actor,
    project.branch,project.created_by,project.assigned_outdoor_sales_id,
    project.governorate,project.governorate_office,project.measurement_branch) then
    raise exception using errcode='42501',message='Project is not available to this employee';
  end if;
  updated_mobile:=regexp_replace(p_mobile,'^[[:space:]]+|[[:space:]]+$','','g');
  digit_count:=length(regexp_replace(updated_mobile,'[^0-9٠-٩۰-۹]','','g'));
  if updated_mobile is null or length(updated_mobile)>50 or digit_count not between 7 and 15
    or updated_mobile !~ '^[+0-9٠-٩۰-۹[:space:]().-]+$' then
    raise exception using errcode='22023',message='Enter a valid phone number of 7 to 15 digits.';
  end if;
  -- Match client-name lock order so edits from two projects of the same client
  -- serialize without acquiring their project rows in the opposite order.
  select * into customer from public.clients where id=project.client_id and archived_at is null for update;
  if not found then
    raise exception using errcode='42501',message='Client is not available to this employee';
  end if;
  perform public.require_indoor_project_branch(p_project,p_actor);
  if not exists(select 1 from public.projects where id=p_project and client_id=customer.id and archived_at is null) then
    raise exception using errcode='40001',message='The project changed. Reload and try again.';
  end if;
  -- A null original value is valid for clients registered without a phone.
  if customer.mobile is distinct from p_expected_mobile then
    raise exception using errcode='40001',message='This client phone number changed on another device. Reload the projects and try again.';
  end if;
  if customer.mobile is distinct from updated_mobile then
    update public.clients set mobile=updated_mobile where id=customer.id;
    insert into public.audit_events(actor_id,actor_role,action,entity_type,entity_id,previous_value,new_value)
    values(p_actor,employee.role,'client_phone_updated','client',customer.id,
      jsonb_build_object('mobile',customer.mobile),jsonb_build_object('mobile',updated_mobile));
  end if;
  return jsonb_build_object('client',jsonb_build_object('id',customer.id,'mobile',updated_mobile));
end;
$$;

revoke all on function public.update_project_client_phone(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.update_project_client_phone(uuid,uuid,text,text) to service_role;
notify pgrst,'reload schema';
commit;
