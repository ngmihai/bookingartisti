# How to Test BookingArtisti.com (Setup & Index)

This is the master index for testing **BookingArtisti.com** manually and automatically.
Step-by-step manual test flows are split by role so every persona can be verified cleanly:

- **[USER_FLOWS.md](testing/USER_FLOWS.md)** — Public visitor & client flows (mobile + desktop, search, recommendation bar, calendar, 3-step booking wizard, WhatsApp, contract PDF, waitlist, and *Rezervările mele*).
- **[ARTIST_FLOWS.md](testing/ARTIST_FLOWS.md)** — Artist dashboard & email-action flows (invite acceptance, profile & gallery, weekly schedule & day exceptions, privacy/notification rules, inquiry confirm/decline, ICS calendar sync, and artist isolation).
- **[ADMIN_FLOWS.md](testing/ADMIN_FLOWS.md)** — Agency / admin flows (inviting artists, draft/publish control, featured homepage ordering, booking management, fee/avans/hold extensions, share link rotation, encrypted contract fields, `markAvansPaid`, waitlist overrides, and audit log).
- **[SYSTEM_AND_AI_FLOWS.md](testing/SYSTEM_AND_AI_FLOWS.md)** — Optional recommendation (Ask) flags & rate limits, Agency MCP OAuth 2.1 PKCE + human-approved proposals (`/dashboard/agency`), cron sweep/retention endpoints, concurrency tests, and search benchmarks.

---

## Quick local check

