# How to Test BookingArtisti.com (Step-by-Step Guide)

This guide walks anyone — developer, QA tester, or business owner — through setting up and testing every feature of **BookingArtisti.com** from scratch, with exact copy-paste commands.

---

## 1. One-Time Local Setup

Requirements: **Node.js 24+** (`node -v`) and either **Docker Desktop** (Option A) or **Homebrew PostgreSQL 17 + Mailpit** (Option B).

### Step 1.1 — Install packages & create `.env`

```sh
npm ci
cp .env.example .env
```

Generate local secrets and set a local password in `.env`:

```sh
# macOS / Linux: generates fresh local secrets and a cron token in .env
AUTH_SEC=$(openssl rand -hex 32)
ENC_KEY=$(openssl rand -hex 32)
CRON_SEC=$(openssl rand -hex 32)

sed -i.bak \
  -e "s|replace-me|localdevpass123|g" \
  -e "s|^BETTER_AUTH_SECRET=.*|BETTER_AUTH_SECRET=${AUTH_SEC}|" \
  -e "s|^CONTRACT_ENCRYPTION_KEY=.*|CONTRACT_ENCRYPTION_KEY=${ENC_KEY}|" \
  -e "s|^CRON_SECRET=.*|CRON_SECRET=${CRON_SEC}|" \
  .env && rm -f .env.bak
```

### Step 1.2 — Start PostgreSQL & Mailpit (pick Option A or Option B)

#### Option A — With Docker Desktop (recommended)

Start Docker Desktop, then run:

```sh
docker compose up -d --wait db mailpit
```

#### Option B — Without Docker (macOS Homebrew)

If you use a local PostgreSQL 17 instance (see `DATABASE_URL` in `.env`), start Postgres and run **Mailpit** natively so local emails are captured at `http://127.0.0.1:8025`:

```sh
# If using the local .pg-local cluster on port 55442:
/opt/homebrew/opt/postgresql@17/bin/pg_ctl -D .pg-local -l .pg-local/server.log -o "-p 55442 -k $(pwd)/.pg-local" start

# Install & start Mailpit in a separate terminal tab:
brew install mailpit
mailpit
```

### Step 1.3 — Migrate, seed fictional demo data & start the app

```sh
npm run db:migrate
npm run db:seed
npm run dev
```

Verify everything is healthy in another terminal tab:

```sh
curl http://localhost:3000/api/v1/health
# Expected: {"ok":true,"db":"up"}
```

---

## 2. Browser Setup for Manual Testing

Open **two separate browser windows** so your visitor session and your artist/admin session stay isolated:

1. **Window A (Normal browser window — Client / Visitor):**
   - Tab 1: `http://localhost:3000` (BookingArtisti website)
   - Tab 2: `http://127.0.0.1:8025` (**Mailpit** — catches every email sent by the app locally; nothing leaves your machine)
2. **Window B (Incognito / Private window — Artist or Admin):**
   - `http://localhost:3000/login`

### Fictional accounts created by `npm run db:seed`

| Role | Email address | Public profile | Notes |
| --- | --- | --- | --- |
| **Admin** | `admin@example.invalid` | — | Full access to all artists, bookings, holds, and waitlist |
| **Artist 1** | `demo-orbita@example.invalid` | `/artisti/demo-orbita` (*Orbita Demo*) | Saturdays `16:00–23:00`; has a seeded partial day (`DEMO-LIVE`) and an inquiry (`DEMO-INQUIRY`) |
| **Artist 2** | `demo-ecou@example.invalid` | `/artisti/demo-ecou` (*Ecou Demo*) | Saturdays `16:00–23:00`; clean calendar for full booking tests |

*(No passwords exist — enter any of the emails above at `/login` and click the magic link that appears in Mailpit.)*

---

## 3. Step-by-Step Manual Test Scenarios

