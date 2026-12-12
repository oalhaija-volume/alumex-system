import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import * as pdfLib from 'pdf-lib';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';
import { projectPdfMigrationPlan, verifyProjectPdfTargets, runProjectPdfAttachmentsMigration } from '../scripts/apply-project-pdf-attachments-migration.mjs';

const loadValidation = typeScriptModules({ 'pdf-lib': pdfLib });
const { MAX_PROJECT_PDF_BYTES } = loadValidation('lib/project-files/types');
const { safeProjectPdfName, validateProjectPdfReservation, validateProjectPdfBytes } = loadValidation('lib/project-files/validation');

async function pdfBytes({ empty = false, encrypted = false } = {}) {
  const document = await pdfLib.PDFDocument.create();
  if (!empty) document.addPage([200, 200]);
  if (encrypted) {
    document.context.trailerInfo.Encrypt = document.context.register(document.context.obj({
      Filter: pdfLib.PDFName.of('Standard'), V: 1, R: 2,
    }));
  }
  return document.save({ addDefaultPage: false, useObjectStreams: false });
}

test('project PDF reservations accept the documented 25 MiB ceiling without trusting ownership metadata', () => {
  assert.equal(MAX_PROJECT_PDF_BYTES, 25 * 1024 * 1024);
  assert.deepEqual(validateProjectPdfReservation({ name: 'roof-plan.pdf', bytes: MAX_PROJECT_PDF_BYTES,
    projectId: 'forged', uploadedBy: 'forged', storageBucket: 'public', mime: 'application/pdf' }), {
    name: 'roof-plan.pdf', bytes: MAX_PROJECT_PDF_BYTES,
  });
});

test('non-PDF MIME metadata is rejected while an unspecified browser MIME remains acceptable', () => {
  assert.throws(() => validateProjectPdfReservation({ name: 'drawing.pdf', bytes: 100, mime: 'text/html' }));
  assert.deepEqual(validateProjectPdfReservation({ name: 'drawing.pdf', bytes: 100, mime: '' }), { name: 'drawing.pdf', bytes: 100 });
});

test('project PDF names remain readable but cannot carry directory traversal or invisible controls', () => {
  const name = safeProjectPdfName('../../مخطط\\roof\u202e\n.pdf');
  assert.doesNotMatch(name, /[/\\\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/);
  assert.match(name, /\.pdf$/i);
  assert.ok(name.length > 4);
});

for (const name of [null, undefined, false, {}, '', '   ', 'drawing.dwg', 'drawing.pdf.exe']) {
  test(`invalid project PDF names cannot reserve an object: ${JSON.stringify(name)}`, () => {
    assert.throws(() => validateProjectPdfReservation({ name, bytes: 100 }));
  });
}

for (const bytes of [undefined, null, '100', 0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 25 * 1024 * 1024 + 1]) {
  test(`project PDF metadata rejects invalid or oversized byte counts: ${String(bytes)}`, () => {
    assert.throws(() => validateProjectPdfReservation({ name: 'drawing.pdf', bytes }));
  });
}

test('a genuine readable PDF with a page passes server-side byte validation', async () => {
  await assert.doesNotReject(validateProjectPdfBytes(await pdfBytes()));
});

test('renaming HTML, image data, or a malformed PDF cannot pass PDF byte validation', async () => {
  for (const bytes of [
    new TextEncoder().encode('<html><script>alert(1)</script></html>'),
    new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x10, 0, 0, 0]),
    new TextEncoder().encode('%PDF-1.7\n<html>This is not a PDF object graph</html>\n%%EOF'),
  ]) await assert.rejects(validateProjectPdfBytes(bytes));
});

test('empty, encrypted, and oversized PDF contents are rejected before becoming project files', async () => {
  await assert.rejects(validateProjectPdfBytes(new Uint8Array()));
  await assert.rejects(validateProjectPdfBytes(await pdfBytes({ empty: true })));
  await assert.rejects(validateProjectPdfBytes(await pdfBytes({ encrypted: true })));
  await assert.rejects(validateProjectPdfBytes(new Uint8Array(MAX_PROJECT_PDF_BYTES + 1)));
});

