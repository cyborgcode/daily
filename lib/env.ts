// Read on the server only.
const need = (name: string, value: string | undefined) => {
  if (!value) throw new Error(`${name} is not set`);
  return value.replace(/\/$/, '');
};
export const env = {
  get supabaseUrl() { return need('NEXT_PUBLIC_SUPABASE_URL', process.env.NEXT_PUBLIC_SUPABASE_URL); },
  get supabaseKey() { return need('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY); },
  get owner() { return need('OWNER_USER_ID', process.env.OWNER_USER_ID); },
  get appUrl() { return need('APP_URL', process.env.APP_URL); },
  get issuer() { return this.supabaseUrl + '/auth/v1'; },
  get mcpUrl() { return this.appUrl + '/api/mcp'; },
};
