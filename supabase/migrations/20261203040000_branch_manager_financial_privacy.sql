-- Branch Managers retain project progress through the scoped application APIs.
-- Legacy permissive policies must not expose priced rows through PostgREST.
begin;

do $financial_tables$
declare relation text;
begin
  foreach relation in array array[
    'product_price_settings','project_price_settings','quotations','quotation_items',
    'quotation_versions','quotation_version_items','contracts','operations_handoffs',
    'project_costings','project_finance','sales_workflows','quotation_revisions',
    'contract_document_revisions','projects'
  ] loop
    if to_regclass(format('public.%I',relation)) is null then continue; end if;
    execute format(
      'create policy branch_manager_financial_privacy on public.%I as restrictive for select to authenticated
       using (public.current_user_role()::text is distinct from ''Branch Manager'')',
      relation
    );
  end loop;
end;
$financial_tables$;

-- projects also embeds estimated_value. Branch Managers read progress/status
-- through /api/dashboard and /api/projects, whose service-role projections omit
-- that financial column; direct table reads cannot safely expose whole rows.

-- Preserve ordinary project attachments, including site photos and drawings.
create policy branch_manager_financial_privacy on public.documents
as restrictive for select to authenticated
using (
  public.current_user_role()::text is distinct from 'Branch Manager'
  or (
    owner_type::text not in ('quotation','contract')
    and quotation_id is null and contract_id is null
    and storage_bucket not in ('signed-contracts-private','costing-quotations')
  )
);

-- A definer lookup is necessary: the document SELECT policy above hides the
-- very ownership references that identify a commercial file. Any commercial
-- reference makes a shared storage path private, regardless of its bucket.
create function public.branch_manager_can_read_storage(p_bucket text,p_path text)
returns boolean language sql stable security definer set search_path=public as $$
  select public.current_user_role()::text is distinct from 'Branch Manager'
    or (
      p_bucket not in ('signed-contracts-private','costing-quotations')
      and not exists (
        select 1 from public.documents document
        where document.storage_bucket=p_bucket and document.storage_path=p_path
          and (document.owner_type::text in ('quotation','contract')
            or document.quotation_id is not null or document.contract_id is not null)
      )
    )
$$;
revoke all on function public.branch_manager_can_read_storage(text,text) from public,anon;
grant execute on function public.branch_manager_can_read_storage(text,text) to authenticated,service_role;

create policy branch_manager_financial_privacy on storage.objects
as restrictive for select to authenticated
using (public.branch_manager_can_read_storage(bucket_id,name));

commit;
