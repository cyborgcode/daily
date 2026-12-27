import { env } from '../../../lib/env';
import { CORS } from '../../../lib/oauth';

export const dynamic = 'force-dynamic';
export const GET = () =>
  Response.json(
    {
      issuer: env.appUrl,
      authorization_endpoint: env.appUrl + '/oauth/consent',
      token_endpoint: env.appUrl + '/api/oauth/token',
      registration_endpoint: env.appUrl + '/api/oauth/register',
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      authorization_response_iss_parameter_supported: true,
    },
    { headers: { ...CORS, 'Cache-Control': 'max-age=3600' } },
  );
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
