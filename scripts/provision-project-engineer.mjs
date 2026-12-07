import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { validateTarget } from './revise-contract-opening-schedules.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
class ProvisionError extends Error {}
const ensure = (value, message) => { if (!value) throw new ProvisionError(message); };
const branchNames = ['Karkh', 'Rasafa', 'Najaf'];

export function engineerProvisionArguments(args) {
  const options = { apply: false, withoutPassword: false };
  for (const argument of args) {
    if (argument === '--apply') { ensure(!options.apply, 'Duplicate apply flag.'); options.apply = true; }
    else if (argument === '--without-password') { ensure(!options.withoutPassword, 'Duplicate password setup choice.'); options.withoutPassword = true; }
    else if (argument.startsWith('--manifest=')) { ensure(!options.manifest, 'Duplicate identity manifest.'); options.manifest = argument.slice(11); }
    else if (/^--sha=[a-f0-9]{64}$/.test(argument)) { ensure(!options.sha, 'Duplicate reviewed hash.'); options.sha = argument.slice(6); }
    else if (argument.startsWith('--actor=')) { ensure(!options.actor, 'Duplicate administrator.'); options.actor = argument.slice(8); }
    else throw new ProvisionError('Use --manifest=<repository JSON path> for preflight, or add --apply --sha=<reviewed hash> --actor=<Admin UUID>. Passwords are accepted only through JSON on stdin; --without-password leaves password setup to Employees.');
  }
  ensure(options.manifest, 'An explicit employee identity manifest is required.');
  ensure(!options.actor || uuid.test(options.actor), 'Choose a valid administrator identity.');
  ensure(!options.apply || options.sha && options.actor, 'Apply requires the exact reviewed identity hash and an active Admin.');
  return options;
}

export function validateEngineerIdentity(input) {
  ensure(input && typeof input === 'object' && !Array.isArray(input), 'Invalid employee identity manifest.');
  ensure(Object.keys(input).every(key => ['fullName', 'username', 'role', 'branch', 'requestScope'].includes(key)), 'The identity manifest contains unsupported fields. Never store a password in it.');
  const fullName = typeof input.fullName === 'string' ? input.fullName.trim() : '';
  const username = typeof input.username === 'string' ? input.username.trim().toLowerCase() : '';
  ensure(fullName.length > 0 && fullName.length <= 150, 'Provide the employee’s exact full name.');
  ensure(/^[a-z0-9][a-z0-9._-]{1,62}[a-z0-9]$/.test(username), 'Provide a valid 3–64 character username.');
  ensure(input.role === 'Project Engineer', 'This tool creates only Project Engineer accounts.');
  ensure(Object.hasOwn(input, 'branch') && (input.branch === null || branchNames.includes(input.branch)), 'Choose an explicit branch or null for an engineer receiving assignments across branches.');
  ensure(['all', 'branch'].includes(input.requestScope), 'Specify all-company or branch-only skylight requests explicitly.');
  ensure(input.requestScope !== 'branch' || input.branch !== null, 'A branch-only engineer needs the selected branch.');
  return { fullName, username, role: 'Project Engineer', branch: input.branch, requestScope: input.requestScope, email: `${username}@auth.alumex.local` };
}

function local(path) {
  const file = realpathSync(resolve(root, path));
  ensure(file.startsWith(root + sep), 'Provisioning files must remain inside this repository.');
  return file;
}

export function engineerIdentityPlan(path) {
  const raw = readFileSync(local(path));
  let received;
  try { received = JSON.parse(raw.toString('utf8')); } catch { throw new ProvisionError('The employee identity manifest must be valid JSON.'); }
  return { identity: validateEngineerIdentity(received), sha256: createHash('sha256').update(raw).digest('hex') };
}

export function existingEngineerMatches(profile, identity) {
  return profile?.role === 'Project Engineer' && profile.is_active === true && profile.status === 'Active'
    && profile.username === identity.username && profile.email === identity.email
    && profile.full_name === identity.fullName && profile.branch === identity.branch;
}

export function validateEngineerPassword(value) {
  ensure(typeof value === 'string' && value.length >= 8 && value.length <= 128, 'Provide an initial password of 8–128 characters through stdin.');
  return value;
}

export function engineerAuthAttributes(identity, options = {}, password) {
  return {
    email: identity.email, email_confirm: true,
    ...(options.withoutPassword ? {} : { password: validateEngineerPassword(password) }),
    user_metadata: { role: identity.role, full_name: identity.fullName, username: identity.username, branch: identity.branch, requires_password_change: false },
  };
}

function stdinPassword() {
  ensure(!process.stdin.isTTY, 'Provide the password through stdin JSON; do not put it in command arguments or files.');
  let received;
  try { received = JSON.parse(readFileSync(0, 'utf8')); } catch { throw new ProvisionError('Provide stdin JSON containing only the password field.'); }
  ensure(received && typeof received === 'object' && !Array.isArray(received) && Object.keys(received).length === 1 && Object.hasOwn(received, 'password'), 'Provide stdin JSON containing only the password field.');
  return validateEngineerPassword(received.password);
}

