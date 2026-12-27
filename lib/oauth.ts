import { createHash, createHmac, randomUUID } from 'node:crypto';
import { jwtVerify, SignJWT, type JWTPayload } from 'jose';
import { env } from './env';
import { keyFor } from './session';

// The small OAuth 2.1 server that lets a client use /api/mcp: public clients, PKCE with S256, a code
// that works once, an access token for an hour, a refresh token that changes each time it is used.
// Every kind of token has its own key, so one can never pass for another.
export const HOUR = 3600;
type Kind = 'code' | 'access' | 'refresh';

const sign = (key: Uint8Array, claims: JWTPayload, seconds?: number) => {
  const jwt = new SignJWT(claims).setProtectedHeader({ alg: 'HS256' }).setIssuedAt();
  return (seconds ? jwt.setExpirationTime(Math.floor(Date.now() / 1000) + seconds) : jwt).sign(key);
};
export const issue = (kind: Kind, claims: JWTPayload, seconds: number) => sign(keyFor(kind), claims, seconds);
export async function open(kind: Kind, token: string, options = {}) {
  const key = keyFor(kind);
  return jwtVerify(token, key, { algorithms: ['HS256'], requiredClaims: ['exp'], ...options }).then(r => r.payload, () => null);
}
export const access = { issue: (client: string, id: string) => issue('access', { iss: env.appUrl, aud: env.mcpUrl, sub: 'owner', client, id }, HOUR), open: (token: string) => open('access', token, { issuer: env.appUrl, audience: env.mcpUrl }) };

// A client's id says all there is to know about it, signed, so that registering stores nothing. It
// doesn't depend on the password: after a new one, a client signs in again without registering again.
export type Client = { name: string; uris: string[] };
const clientsKey = () => createHmac('sha256', env.dataKey).update('registration').digest();
export const register = (c: Client) => sign(clientsKey(), { ...c, jti: randomUUID() });
export const clientOf = (id: string) =>
  jwtVerify(id, clientsKey(), { algorithms: ['HS256'] }).then(r => r.payload as unknown as Client, () => null);
export const short = (clientId: string) => createHash('sha256').update(clientId).digest('base64url');

const local = (uri: string) => {
  if (!URL.canParse(uri)) return null;
  const u = new URL(uri);
  const ok = u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname) && u.pathname === '/callback' && !u.search && !u.hash && !u.username && !u.password;
  return ok ? u : null;
};
// Anyone can register, so only these addresses may ever get a code.
export const known = (uri: string) => uri === 'https://claude.ai/api/mcp/auth_callback' || local(uri) !== null;
// The port of a program on this computer changes from one time to the next.
const matches = (uri: string, registered: string) => uri === registered || (!!local(uri) && local(uri)!.hostname === local(registered)?.hostname);

export type Ask = { client: Client; clientId: string; redirect: string; challenge: string; state: string | null };
// Reads the address of the page. `error` is for the person, `back` goes to the client.
export async function asked(query: string): Promise<{ ask: Ask } | { error: string } | { back: string }> {
  const q = new URLSearchParams(query);
  const clientId = q.get('client_id') ?? '';
  const client = await clientOf(clientId);
  const redirect = q.get('redirect_uri') ?? '';
  if (!client) return { error: 'Daily doesn’t know this app. Start again from the app that sent you here.' };
  if (!known(redirect) || !client.uris.some(u => matches(redirect, u))) return { error: 'This app sends you to an address that Daily doesn’t know.' };
  const state = q.get('state');
  const challenge = q.get('code_challenge') ?? '';
  const refuse = (error: string) => ({ back: answer(redirect, { error }, state) });
  if (q.get('response_type') !== 'code') return refuse('unsupported_response_type');
  if (q.get('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(challenge)) return refuse('invalid_request');
  if (q.has('resource') && q.get('resource') !== env.mcpUrl) return refuse('invalid_target');
  return { ask: { client, clientId, redirect, challenge, state } };
}
export function answer(redirect: string, values: Record<string, string>, state: string | null) {
  const u = new URL(redirect);
  for (const [k, v] of Object.entries({ ...values, iss: env.appUrl })) u.searchParams.set(k, v);
  if (state !== null) u.searchParams.set('state', state);
  return u.href;
}
export const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': '*' };
