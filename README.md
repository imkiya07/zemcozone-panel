# ZemcoZone Unified Commerce Panel

One panel for the ZemcoZone team to manage client and in-house accounts across
Facebook Page, Meta Ads, TikTok (video, Ads, Shop), Amazon Seller + PPC,
Walmart Seller + PPC, Shopify stores and WordPress sites.

**Phase 1 (this build) — the foundation:**

- Login with first-run Owner setup, cookie sessions, team roles
  (**Owner / Admin / Staff**) with user management in Settings.
- **Workspaces** — one per client/brand; every connection belongs to a workspace.
- **Encrypted token vault** — per-account credentials stored with AES-256-GCM.
  Secrets are never returned by the API after saving (only a non-secret hint
  such as the site URL or store domain is shown).
- **Module registry + Connections UI** — all 11 modules with their real status
  from the R&D report: WordPress / Shopify / Facebook Page available now;
  Meta Ads, Amazon Seller, Amazon PPC, TikTok Ads, TikTok Shop and Walmart
  Seller show the exact platform approval they need; TikTok Video is
  draft/inbox-mode only by platform policy; Walmart PPC is locked to the
  Walmart Connect Partner Network.
- **Working connectors** (real API calls, with Test buttons):
  - **WordPress** — base URL + Application Password → verifies against
    `/wp-json/wp/v2/users/me`, reads site info, lists recent posts/pages.
  - **Shopify** — store domain + custom-app Admin API token → GraphQL
    `shop { name }` test, shop info + product count.

No demo or fake data anywhere: empty states say so, and every number on the
dashboard comes from real saved connections.

## Run locally

```bash
npm install
cp .env.example .env   # set VAULT_KEY to a long random string
npm start              # http://localhost:3000
```

With no `TURSO_DATABASE_URL` set, data is stored in a local file
(`./data/panel.db`) — fine for local use only.

On first visit the panel asks you to create the **Owner** account. Then:

1. Create a workspace (e.g. "ZemcoZone" or a client's brand).
2. Go to **Connections** → *Connect account* on WordPress or Shopify.
3. Press **Test** / **View data** to verify the live connection.

## Deploy on Render

The repo includes `render.yaml` (free web service). Render Free wipes local
files, so production storage is Turso:

1. Create a database: `turso db create zemcozone-panel`
2. In the Render dashboard set:
   - `TURSO_DATABASE_URL` — from `turso db show zemcozone-panel --url`
   - `TURSO_AUTH_TOKEN` — from `turso db tokens create zemcozone-panel`
   - `VAULT_KEY` — a long random string (`openssl rand -hex 32`).
     **Never change it afterwards** — vault entries encrypted with the old
     key cannot be decrypted with a new one.
3. Deploy. `NODE_ENV=production` is set by `render.yaml`.

## Tests

```bash
npm test
```

Offline tests (mock fetch, no network): vault encrypt/decrypt round-trip and
tamper detection, auth helpers (password hashing, session token hashing, role
ranks), module registry states, and the WordPress/Shopify request builders
and connection-test flows.

## Project layout

```
server.js            entry point (Express, static UI + /api)
src/
  env.js             tiny .env loader
  db.js              libsql/Turso client + schema
  auth.js            bcrypt hashing, session tokens, roles
  vault.js           AES-256-GCM encrypt/decrypt + safe hints
  modules.js         the 11-module registry with approval requirements
  routes.js          all /api routes (auth, users, workspaces, vault, connections)
connectors/
  index.js           connector registry
  wordpress.js       WordPress REST API connector
  shopify.js         Shopify GraphQL connector
public/              single-page admin UI (index.html, styles.css, app.js)
test/run-tests.js    offline test suite
render.yaml          Render blueprint
```

Later phases plug in one new file per platform under `connectors/`
(`meta.js`, `amazon.js`, `tiktok.js`, `walmart.js`) exporting
`testConnection(creds)` / `getData(creds)` — the vault, module registry and
UI already know how to surface them.
