-- Rollback-only integration fixture. Apply repository migrations first.
-- Never execute this body without an outer transaction that always rolls back.
begin;
select set_config('request.jwt.claim.role','service_role',true);
select set_config('request.jwt.claims','{"role":"service_role"}',true);
do $$
declare
  sales uuid:=gen_random_uuid(); manager uuid:=gen_random_uuid(); engineer uuid:=gen_random_uuid(); admin_actor uuid:=gen_random_uuid(); outdoor uuid:=gen_random_uuid();
  site uuid; customer uuid; skylight uuid; priced uuid; actor uuid; case_number integer; method text;
  opening jsonb; quote jsonb; pending_line jsonb; quoted_line jsonb; contract_payload jsonb; old_contract jsonb; unchanged jsonb;
  historical_contract jsonb; historical_snapshot jsonb; historical_document uuid;
  design jsonb:='{"engineVersion":"53","integrationFixture":true}';
  flow public.sales_workflows; job public.skylight_calculations; document public.contract_document_revisions;
  saved_job_revision integer; old_workflow_revision integer; notices integer; failed boolean; baseline numeric;
begin
  insert into auth.users(id,email) values(sales,sales||'@example.invalid'),(manager,manager||'@example.invalid'),
    (engineer,engineer||'@example.invalid'),(admin_actor,admin_actor||'@example.invalid'),(outdoor,outdoor||'@example.invalid');
  update public.profiles set role='Indoor Sales',branch='Rasafa',is_active=true,status='Active' where id=sales;
  update public.profiles set role='Sales Manager',branch='Rasafa',is_active=true,status='Active' where id=manager;
  update public.profiles set role='Project Engineer',branch='Rasafa',is_active=true,status='Active' where id=engineer;
  update public.profiles set role='Admin',branch='Rasafa',is_active=true,status='Active' where id=admin_actor;
  update public.profiles set role='Outdoor Sales',branch='Rasafa',is_active=true,status='Active' where id=outdoor;

  for case_number in 1..2 loop
    actor:=case when case_number=1 then sales else manager end;
    site:=gen_random_uuid(); skylight:=gen_random_uuid(); priced:=gen_random_uuid();
    baseline:=case when case_number=1 then 0 else 175000 end;
    insert into public.clients(client_name,mobile,created_by)
      values('TBD contract fixture '||site,'00000000000',actor) returning id into customer;
    insert into public.projects(id,client_id,project_name,project_number,created_by,branch,building_type,structure_readiness,follow_up_owner_id,project_engineer_id,assigned_outdoor_sales_id)
      values(site,customer,'TBD contract fixture','TBD-CONTRACT-'||site,actor,'Rasafa','residential_building','ready',actor,engineer,outdoor);
    opening:=jsonb_build_object('id',skylight,'floor','Roof','room','Atrium','width',300,'height',200,'quantity',1,'opening_type','Skylight','opening_direction',null);
    pending_line:=jsonb_build_object('opening',opening,'area',6,'system',jsonb_build_object('id','skylight:'||skylight,
      'name','Skylight','unit','item','rate',0,'quantity',1,'total',0,'rateSource','quotation','pricePending',true),
      'glass',null,'extras','[]'::jsonb,'total',0);
    quote:=jsonb_build_object('lines',jsonb_build_array(pending_line),'additionalItems','[]'::jsonb,'currency','IQD','branch','Rasafa',
      'governorate',null,'total',baseline,'createdAt',now(),'preparedBy',actor);
    if case_number=2 then
      quoted_line:=jsonb_build_object('opening',opening||jsonb_build_object('id',priced,'room','Existing priced skylight'),
        'area',6,'system',jsonb_build_object('id','skylight:'||priced,'name','Skylight','unit','item','rate',baseline,
          'quantity',1,'total',baseline,'rateSource','quotation'),'glass',null,'extras','[]'::jsonb,'total',baseline);
      quote:=jsonb_set(quote,'{lines}',(quote->'lines')||jsonb_build_array(quoted_line));
    end if;
    flow:=public.advance_sales_flow(site,'save',0,quote,actor);
    flow:=public.advance_sales_flow(site,'approve',flow.revision,'{}'::jsonb,actor);
    contract_payload:=jsonb_build_object('number','TBD-FIXTURE-'||site,'createdAt',now(),'createdBy',actor,'branch','Rasafa',
      'template','residential','terms','[]'::jsonb,'client',jsonb_build_object('name','TBD contract fixture '||site),
      'project',jsonb_build_object('number','TBD-CONTRACT-'||site,'name','TBD contract fixture'));
    flow:=public.advance_sales_flow(site,'contract',flow.revision,contract_payload,actor);
    assert flow.stage='contract' and flow.contract->'quotation'=flow.quotation,'TBD contract did not preserve its saved quotation';
    assert flow.contract#>'{quotation,lines,0,system,pricePending}'='true'::jsonb,'The contract lost its TBD flag';
    assert (flow.contract#>>'{quotation,total}')::numeric=baseline,'A pending contract invented a final total';
    -- Preserve a separate fully priced executed document byte-for-byte.
    quote:=jsonb_set(flow.quotation,'{lines,0,system}',((flow.quotation#>'{lines,0,system}')-'pricePending')||'{"rate":1000,"total":1000}');
    quote:=jsonb_set(jsonb_set(quote,'{lines,0,total}','1000'),'{total}',to_jsonb(baseline+1000));
    historical_contract:=contract_payload||jsonb_build_object('number','HISTORICAL-'||site,'quotation',quote);
    insert into public.contract_document_revisions(project_id,document_revision,source_workflow_revision,source_contract,contract,
      format_version,revision_reason,status,source_signed_at,created_by,approved_by,approved_at,signed_at,evidence)
      values(site,1,1,historical_contract,historical_contract,'billable-opening-schedule-v1','opening_schedule','signed',now(),
        admin_actor,actor,now(),now(),'{"method":"hard_copy","signer":"Historical fixture","confirmed":true}') returning id into historical_document;
    select to_jsonb(saved) into historical_snapshot from public.contract_document_revisions saved where id=historical_document;
    select * into job from public.skylight_calculations where project_id=site and opening_id=skylight;
    assert job.status='pending' and job.assigned_to=engineer,'Contract generation cancelled or unassigned its engineer request';
    saved_job_revision:=job.revision;
    select count(*) into notices from public.notifications where entity_id=job.id and event_type='skylight_calculation_requested';
    perform public.sync_pending_skylight_requests(site);
    assert (select revision=saved_job_revision from public.skylight_calculations where id=job.id),'Contract sync reset the engineer draft';
    assert (select count(*)=notices from public.notifications where entity_id=job.id and event_type='skylight_calculation_requested'),'Contract sync duplicated the notification';
    job:=public.save_skylight_calculation(site,skylight,job.revision,flow.revision,design,engineer);
    assert job.status='draft','The engineer could not save a design after contract creation';
    foreach method in array array['hard_copy','digital','upload'] loop
      failed:=false;
      begin
        perform public.advance_sales_flow(site,'sign',flow.revision,
          jsonb_build_object('method',method,'signer','Fixture client','confirmed',true,'signature','unused','path','unused'),actor);
      exception when others then
        if sqlerrm<>'Complete all TBD skylight prices before signing the contract.' then raise; end if;
        failed:=true;
      end;
      assert failed,'A TBD contract was signed';
    end loop;

    if case_number=1 then
      -- Independent opening schedules must not provide a signing bypass.
      document:=public.create_contract_document_revision(site,flow.revision,admin_actor);
      document:=public.approve_contract_document_revision(document.id,document.revision,actor);
      failed:=false;
      begin
        perform public.sign_contract_document_revision(document.id,document.revision,
          '{"method":"hard_copy","signer":"Fixture client","confirmed":true}',actor);
      exception when others then
        if sqlerrm<>'Complete all TBD skylight prices before signing the contract.' then raise; end if;
        failed:=true;
      end;
      assert failed,'A TBD opening schedule was signed';
      -- A corrected unsigned copy must be superseded when its source pricing changes.
      perform public.rename_project_client(site,admin_actor,'Renamed TBD fixture '||site,'TBD contract fixture '||site);
      select * into document from public.contract_document_revisions where project_id=site
        and revision_reason='client_name_correction' and superseded_at is null order by document_revision desc limit 1;
      assert document.id is not null,'Name correction did not create its fresh approval copy';
      document:=public.approve_contract_document_revision(document.id,document.revision,actor);
    else
      -- A later routing choice can assign a central engineer to an already
      -- generated unsigned contract, without general branch access.
      update public.projects set project_engineer_id=null where id=site;
      update public.profiles set branch=null where id=engineer;
      insert into public.skylight_engineer_routing(scope_key,engineer_id,updated_by)
        values('Rasafa',engineer,admin_actor) on conflict(scope_key) do update set engineer_id=excluded.engineer_id,updated_by=excluded.updated_by,updated_at=clock_timestamp();
      assert public.apply_skylight_engineer_routing(site),'Routing could not assign an unsigned-contract TBD project';
      assert (select project_engineer_id=engineer from public.projects where id=site),'Central engineer assignment did not persist';
    end if;

    select * into flow from public.sales_workflows where project_id=site;
    select * into job from public.skylight_calculations where project_id=site and opening_id=skylight;
    old_contract:=flow.contract; old_workflow_revision:=flow.revision;
    unchanged:=flow.quotation#>'{lines,1}';
    job:=public.complete_skylight_calculation(site,skylight,job.revision,flow.revision,design,engineer,225000,'53');
    select * into flow from public.sales_workflows where project_id=site;
    assert job.status='completed','Engineer completion after draft contract failed';
    assert flow.stage='quotation' and flow.contract is null and flow.approved_at is null and flow.approved_by is null,'Completion retained a stale contract or approval';
    assert (flow.quotation->>'total')::numeric=baseline+225000,'The calculated selling price was not applied once';
    assert flow.quotation#>'{lines,1}' is not distinct from unchanged,'Another saved price changed';
    assert exists(select 1 from public.quotation_revisions where project_id=site and workflow_revision=old_workflow_revision and contract=old_contract),'Old unsigned contract was not archived exactly';
    assert not exists(select 1 from public.contract_document_revisions where project_id=site and source_contract=old_contract
      and status in ('pending_approval','approved') and superseded_at is null),'A stale corrected copy could block the newly priced contract';
    if case_number=1 then
      assert (select superseded_at is not null from public.contract_document_revisions where id=document.id),
        'The name-correction copy of the prior exact contract ancestor was not superseded';
    end if;
    assert not exists(select 1 from public.contract_document_revisions where project_id=site and status='signed' and id<>historical_document),'A TBD document unexpectedly entered signed history';
    assert (select to_jsonb(saved)=historical_snapshot from public.contract_document_revisions saved where id=historical_document),
      'Completion changed signed history from another fully priced quotation';

    -- The new quotation must be approved again, then the regenerated fully
    -- priced contract can use the existing paper-signature path.
    -- Match the API builder: regenerate using current server-owned names.
    select jsonb_set(jsonb_set(contract_payload,'{client,name}',to_jsonb(c.client_name)),
      '{project,name}',to_jsonb(p.project_name)) into contract_payload
      from public.projects p join public.clients c on c.id=p.client_id where p.id=site;
    flow:=public.advance_sales_flow(site,'approve',flow.revision,'{}',actor);
    flow:=public.advance_sales_flow(site,'contract',flow.revision,contract_payload,actor);
    flow:=public.advance_sales_flow(site,'sign',flow.revision,'{"method":"hard_copy","signer":"Fixture client","confirmed":true}',actor);
    assert flow.signed_at is not null,'A fully calculated regenerated contract could not be signed';
    failed:=false;
    begin
      perform public.require_pending_skylight(site,skylight,flow.revision);
    exception when others then
      if sqlerrm<>'This quotation is read-only. Signed contracts cannot be changed.' then raise; end if;
      failed:=true;
    end;
    assert failed,'Signed quotation accepted another engineer update';
  end loop;
end;
$$;
rollback;