const actorId = '11111111-1111-4111-8111-111111111111';
const projectId = '22222222-2222-4222-8222-222222222222';
const fileId = '33333333-3333-4333-8333-333333333333';
const anotherId = '44444444-4444-4444-8444-444444444444';
const storageOrigin = 'https://project-pdf-fixture.supabase.co';
const bucket = 'project-attachments';
const validPdf = await pdfBytes();
const publicMetadata = row => ({
  id: row.id, name: row.file_name, bytes: row.file_size_bytes, mime: 'application/pdf',
  createdAt: row.created_at, uploadedBy: row.uploaded_by, uploadedByName: row.uploaded_by_name ?? null,
});
const context = (project = projectId, file = fileId) => ({ params: Promise.resolve({ projectId: project, fileId: file }) });
const request = (body = {}, headers = {}, suffix = '') => new Request(`http://localhost:3003/api/projects/${projectId}/files${suffix}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:3003', ...headers },
  body: JSON.stringify(body),
});

function harness({ role = 'Indoor Sales', authStatus = null, record = {}, accessError = null,
  rpc: rpcOverride, storage: storageOverrides = {}, documents } = {}) {
  const calls = [], storageCalls = [], authCalls = [], mutations = [];
  const identity = { role, authStatus };
  const stored = {
    id: fileId, project_id: projectId, owner_type: 'project', file_name: 'roof-plan.pdf', file_type: 'application/pdf',
    file_size_bytes: validPdf.length, storage_bucket: bucket, storage_path: `${projectId}/project-pdfs/${fileId}.pdf`,
    uploaded_by: actorId, uploaded_by_name: 'Indoor employee', created_at: '2026-12-12T08:00:00Z',
    upload_status: 'uploading', archived_at: null, ...record,
  };
  const rows = documents ?? [stored];
  const uploadUrl = `${storageOrigin}/storage/v1/object/upload/sign/${bucket}/${stored.storage_path}?token=fixture`;
  const downloadUrl = `${storageOrigin}/storage/v1/object/sign/${bucket}/${stored.storage_path}?token=fixture`;
  const storage = {
    async createSignedUploadUrl(path, options) {
      storageCalls.push({ method: 'createSignedUploadUrl', path, options });
      return storageOverrides.createSignedUploadUrl ? storageOverrides.createSignedUploadUrl(path, options)
        : { data: { signedUrl: uploadUrl }, error: null };
    },
    async createSignedUrl(path, seconds, options) {
      storageCalls.push({ method: 'createSignedUrl', path, seconds, options });
      return storageOverrides.createSignedUrl ? storageOverrides.createSignedUrl(path, seconds, options)
        : { data: { signedUrl: downloadUrl }, error: null };
    },
    async remove() { throw new Error('PDF upload failures must not delete existing files or objects'); },
    async update() { throw new Error('A project upload must not overwrite a stored file'); },
  };
  const admin = {
    from() { throw new Error('The project file API must use permission-checked RPCs'); },
    storage: { from(name) { assert.equal(name, bucket); return storage; } },
    async rpc(name, args) {
      calls.push({ name, args });
      if (accessError) return { error: accessError, data: null };
      const overridden = rpcOverride?.(name, args, stored);
      if (overridden !== undefined) return overridden;
      if (name === 'list_project_pdfs') return { data: {
        files: rows.filter(row => row.project_id === args.p_project && row.upload_status === 'ready' && !row.archived_at).map(publicMetadata),
        canUpload: ['Admin', 'Indoor Sales', 'Sales Manager', 'Project Engineer'].includes(identity.role),
      }, error: null };
      if (name === 'reserve_project_pdf' || name === 'get_project_pdf') return { data: structuredClone(stored), error: null };
      if (name === 'finalize_project_pdf') {
        mutations.push(name); stored.upload_status = 'ready';
        return { data: structuredClone(stored), error: null };
      }
      if (name === 'fail_project_pdf') {
        mutations.push(name); stored.upload_status = 'failed';
        return { data: null, error: null };
      }
      throw new Error(`Unexpected project file RPC: ${name}`);
    },
  };
  const load = typeScriptModules({
    'server-only': {}, 'pdf-lib': pdfLib, 'node:crypto': { randomUUID: () => fileId },
    'next/server': { NextResponse: { json: (body, init) => new Response(JSON.stringify(body), init) } },
    '@/lib/auth/adminServer': { requireRole: async allowed => {
      authCalls.push(identity.role);
      if (identity.authStatus) return { ok: false, status: identity.authStatus, error: identity.authStatus === 401 ? 'Authentication is required.' : 'Inactive employee.' };
      if (!allowed.includes(identity.role)) return { ok: false, status: 403, error: 'You do not have permission.' };
      return { ok: true, role: identity.role, user: { id: actorId }, profile: { is_active: true, status: 'Active', branch: 'Karkh' } };
    } },
    '@/lib/supabase/admin': { createAdminClient: id => { assert.equal(id, actorId); return admin; } },
    '@/lib/supabase/server': { createClient: async () => { throw new Error('Project file requests use verified role sessions'); } },
    '@/lib/supabase/config': { hasSupabaseServiceRoleKey: () => true, getSupabaseConfig: () => ({ supabaseUrl: storageOrigin, supabaseKey: 'fixture' }) },
  });
  const listRoute = () => load('app/api/projects/[projectId]/files/route');
  const downloadRoute = () => load('app/api/projects/[projectId]/files/[fileId]/route');
  const completeRoute = () => load('app/api/projects/[projectId]/files/[fileId]/complete/route');
  return {
    calls, storageCalls, authCalls, mutations, stored, identity,
    list: (project = projectId) => listRoute().GET(new Request(`http://localhost:3003/api/projects/${project}/files`), context(project)),
    reserve: (body = { name: 'roof-plan.pdf', bytes: validPdf.length }, headers = {}, project = projectId) => listRoute().POST(request(body, headers), context(project)),
    complete: (body = {}, headers = {}, project = projectId, file = fileId) => completeRoute().POST(request(body, headers, `/${file}/complete`), context(project, file)),
    download: (project = projectId, file = fileId) => downloadRoute().GET(new Request(`http://localhost:3003/api/projects/${project}/files/${file}`), context(project, file)),
  };
}

