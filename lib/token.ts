import { createRemoteJWKSet, jwtVerify } from 'jose';
import { env } from './env';

let keys: ReturnType<typeof createRemoteJWKSet> | undefined;

// Signature, issuer, expiry and the one user. `from` says who the token was made for: the app's own
// session, or a client that came through the OAuth server (those carry a client_id).
export async function verify(token: string, from: 'app' | 'client') {
  keys ??= createRemoteJWKSet(new URL(env.issuer + '/.well-known/jwks.json'));
  const { payload } = await jwtVerify(token, keys, {
    issuer: env.issuer,
    audience: 'authenticated',
    algorithms: ['ES256', 'RS256'],
    requiredClaims: ['exp', 'sub'],
  });
  const client = typeof payload.client_id === 'string' && payload.client_id ? payload.client_id : null;
  if (payload.sub !== env.owner || payload.role !== 'authenticated') throw new Error('Not the owner');
  // The emailed code is the only way in, the database holds to this too
  if (Array.isArray(payload.amr) && payload.amr.some(a => a?.method === 'password')) throw new Error('Signed in with a password');
  if ((from === 'client') !== (client !== null)) throw new Error('Wrong kind of token');
  return { client, expiresAt: payload.exp! };
}

export const bearer = (req: Request) => /^Bearer ([^\s]+)$/i.exec(req.headers.get('authorization') ?? '')?.[1];

// For the app's own endpoints: the token of the owner, or the answer to send back.
export async function owner(req: Request): Promise<string | Response> {
  const token = bearer(req);
  if (!token) return Response.json({ error: 'Sign in first.' }, { status: 401 });
  try {
    await verify(token, 'app');
    return token;
  } catch {
    return Response.json({ error: 'This account can’t use Daily.' }, { status: 403 });
  }
}
