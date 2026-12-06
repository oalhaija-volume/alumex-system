import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { errorMetadata, fingerprint, validateTarget } from './revise-contract-opening-schedules.mjs';
import { migrationArguments, transactionBody } from './apply-project-archive-migration.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const primaryVersion='20261206050000', primaryName='signed_skylight_removal_revisions';
const rollback=new Error('Expected schema rehearsal rollback'),fixtureRollback=new Error('Expected synthetic fixture rollback');
class MigrationError extends Error {}
const ensure=(value,message)=>{if(!value)throw new MigrationError(message);};
const plain=value=>JSON.parse(JSON.stringify(value));
const same=(actual,expected,message)=>ensure(fingerprint(actual)===fingerprint(expected),message);
const local=path=>{const actual=realpathSync(resolve(root,path));ensure(actual.startsWith(root+sep),'Repository boundary mismatch.');return actual;};

export function signedSkylightMigrationPlan(nameCorrectionFix=false){const version=nameCorrectionFix?'20261206050100':primaryVersion,name=nameCorrectionFix?'skylight_revision_name_correction_idempotence':primaryName,path=`supabase/migrations/${version}_${name}.sql`;const source=readFileSync(local(path),'utf8');return {version,name,path,sha256:createHash('sha256').update(source).digest('hex'),body:transactionBody(source)};}

// Only these existing/new functions and this revision table's constraints/index
// definitions may change. Every saved business row is separately fingerprinted.
const mutableFunctions=['contract_document_content_valid','create_contract_document_revision','rename_project_client','create_skylight_removal_revision','discard_skylight_removal_revision','skylight_removal_contract_valid','skylight_revision_payment_stages'];
async function protectedState(tx,version,allowedFunctions){
 const functions=await tx`select p.oid::text,md5(to_jsonb(p)::text) as digest from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and not(p.proname=any(${allowedFunctions}::text[])) order by p.oid`;
 const schema=await tx`select 'relation' as kind,c.oid::text,md5(to_jsonb(c)::text) as digest from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.oid<>'public.contract_document_revisions'::regclass and not exists(select 1 from pg_index i where i.indexrelid=c.oid and i.indrelid='public.contract_document_revisions'::regclass)
  union all select 'constraint',c.oid::text,md5(to_jsonb(c)::text) from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname='public' and c.conrelid<>'public.contract_document_revisions'::regclass
  union all select 'policy',p.oid::text,md5(to_jsonb(p)::text) from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' order by kind,oid`;
 const tables=await tx`select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') order by c.relname`;
 ensure(tables.length>0&&tables.every(({relname})=>/^[a-z_][a-z0-9_]*$/.test(relname)),'Unexpected public table identifiers.');
 const records=await tx.unsafe(tables.map(({relname})=>`select '${relname}' as name,count(*)::text as count,md5(coalesce(string_agg(md5(to_jsonb(t)::text),',' order by md5(to_jsonb(t)::text)),'')) as digest from public."${relname}" t`).join(' union all ')+' order by name');
 const ledger=await tx`select version,name,md5(coalesce(statements::text,'')) as digest from supabase_migrations.schema_migrations where version<>${version} order by version`;
 return {functions:fingerprint(functions),schema:fingerprint(schema),business:fingerprint(records),ledger:fingerprint(ledger)};
}
async function targetState(tx){
 const functions=await tx`select p.proname,pg_get_function_identity_arguments(p.oid) as arguments,pg_get_functiondef(p.oid) as definition,p.prosecdef,p.proconfig,p.proacl::text as grants from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=any(${mutableFunctions}::text[]) order by p.proname,arguments`;
 const constraints=await tx`select conname,pg_get_constraintdef(oid) as definition from pg_constraint where conrelid='public.contract_document_revisions'::regclass order by conname`;
 const indexes=await tx`select indexname,indexdef from pg_indexes where schemaname='public' and tablename='contract_document_revisions' order by indexname`;
 return plain({functions,constraints,indexes});
}
async function verifyCreator(tx){
 const [row]=await tx`select p.prosecdef,p.proconfig,has_function_privilege('anon',p.oid,'execute') as anon,has_function_privilege('authenticated',p.oid,'execute') as authenticated,has_function_privilege('service_role',p.oid,'execute') as service from pg_proc p where p.oid=to_regprocedure('public.create_skylight_removal_revision(uuid,integer,uuid,uuid[],jsonb,uuid)')`;
 ensure(row?.prosecdef&&row.service&&!row.anon&&!row.authenticated,'The Skylight revision creator must be service-role-only and security-definer.');
 ensure(row.proconfig?.some(value=>value.startsWith('search_path=')),'The creator must pin its search path.');
 return plain(row);
}

