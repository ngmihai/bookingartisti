# BookingArtisti.com — Launch, Operations & Integration Testing Runbook

For first deployment follow [the Vercel checklist](VERCEL.md).

Operational guide for running BookingArtisti Phase 1 (MVP) across **Local**, **Staging (Preview)**, and **Production**, plus DNS cutover without disturbing email.

---

## 1. How environments work (industry standard)

Never test integrations directly against live customer data. Use three isolated tiers:

| Tier | Purpose | Database | Email | File storage | Turnstile |
| --- | --- | --- | --- | --- | --- |
| **1. Local** (`localhost:3000`) | Daily dev & full flow rehearsal | Local Postgres 17 (`ALLOW_DEMO_DATA=true`) | Mailpit (`http://127.0.0.1:8025`) — catches every email locally, sends nothing externally | `.local-media/` | Disabled (blank keys) |
| **2. Staging / Preview** (Vercel Preview URL or `staging.bookingartisti.com`) | Safe testing with real cloud services & test accounts | Separate Neon branch or separate Supabase staging project (`ALLOW_DEMO_DATA` unset) | Real Resend account + test inbox(es) (e.g., `+artist@gmail.com`, `+client@gmail.com`) | Separate **private** Vercel Blob staging store | Cloudflare Turnstile **official test keys** (or real staging keys) |
| **3. Production** (`https://bookingartisti.com`) | Live artists & clients | Managed Postgres production DB with non-owner runtime role (`ALLOW_DEMO_DATA` unset) | Resend with verified `bookingartisti.com` SPF/DKIM/DMARC | Separate **private** Vercel Blob production store | Real Cloudflare Turnstile production site/secret keys |

---

## 2. Testing every integration yourself (hands-on roadmap)

### A. Local end-to-end testing (0 cloud accounts needed)
1. Start Postgres & Mailpit (or run local Mailpit alongside Postgres):
   ```sh
   docker compose up -d --wait db mailpit
   npm run db:migrate
   npm run db:seed
   npm run dev
   ```
2. Open Mailpit at `http://127.0.0.1:8025` in one browser tab and `http://localhost:3000` in another.
3. **Admin & Artist auth:** Visit `/login`, enter `admin@example.invalid` (or `demo-ecou@example.invalid`), then open the link from Mailpit in the requesting browser profile. Check that the dashboard opens automatically. Repeat in a separate browser profile with a fresh link and verify that it requires confirmation.
4. **Booking happy path:** In an incognito window, open `/artisti/demo-ecou`, pick a free Saturday, submit an inquiry with any fake email (e.g. `client1@example.invalid`). Watch all three emails (artist confirm/decline link, admin alert, client confirmation) arrive in Mailpit.
5. **Confirm -> Contract PDF -> Manual Avans:**
   - Open the artist's confirm link from Mailpit and press **Confirm booking**.
   - Open the client's contract link from Mailpit, fill the form, tick all 3 boxes, download the generated PDF, and verify Romanian diacritics (`ă, â, î, ș, ț`).
   - Open `/dashboard/rezervari`, click the booking, click **Mark avans as paid**.
6. **Client "My Reservations":** Open `/rezervarile-mele`, enter `client1@example.invalid`, open the 15-minute link from Mailpit, verify bookings and PDF download appear.
7. **Waiting list & Cron jobs:**
   - Pick a pending day, join the waiting list, verify via Mailpit link.
   - Trigger the sweep locally with your `.env` `CRON_SECRET`:
     ```sh
     curl -i -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/v1/cron/sweep
     curl -i -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/v1/cron/retention
     ```
8. **Outbound ICS feed:** Open `/dashboard` -> artist profile -> **Calendar sync (ICS)** -> click **Generate calendar link**, open the URL in browser or curl it, confirm `STATUS:CONFIRMED` / `STATUS:TENTATIVE` and zero PII.

### B. Staging testing with real external providers
1. **Managed Postgres (Neon or Supabase):**
   - Create one project; use a `staging` branch (Neon) or separate staging project (Supabase).
   - Run `DATABASE_URL=... npm run db:migrate` and `ADMIN_EMAIL=you@yourdomain.com DATABASE_URL=... npm run admin:create`.
   - Create 1–2 fictional test artists using Gmail plus-addressing (`yourname+artist@gmail.com`) so all test emails land in your inbox clearly tagged.
