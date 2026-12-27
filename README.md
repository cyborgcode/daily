# Daily

A private day planner that installs on the phone, with its own MCP server. One person uses it.

- `/` the page: Blocks and Today list
- `/api/mcp` the MCP server (Streamable HTTP, OAuth)
- `/signin`, `/oauth/consent` a code by email, and the page that lets a client in

## How it fits together

| Path | What |
| --- | --- |
| `page/daily.js`, `page/markup.ts`, `app/globals.css` | The page: plain JavaScript, started once by `app/start.tsx` |
| `lib/rules.js` | The pure rules (what is left today, deadlines, sections). The page and `get_today_list` share them |
| `lib/db.ts` | The small document store that the page calls, on top of the `docs` table |
| `lib/mcp.ts`, `lib/schemas.ts`, `lib/token.ts` | The MCP tools, their schemas, and the check of each token |
| `supabase/migrations` | The table, row level security, `write_docs`, `import_all`, and what a connected client may never write |
| `public/sw.js` | Opens the app offline. Pages come from the network first |

The rules for connected clients are a trigger in the database, so they also hold for a client that goes past `/api/mcp`.

## Set-up

1. **Supabase**: apply `supabase/migrations`. Then in the dashboard, under Authentication:
   - Sign In / Providers: turn off "Allow new users to sign up". Email stays on.
   - Users: add the one user, confirmed, with a long random password. The app and the database refuse sessions made with a password. Its id is `OWNER_USER_ID`.
   - URL Configuration: the Site URL is the app's URL.
   - Emails: put `supabase/templates/code.html` in the "Magic link or OTP" template.
   - OAuth Server: on, authorization path `/oauth/consent`, dynamic registration on.
   - JWT signing keys: the current key must be ES256 (or RS256), not the old shared secret.
2. **Vercel**: set the variables of `.env.example`. Deployment protection covers previews only.

The built-in mail service sends a few emails an hour, and only to members of the Supabase organization.

## Work on it

Needs Docker and Node 20.9 or later.

```sh
npm install
echo '[]' > supabase/signing_keys.json && npx supabase gen signing-key --algorithm ES256
npx supabase start
npm run build && npm start
npm test
```

The tests use the local stack, with the users `owner@example.com` and `other@example.com`, and `OWNER_USER_ID` in `.env.local` set to the first. They empty that local database.

`npm run icons` makes the icons again from `logo/`.

Fredoka is under the SIL Open Font License, see `app/fonts/LICENSE`.