async function withStoredBytes(bytes, action, responseOptions) {
  const original = globalThis.fetch;
  let fetches = 0;
  try {
    globalThis.fetch = async (url, options) => {
      fetches++;
      assert.equal(new URL(url).origin, storageOrigin);
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers['Accept-Encoding'], 'identity');
      return new Response(bytes, responseOptions);
    };
    return await action(() => fetches);
  } finally { globalThis.fetch = original; }
}

test('the authorized list exposes ready project PDF metadata without private storage paths or pending uploads', async () => {
  const x = harness({ record: { upload_status: 'ready' } });
  const response = await x.list();
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body, { files: [publicMetadata(x.stored)], canUpload: true, maxBytes: MAX_PROJECT_PDF_BYTES });
  assert.doesNotMatch(JSON.stringify(body), /storage_path|storage_bucket|token=|project-pdfs/);
  assert.deepEqual(x.calls[0], { name: 'list_project_pdfs', args: { p_project: projectId, p_actor: actorId } });
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(x.storageCalls, []);
  const pending = harness();
  assert.deepEqual((await (await pending.list()).json()).files, []);
});

for (const role of ['Indoor Sales', 'Project Engineer', 'Sales Manager', 'Admin']) {
  test(`${role} reserves a separate private PDF using authenticated identity and immutable object naming`, async () => {
    const x = harness({ role });
    const response = await x.reserve({ name: '../../roof-plan.pdf', bytes: validPdf.length, uploadedBy: anotherId,
      projectId: anotherId, storageBucket: 'public', fileId: anotherId, mime: 'application/pdf' });
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.deepEqual(body.file, publicMetadata(x.stored));
    assert.equal(new URL(body.uploadUrl).origin, storageOrigin);
    assert.deepEqual(x.calls[0], { name: 'reserve_project_pdf', args: {
      p_project: projectId, p_actor: actorId, p_document: fileId, p_name: 'roof-plan.pdf', p_bytes: validPdf.length,
    } });
    assert.deepEqual(x.storageCalls, [{ method: 'createSignedUploadUrl', path: x.stored.storage_path, options: { upsert: false } }]);
  });
}

