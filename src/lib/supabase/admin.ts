import "server-only";

import { createClient } from "@supabase/supabase-js";
import { getSupabaseConfig, getSupabaseServiceRoleKey } from "@/lib/supabase/config";

// Only pass the actor obtained from server-side authentication. The database
// accepts this audit header exclusively on trusted service-role requests.
export function createAdminClient(actorId?: string) {
  const { supabaseUrl } = getSupabaseConfig();

  return createClient(supabaseUrl, getSupabaseServiceRoleKey(), {
    ...(actorId ? { global: { headers: { "x-alumex-actor-id": actorId } } } : {}),
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}
