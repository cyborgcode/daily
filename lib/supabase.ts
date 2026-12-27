import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Only the page that lets a client in signs in here, and only for that one visit.
let client: SupabaseClient | undefined;
export const supabase = () =>
  (client ??= createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, detectSessionInUrl: false },
  }));
