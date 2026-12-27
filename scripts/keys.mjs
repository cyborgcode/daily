// Prints the SQL that lets the app's server and the MCP route into the database. Needs DATA_KEY.
import { createHash, createHmac } from 'node:crypto';

const key = process.env.DATA_KEY;
if (!key) throw new Error('DATA_KEY is not set');
const sha = s => createHash('sha256').update(s).digest('hex');
const client = createHmac('sha256', key).update('client').digest('hex');
console.log(`update private.access set server_key = '${sha(key)}', client_key = '${sha(client)}';`);