### Scenario 1 — Languages (RO/EN), Themes (Light/Dark) & Mobile Layout
1. In **Window A**, open `http://localhost:3000`.
2. Click the **Sun / Moon** theme toggle in the top-right corner, then press `Cmd+R` (or `Ctrl+R`) to reload:
   - **Expected:** The app starts matching your OS preference automatically (`prefers-color-scheme`) and remembers any manual Light/Dark choice across reloads with zero white/dark flash.
3. Click **EN** in the header:
   - **Expected:** URL changes to `/en` and copy switches to English. Click **RO** to return to Romanian (`/`).
4. Open browser DevTools (`Cmd+Opt+I` / `F12`), toggle Device Toolbar (`Cmd+Shift+M`), and set width to **`375 × 667`** (iPhone SE):
   - Check that the brand, alternate language and theme controls fit the top row at 375 px. A second row contains **Artiști**, **Rezervările mele** and **Cont artist**. Choose the monitor icon to resume following the system. The first screen should show a search action without horizontal scrolling.

---

### Scenario 2 — Artist Catalogue & Partly Booked Days (Privacy Check)
1. In **Window A**, click **Artiști** (`http://localhost:3000/artisti`).
2. Filter by **Jazz** and **Folk**, then click **Orbita Demo** (`/artisti/demo-orbita`).
3. In the calendar, click the **orange Saturday** (`Parțial disponibil` — two Saturdays ahead):
   - **Expected:** Shows *"Artistul cântă și în Brașov. Orele de mai jos sunt libere."* with `16:00 – 18:00` (`2 h`) and `20:00 – 23:00` (`3 h`).
   - **Privacy check:** Only the city (`Brașov`) is visible — never the client's name, email, phone, event type, or venue.

---

### Scenario 3 — Client Sends a Booking Inquiry (3-Step Flow) + WhatsApp Prefill
1. In **Window A**, open **Ecou Demo** (`http://localhost:3000/artisti/demo-ecou`).
   - *(Notice the fallback avatar renders **ED** — and 3+ word artist names show up to 4 initials automatically if no photo is uploaded.)*
2. **Step 1 (`1. Dată și ore`):**
   - Click any **green available Saturday** (`Disponibil`), or click a dimmed green Saturday in an adjacent month row (e.g. `6 martie` inside February 2027) to watch the calendar switch months and show a brief *"Mutat la ..."* notice.
   - Use the **quick duration chips** (`1 h`, `2 h`, `3 h`, `4 h`, `Eveniment complet`) or adjust `De la: 18:00` / `Până la: 22:00`, watching the slim day timeline bar update live.
   - **Single-day shortcut:** click **Continuă cu aceste ore →** to jump straight to Step 2.
   - **Multi-day / mobile bottom sheet check:** click **Adaugă la cerere** instead; on desktop the accented **Cererea ta** bar appears above the calendar, while on mobile (`375×667`) a single sticky bottom bar appears — tap its left side (**Vezi ⌃**) to open the bottom sheet drawer, inspect/remove intervals, or tap **Continuă →**.
3. **Step 2 (`2. Detalii`):** Fill in **Trimite solicitarea**:
   - **Tip eveniment:** `Nuntă`
   - **Orașul evenimentului:** `Sibiu`
   - **Locație / sală:** `Sala Thalia`
   - **Nume complet:** `Andrei Popescu`
   - **Adresă de e-mail:** `andrei@example.invalid`
   - **Telefon:** `+40722333444`
   - **Mesaj:** `Concert acustic`
   - Click **Verifică cererea →**.