2. **Resend (Email):**
   - Verify your sending domain (or a subdomain like `mail.bookingartisti.com`) and **turn off Resend click/open tracking** so `#token` fragments in magic links and action links are never stripped.
   - Test both RO and EN emails, including PDF attachments on signed contracts.
3. **Vercel Blob (Private storage for contract PDFs & profile photos):**
   - Create a **Private** Blob store in Vercel and link `BLOB_READ_WRITE_TOKEN` to Staging.
   - Upload an artist photo (verify 512px WebP & stripped EXIF) and sign a contract (verify signed `/api/v1/contracts/:id/pdf` downloads properly and expires after 5 minutes).
4. **Cloudflare Turnstile (Bot protection):**
   - Cloudflare publishes official always-pass and always-fail dummy keys for testing:
     - Always passes: site key `1x00000000000000000000AA`, secret `1x0000000000000000000000000000000AA`
     - Always blocks: site key `2x00000000000000000000AB`, secret `2x0000000000000000000000000000000AA`
   - Test both pass and fail modes before setting real production Turnstile keys.
5. **WhatsApp (`wa.me`):**
   - Set a test artist's `whatsappPhone` to your own phone number in international E.164 format (`+407...`), submit a test inquiry from mobile Safari/Chrome, tap **Send on WhatsApp**, and verify the prefilled Romanian/English message opens cleanly.
   - Toggle **Show WhatsApp button** off on the artist profile and verify the CTA disappears cleanly.
6. **Apple Calendar & Google Calendar (ICS subscription):**
   - Subscribe to the Staging HTTPS `feed.ics` URL in Apple Calendar (`File -> New Calendar Subscription...`) and Google Calendar (`Other calendars -> From URL`).
   - Confirm events appear with accurate Bucharest times, no client personal data, and update after status changes (note: Google Calendar refreshes every ~12–24h; Apple Calendar can be manually refreshed with `Cmd+R`).
7. **Vercel Cron:**
   - Set `CRON_SECRET` in Vercel Environment Variables (`openssl rand -hex 32`).
   - Verify `vercel.json` schedules appear in Vercel -> Project -> Cron Jobs, and click **Run** (or invoke with `Authorization: Bearer $CRON_SECRET`) to confirm `200 OK` JSON summaries.

---

## 3. WordPress data migration & redirects

1. Export artists and upcoming confirmed bookings into the JSON structure shown in `docs/wordpress-export.example.json`.
2. Always validate with `--dry-run` first:
   ```sh
   npm run import:wp -- --file=export.json --dry-run
   ```
3. Run the real import (safe to re-run — skips existing booking references and reports any exclusion-constraint overlaps in `bookingOverlaps` without logging PII):
   ```sh
   npm run import:wp -- --file=export.json
   ```
4. Add any legacy WordPress URLs worth preserving to `config/redirects.json` (`source`, `destination`, `permanent: true`). Next.js serves them as permanent redirects automatically.

---

## 4. Production environment & Hostinger DNS cutover

### Required production environment variables
- `DATABASE_URL` — direct/pooled Postgres 17 connection URL (runtime role must NOT be DB owner; grant `SELECT, INSERT` only on `audit_log`).
- `BETTER_AUTH_URL` — `https://bookingartisti.com` (must be HTTPS).
- `BETTER_AUTH_SECRET` — `openssl rand -hex 32`.
- `CONTRACT_ENCRYPTION_KEY` — `openssl rand -hex 32` (back up securely in a password manager; losing it makes encrypted ID fields unreadable).
- `CRON_SECRET` — `openssl rand -hex 32`.
- `MAIL_LINK_SECRET` — generate separately with `openssl rand -hex 32`.
- `RESEND_API_KEY` and verified `EMAIL_FROM` (e.g., `rezervari@bookingartisti.com`).
- `BLOB_READ_WRITE_TOKEN` — **Private** Vercel Blob store token.
- `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`.
- Optional: `AGENCY_WHATSAPP_PHONE` (`+407...`).
- **Omit** `ALLOW_DEMO_DATA` and `MAILPIT_URL` in production!