test('an oversized reservation is rejected before any private storage capability or database reservation', async () => {
  const x = harness();
  assert.equal((await x.reserve({ name: 'large.pdf', bytes: MAX_PROJECT_PDF_BYTES + 1 })).status, 413);
  assert.deepEqual(x.calls, []);
  assert.deepEqual(x.storageCalls, []);
});

test('completion verifies real private PDF bytes before atomically finalizing its project association', async () => {
  const x = harness({ role: 'Project Engineer' });
  await withStoredBytes(validPdf, async fetches => {
    const response = await x.complete({ projectId: anotherId, uploadedBy: anotherId });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).file, publicMetadata(x.stored));
    assert.equal(fetches(), 1);
  });
  assert.deepEqual(x.calls.map(call => call.name), ['get_project_pdf', 'finalize_project_pdf']);
  assert.deepEqual(x.calls[0].args, { p_project: projectId, p_document: fileId, p_actor: actorId, p_write: true });
  assert.deepEqual(x.calls[1].args, { p_project: projectId, p_document: fileId, p_actor: actorId, p_bytes: validPdf.length });
  assert.equal(x.stored.upload_status, 'ready');
  assert.deepEqual(x.mutations, ['finalize_project_pdf']);
});

test('renamed non-PDF uploads fail verification and are retained without deleting or overwriting files', async () => {
  const html = new TextEncoder().encode('<html>This is not a project PDF</html>');
  const x = harness({ record: { file_size_bytes: html.length } });
  await withStoredBytes(html, async () => { assert.equal((await x.complete()).status, 400); });
  assert.deepEqual(x.calls.map(call => call.name), ['get_project_pdf', 'fail_project_pdf']);
  assert.equal(x.stored.upload_status, 'failed');
  assert.deepEqual(x.mutations, ['fail_project_pdf']);
});

test('actual bytes must match the reserved size and stay below the server ceiling', async () => {
  const mismatch = harness();
  await withStoredBytes(validPdf.subarray(0, validPdf.length - 1), async () => {
    assert.equal((await mismatch.complete()).status, 400);
  });
  assert.deepEqual(mismatch.mutations, ['fail_project_pdf']);
  const oversized = harness();
  await withStoredBytes(new Uint8Array(), async () => {
    assert.equal((await oversized.complete()).status, 413);
  }, { headers: { 'Content-Length': String(MAX_PROJECT_PDF_BYTES + 1) } });
  assert.deepEqual(oversized.mutations, ['fail_project_pdf']);
});

test('a completed upload retry returns the same metadata without fetching bytes or writing a new record', async () => {
  const x = harness({ record: { upload_status: 'ready' } });
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await x.complete();
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).file, publicMetadata(x.stored));
  }
  assert.deepEqual(x.calls.map(call => call.name), ['get_project_pdf', 'get_project_pdf']);
  assert.deepEqual(x.storageCalls, []);
  assert.deepEqual(x.mutations, []);
  assert.equal(x.authCalls.length, 2, 'Retries still require fresh authorization');
});

for (const status of ['uploading', 'failed']) {
  test(`a ${status} PDF cannot issue a download capability`, async () => {
    const x = harness({ record: { upload_status: status } });
    assert.equal((await x.download()).status, 404);
    assert.deepEqual(x.storageCalls, []);
  });
}