4. **Step 3 (`3. Confirmare`):**
   - Inspect **Detalii eveniment**, **Date de contact**, and **Program ales** (test clicking **Modifică detaliile** to confirm typed values are preserved), then click **Trimite solicitarea**.
   - **Expected on screen:** Redirects to `/rezervare/<token>` with a `BA-XXXXXXXX` reference, status **Așteaptă confirmarea artistului**, a 24-hour hold deadline, and a **Trimite pe WhatsApp** button (`https://wa.me/40700000012?text=...`).
   - **Privacy check:** View the share page — `andrei@example.invalid`, `+40722333444`, and `Sala Thalia` do **not** appear anywhere on the public tracking URL.
   - **Expected in Mailpit (`http://127.0.0.1:8025`):** 3 emails arrive:
     1. To `demo-ecou@example.invalid` (artist confirm/decline links)
     2. To `admin@example.invalid` (admin dashboard link)
     3. To `andrei@example.invalid` (client tracking link)

---

### Scenario 4 — Artist Confirms via One-Time Email Link
1. In **Mailpit**, open the email sent to **`demo-ecou@example.invalid`**.
2. Copy the **"Verifică și confirmă solicitarea"** URL (`/rezervare/actiune#<token>`) and paste it into **Window B (Incognito)**.
3. **Security check:** Simply loading the page must **not** change the booking state yet (protects against email scanner prefetching).
4. Click **Confirmă rezervarea**:
   - **Expected:** Confirmation banner appears.
   - Reload the client tracking tab in **Window A** — status is now **Confirmat de artist — așteaptă contractul și avansul** (72-hour hold).
   - A new email arrives in Mailpit for `andrei@example.invalid` containing the private contract link.

---

### Scenario 5 — Client Signs the Contract & Downloads the Romanian PDF
1. In **Mailpit**, open *"Ecou Demo a confirmat rezervarea"* sent to **`andrei@example.invalid`**.
2. Click **"Completează și semnează contractul"** (`/contract/<token>`) in **Window A**.
3. Review the prefilled contact & venue fields, optionally enter billing details, tick **all three confirmation checkboxes**, and click **Semnează și generează contractul PDF**.
4. Click **Descarcă contractul PDF**:
   - **Expected:** Downloads `contract-BA-XXXXXXXX.pdf` via a short-lived signed URL (`/api/v1/contracts/<id>/pdf?exp=...&sig=...`).
   - Open the PDF and verify light-mode A4 layout + proper Romanian comma-below diacritics (`ă, â, î, ș, ț`).
   - Check **Mailpit**: both `andrei@example.invalid` and `demo-ecou@example.invalid` received emails with the signed PDF attached.

---

### Scenario 6 — Admin Sign-In, Manual Avans Confirmation & Audit Trail
1. In **Window B (Incognito)**, visit `http://localhost:3000/login`.
2. Enter **`admin@example.invalid`** and click **Trimite-mi linkul**.
3. In **Mailpit**, open *"Autentificare pe BookingArtisti"*, copy the `/verify#<token>` link into **Window B**, and press **Continuă**.
4. Click **Rezervări** (`/dashboard/rezervari`) in the dashboard navigation bar, then click **Deschide →** on your `BA-XXXXXXXX` booking.
5. Under **Marchează avansul ca plătit**, enter payment reference `OP-TEST-001` and click **Marchează avansul ca plătit**:
   - **Expected:** Status badge turns green (**Confirmat**), the audit log at the bottom records `booking.inquiry_created` → `booking.confirmed_by_artist` → `booking.contract_signed` → `booking.avans_paid`, and `andrei@example.invalid` receives the final confirmation email.

---

### Scenario 7 — Artist Configurable Page (Booking Rules, Profile, Notifications & ICS Sync)

You can test the artist configuration page either **directly as the artist** (sees only their own profile) or **as an admin** (can switch between artists):

1. **Sign in to the Artist Configuration page (`/dashboard`):**
   - **As Artist (`demo-ecou@example.invalid`):** Open `/login` in **Window B (Incognito)**, submit `demo-ecou@example.invalid`, open the `/verify#<token>` link in Mailpit (`http://127.0.0.1:8025`), click **Continuă** → lands directly on Ecou Demo's configuration editor.
   - *(Or **as Admin:** while signed in as `admin@example.invalid`, open **Lista artiștilor** (`/dashboard`) → click **Ecou Demo**.)*
