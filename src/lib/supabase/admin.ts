import { createClient } from "@supabase/supabase-js";

/**
 * Admin Supabase client using service role key.
 * Use only for server-side operations (cron, auto-trade) where no user session exists.
 */
export function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY or NEXT_PUBLIC_SUPABASE_URL");
  }

  return createClient(url, key);
}