/** No account mutation occurs without --apply, an exact plan hash and an active Admin. */
export async function runEngineerProvision(options, dependencies = {}) {
  ensure(process.cwd() === root, 'Run this tool from the repository root.');
  const plan = engineerIdentityPlan(options.manifest), identity = plan.identity;
  ensure(!options.sha || options.sha === plan.sha256, 'The reviewed employee identity changed.');
  ensure(!options.apply || options.actor && uuid.test(options.actor) && options.sha === plan.sha256, 'Apply requires the exact reviewed identity hash and an active Admin.');
  const beforeEnvironment = JSON.stringify(process.env), beforeFile = readFileSync(local('.env.local'));
  const config = parseEnv(beforeFile.toString('utf8')); validateTarget(config);
  ensure(config.SUPABASE_SERVICE_ROLE_KEY, 'Repository Supabase server credentials are unavailable.');
  const factory = dependencies.clientFactory ?? createClient;
  const client = factory(config.NEXT_PUBLIC_SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, {
    ...(options.actor ? { global: { headers: { 'x-alumex-actor-id': options.actor } } } : {}),
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const fields = 'id,email,username,full_name,role,branch,status,is_active';
  try {
    if (options.apply) {
      const actor = await client.from('profiles').select('id,role,status,is_active').eq('id', options.actor).maybeSingle();
      ensure(!actor.error && actor.data?.role === 'Admin' && actor.data.is_active === true && actor.data.status === 'Active', 'Only an active Admin may provision this employee.');
    }
    const lookup = await client.from('profiles').select(fields).or(`username.eq.${identity.username},email.eq.${identity.email}`).limit(2);
    ensure(!lookup.error, 'Unable to check existing employee identities.');
    ensure(Array.isArray(lookup.data) && lookup.data.length <= 1, 'Username or login email belongs to conflicting employee records.');
    if (lookup.data.length) {
      ensure(existingEngineerMatches(lookup.data[0], identity), 'An existing employee uses this username or login email. No existing account was changed.');
      return { passed: true, mode: 'already-provisioned', mutated: false, userId: lookup.data[0].id, username: identity.username, role: identity.role, branch: identity.branch, identitySha256: plan.sha256, routingConfigured: false, passwordChanged: false };
    }
    if (!options.apply) return { passed: true, mode: 'preflight', mutated: false, usernameAvailable: true, username: identity.username, role: identity.role, branch: identity.branch, requestScope: identity.requestScope, identitySha256: plan.sha256, passwordWillBeOmitted: Boolean(options.withoutPassword), routingConfigured: false };

    const password = options.withoutPassword ? undefined : validateEngineerPassword(await (dependencies.readPassword ?? stdinPassword)());
    // createUser sends no invite. Omitting password leaves the app's password
    // sign-in unavailable until Admin sets one in Employees > Reset password.
    const created = await client.auth.admin.createUser(engineerAuthAttributes(identity, options, password));
    ensure(!created.error && uuid.test(created.data?.user?.id ?? ''), 'Unable to create the employee login. No password or server error is printed.');
    const userId = created.data.user.id;
    const profile = { id: userId, email: identity.email, username: identity.username, full_name: identity.fullName, role: identity.role, branch: identity.branch, status: 'Active', is_active: true };
    const saved = await client.from('profiles').upsert(profile, { onConflict: 'id' });
    if (saved.error) {
      // Retain the new identity for review, but prevent sign-in until the
      // profile failure is resolved. Never delete or modify an older account.
      const disabled = await client.auth.admin.updateUserById(userId, { ban_duration: '876000h' });
      throw new ProvisionError(disabled.error
        ? `New login ${userId} needs administrator review; profile creation could not finish.`
        : `New login ${userId} was disabled because profile creation could not finish. Administrator review is required.`);
    }
    const readback = await client.from('profiles').select(fields).eq('id', userId).maybeSingle();
    ensure(!readback.error && existingEngineerMatches(readback.data, identity), 'The employee profile could not be verified. Review this new account before delivering its credentials.');
    return { passed: true, mode: 'created', mutated: true, userId, username: identity.username, role: identity.role, branch: identity.branch, requestScope: identity.requestScope, identitySha256: plan.sha256, passwordPrintedOrStored: false, passwordSetupRequired: Boolean(options.withoutPassword), routingConfigured: false };
  } finally {
    ensure(JSON.stringify(process.env) === beforeEnvironment && beforeFile.equals(readFileSync(local('.env.local'))), 'Environment configuration changed.');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await runEngineerProvision(engineerProvisionArguments(process.argv.slice(2))))); }
  catch (error) { console.error(error instanceof ProvisionError ? error.message : 'Employee provisioning failed; no credentials or server diagnostics are printed.'); process.exitCode = 1; }
}
