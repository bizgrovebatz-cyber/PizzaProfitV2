# DM Store Audit — Cloud (HTTPS + login, reachable anywhere)

This folder is a deployable copy of the app with a small **Node.js server** that:
- serves the same audit app (checklists, photos, email drafts),
- stores every audit as a JSON file on disk,
- is protected by a **shared username/password** (HTTP Basic Auth), and
- runs behind your host's **HTTPS** so you and your DMs can use it from any device — no VPN, no same-Wi-Fi requirement.

```
cloud/
├─ server.js        ← zero-dependency Node server (API + static + auth)
├─ package.json
├─ Dockerfile
├─ .dockerignore
├─ renderer.html    ← the app (self-contained: logo + icon inlined)
├─ .env.example
├─ public/          ← optional/legacy copy (no longer required)
└─ README.md
```

> **Minimum files the deploy needs:** `server.js`, `package.json`, `Dockerfile`.
> The full app HTML is **embedded inside `server.js`** — no `renderer.html`, `assets/`, or `public/` needed.

---

## Deploy on Render (recommended, ~5 min)

You need a free **GitHub** account and a **Render** account. (I can't create accounts or deploy for you.)

1. **Push this project to GitHub** (the whole folder/repo).
2. In Render: **New → Blueprint**, pick your repo. It reads `render.yaml` at the repo root and creates the service + a 1 GB disk.
   - No blueprint? Instead do **New → Web Service → Docker**, set **Root Directory** = `cloud`.
3. Set environment variables (Render dashboard → Environment):
   - `APP_USER` = a username (e.g. `dmteam`)
   - `APP_PASSWORD` = a strong password you share with your DMs
   - `PUBLIC_URL` = the URL Render gives you (e.g. `https://dm-store-audit.onrender.com`)
4. Deploy. Open the URL — your browser asks for the username/password, then loads the app.
5. In the app, click **Phone** → it shows the public link. On iPhone: **Safari → Share → Add to Home Screen**.

> **Plan note:** use **Starter** (or higher) with the **disk** so records survive redeploys. On the free tier the disk is not persistent and data can be lost on restart/redeploy.

---

## Alternatives

- **Railway**: New Project → Deploy from repo → set Root = `cloud`, add a **Volume** mounted at `/data`, set env vars.
- **Fly.io**: `fly launch` in `cloud/`, add a volume at `/data`, set env vars, `fly deploy`.
- **Any VPS with Docker + Caddy/NGINX**: build `cloud/Dockerfile`, mount a volume at `/data`, put HTTPS in front (Caddy gives automatic TLS).

---

## Security & data

- Everything is behind **Basic Auth over HTTPS**. Share one login with your DM team, or create separate values later.
- Records live in **`/data/records/*.json`** on the host's disk (photos are embedded in the JSON, auto-resized in the app).
- **Back up** by downloading the volume, or periodically exporting records.
- To rotate the password, change `APP_PASSWORD` and redeploy.

## Using the app in the cloud

Same features as the desktop app: Pass/Fail + notes, metrics, **Photo Evidence**, **Save / History**, and **Generate Email Draft**. Because it's one shared backend, every DM sees the same saved audits.

## Troubleshooting

**`failed to calculate checksum ... "/public": not found`**
This means the build context didn’t include a `public/` folder. It’s fixed now: the app is a single `renderer.html` sitting next to `server.js`, so `public/` isn’t needed.

Do this:
1. Make sure `renderer.html`, `server.js`, `package.json`, and `Dockerfile` are all in the **same folder** in your repo (the folder Render builds).
2. In Render, set **Root Directory** to that folder (`cloud`) if it isn’t already.
3. **Clear build cache & deploy** (or Manual Deploy → Clear cache and deploy).

**Page shows plain “Not found”** — this is the app HTML missing from the image. Fixed by the single-file server: `server.js` now embeds the app, so any GET returns it. Replace `server.js` with the latest version and redeploy (clear cache).

**Blank page after deploy** — check the logs for `html bytes:` on startup; it should print a number like `44000+`. If it prints `0`, you deployed an old `server.js`.

## Limitations (v1)

- Single shared login (no per-user accounts or roles yet).
- JSON-file storage (fine for a district's volume; a database is the next step if you scale).
- Photos are stored inside each record; very large galleries grow the file size.

Want per-user logins, a manager dashboard across all stores, or a real database? Those are the next upgrades.
