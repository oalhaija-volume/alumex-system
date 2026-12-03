import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsxRuntime from 'react/jsx-runtime';

function load(path, dependencies = {}) {
  const source = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  new Function('require', 'exports', source)(name => {if(name==='@/lib/auth/roles' && !(name in dependencies))return load('../src/lib/auth/roles.ts');if(['@/lib/workflow/projectList','@/lib/workflow/projectListServer','@/lib/dashboard/projectSearch','@/lib/dashboard/outdoorProjectFilters','@/lib/workflow/projectDate','@/lib/intake/projectDate'].includes(name))return load('../src/'+name.slice(2)+'.ts');if(name==='./projectList')return load('../src/lib/workflow/projectList.ts');if(name==='@/lib/intake/outdoorRotationSchedule')return load('../src/lib/intake/outdoorRotationSchedule.ts',{});if(name==='@/lib/auth/outdoorTeams')return load('../src/lib/auth/outdoorTeams.ts',{});if(name==='@/lib/workflow/projectName')return load('../src/lib/workflow/projectName.ts',{});if(name==='@/lib/measurements/visitHistory')return load('../src/lib/measurements/visitHistory.ts');if(name==='@/lib/auth/projectBranchAccess')return load('../src/lib/auth/projectBranchAccess.ts',{});if(name==='@/lib/workflow/reactivation')return load('../src/lib/workflow/reactivation.ts');if(name==='@/lib/offline/device')return load('../src/lib/offline/device.ts');if(name==='@/lib/measurements/completion')return load('../src/lib/measurements/completion.ts');if(name==='@/lib/measurements/measurementDelay')return load('../src/lib/measurements/measurementDelay.ts',{'@/lib/auth/permissions':load('../src/lib/auth/permissions.ts')});
    if(name==='@/lib/intake/projectBranch')return load('../src/lib/intake/projectBranch.ts',{});if(name==='@/lib/intake/buildingType')return load('../src/lib/intake/buildingType.ts',{});
    if(name==='@/lib/intake/readinessNote')return load('../src/lib/intake/readinessNote.ts',{});if(name==='@/lib/intake/legacyOutdoorSales')return load('../src/lib/intake/legacyOutdoorSales.ts',{});
    if(name==='@/lib/auth/permissions')return load('../src/lib/auth/permissions.ts');
    if(name==='@/lib/offline/policy')return load('../src/lib/offline/policy.ts');
    if (name === '@/lib/intake/outdoorRotation') return load('../src/lib/intake/outdoorRotation.ts');
    if (name.startsWith('.') && !(name in dependencies)) return load(new URL(`${name}.ts`, new URL(path, import.meta.url)));
    assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
    return dependencies[name];
  }, exports);
  return exports;
}
const roles = load('../src/lib/auth/roles.ts');
const permissions = load('../src/lib/auth/permissions.ts');
const capabilities = load('../src/lib/auth/capabilities.ts');
const mobile = load('../src/lib/auth/mobileAccess.ts');
const json = { NextResponse: { json: (body, options) => ({ body, status: options?.status ?? 200 }) } };
const projectId = '11111111-1111-4111-8111-111111111111';

function authorization(role, active = true) {
  return load('../src/lib/auth/adminServer.ts', {
    'next/headers': { headers: async () => new Headers({'user-agent':'Desktop'}) },
    '@/lib/auth/mobileAccess': mobile,
    '@/lib/auth/roles': roles,
    '@/lib/supabase/config': { hasSupabaseServiceRoleKey: () => false },
    '@/lib/supabase/admin': {},
    '@/lib/supabase/server': { createClient: async () => ({
      auth: { getUser: async () => ({ data: { user: { id: 'leader', email: 'leader@example.invalid' } } }) },
      from: () => ({ select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data: { role, branch: 'Karkh', is_active: active, status: active ? 'Active' : 'Inactive' } }) }),
    }) },
  });
}