2. **Test Configurable Minimum Booking Duration (`Durată minimă pe rezervare`):**
   - Scroll to **Reguli de rezervare și notificări**.
   - Change **Durată minimă pe rezervare** from `Implicit (1 h)` to **`3 h`** and click **Salvează profilul**.
   - In **Window A**, reload `http://localhost:3000/artisti/demo-ecou` and click a green Saturday (`16:00 – 23:00`):
     - **Expected:** The default interval jumps to **`3 h`** (`16:00 – 19:00`), quick duration chips hide `1 h` and `2 h` (showing `3 h`, `4 h`, `Eveniment complet`), `Până la` cannot pick anything shorter than 3 hours, and `Durată minimă: 3 h` is displayed.
   - Switch **Durată minimă pe rezervare** back to **`Implicit (1 h)`** (or `2 h`) and save so your test artist stays ready.
3. **Test City Visibility, Notification Toggles & Waitlist Control:**
   - **Show gig city (`Arată orașul unui eveniment confirmat...`):** Toggle off on `Orbita Demo` and save → reload `/artisti/demo-orbita` and click the `Parțial disponibil` Saturday → the *"Deja ocupat în Brașov..."* line disappears (re-enable afterwards).
   - **WhatsApp toggle (`Oferă clienților butonul de WhatsApp...`):** Uncheck and save → any new inquiry for that artist hides the WhatsApp CTA on the share page (re-enable afterwards).
   - **Email alerts (`Primește notificări pe e-mail...`) & Waiting list (`Permite lista de așteptare...`):** Uncheck **Permite lista de așteptare** and save → pending days no longer display the waitlist signup form for that artist.
4. **Test Profile Picture & Multi-Letter Acronym Fallback:**
   - Before uploading a photo, notice the adaptive acronym in the left panel (`ED` for `Ecou Demo`; change display name temporarily e.g. to `Trupa Ecou Demo` to see `TED`).
   - Upload a JPEG/PNG/WebP under 4 MB, fill **Descrierea fotografiei** (required whenever a photo exists), click **Salvează profilul** → inspect on `/artisti/demo-ecou` (server re-encodes to 512×512 WebP with EXIF stripped).
5. **Test Outbound ICS Calendar Sync (`Sincronizare calendar (ICS)`):**
   - Scroll below the form to **Sincronizare calendar (ICS)** and click **Generează link calendar**.
   - Copy the `/api/v1/calendar/<token>/feed.ics` URL and open it in a browser tab or run:
     ```sh
     curl -i "PASTE_FEED_URL_HERE"
     ```
   - **Expected:** `200 OK` (`Content-Type: text/calendar; charset=utf-8`) containing `BEGIN:VCALENDAR`, your `BA-XXXXXXXX` event with `STATUS:CONFIRMED` and `LOCATION:Sibiu`, and **zero** client personal data (`Andrei Popescu`, email, phone, and `Sala Thalia` are absent).
   - Click **Revocă linkul** and refresh the feed URL — confirm it immediately returns **`404`**.
6. **Artist Isolation Security Check:**
   - While signed in as `demo-ecou@example.invalid`, try opening `demo-orbita`'s dashboard URL (`/dashboard/<orbita-uuid>`) — **Expected:** `404` (an artist can never view or edit another artist's configuration).

---

### Scenario 8 — Client "My Reservations" Portal (`/rezervarile-mele`)
1. In **Window A**, click **Rezervările mele** in the header (`http://localhost:3000/rezervarile-mele`).
   - **Expected:** Under **Vizualizate recent pe acest dispozitiv**, your `BA-XXXXXXXX` quick link is available in this tab for up to one hour.
2. Enter **`andrei@example.invalid`** in the email lookup form and click **Trimite linkul de acces**.
   - *(Try a non-existent email like `nobody@example.invalid` too — notice the message on screen is identical so nobody can probe which emails have bookings, while Mailpit receives zero emails for `nobody@example.invalid`.)*
