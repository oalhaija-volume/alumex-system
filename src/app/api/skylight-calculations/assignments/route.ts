import { canManageSkylightAssignments, parseSkylightAssignment, skylightEngineerScopes, type SkylightEngineerAssignmentData } from '@/lib/skylight-workflow/assignment';
import { requireSkylightSession, skylightFailure, skylightJson } from '@/lib/skylight-workflow/server';
import { requestMatchesOrigin } from '@/lib/skylight-workflow/validation';

async function assignmentAccess() {
  const session = await requireSkylightSession();
  if ('response' in session) return session;
  if (!canManageSkylightAssignments(session.auth.role)) {
    return { response: skylightJson({ error: 'Only authorized managers can assign skylight engineers.' }, 403) };
  }
  return session;
}

export async function GET() {
  const access = await assignmentAccess();
  if ('response' in access) return access.response;
  const [people, routes] = await Promise.all([
    access.admin.from('profiles').select('id,full_name,username,branch').eq('role', 'Project Engineer')
      .eq('is_active', true).eq('status', 'Active').order('full_name'),
    access.admin.from('skylight_engineer_routing').select('scope_key,engineer_id,updated_at').order('scope_key'),
  ]);
  if (people.error || routes.error) return skylightFailure(people.error ?? routes.error!);
  const result: SkylightEngineerAssignmentData = {
    engineers: people.data.map(person => ({ id: person.id, fullName: person.full_name, username: person.username, branch: person.branch })),
    routes: routes.data.map(route => ({ scope: route.scope_key as SkylightEngineerAssignmentData['routes'][number]['scope'], engineerId: route.engineer_id, updatedAt: route.updated_at })),
    scopes: skylightEngineerScopes,
  };
  return skylightJson(result, 200, access.auth.user.id);
}

export async function POST(request: Request) {
  if (!requestMatchesOrigin(request)) return skylightJson({ error: 'Open engineer assignments from Alumex before saving.' }, 403);
  if (!request.headers.get('content-type')?.includes('application/json')) return skylightJson({ error: 'A JSON assignment is required.' }, 415);
  if (Number(request.headers.get('content-length')) > 8192) return skylightJson({ error: 'The assignment request is too large.' }, 413);
  const access = await assignmentAccess();
  if ('response' in access) return access.response;
  const reader = request.body?.getReader();
  if (!reader) return skylightJson({ error: 'Choose a Project Engineer and assignment scope.' }, 400);
  let length = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > 8192) {
        await reader.cancel();
        return skylightJson({ error: 'The assignment request is too large.' }, 413);
      }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const assignment = parseSkylightAssignment(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
    const result = await access.admin.rpc('configure_skylight_engineer_routing', {
      p_scope: assignment.scope, p_engineer: assignment.engineerId,
      p_expected_updated_at: assignment.expectedUpdatedAt, p_actor: access.auth.user.id,
    });
    return result.error ? skylightFailure(result.error) : skylightJson(result.data, 200, access.auth.user.id);
  } catch (cause) {
    return skylightJson({ error: cause instanceof Error && cause.message === 'Choose a Project Engineer and a skylight assignment scope.'
      ? cause.message : 'Unable to read the engineer assignment. Try again.' }, 400);
  } finally { reader.releaseLock(); }
}