for (const role of ['Sales Director', 'CEO', 'Company Owner']) {
  test(`${role} retains its identity and has role-appropriate sales pages and capabilities`, () => {
    assert.equal(roles.normalizeAppRole(role), role);
    assert.ok(roles.appRoles.includes(role));
    assert.equal(permissions.defaultRouteForRole(role), '/dashboard');
    for (const path of ['/dashboard', '/projects', '/intake', '/mini-crm', `/initial-measurements/${projectId}`, `/quotation/${projectId}`, `/contract/${projectId}`, `/projects/${projectId}/follow-ups`]) {
      assert.equal(permissions.canAccessRoute(path, role), true, path);
    }
    for (const capability of ['clients:create', 'clients:update', 'projects:create', 'projects:view-team', 'projects:reassign', 'measurements:request', 'measurements:record', 'measurements:review', 'quotations:manage', 'contracts:manage', 'follow-ups:perform']) {
      assert.equal(capabilities.roleHasCapability(role, capability), true, capability);
      assert.equal(capabilities.rolesForCapability(capability).includes(role), true, capability);
    }
    assert.ok(roles.canViewSalesPrices(role));
    assert.ok(roles.canViewFinanceValues(role));
    for (const path of ['/hr', '/catalog']) assert.equal(permissions.canAccessRoute(path, role), true);
    assert.equal(permissions.canAccessRoute('/operations', role), true);
    assert.equal(capabilities.roleHasCapability(role, 'workflow:configure'), false);
  });

  test(`${role} passes real authorization without becoming Admin`, async () => {
    const auth = authorization(role);
    const allowed = await auth.requireRole(['Admin', 'Sales Director', 'CEO', 'Company Owner', 'Indoor Sales', 'Outdoor Sales']);
    assert.equal(allowed.ok, true);
    assert.equal(allowed.role, role);
    assert.equal((await auth.requireAdminUser()).ok, false);
    assert.equal((await auth.requireRole(['Admin', 'HR'])).ok, false);
    assert.equal((await auth.requireRole(['Admin'])).ok, false);
    assert.equal((await authorization(role, false).requireRole([role])).ok, false);
  });

  test(`${role} can open another employee's project within its permitted branch scope`, async () => {
    const project = {id:projectId,branch:'Karkh',created_by:'other',follow_up_owner_id:'other',assigned_outdoor_sales_id:'other'};
    const access = load('../src/lib/workflow/access.ts', {
      'next/server': json,
      '@/lib/auth/adminServer': authorization(role),
      '@/lib/supabase/config': {hasSupabaseServiceRoleKey:()=>true},
      '@/lib/supabase/admin': {createAdminClient:()=>({from:()=>({select(){return this;},is(){return this;},eq(){return this;},maybeSingle:async()=>({data:project})})})},
    });
    const result = await access.salesProject(projectId);
    assert.equal(result.response, undefined);
    assert.equal(result.project, project);
    assert.equal(result.auth.role, role);
    project.branch = 'Rasafa';
    const crossBranch = await access.salesProject(projectId);
    if (role === 'CEO') assert.equal(crossBranch.response.status, 404);
    else assert.equal(crossBranch.response, undefined);
  });

  test(`${role} sees team projects without owner filters in online and offline lists`, async () => {
    for (const path of ['../src/app/api/workspace/route.ts', '../src/app/api/offline/route.ts']) {
      let filters = 0;
      const branchFilters = [];
      const admin = {from: table => ({
        select(){return this;},is(){return this;},eq(){return this;},in(column,values){if(table==='projects'&&column==='branch')branchFilters.push(values);return this;},order(){return this;},range(){return this;},or(){if(table==='projects')filters++;return this;},
        single:async()=>({data:{full_name:'Leader',branch:'Karkh'}}),
        then(resolve){return Promise.resolve({data:table==='projects'?[{id:projectId,branch:'Karkh',client_id:'client',created_by:'other'},{id:'second-project',branch:'Rasafa',client_id:'client',created_by:'other'}]:[],error:null}).then(resolve);},
      })};
      const route = load(path, {
        'next/server':json, '@/lib/auth/adminServer':authorization(role),
        '@/lib/supabase/admin':{createAdminClient:()=>admin},
        '@/lib/workflow/access':{salesRoles:['Admin','Sales Director','CEO','Company Owner','Indoor Sales','Outdoor Sales']},
        '@/lib/workflow/followUps':{}, '@/lib/measurements/registrationOpening':{}, '@/lib/location/coordinates':{},
      });
      const result = await route.GET(new Request('http://localhost:3003/api/offline'));
      assert.equal(result.status,200);
      assert.equal(result.body.projects[0].created_by,'other');
      assert.equal(filters,0);
      assert.equal(result.body.projects.length,role==='CEO'?1:2);
      assert.deepEqual(branchFilters,role==='CEO'?[['Karkh','Governorates']]:[]);
    }
  });

  test(`${role} provisioning requires the database permissions migration`, async () => {
    let created = false;
    const route = load('../src/app/api/admin/users/route.ts', {
      'next/server':json, '@/lib/auth/adminServer':authorization('Admin'), '@/lib/auth/roles':roles,
      '@/lib/auth/username':load('../src/lib/auth/username.ts'),
      '@/lib/supabase/config':{hasSupabaseServiceRoleKey:()=>true},
      '@/lib/supabase/admin':{createAdminClient:()=>({rpc:async()=>({error:{message:'Missing migration'}}),auth:{admin:{createUser:()=>{created=true;}}}})},
    });
    const result = await route.POST({json:async()=>({fullName:'Leader',username:'leader',password:'example-password',role,branch:'Karkh'})});
    assert.equal(result.status,503);
    assert.equal(created,false);
  });

  test(`${role} provisions successfully with its own stored role`, async () => {
    let saved;
    const route = load('../src/app/api/admin/users/route.ts', {
      'next/server':json, '@/lib/auth/adminServer':authorization('Admin'), '@/lib/auth/roles':roles,
      '@/lib/auth/username':load('../src/lib/auth/username.ts'),
      '@/lib/supabase/config':{hasSupabaseServiceRoleKey:()=>true},
      '@/lib/supabase/admin':{createAdminClient:()=>({
        rpc:async()=>({data:true}),
        from:()=>({select(){return this;},is(){return this;},eq(){return this;},maybeSingle:async()=>({data:null}),upsert:async value=>{saved=value;return {};}}),
        auth:{admin:{createUser:async()=>({data:{user:{id:'new-leader'}}})}},
      })},
    });
    const result = await route.POST({json:async()=>({fullName:'Leader',username:'leader',password:'example-password',role,branch:'Karkh'})});
    assert.equal(result.status,201);
    assert.equal(saved.role,role);
    assert.equal(result.body.user.role,role);
    assert.equal('password' in saved,false);
  });

  test(`${role} operations acceptance follows its permitted scope`, async () => {
    let called = false;
    const route = load('../src/app/api/operations/route.ts', {
      'next/server':json, '@/lib/auth/adminServer':authorization(role), '@/lib/workflow/operations':{},
      '@/lib/supabase/admin':{createAdminClient:()=>({from:()=>({select(){return this;},is(){return this;},eq(){return this;},maybeSingle:async()=>({data:{branch:'Karkh'}})}),rpc:async(name,args)=>{
        called=true;assert.equal(name,'advance_sales_flow');assert.equal(args.p_action,'accept');assert.equal(args.p_actor,'leader');return {data:{quotation:{total:100}}};
      }})},
    });
    const result=await route.POST({json:async()=>({projectId,revision:1})});
    assert.equal(result.status,['CEO','Company Owner'].includes(role)?200:403);
    assert.equal(called,['CEO','Company Owner'].includes(role));
    if(called)assert.deepEqual(result.body,{ok:true});
  });
}

for (const actor of ['Admin', 'HR']) test(`${actor} employee form offers only authorized leadership roles`, () => {
  const component = load('../src/components/workflow/EmployeeWorkspace.tsx', {
    'react': React, 'react/jsx-runtime': jsxRuntime,
    '@/components/i18n/I18nProvider': {useI18n:()=>({term:value=>value})},
    '@/components/auth/useCurrentRole': {useCurrentRole:()=>({role:actor})},
    './ui': {useResource:()=>({data:{users:[]},error:'',loading:false}),Workspace:({children})=>children,Notice:()=>null},
  });
  const markup=renderToStaticMarkup(React.createElement(component.EmployeeWorkspace));
  assert.equal(markup.includes('<option value="Sales Director">'),actor==='Admin');
  assert.match(markup, /<option value="CEO">CEO<\/option>/);
  assert.equal(markup.includes('<option value="Admin">'),actor==='Admin');
});
