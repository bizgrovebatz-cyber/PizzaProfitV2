# Pizza Profit

Store management app for the owner, district managers (DMs) and general managers (GMs).
It starts with the five Iowa stores: 1712 Adel, 1717 Carroll, 1731 Norwalk, 1777 Creston and 1785 Perry.

## What works today

- **Look and layout**: a navy sidebar on a laptop and a bottom tab bar on a phone (Home, Stores, Forecast, Visits, More).
  Light and dark mode follow the device setting. The Inter font is served by the app (`public/fonts`, OFL license).
- **Home**: chips for what needs attention (cash alerts, visits due, events to approve, missing uploads, certificates),
  one card per store (yesterday's sales vs forecast and the 4 bonus metrics as dots), then the metrics table.
- **Store page** (`/stores/:id`): tiles vs goal and vs the same day last week, next week's forecast with event
  adjustments and labor hours to schedule, open action items, visits, certificates and the latest GM note.
- **Colors**: green meets the goal, amber misses it by 5% or less, red misses it by more. Arrows compare with the same day last week.
- **Logins**: everyone logs in with an email or username and a password.
- **Roles**: the Owner can do everything. A DM sees the stores assigned to them. A GM sees only their one store.
  All role limits live in `src/permissions.js`.
- **Managing logins** (Owner only, under *Logins*): create a login, pick its role and stores, turn it off,
  or reset its password. New logins get a temporary password and must pick their own the first time they log in.
- **Managing stores** (Owner only, under *Stores*): add a store, or change its town, area or active status.

- **Upload** (Owner only): drop in the Pulse *Keys Summary* and *Keys Costs* `.xlsx` exports, daily or for a range
  of days, many at once. Only stores on the Stores page are saved; the rest of the report is skipped. Uploading the
  same dates again replaces the earlier upload. Dates come from the report's "Custom (...)" title, or from the file name.
- **Metrics table**: one row per store for a day, a week (Monday to Sunday) or a period (28 days; P13 can be 5 weeks),
  with any past date. Each number is green or red against that store's goal, and grey when it has no goal. Stores with
  the most red come first. Days with no upload show as missing and stay out of the numbers. The main columns are
  Sales, PCYA, Orders, Food Var, Labor %, SPLH, eADT, Extremes, OTD and Cash O/S; *Show all columns* adds the rest.
  The owner sees a reminder of recent days still missing a report.
- **Goals** (Owner only): one goal per metric for every store, plus per-store goals that win over it.
  Starts with the 2027 bonus goals: Food Variance within ±0.8 pts, Extremes under 7.5%, OTD under 16 min,
  and SPLH of $51 (1712), $52 (1717), $51 (1731), $52 (1777) and $49 (1785).

- **Forecast**: sales forecast per store and for all stores, by day, week or period, up to six weeks ahead. Once a day
  is over, actual sales show under the forecast with how far they landed from it. The forecast for a day uses the same
  weekday over the 4 weeks before its week starts, blended with last year's same weekday grown by recent PCYA when that
  day was uploaded. Stores marked *Recent weeks only* on the Stores page (Carroll) skip last year. See `src/forecast.js`.
- **Events**: local events and competitor deals, one per store with its own percent. Only approved events change the
  forecast. The owner can add events by hand, approve or dismiss them, and change each store's percent.

- **Event search**: every Monday after 6 AM (store time) the app asks Claude (`claude-opus-5-5` with web search) to find
  each town's events and nearby competitor deals (Pizza Hut, Casey's, Papa John's, Little Caesars, local pizza places)
  from that day through Sunday. Each finding comes with a suggested percent and a source link, and waits on the Events
  page for the owner to approve, change or dismiss. The owner can also run it again from the Events page. Needs an
  `ANTHROPIC_API_KEY` setting; without one the search is off and events can still be added by hand. See `src/eventSearch.js`.

- **Coupon posts** (*Coupons*, every role, for their own stores): compares each store's forecast for this week with
  its average week (the last 4 full weeks with all 7 days uploaded). Stores below average come first, with deals that
  keep a 30% margin: food + labor (from the last 4 weeks) must stay at or under 70% of the discounted price, so the
  largest discount is `1 - (Food % + Labor %) / 0.70`. Deals round down to a percent off (in 5s, at most 30%) and dollars
  off a minimum order near the average ticket. Each deal has Facebook, Instagram and text posts to copy. With an
  `ANTHROPIC_API_KEY`, *Write with Claude* writes fresh ones; the offer wording is fixed. Nothing posts by itself.
  See `src/coupons.js`.
- **GM ranks**: a GM sees their own store in full, plus where it ranks among the active stores on each bonus metric
  (SPLH, Food Var, Extremes, OTD), without the other stores' numbers.

- **Store visits** (*Visits*): DMs score a visit on the OA form with the same points and stars as the real OA
  (100 points, criticals take off 10 each, under 70 fails). Each visit also has an unscored **Iowa food safety**
  section (36 items from the 2017 FDA Food Code as Iowa adopts it in IAC 481-31, tagged Priority, Priority Foundation
  or Core; see `src/forms/iowa.js`) and an unscored **DM focus** section. Anything scored short, any critical found and
  any food safety fail needs a note and a photo, and becomes an action item. The GM can mark an item fixed with a
  photo; it closes only when the DM confirms it on the next visit.
  When starting a visit, pick the form: **Full OA** (everything, out of 100 with stars), **Quick visit** (every critical,
  the key OA items the owner ticks on *Visits → Visit form*, and the 18 Iowa Priority food safety items, scored as a
  percent), or **Food safety** (the 36 Iowa items only, shown as the share that passed; works before the OA form is added).
  Every type saves to the visit history and counts as the store's visit. On a phone the visit shows one section at a time,
  with big answer buttons, a camera button on each item, and the running score and stars pinned at the top. The report puts Priority food safety fails first
  and opens in the DM's email app addressed to the store email, copied to the address set on the Visit form page.
  Private notes stay out of it. Each store is due a DM visit every 7 days; late stores show in red on Visits and
  on the Metrics page. GMs can run a **self OA** on their own store, kept apart from DM visits.
- **Labor hours to schedule** (*Forecast*): forecast sales ÷ the store's SPLH goal, by day, for any week (*See next week*).
- **Cash over/short alerts**: any day off by more than $50 either way (editable on the Goals page) shows on Metrics and in the morning email.
- **Certificates** (*Certificates*): ServSafe manager (CFPM) certificates and food licenses per store, with warnings
  from 60 days before they expire. Owners and DMs edit; GMs see their own store.
- **GM notes** (*GM notes*): a private log per store, only for DMs and the owner.
- **Weather** (*Events*): every morning after 5 AM the app reads the National Weather Service grid forecast
  (api.weather.gov, free, no key) for each store's map point (Stores page). Snow, ice, extreme cold and heavy rain become
  pending suggestions with a starting percent (snow 1–6 in +8%, 6+ in or ice −10%, high at or under 5°F +5%, rain
  0.5+ in +5%; see `src/weather.js`). Only approved ones change the forecast, like events.
- **Morning email** (*Email*, owner): at 7 AM owners and DMs get their stores and each GM their own store: yesterday vs
  forecast and the bonus goals, today's forecast, late visits (DMs), open action items, cash alerts and expiring
  certificates. Needs SMTP settings (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`); the Email page has
  a preview and a test send.
- **The OA form is not in this code.** It is Domino's material, so the owner pastes or uploads it on *Visits → Visit
  form*, in the Markdown layout described at the top of `src/forms/oa.js`. Every visit keeps a copy of the form it used.

### How multi-day numbers are worked out

Sales, orders and cash over/short are added up. PCYA is total sales against last year's total, where last year's figure
comes from each day's sales and PCYA. Food and labor rates are weighted by sales, speed and service rates by orders, and
SPLH is total sales over total labor hours. When a full week or period report is uploaded, it is used instead of adding
up days. In multi-week reports, Pulse shows Order Count and Costs sales as weekly averages; the app turns them back into totals.
The business calendar lives in `src/calendar.js` (2026 starts Dec 29, 2025; 2027 starts Jan 4, 2027).

## Run it on your computer

Needs Node.js 22.13 or newer.

```
npm install
OWNER_LOGIN=you@example.com OWNER_PASSWORD='pick-a-long-password' npm start
```

Then open http://localhost:8080. The first Owner login is created from `OWNER_LOGIN` and `OWNER_PASSWORD`
the first time the app starts. After that, those settings are ignored and you manage logins in the app.

Run the tests with `npm test`.

## Put it online (Render)

1. In Render, choose **New → Blueprint** and pick this repository. It reads `render.yaml`.
2. Fill in `OWNER_LOGIN`, `OWNER_NAME` and `OWNER_PASSWORD` (at least 10 characters), and `ANTHROPIC_API_KEY`
   for the weekly event search (create a key at https://platform.claude.com/settings/keys).
3. Deploy, open the address Render gives you, and log in.

The database is one file on the attached disk at `/data/pizza-profit.db`. The disk needs Render's Starter plan
or higher; without it, data is lost on every deploy.

## How it's built

- Node.js and Express, with pages rendered on the server (no build step). Small scripts in `public/` add the
  live visit score and the one-section-at-a-time phone view; pages still work without them.
- SQLite through Node's built-in `node:sqlite`, so there are no native packages to compile.
- Passwords are hashed with scrypt. Sessions are random tokens stored hashed, in an HttpOnly cookie.
  Every form carries a CSRF token, and repeated failed logins are locked out for 15 minutes.