test('ready PDF downloads recheck access and issue only a short-lived private redirect', async () => {
  const x = harness({ role: 'Project Engineer', record: { upload_status: 'ready' } });
  const response = await x.download();
  assert.equal(response.status, 307);
  assert.equal(new URL(response.headers.get('Location')).origin, storageOrigin);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer');
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(await response.text(), '');
  assert.deepEqual(x.calls[0].args, { p_project: projectId, p_document: fileId, p_actor: actorId, p_write: false });
  assert.deepEqual(x.storageCalls, [{ method: 'createSignedUrl', path: x.stored.storage_path, seconds: 60, options: { download: 'roof-plan.pdf' } }]);
});

for (const [name, record] of [
  ['different project', { project_id: anotherId }], ['different file', { id: anotherId }],
  ['different bucket', { storage_bucket: 'public' }], ['altered storage path', { storage_path: '../other/file.pdf' }],
  ['archived attachment', { archived_at: '2026-12-12T09:00:00Z' }],
  ['oversized stored metadata', { file_size_bytes: MAX_PROJECT_PDF_BYTES + 1 }],
]) {
  test(`mismatched ${name} cannot obtain private bytes or a download capability`, async () => {
    const x = harness({ record });
    assert.equal((await x.complete()).status, 404);
    assert.equal((await x.download()).status, 404);
    assert.deepEqual(x.storageCalls, []);
    assert.deepEqual(x.mutations, []);
  });
}

for (const [description, error, status] of [
  ['cross-branch project', { code: '42501' }, 403],
  ['unassigned engineer', { code: '42501' }, 403],
  ['archived or inaccessible project', { code: 'P0002' }, 404],
  ['changed upload reservation', { code: '40001' }, 409],
]) {
  test(`${description} denials from the project guard cannot reach storage`, async () => {
    const x = harness({ role: description === 'unassigned engineer' ? 'Project Engineer' : 'Indoor Sales', accessError: error });
    assert.equal((await x.list()).status, status);
    assert.equal((await x.reserve()).status, status);
    assert.equal((await x.complete()).status, status);
    assert.equal((await x.download()).status, status);
    assert.deepEqual(x.storageCalls, []);
  });
}

for (const authStatus of [401, 403]) {
  test(`${authStatus === 401 ? 'anonymous' : 'inactive'} employees cannot list, reserve, complete, or download project files`, async () => {
    const x = harness({ authStatus });
    assert.equal((await x.list()).status, authStatus);
    assert.equal((await x.reserve()).status, authStatus);
    assert.equal((await x.complete()).status, authStatus);
    assert.equal((await x.download()).status, authStatus);
    assert.deepEqual(x.calls, []);
    assert.deepEqual(x.storageCalls, []);
  });
}

test('read-only project roles can list files but cannot reserve or finalize uploads', async () => {
  const x = harness({ role: 'Sales Director' });
  const response = await x.list();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).canUpload, false);
  assert.equal((await x.reserve()).status, 403);
  assert.equal((await x.complete()).status, 403);
  assert.deepEqual(x.calls.map(call => call.name), ['list_project_pdfs']);
  assert.deepEqual(x.storageCalls, []);
});

test('foreign-origin and cross-site upload mutations fail without a storage capability', async () => {
  for (const headers of [{ Origin: 'https://unrelated.invalid' }, { 'Sec-Fetch-Site': 'cross-site' }]) {
    const x = harness();
    assert.equal((await x.reserve(undefined, headers)).status, 403);
    assert.equal((await x.complete({}, headers)).status, 403);
    assert.deepEqual(x.calls, []);
    assert.deepEqual(x.storageCalls, []);
  }
});

