import path from 'node:path';
import { openDb } from './src/db.js';
import { createApp, ensureOwner } from './src/app.js';
import { startWeeklySearch } from './src/eventSearch.js';
import { startDailyWeather } from './src/weather.js';
import { startDailyDigest, mailerFromEnv } from './src/digest.js';

const dataDir = path.resolve(process.env.DATA_DIR || './data');
const db = openDb(path.join(dataDir, 'pizza-profit.db'));

if (ensureOwner(db, { login: process.env.OWNER_LOGIN, name: process.env.OWNER_NAME, password: process.env.OWNER_PASSWORD })) {
  console.log(`Created the first Owner login: ${process.env.OWNER_LOGIN}`);
}

const mailer = mailerFromEnv();
const app = createApp({
  db,
  mailer,
  secureCookies: process.env.NODE_ENV === 'production',
  timeZone: process.env.APP_TIMEZONE || 'America/Chicago',
});
const port = Number(process.env.PORT || 8080);
const timeZone = process.env.APP_TIMEZONE || 'America/Chicago';
if (startWeeklySearch(db, { timeZone })) console.log('Weekly event search is on (Mondays after 6 AM).');
else console.log('Weekly event search is off: set ANTHROPIC_API_KEY to turn it on.');
startDailyWeather(db, { timeZone });
console.log('Daily weather check is on (after 5 AM).');
if (mailer) {
  startDailyDigest(db, { timeZone, mailer });
  console.log('Morning email is on (7 AM).');
} else console.log('Morning email is off: set SMTP_HOST, SMTP_USER, SMTP_PASS and MAIL_FROM to turn it on.');
app.listen(port, () => console.log(`Pizza Profit is running on port ${port}`));
