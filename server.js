import path from 'node:path';
import { openDb } from './src/db.js';
import { createApp, ensureOwner } from './src/app.js';

const dataDir = path.resolve(process.env.DATA_DIR || './data');
const db = openDb(path.join(dataDir, 'pizza-profit.db'));

if (ensureOwner(db, { login: process.env.OWNER_LOGIN, name: process.env.OWNER_NAME, password: process.env.OWNER_PASSWORD })) {
  console.log(`Created the first Owner login: ${process.env.OWNER_LOGIN}`);
}

const app = createApp({
  db,
  secureCookies: process.env.NODE_ENV === 'production',
  timeZone: process.env.APP_TIMEZONE || 'America/Chicago',
});
const port = Number(process.env.PORT || 8080);
app.listen(port, () => console.log(`Pizza Profit is running on port ${port}`));
