import { NextResponse } from 'next/server';
import { requireAdminUser } from '@/lib/auth/adminServer';
import { createAdminClient } from '@/lib/supabase/admin';
import { hasSupabaseServiceRoleKey } from '@/lib/supabase/config';

const headers = { 'Cache-Control': 'private, no-store' };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const columns = 'id,actor_id,actor_role,actor_name,action,entity_type,entity_id,project_id,project_label,changed_fields,reason,created_at,project_archived_at';

export async function GET(request: Request) {
  const auth = await requireAdminUser();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  if (!hasSupabaseServiceRoleKey()) return NextResponse.json({ error: 'Activity log is unavailable.' }, { status: 503, headers });
  const params = new URL(request.url).searchParams;
  const rawOffset = params.get('offset') ?? '0';
  const rawLimit = params.get('limit') ?? '50';
  const offset = Number(rawOffset), limit = Number(rawLimit);
  const action = params.get('action') ?? '';
  const archived = params.get('archived');
  const search = params.get('q') ?? '';
  if (!/^\d+$/.test(rawOffset) || !/^\d+$/.test(rawLimit) || !Number.isSafeInteger(offset) || offset > 1_000_000 || limit < 1 || limit > 100 ||
      (action && !/^[a-zA-Z0-9_:-]{1,100}$/.test(action)) || (archived !== null && archived !== 'true' && archived !== 'false') || search.length > 200) {
    return NextResponse.json({ error: 'Invalid activity log filters.' }, { status: 400, headers });
  }
  // Keep PostgREST filter syntax out of user-entered search text. Arabic and
  // other Unicode letters remain searchable alongside employee/project names.
  const query = search.normalize('NFKC').replace(/[^\p{L}\p{N} _-]/gu, ' ').trim();
  let events = createAdminClient(auth.user.id).from('admin_activity_log').select(columns)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + limit);
  if (action) events = events.eq('action', action);
  if (archived === 'true') events = events.not('project_archived_at', 'is', null);
  if (query) events = events.or(`actor_name.ilike.%${query}%,project_label.ilike.%${query}%,action.ilike.%${query}%,entity_type.ilike.%${query}%`);
  const result = await events;
  if (result.error) {
    const missing = ['42P01', 'PGRST205', '42703'].includes(result.error.code);
    return NextResponse.json({ error: missing ? 'The activity log database update is required.' : 'Unable to load the activity log.' }, { status: missing ? 503 : 500, headers });
  }
  return NextResponse.json({ events: (result.data ?? []).slice(0, limit), hasMore: (result.data?.length ?? 0) > limit }, { headers });
}

export async function POST(request: Request) {
  const auth = await requireAdminUser();
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || !('projectId' in body) || typeof body.projectId !== 'string' || !uuid.test(body.projectId) || !('confirmed' in body) || body.confirmed !== true) {
    return NextResponse.json({ error: 'Confirm the project you want to restore.' }, { status: 400, headers });
  }
  if (!hasSupabaseServiceRoleKey()) return NextResponse.json({ error: 'Project restoration is unavailable.' }, { status: 503, headers });
  const result = await createAdminClient(auth.user.id).rpc('restore_project', { p_project: body.projectId, p_actor: auth.user.id });
  if (result.error) return NextResponse.json({ error: result.error.code === 'PGRST202' ? 'The activity log database update is required.' : 'Unable to restore this project. Refresh and try again.' }, { status: result.error.code === 'PGRST202' ? 503 : 409, headers });
  return NextResponse.json({ ok: true }, { headers });
}