1. Open [health](http://localhost:3000/api/v1/health). Expect `"db":"up"`. If the app is stopped, start your existing database and Mailpit as below, then run `npm run dev`.
2. Open [Mailpit](http://127.0.0.1:8025) and [sign in](http://localhost:3000/login) with `admin@example.invalid` or any artist below. Open the newest link in the same browser profile to go straight to the dashboard. Another browser, a private window with separate cookies, or an invitation requires **Intră în cont**. No password is needed.
3. For a client, use `client@example.invalid` in [My bookings](http://localhost:3000/rezervarile-mele). Clients do not sign in through the artist portal.
4. On a phone, open [the catalogue](http://localhost:3000/artisti), switch list/grid, reload, open an artist and tap Demo twice. The play icon should return without a stuck background. A mouse should still highlight the button on hover.

Use [the Vercel checklist](VERCEL.md) for a hosted site. These demo accounts and Mailpit are local only.

## 1. One-Time Local Setup

Requirements: **Node.js 24+** (`node -v`) and either **Docker Desktop** (Option A) or **Homebrew PostgreSQL 17 + Mailpit** (Option B).

### Step 1.1 — Install packages & create `.env`

```sh
npm ci
cp -n .env.example .env
```

Only on a new installation, generate fresh local secrets in `.env`. Skip this step if you already have a configured environment.

```sh
AUTH_SEC=$(openssl rand -hex 32)
ENC_KEY=$(openssl rand -hex 32)
CRON_SEC=$(openssl rand -hex 32)
MAIL_SEC=$(openssl rand -hex 32)

sed -i.bak \
  -e "s|replace-me|localdevpass123|g" \
  -e "s|^BETTER_AUTH_SECRET=.*|BETTER_AUTH_SECRET=${AUTH_SEC}|" \
  -e "s|^CONTRACT_ENCRYPTION_KEY=.*|CONTRACT_ENCRYPTION_KEY=${ENC_KEY}|" \
  -e "s|^MAIL_LINK_SECRET=.*|MAIL_LINK_SECRET=${MAIL_SEC}|" \
  -e "s|^CRON_SECRET=.*|CRON_SECRET=${CRON_SEC}|" \
  .env && rm -f .env.bak
```

### Step 1.2 — Start PostgreSQL & Mailpit

#### Option A — Docker Desktop

```sh
docker compose up -d --wait db mailpit
```

#### Option B — macOS Homebrew (existing `.pg-local` cluster on port `55442`)

For this option set `DATABASE_URL` in `.env` to the existing cluster’s user and database on port `55442`. The sample port `5433` is for Docker. Skip any service already running.

```sh
/opt/homebrew/opt/postgresql@17/bin/pg_ctl -D .pg-local -l .pg-local/server.log -o "-p 55442 -k $(pwd)/.pg-local" start

# In a separate terminal tab:
brew install mailpit
mailpit
```

### Step 1.3 — Migrate, seed fictional demo data & run the app

```sh
npm run db:migrate
npm run db:seed
npm run dev
```

Confirm the server and database are healthy:

```sh
curl http://localhost:3000/api/v1/health
# Expected: {"ok":true,"db":"up"}
```

---

## 2. Demo Accounts (Created by `npm run db:seed`)

All accounts use passwordless magic links — open Mailpit at `http://127.0.0.1:8025` to catch every email sent locally.

| Role | Email address | Public profile | Notes |
| --- | --- | --- | --- |
| **Admin** | `admin@example.invalid` | — | Full access to all artists, bookings, holds, waitlist, and agency AI connections |
| **Main Artist (Test)** | `georgiana-lobont@example.invalid` | `/artisti/georgiana-lobont` (*Georgiana Lobonț*) | Featured #1, Cluj-Napoca, *Muzică populară / de petrecere / etno*; Fri–Sun post-midnight schedule (`17:00–03:00`, `15:00–03:00`, `15:00–23:00`); real photos, gallery, official social links, folk demo WAV, partial Saturday (`GL-DEMO-PARTIAL`, Cluj-Napoca) & pending Sunday (`GL-DEMO-PENDING`, Oradea) |
| **Artist 2** | `demo-orbita@example.invalid` | `/artisti/demo-orbita` (*Orbita Demo*) | Live band, Cluj-Napoca, Jazz; Saturdays `16:00–23:00`; seeded partial day (`DEMO-LIVE`) & inquiry (`DEMO-INQUIRY`) |
| **Artist 3** | `demo-ecou@example.invalid` | `/artisti/demo-ecou` (*Ecou Demo*) | Solo vocalist, Iași, Folk; Saturdays `16:00–23:00`; clean calendar for full booking tests |
| **Artist 4** | `demo-nova@example.invalid` | `/artisti/demo-nova` | DJ Nova Demo |
| **Artist 5** | `demo-meridian@example.invalid` | `/artisti/demo-meridian` | Meridian Demo |
| **Artist 6** | `demo-carpati@example.invalid` | `/artisti/demo-carpati` | Taraful Carpați Demo |
| **Artist 7** | `demo-ritm@example.invalid` | `/artisti/demo-ritm` | Ritm Balcanic Demo |

Use **two browser windows**:
- **Window A (Normal):** Client / Visitor (`http://localhost:3000` + Mailpit `http://127.0.0.1:8025`)
- **Window B (Incognito):** Artist or Admin (`http://localhost:3000/login`)

---

## 3. Automated Test Suite (CI Parity)

```sh
npm run check:messages
npm run typecheck
npm run lint
npm test
npm run db:migrate
npm run db:seed
npm run test:db
npm run import:wp -- --file=docs/wordpress-export.example.json --dry-run
npm run build
npm run test:e2e
```

Watch Playwright interactively:

```sh
npx playwright test --ui
```

---

## 4. Troubleshooting

- **Reset demo data:** `npm run db:seed`
- **`/api/v1/health` returns `503`:** Start Postgres (Docker or `pg_ctl` command above).
- **No emails in Mailpit:** Verify `mailpit` is running at `http://127.0.0.1:8025`, `MAILPIT_URL=http://127.0.0.1:8025`, and `RESEND_API_KEY=` is blank locally.
- **Staging / Production cloud checks:** See [docs/RUNBOOK.md](RUNBOOK.md).

## Post-MVP revision

Regression targets include `320 / 360 / 375 / 390 / 768 / 1024 / 1440 px`, both locales (`ro` / `en`), both themes (`light` / `dark`), keyboard-only navigation, and 200% zoom. Ask five inexperienced visitors to identify each primary action in three seconds and send an inquiry unaided. Require four successes and universal understanding that no payment or confirmation occurred.

For detailed post-MVP verification scripts (optional Ask demo, Agency MCP OAuth, search benchmark), see **[docs/testing/SYSTEM_AND_AI_FLOWS.md](testing/SYSTEM_AND_AI_FLOWS.md)**.