export async function runSignedSkylightMigration(args=process.argv.slice(2)){
 const nameCorrectionFix=args.includes('--name-correction-fix');ensure(args.filter(value=>value==='--name-correction-fix').length<=1,'Duplicate name correction flag.');
 const options=migrationArguments(args.filter(value=>value!=='--name-correction-fix')),plan=signedSkylightMigrationPlan(nameCorrectionFix),{version,name}=plan;
 const allowedFunctions=nameCorrectionFix?['rename_project_client']:mutableFunctions;
 ensure(process.cwd()===root,'Run the migration from the repository root.');
 ensure(!options.sha||options.sha===plan.sha256,'The reviewed migration hash changed.');
 const environment=JSON.stringify(process.env),environmentFile=readFileSync(local('.env.local'));
 const config=parseEnv(environmentFile.toString('utf8'));validateTarget(config);
 const {default:postgres}=await import(pathToFileURL(local('artifacts/sql-tools/node_modules/postgres/src/index.js')).href);
 const sql=postgres(config.DATABASE_URL,{ssl:'require',max:1,connect_timeout:15,onnotice(){}});
 const directory=resolve(root,`artifacts/signed-skylight-revision-migration-${Date.now()}`);mkdirSync(directory,{mode:0o700});
 const write=(name,value)=>writeFileSync(resolve(directory,name),JSON.stringify(value,null,2),{flag:'wx',mode:0o600});
 let committed=false,ledgerBefore,permissions,afterTarget;
 try{
  try{await sql.begin('isolation level repeatable read',async tx=>{
   await tx`set local lock_timeout='10s'`;await tx`set local statement_timeout='120s'`;
   await tx`select pg_advisory_xact_lock(hashtextextended('alumex-migration-deployment',0))`;
   [ledgerBefore]=plain(await tx`select name,statements from supabase_migrations.schema_migrations where version=${version}`);
   ensure(!ledgerBefore||ledgerBefore.name===name&&ledgerBefore.statements?.length===1&&ledgerBefore.statements[0]===plan.body,'The migration ledger differs from this reviewed migration.');
   const before=await protectedState(tx,version,allowedFunctions),beforeTarget=await targetState(tx);write('before-fingerprints.json',before);write('before-target.json',beforeTarget);
   await tx.unsafe(plan.body);permissions=await verifyCreator(tx);afterTarget=await targetState(tx);
   same(await protectedState(tx,version,allowedFunctions),before,'Unrelated schema, function, policy, audit or business data changed.');
   if(nameCorrectionFix){same(afterTarget.constraints,beforeTarget.constraints,'The name correction fix changed revision constraints.');same(afterTarget.indexes,beforeTarget.indexes,'The name correction fix changed revision indexes.');}
   // Fixtures contain only synthetic rows and are always rolled back in an inner savepoint.
   const fixtures=['tests/database/signed-skylight-removal-revisions.sql',...(nameCorrectionFix?['tests/database/skylight-revision-name-correction-idempotence.sql']:[])];
   for(const path of fixtures){const fixture=transactionBody(readFileSync(local(path),'utf8'),'rollback');
    try{await tx.savepoint(async fixtureTx=>{await fixtureTx.unsafe(fixture);throw fixtureRollback;});}catch(error){if(error!==fixtureRollback)throw error;}}
   same(await protectedState(tx,version,allowedFunctions),before,'The synthetic fixture changed a saved business record.');
   await tx.unsafe(plan.body);
   same(await targetState(tx),afterTarget,'The schema migration is not idempotent.');
   same(await protectedState(tx,version,allowedFunctions),before,'The repeated migration changed unrelated state.');
   if(!ledgerBefore)await tx`insert into supabase_migrations.schema_migrations(version,name,statements) values(${version},${name},array[${plan.body}]::text[])`;
   if(!options.apply)throw rollback;
  });}catch(error){if(error!==rollback)throw error;}
  committed=options.apply;
  const [ledger]=plain(await sql`select name,statements from supabase_migrations.schema_migrations where version=${version}`);
  if(options.apply){same(ledger,{name,statements:[plan.body]},'Committed migration ledger differs.');same(await targetState(sql),afterTarget,'Committed revision schema differs.');}
  else same(ledger??null,ledgerBefore??null,'Rehearsal migration ledger did not roll back.');
  ensure(JSON.stringify(process.env)===environment&&environmentFile.equals(readFileSync(local('.env.local'))),'Environment configuration changed.');
  const report={passed:true,mode:ledgerBefore?'already-applied':options.apply?'apply':'rollback-rehearsal',committed,rolledBack:!options.apply,migrationVersion:version,migrationSha256:plan.sha256,syntheticSecurityAndLifecycleFixturePassed:true,existingBusinessRecordsUnchanged:true,unrelatedFunctionsAndSchemaUnchanged:true,idempotenceVerified:true,permissions,environmentUnchanged:true,directory:directory.slice(root.length+1)};
  write('after-target.json',afterTarget);write('report.json',report);console.log(JSON.stringify(report));return report;
 }catch(error){write('private-diagnostic.json',{code:error?.code,message:error?.message,where:error?.where,detail:error?.detail});const report={passed:false,committed,error:error instanceof MigrationError?error.message:'Guarded schema migration failed; credentials and business records are not printed.',...errorMetadata(error),directory:directory.slice(root.length+1)};write('failure.json',report);console.error(JSON.stringify(report));throw new MigrationError(report.error);}
 finally{await sql.end({timeout:5});}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))runSignedSkylightMigration().catch(()=>{process.exitCode=1;});