### Non-owner Postgres role hardening (recommended before go-live)
Run migrations with a privileged migration role (`npm run db:migrate`), then point the Vercel runtime `DATABASE_URL` at a restricted app role:
```sql
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE audit_log FROM app_runtime;
GRANT SELECT, INSERT ON TABLE audit_log TO app_runtime;
```

### Hostinger DNS cutover (CRITICAL: do NOT touch mail records!)
1. **Before cutover:** Screenshot and back up all existing DNS records in Hostinger (`MX`, `TXT` for `SPF`, `DKIM`, `DMARC`). Lower TTL of the root `A` and `www` `CNAME` records to 300s 24 hours before switching.
2. **Add domain in Vercel:** Add `bookingartisti.com` and `www.bookingartisti.com` in Vercel -> Project -> Domains.
3. **Update ONLY web records in Hostinger:**
   - Update `@` (`A` record) to the exact IP Vercel displays.
   - Update `www` (`CNAME` record) to the exact target Vercel displays.
   - **Leave ALL `MX`, `SPF`, `DKIM`, `DMARC` records completely untouched.**
4. **Post-cutover smoke checks:**
   - `curl -i https://bookingartisti.com/api/v1/health` -> `200 {"ok":true,"db":"up"}`
   - `curl -i https://bookingartisti.com/robots.txt` & `/sitemap.xml` -> `200`
   - `curl -I https://bookingartisti.com/artisti` -> verify `Strict-Transport-Security`, `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`
   - Send a test email to & from your existing domain mailbox to confirm mail delivery is uninterrupted.

---

## 5. Solo-maintainer operations & incident response

- **Logs:** Review Vercel Runtime Logs. Application errors log only `{ requestId }`, `{ outboxId }`, or `{ userId }` — never client PII or tokens.
- **Failed emails:** Query `SELECT id, kind, status, attempts FROM notification_outbox WHERE status = 'failed';`. The `/api/v1/cron/sweep` job retries failed items up to 5 times automatically.
- **Compromised tokens:**
  - Artist ICS feed: rotate or revoke immediately in `/dashboard/<artistId>` -> **Calendar sync (ICS)**.
  - Client booking share link: rotate immediately in `/dashboard/rezervari/<bookingId>`.
  - Cron secret: rotate `CRON_SECRET` in Vercel Environment Variables and redeploy.
- **Rollback:** Promote the previous known-good deployment instantly in Vercel -> Deployments. Database migrations are additive; never edit or drop an applied migration.

## Post-MVP revision

Roll out discovery first. Enable AI_ASK_ENABLED, MCP_ENABLED and MCP_WRITES_ENABLED independently after preview validation. Keep artist MCP and confirmed cancellations disabled. Disable the affected flag first on incident. Retain all bookings and audit history.

### Upgrade from 0009

Use an isolated restored copy and a non-logging migration role. Preflight active waitlist duplicates by grouping artist, day and normalized phone or canonical email with the normalization in 0010. Review duplicates privately before running the migration. Resolve via the normal audited withdrawal workflow. Never dump contacts into build logs.
Provision MAIL_LINK_SECRET independently of authentication and contract secrets before deployment. Drain old outbox retries. With data-owner authorization remove legacy links from delivered payloads using `UPDATE notification_outbox SET payload = payload - 'links' WHERE status = 'sent' AND payload ? 'links'`. Do not rotate the delivery key while retries are pending. The 23-hour retry deadline requires manual review of older unsent messages. Outside Vercel configure TRUSTED_IP_HEADER only behind an ingress that overwrites that header.
Publish an approved contract version per locale with approved_by and approved_at before production signing. Set pdf_retention_until only under an approved document retention policy. Sensitive values never enter emailed PDFs.

### Stage 1. Discovery

Back up the database and rehearse the upgrade on a restored copy. The migration role needs `btree_gist` and `pg_trgm`. Apply migrations 0010–0016 together with `npm run db:migrate` before starting the new application. Leave all AI flags off. Never run the demo seed against production.

