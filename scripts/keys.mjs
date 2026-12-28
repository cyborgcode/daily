// Prints the SQL that lets the app's server and the MCP route into the database. Needs DATA_KEY, and APP_URL
// for the reminders.
import { createHash, createHmac } from 'node:crypto';

const key = process.env.DATA_KEY;
if (!key) throw new Error('DATA_KEY is not set');
const sha = s => createHash('sha256').update(s).digest('hex');
const tick = createHmac('sha256', key).update('tick').digest('hex');
const client = createHmac('sha256', key).update('client').digest('hex');
console.log(`update private.access set server_key = '${sha(key)}', client_key = '${sha(client)}'${process.env.APP_URL ? `, tick_url = '${new URL('/api/push/tick', process.env.APP_URL)}', tick_key = '${tick}'` : ''};`);