test('invalid identifiers and oversized JSON metadata are rejected before reservation or file access', async () => {
  const invalidId = harness();
  assert.equal((await invalidId.list('invalid')).status, 404);
  assert.equal((await invalidId.reserve(undefined, {}, 'invalid')).status, 404);
  assert.equal((await invalidId.complete({}, {}, projectId, 'invalid')).status, 404);
  assert.equal((await invalidId.download(projectId, 'invalid')).status, 404);
  assert.deepEqual(invalidId.calls, []);
  const largeBody = harness();
  assert.equal((await largeBody.reserve({ name: 'drawing.pdf', bytes: 100, padding: 'x'.repeat(3000) })).status, 413);
  assert.deepEqual(largeBody.calls, []);
});

test('permission changes after reservation require fresh authorization before completing the upload', async () => {
  const x = harness();
  assert.equal((await x.reserve()).status, 201);
  x.identity.role = 'Sales Director';
  assert.equal((await x.complete()).status, 403);
  assert.equal(x.authCalls.length, 2);
  assert.deepEqual(x.calls.map(call => call.name), ['reserve_project_pdf']);
});

test('assignment revocation during byte verification is rechecked by finalization without publishing the upload', async () => {
  const x = harness({ role: 'Project Engineer', rpc: name => name === 'finalize_project_pdf'
    ? { data: null, error: { code: '42501' } } : undefined });
  await withStoredBytes(validPdf, async fetches => {
    assert.equal((await x.complete()).status, 403);
    assert.equal(fetches(), 1);
  });
  assert.deepEqual(x.calls.map(call => call.name), ['get_project_pdf', 'finalize_project_pdf']);
  assert.equal(x.stored.upload_status, 'uploading');
  assert.deepEqual(x.mutations, []);
});

test('failed upload capability creation marks only its reservation failed and never deletes an object', async () => {
  const x = harness({ storage: { createSignedUploadUrl: () => ({ data: null, error: { message: 'storage unavailable' } }) } });
  assert.equal((await x.reserve()).status, 503);
  assert.deepEqual(x.calls.map(call => call.name), ['reserve_project_pdf', 'fail_project_pdf']);
  assert.equal(x.stored.upload_status, 'failed');
  assert.deepEqual(x.mutations, ['fail_project_pdf']);
});

test('untrusted storage redirects and transient private download failures never publish a PDF', async () => {
  const foreign = harness({ storage: { createSignedUrl: () => ({ data: { signedUrl: 'https://unrelated.invalid/file?token=forged' }, error: null }) } });
  assert.equal((await foreign.complete()).status, 503);
  assert.deepEqual(foreign.mutations, []);
  const transient = harness();
  await withStoredBytes(null, async () => { assert.equal((await transient.complete()).status, 503); }, { status: 404 });
  assert.equal(transient.stored.upload_status, 'uploading', 'Transient storage failures remain retryable');
  assert.deepEqual(transient.mutations, []);
});

test('database details are not returned when a project-file RPC fails unexpectedly', async () => {
  const x = harness({ accessError: { code: 'XX000', message: 'private storage paths and internal SQL details' } });
  const response = await x.list();
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /private storage paths|internal SQL/);
});

function installedTargets(plan) {
  const restriction = (bucketColumn, pathColumn) => `(NOT ((${bucketColumn} = 'project-attachments'::text) AND (split_part(${pathColumn}, '/'::text, 2) = 'project-pdfs'::text)))`;
  return {
    functions: plan.definitions.map(definition => ({ ...definition, prosecdef: true, proconfig: ['search_path=public'],
      anon: false, authenticated: false, service: true })),
    column: [{ type: 'text', required: true, default_value: "'ready'::text" }],
    constraints: [{ conname: 'documents_upload_status_check',
      definition: "CHECK ((upload_status = ANY (ARRAY['uploading'::text, 'ready'::text, 'failed'::text])))", convalidated: true }],
    policies: [
      { schemaname: 'public', tablename: 'documents', policyname: 'project_pdf_service_only', permissive: 'RESTRICTIVE',
        roles: ['anon', 'authenticated'], cmd: 'ALL', qual: restriction('storage_bucket', 'storage_path'), with_check: restriction('storage_bucket', 'storage_path') },
      { schemaname: 'storage', tablename: 'objects', policyname: 'project_pdf_service_only', permissive: 'RESTRICTIVE',
        roles: ['anon', 'authenticated'], cmd: 'ALL', qual: restriction('bucket_id', 'name'), with_check: restriction('bucket_id', 'name') },
    ],
  };
}