- Compare booking and slot counts with the backup. Expect two search documents per artist. Profile and genre triggers maintain them. Run `npm run search:reindex` after a bulk import or reference-data repair.
- Set a performer type, event suitability and a positive featured rank on selected public artists. Check that the agency has rights to every photograph. An artist without a photo gets cover art. A roster without featured ranks still supports search.
- Check `GET /api/v1/artists` with `locale`, `q`, `genre`, `city`, `date` and `page`. Use a genre key or a category such as `type-live_band`. Pages default to 12 items and allow up to 24 via `limit`. Compare with `GET /api/v1/artists/{slug}/availability?date=YYYY-MM-DD&city=Cluj`. Both interpret dates in Romania and return time ranges in epoch milliseconds.
- Verify both Turnstile keys and the authenticated proxy header. Missing trusted IP information shares one rate bucket across visitors. Check email retries, calendar cancellations and manual deposit recording in staging.

### Stage 2. Read-only Ask

Configure an approved HTTPS chat completions endpoint in `ASK_ENDPOINT`, its model in `ASK_MODEL` and its server-only key in `ASK_API_KEY`. It must accept JSON object output. Keep `ASK_DEMO=false` and `ALLOW_DEMO_DATA=false` outside local development. Set `AI_ASK_ENABLED=true` only after a staging test.

The server accepts 600 characters and forwards recognized terms only. It allows one model request per turn with a five-second timeout and 250 output tokens. Unknown terms can be lost. The application assembles cards from public search results. The browser keeps the current filters. No chat transcript is stored. Fixed windows allow five turns per conversation in 20 minutes and ten requests per IP in ten minutes. A fourth request within the minute needs Turnstile.

The proposed daily allowance is 500 cents with a reservation of 5 cents per provider call. Set `ASK_MAX_CALL_CENTS` at or above the approved model's maximum cost per call and `ASK_DAILY_CENTS` to the approved daily ceiling. This is a conservative reservation counter in Bucharest time. Configure a separate billing limit with the provider. Test rejection of unsafe inputs, empty results and provider failure. Switch off `AI_ASK_ENABLED` to restore conventional search immediately after redeployment.

### Stage 3. Agency reads

Set `BETTER_AUTH_URL` to the exact public HTTPS origin. Confirm that each target client supports a pre-registered public OAuth client, authorization code with S256 PKCE, a resource parameter, and the scopes below. Obtain the exact HTTPS callback from each client configuration. Register each once on the selected database.

```sh
npm run agency:register -- ChatGPT "$CHATGPT_CALLBACK"
npm run agency:register -- Claude "$CLAUDE_CALLBACK"
```

| Configuration | Value |
| --- | --- |
| Client IDs | `bookingartisti-chatgpt` and `bookingartisti-claude` |
| Resource and Streamable HTTP endpoint | `<origin>/api/mcp` |
| Issuer | `<origin>/api/auth` |
| Resource metadata | `<origin>/.well-known/oauth-protected-resource/api/mcp` |
| Authorization server metadata | `<origin>/.well-known/oauth-authorization-server/api/auth` |
| Required scope | `agency:read` |
| Optional scopes | `offline_access` for refresh and `agency:propose` for reviewed changes |

Set `MCP_ENABLED=true` and leave `MCP_WRITES_ENABLED=false`. Test with a verified active admin. Access tokens last 15 minutes and refresh tokens last seven days. No public registration, shared admin keys or artist grants are enabled. Revoke a connection in **Dashboard → AI connections** and verify that the old bearer receives HTTP 401. Keep unverified clients disabled until an end-to-end staging run succeeds.

### Stage 4. Reviewed changes

Grant `agency:propose` and enable `MCP_WRITES_ENABLED` for the pilot. Each proposal includes a UUID `idempotency_key`, a short non-personal reason and a typed `change`. Check the before and after values, affected artist, local hours, amounts in minor currency units and notification consequences. A proposal expires after 15 minutes. The initiating admin must explicitly approve it at `/dashboard/agency` and enter any contact details there. A share URL is visible only to the reviewer. Treat it as private.

The dashboard click executes the domain transaction. `commit_booking` retrieves its receipt with the proposal ID and original key. Repeat the identical tool arguments for other receipts. A changed request requires a new key. Booking confirmations still require a signed contract and manual recording of an agreed deposit. Confirmed-event cancellation stays blocked through MCP. For an incident disable writes, revoke affected connections, inspect audit IDs and pending outbox IDs, then decide whether to disable the endpoint. Do not copy prompts, bearer values, callbacks or client details into incident logs.
