# Daily

A private day planner that installs on the phone, with its own MCP server. One person uses it.

- `/` the page: Blocks and Today list
- `/api/mcp` the MCP server (Streamable HTTP, OAuth)
- `/signin` one password
- `/oauth/consent` the page that lets a client in, with the same password

## How it fits together

| Path | What |
| --- | --- |
| `page/daily.js`, `page/markup.ts`, `app/globals.css` | The page: plain JavaScript, started once by `app/start.tsx` |
| `lib/rules.js` | The pure rules (what is left today, deadlines, sections). The page and `get_today_list` share them |
| `lib/db.ts` | The small document store that the page calls, on top of `/api/docs` |
| `lib/session.ts`, `app/api/session`, `app/api/docs` | The password, the signed cookie, and the documents for whoever has it |
| `lib/mcp.ts`, `lib/schemas.ts` | The MCP tools and their schemas |
| `lib/oauth.ts`, `app/api/oauth`, `app/api/consent` | The small OAuth 2.1 server for clients: PKCE, codes that work once, refresh tokens that change |
| `supabase/migrations` | The table, row level security, `write_docs`, `import_all`, and what a connected client may never write |
| `lib/push.ts`, `lib/reminders.ts`, `app/api/push` | Reminders on the phone: 5 minutes before a block, and at 8 PM before a deadline. A job in the database looks every minute what is due |
| `lib/update.ts` | Loads the page again when the server has a newer version |
| `public/sw.js` | Opens the app offline, on a weak connection and when the server is down. Pages come from the network first |

The MCP route reaches the database with a key of its own, made from `DATA_KEY`. The rules for clients are a trigger in the database, and it applies them to whatever comes with that key.

## Set-up

1. **Supabase**: apply `supabase/migrations`, then let in the app's server and the MCP route. This prints the SQL:
   ```sh
   DATA_KEY=... APP_URL=https://... node scripts/keys.mjs
   ```
2. **Vercel**: set the variables of `.env.example`. Deployment protection covers previews only.

To change the password, change `DAILY_PASSWORD` in Vercel and deploy again. That signs out every device and every connected client. After ten tries from one address, sign-in waits 15 minutes.

## Connect a client

Give it the MCP URL. It opens a page in the browser: type the password and press Allow. Only `https://claude.ai/api/mcp/auth_callback` and `/callback` on this computer, on any port, are ever let in.

## Work on it

Needs Docker and Node 20.9 or later.

```sh
npm install
npx supabase start
npm run build && npm start
npm test
```

The tests use the local stack and empty its database. `.env.local` needs the local URL and publishable key, `APP_URL=http://localhost:3000`, and any `DAILY_PASSWORD` and `DATA_KEY`.

`npm run icons` makes the icons again from `logo/`.

Fredoka is under the SIL Open Font License, see `app/fonts/LICENSE`.