3. Open the link sent to `andrei@example.invalid` in **Mailpit** (`/rezervarile-mele#<token>`):
   - **Expected:** Displays all bookings for `andrei@example.invalid`, status badges, schedule, **Descarcă contractul PDF**, and any waiting list entries.

---

### Scenario 9 — Waiting List, FIFO Promotion & Scheduled Cron Jobs
1. **Create a Pending (`În așteptare`) day:**
   - In **Window A**, open `http://localhost:3000/artisti/demo-ecou`, pick an **unbooked green Saturday**, select the **full day** (`16:00` – `23:00`), and submit an inquiry as `holder@example.invalid`.
2. **Join the waiting list:**
   - Re-open `http://localhost:3000/artisti/demo-ecou` and click that same Saturday — it is now dashed yellow (**În așteptare**).
   - Confirm the right panel says *"Ești primul pe lista de așteptare pentru această zi"* and shows **Intră pe lista de așteptare**.
   - Fill in `Elena Munteanu`, `elena@example.invalid`, `+40722555666` and click **Înscrie-mă pe lista de așteptare**.
3. **Verify email:**
   - In **Mailpit**, open the verification email sent to `elena@example.invalid`, open `/lista-asteptare/confirma#<token>`, and click **Confirmă înscrierea**.
4. **Trigger automatic FIFO promotion (two ways):**
   - **Way A (Artist declines/cancels):** In **Window B** (`/dashboard/rezervari`), open `holder@example.invalid`'s inquiry and click **Refuză solicitarea**.
   - **Way B (Cron sweep):** If a hold expires, trigger the cron sweep from your terminal using `CRON_SECRET` from `.env`:
     ```sh
     CRON_SECRET_VAL=$(grep '^CRON_SECRET=' .env | cut -d= -f2-)

     # 1. Without token -> must return 401 Unauthorized
     curl -i http://localhost:3000/api/v1/cron/sweep

     # 2. With valid Bearer token -> returns 200 JSON summary
     curl -i -H "Authorization: Bearer ${CRON_SECRET_VAL}" http://localhost:3000/api/v1/cron/sweep
     curl -i -H "Authorization: Bearer ${CRON_SECRET_VAL}" http://localhost:3000/api/v1/cron/retention
     ```
5. **Claim the offer:**
   - Check **Mailpit**: `elena@example.invalid` immediately received *"S-a eliberat un interval la Ecou Demo!"* with an exclusive 24-hour claim link (`/lista-asteptare/revendica#<token>`).
   - While Elena's offer is open, nobody else can book that range (guarded by the Postgres exclusion constraint).
   - Open Elena's claim link in **Window A**, fill event city `Cluj-Napoca`, and click **Revendică și trimite solicitarea** — it converts atomically into a live inquiry!
6. **Dashboard waitlist view:**
   - In **Window B**, click **Listă de așteptare** (`/dashboard/lista-asteptare`) to inspect entries and test **Oferă prioritar** (manual audited override).

---

## 4. Running the Full Automated Test Suite

Run every check that GitHub Actions CI runs on push:

```sh
# 1. Translation parity (RO & EN key sets must match 100%)
npm run check:messages

# 2. Next.js route typegen + strict TypeScript check
npm run typecheck

# 3. ESLint (zero warnings allowed)
npm run lint

# 4. Unit tests (availability, DST cutoffs, intervals, schemas, ICS, rate limits)
npm test

# 5. Database integration tests (GiST overlap referee, 2-client concurrency race, M5/M6/M7 lifecycles)
npm run test:db

# 6. WordPress import dry-run check
npm run import:wp -- --file=docs/wordpress-export.example.json --dry-run

# 7. Production build
npm run build

# 8. End-to-end Playwright browser tests (desktop + mobile Chromium)
npx playwright install chromium
npm run test:e2e
```

To watch Playwright tests interactively step by step in a visual browser runner:

```sh
npx playwright test --ui
```

---

## 5. Resetting Data & Troubleshooting

- **Refresh demo fixtures:**
  ```sh
  npm run db:seed
  ```
- **Page fails to load / `/api/v1/health` shows `503`:**
  - Postgres stopped after a reboot. Start Docker (`docker compose up -d db mailpit`) or start local Homebrew Postgres:
    ```sh
    /opt/homebrew/opt/postgresql@17/bin/pg_ctl -D .pg-local -l .pg-local/server.log -o "-p 55442 -k $(pwd)/.pg-local" start
    ```
- **Emails don't appear in Mailpit:**
  - Make sure Mailpit is running on `http://127.0.0.1:8025` and `MAILPIT_URL=http://127.0.0.1:8025` is set in `.env` (with `RESEND_API_KEY=` left blank locally).
- **Testing real cloud integrations (Staging / Vercel / Resend / Turnstile / Apple & Google Calendar):**
  - Follow Section 2B of [docs/RUNBOOK.md](RUNBOOK.md).

## Post-MVP revision

Regression targets include 320/360/375/390/768/1024/1440px, both locales and themes, keyboard-only and 200% zoom. Ask five inexperienced visitors to identify each primary action in three seconds and send an inquiry unaided. Require four successes and universal understanding that no payment or confirmation occurred.

### Local release checks

Use a fresh disposable PostgreSQL 17 database with `ALLOW_DEMO_DATA=true`. Keep Resend, remote storage and external provider credentials empty. Playwright starts the app on port 3100 and its test inbox on 38179. Stop other processes using those ports first.

```sh
npm run check:messages
npm run typecheck
npm run lint
npm test
npm run db:migrate
npm run db:seed
npm run db:seed
npm run test:db
npm run search:reindex
npm run benchmark:search
npm run build
npm run test:e2e
```

The benchmark inserts 500 fictional performers in a transaction, measures 20 warm requests per case and rolls back. The date test includes the real weekly schedule and availability engine. It measures service latency on the local database. Run it in isolation to compare releases.

### Exercise the optional paths

Run the following once per fresh test database after the build. The callback address is a fixture. The test stops at the returned code and never navigates to that address. The local Ask adapter requires loopback and demo mode.

```sh
export BETTER_AUTH_URL=http://localhost:3100
export AI_ASK_ENABLED=true ASK_DEMO=true
export TEST_AGENCY=true MCP_ENABLED=true MCP_WRITES_ENABLED=true
npm run agency:register -- ChatGPT https://example.invalid/return
npm run test:e2e -- --project=desktop artists.spec.ts search.spec.ts
```

The agency test authorizes a separate client using S256, checks discovery, submits a profile proposal, verifies that the profile stays unchanged before approval, checks replay and a stale revision, then revokes access. Database tests cover racing booking approvals, missing private details and a confirmed-event cancellation attempt.

### Manual acceptance

1. On the homepage check that catalogue search appears first. When Ask is enabled, try **Nuntă** below it. In the catalogue search keep **România**, select **Cluj** as the county and choose an upcoming Saturday. Check the same results in English and reload the URL. Change to a weekday, clear filters and check that all fields reset.
2. Open a card from the partially booked Saturday. Check the selected day, visible gig city, travel restrictions and prefilled destination. Select **Seară** only if 18–23 fits. Check a shortened day, two non-contiguous free periods, an overnight date and both DST transitions.
3. Try a published gallery using keyboard navigation. Escape must close the viewer. Unpublish the artist and check the profile and photo endpoints in a new anonymous session. Allow for the five-minute public image cache.
4. Force a provider timeout and a burst challenge in staging. Confirm that search remains usable and no inquiry, notification or hold is created by Ask.
5. Exercise the consent screen in each external client with a staging admin. Reject a proposal, let one expire, and compare the audit trail after an approved change. A second user, a revoked connection and an artist account must all be unable to approve it.
