import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import { createClient } from '@supabase/supabase-js';
import { env } from './env';

// The app's own sign-in: one password, then a signed cookie that scripts can't read.
const COOKIE = '__Host-daily';
const DAYS = 400; // the longest that browsers keep a cookie
const hash = (s: string) => createHash('sha256').update(s).digest();

export const right = (password: string) => timingSafeEqual(hash(password), hash(env.password));

// Made from the password too, so a new password signs every device out.
const key = () => createHmac('sha256', env.dataKey).update('session:' + env.password).digest();

const cookie = (value: string, age: number) => `${COOKIE}=${value}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Strict`;
export const ended = () => cookie('', 0);
export async function begun() {
  const token = await new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime(`${DAYS}d`).sign(key());
  return cookie(token, DAYS * 86400);
}

// Null without a good cookie. `renew` is a new cookie once the old one is more than a day old.
export async function session(req: Request): Promise<{ renew?: string } | null> {
  const token = req.headers.get('cookie')?.split(/; */).find(c => c.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
  if (!token) return null;
  const k = key();
  try {
    const { payload } = await jwtVerify(token, k, { algorithms: ['HS256'], requiredClaims: ['exp', 'iat'] });
    return Date.now() / 1000 - payload.iat! > 86400 ? { renew: await begun() } : {};
  } catch {
    return null;
  }
}

// The database, as the app's server. The key never leaves the server.
export const database = () =>
  createClient(env.supabaseUrl, env.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { 'x-daily-key': env.dataKey } },
  });
