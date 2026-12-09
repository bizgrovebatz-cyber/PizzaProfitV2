# Pizza Profit

Store management app for the owner, district managers (DMs) and general managers (GMs).
It starts with the five Iowa stores: 1712 Adel, 1717 Carroll, 1731 Norwalk, 1777 Creston and 1785 Perry.

## What works today

- **Logins**: everyone logs in with an email or username and a password.
- **Roles**: the Owner can do everything. A DM sees the stores assigned to them. A GM sees only their one store.
  All role limits live in `src/permissions.js`.
- **Managing logins** (Owner only, under *Logins*): create a login, pick its role and stores, turn it off,
  or reset its password. New logins get a temporary password and must pick their own the first time they log in.
- **Managing stores** (Owner only, under *Stores*): add a store, or change its town, area or active status.

Coming next: Excel upload and the metrics table, then forecasting and local events, then store visits and coupon posts.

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
2. Fill in `OWNER_LOGIN`, `OWNER_NAME` and `OWNER_PASSWORD` (at least 10 characters).
3. Deploy, open the address Render gives you, and log in.

The database is one file on the attached disk at `/data/pizza-profit.db`. The disk needs Render's Starter plan
or higher; without it, data is lost on every deploy.

## How it's built

- Node.js and Express, with pages rendered on the server (no build step).
- SQLite through Node's built-in `node:sqlite`, so there are no native packages to compile.
- Passwords are hashed with scrypt. Sessions are random tokens stored hashed, in an HttpOnly cookie.
  Every form carries a CSRF token, and repeated failed logins are locked out for 15 minutes.
