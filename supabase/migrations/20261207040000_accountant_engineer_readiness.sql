begin;

-- Central Project Engineers gained a permitted null branch. That unrelated
-- exemption must not make the Accountant readiness marker report a missing
-- installation. Accountant itself must remain outside the exempt role list.
-- Preserve the existing branch trigger and payment-authorization checks.
do $accountant_engineer_readiness$
declare definition text;
  previous text := $previous$      in pg_get_functiondef('public.update_employee_profile_with_branch(uuid,uuid,timestamptz,text,text,text,boolean,text)'::regprocedure))>0$previous$;
  replacement text := $replacement$      in replace(
        pg_get_functiondef('public.update_employee_profile_with_branch(uuid,uuid,timestamptz,text,text,text,boolean,text)'::regprocedure),
        '''Company Owner'',''Project Engineer'',''Finance Manager''',
        '''Company Owner'',''Finance Manager'''
      ))>0$replacement$;
begin
  select pg_get_functiondef(to_regprocedure('public.accountant_branch_access_ready()')) into definition;
  if definition is null then raise exception 'The Accountant branch readiness function is missing.'; end if;
  if cardinality(string_to_array(definition,replacement))=2 then return; end if;
  if cardinality(string_to_array(definition,previous))<>2 then
    raise exception 'Unexpected Accountant readiness definition; no employee permissions were changed.';
  end if;
  execute replace(definition,previous,replacement);
end;
$accountant_engineer_readiness$;

notify pgrst,'reload schema';
commit;
