import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validateTarget } from './revise-contract-opening-schedules.mjs';
import { transactionBody } from './apply-project-archive-migration.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const definitions=[
 ['20261207060000','finance_project_payment_ledger'],
 ['20261207070000','contract_scope_additions'],
 ['20261207080000','contract_finance_access'],
 ['20261207090000','finance_payment_readiness'],
];
const digest=value=>createHash('sha256').update(typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value)).digest('hex');
function local(path){const file=realpathSync(resolve(root,path));assert.ok(file.startsWith(root+sep),'Repository boundary mismatch.');return file;}

export async function run(args=process.argv.slice(2)){
 assert.equal(process.cwd(),root,'Run from this repository.');
 assert.ok(args.every(arg=>arg==='--apply'||arg==='--rehearse'||/^--sha=[a-f0-9]{64}$/.test(arg)),'Unsupported argument.');
 const apply=args.includes('--apply');
 const plans=definitions.map(([version,name])=>{
  const path=`supabase/migrations/${version}_${name}.sql`,source=readFileSync(local(path),'utf8');
  return {version,name,path,body:transactionBody(source),sha256:digest(source)};
 });
 const sha256=digest(plans.map(({version,sha256})=>({version,sha256})));
 const supplied=args.find(arg=>arg.startsWith('--sha='))?.slice(6);
 if(supplied)assert.equal(supplied,sha256,'Reviewed migrations changed.');
 if(apply)assert.ok(supplied,'Applying requires the reviewed combined --sha.');
 const envBefore=digest(JSON.stringify(process.env)),envFile=readFileSync(local('.env.local'));
 const config=parseEnv(envFile.toString());validateTarget(config);
 const {default:postgres}=await import(pathToFileURL(local('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
 const sql=postgres(config.DATABASE_URL,{ssl:'require',max:1,connect_timeout:15,onnotice(){}});
 const directory=resolve(root,`artifacts/finance-contract-migration-${Date.now()}`);mkdirSync(directory,{recursive:true,mode:0o700});
 const save=(name,value)=>writeFileSync(resolve(directory,name),JSON.stringify(value,null,2)+'\n',{mode:0o600});
 const rollback=new Error('Expected finance contract migration rehearsal rollback');
 async function state(tx){
  const tables=await tx`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') and c.relname<>'finance_project_payments' order by c.relname`;
  assert.ok(tables.every(row=>/^[a-z_][a-z0-9_]*$/.test(row.relname)));
  return [...await tx.unsafe(tables.map(({relname})=>`select '${relname}' as name,count(*)::text as count,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) as digest from public."${relname}" t`).join(' union all ')+' order by name')];
 }
 async function execute(commit){
  let before,result;
  try{
   await sql.begin('isolation level repeatable read',async tx=>{
    await tx`set local lock_timeout='10s'`;await tx`set local statement_timeout='180s'`;
    await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
    before=await state(tx);
    for(const plan of plans){
     const [entry]=await tx`select name,statements from supabase_migrations.schema_migrations where version=${plan.version}`;
     if(entry){assert.equal(entry.name,plan.name);assert.deepEqual(entry.statements,[plan.body]);}
     else{
      await tx.unsafe(plan.body);
      await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${plan.version},${plan.name},array[${plan.body}]::text[])`;
     }
    }
    assert.equal(digest(await state(tx)),digest(before),'Existing business or employee records changed.');
    const [readiness]=await tx`select public.accountant_branch_access_ready() as accountant,public.finance_payment_exceptions_ready() as exceptions,public.finance_exception_approvals_ready() as approvals`;
    assert.ok(readiness.accountant&&readiness.exceptions&&readiness.approvals,'Finance readiness checks must remain available.');
    const fixtures=['tests/database/finance-project-payments.sql','tests/database/contract-scope-additions.sql','tests/database/finance-payment-readiness.sql'];
    for(const path of fixtures){
     const fixtureRollback=new Error('Expected fixture rollback');
     try{await tx.savepoint(async fixture=>{await fixture.unsafe(transactionBody(readFileSync(local(path),'utf8'),'rollback'));throw fixtureRollback;});}
     catch(error){if(error!==fixtureRollback)throw error;}
    }
    assert.equal(digest(await state(tx)),digest(before),'Database fixtures did not roll back.');
    const [backfill]=await tx`select (select count(*)::int from public.finance_first_payments) as receipts,(select count(*)::int from public.finance_project_payments where first_payment is true) as ledger_receipts`;
    assert.equal(backfill.receipts,backfill.ledger_receipts,'The first-payment ledger backfill is incomplete.');
    result={existingRecordsUnchanged:true,financeReadinessVerified:true,databaseFixturesPassed:fixtures,firstReceiptsBackfilled:backfill.receipts};
    if(!commit)throw rollback;
   });
  }catch(error){if(error!==rollback)throw error;}
  if(!commit)assert.equal(digest(await sql.begin('read only',tx=>state(tx))),digest(before),'Rehearsal changed existing records.');
  return {...result,committed:commit,rollbackVerified:!commit};
 }
 try{
  const rehearsal=await execute(false);
  save('rehearsal.json',rehearsal);
  const applied=apply?await execute(true):null;
  assert.equal(digest(readFileSync(local('.env.local'))),digest(envFile));assert.equal(digest(JSON.stringify(process.env)),envBefore);
  const report={passed:true,sha256,plans:plans.map(({version,name,path,sha256})=>({version,name,path,sha256})),rehearsal,applied,environmentUnchanged:true,directory:directory.slice(root.length+1)};
  save('report.json',report);return report;
 }finally{await sql.end({timeout:5});}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 run().then(report=>console.log(JSON.stringify(report))).catch(error=>{console.error(JSON.stringify({passed:false,name:error.name,code:error.code??null,message:error.message}));process.exitCode=1;});
}