const environmentDigest = () => createHash('sha256').update(JSON.stringify(process.env)).digest('hex');

test('PDF migration planning pins only its six routines without changing environment or needing credentials', () => {
  const environment = environmentDigest();
  const plan = projectPdfMigrationPlan();
  assert.equal(plan.version, '20261212020000');
  assert.equal(plan.name, 'project_pdf_attachments');
  assert.match(plan.sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(plan, projectPdfMigrationPlan());
  assert.deepEqual(plan.definitions.map(definition => definition.proname), [
    'require_project_pdf_access', 'list_project_pdfs', 'reserve_project_pdf',
    'get_project_pdf', 'finalize_project_pdf', 'fail_project_pdf',
  ]);
  assert.equal(environmentDigest(), environment);
});

test('PDF migration apply requires its exact reviewed source hash before reading connection settings', async () => {
  const environment = environmentDigest();
  await assert.rejects(runProjectPdfAttachmentsMigration(['--apply']), /reviewed migration SHA-256/);
  await assert.rejects(runProjectPdfAttachmentsMigration(['--apply', `--sha=${'0'.repeat(64)}`]), /reviewed migration SHA changed/);
  assert.equal(environmentDigest(), environment);
});

test('PDF migration verification accepts the exact private schema and leaves the inspected state untouched', () => {
  const plan = projectPdfMigrationPlan(), state = installedTargets(plan), before = structuredClone(state);
  assert.equal(verifyProjectPdfTargets(state, plan), true);
  assert.deepEqual(state, before);
});

test('PDF migration verification rejects changed bodies or widened routine execution privileges', () => {
  const plan = projectPdfMigrationPlan();
  for (const patch of [
    { prosrc: 'unreviewed body' }, { body_md5: '0'.repeat(32) }, { prosecdef: false },
    { proconfig: ['search_path=public,untrusted'] }, { anon: true }, { authenticated: true }, { service: false },
  ]) {
    const state = installedTargets(plan);
    Object.assign(state.functions[0], patch);
    assert.throws(() => verifyProjectPdfTargets(state, plan));
  }
  const missing = installedTargets(plan); missing.functions.pop();
  assert.throws(() => verifyProjectPdfTargets(missing, plan));
});

test('PDF migration verification protects legacy ready defaults and the complete upload-state constraint', () => {
  const plan = projectPdfMigrationPlan();
  for (const patch of [{ type: 'jsonb' }, { required: false }, { default_value: "'uploading'::text" }]) {
    const state = installedTargets(plan); Object.assign(state.column[0], patch);
    assert.throws(() => verifyProjectPdfTargets(state, plan));
  }
  for (const patch of [{ convalidated: false }, { definition: "CHECK (upload_status = 'ready')" }]) {
    const state = installedTargets(plan); Object.assign(state.constraints[0], patch);
    assert.throws(() => verifyProjectPdfTargets(state, plan));
  }
});

test('PDF migration verification requires both restrictive metadata and private-object namespace policies', () => {
  const plan = projectPdfMigrationPlan();
  for (const index of [0, 1]) for (const patch of [
    { permissive: 'PERMISSIVE' }, { roles: ['anon'] }, { cmd: 'SELECT' }, { qual: 'true' }, { with_check: 'true' },
  ]) {
    const state = installedTargets(plan); Object.assign(state.policies[index], patch);
    assert.throws(() => verifyProjectPdfTargets(state, plan));
  }
  const missing = installedTargets(plan); missing.policies.pop();
  assert.throws(() => verifyProjectPdfTargets(missing, plan));
});
