import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// The session stays in this browser's storage under a name we know, so that the page can tell without
// the network whether someone is signed in.
export const SESSION = 'session';
export const signedIn = () => localStorage.getItem(SESSION) !== null;

let client: SupabaseClient | undefined;
export const supabase = () =>
  (client ??= createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { storageKey: SESSION, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  }));

let leaving = false;
export async function signOut() {
  leaving = true; // the listener below would leave the page before the server has heard of it
  await supabase().auth.signOut({ scope: 'local' }).catch(() => {});
  localStorage.removeItem(SESSION); // also when there is no network
  location.replace('/signin');
}

// The session ended on the server. What isn't sent yet stays here for the next sign-in.
export function onEnded() {
  supabase().auth.onAuthStateChange(event => {
    if (event === 'SIGNED_OUT' && !leaving) location.replace('/signin');
  });
}
