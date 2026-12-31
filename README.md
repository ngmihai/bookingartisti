# BookingArtisti.com

Phase 1 MVP (M1–M7 complete): artist profiles & availability engine, WhatsApp
(`wa.me`) inquiries guarded by a Postgres GiST exclusion constraint, artist
confirmation links, configurable click-through contracts with AES-256-GCM
sensitive fields and light-mode Romanian PDFs, manual avans (`markAvansPaid()`),
client "My bookings" portal, waiting list with FIFO promotion & scheduled
sweep/retention jobs, outbound RFC 5545 ICS feeds per artist, legacy WordPress
redirects & import CLI, and production security headers.
See [the plan](docs/PLAN.md), [step-by-step testing guide](docs/HOW_TO_TEST.md),
[operations & staging runbook](docs/RUNBOOK.md), and [agent instructions](AGENTS.md).

## Local setup

Use Node.js 24, npm 11 and Docker Compose v2. The app can render without a
database. For the full setup:

```sh
npm ci
cp .env.example .env
```

Replace both occurrences of `replace-me` in `.env` with the same local,
URL-safe password **before** starting Postgres. Set `BETTER_AUTH_SECRET` to
the output of `openssl rand -hex 32`. Keep `.env` out of Git.

```sh
docker compose up -d --wait db mailpit
npm run db:migrate
npm run db:seed
npm run dev
```

Open [Romanian artists](http://localhost:3000/artisti), [English artists](http://localhost:3000/en/artists),
or [My bookings](http://localhost:3000/rezervarile-mele).
The home page links there. Only artists with `is_public` are listed; admins can
publish or unpublish a profile from the artist editor, while artists edit drafts.
The fictional seed publishes both demo artists. An artist can configure gig-city
visibility, email alerts, the WhatsApp inquiry button, and the waiting list from
the profile editor; the venue and client never appear publicly. Pending days (and
confirmed-full days when enabled) allow joining the waiting list with email
verification, showing only the count of verified people ahead. The calendar shows
a 4-status legend, uses `Europe/Bucharest` times, and covers the current Bucharest
month plus the following 12 months.
The theme follows the operating system until a visitor chooses a preference.
The switcher saves visitor preferences in localStorage and signed-in
preferences on the current user's database row.

## Artist access

1. Open [Sign in](http://localhost:3000/en/login) and enter `admin@example.invalid`
   from the fictional seed. Read the message in [local Mailpit](http://127.0.0.1:8025).
   Use the same hostname and port as `BETTER_AUTH_URL` in your browser.
2. Open the link in the browser profile that requested it to go directly to the
   dashboard. Other browsers, invitations and account switches require a click.
   Links are single-use, expire in 15 minutes and can be requested once per minute.
   The token travels in a URL fragment. A GET never redeems it.
3. Invite a fictional address with a unique profile slug. For the artist flow,
   open the invitation from Mailpit in a separate browser profile. An admin can
   resend pending invitations; unknown addresses cannot register themselves.
4. Save the private draft with just a display name. Add RO/EN bios, genre tags,
   base city and links as needed. Profile pictures require a description. The server
   verifies JPEG, PNG or WebP (4 MiB, 20 MP maximum), decodes and crops to a
   512px square and removes metadata. Local demo photos stay in `.local-media/`.
   If someone else saves first, copy your pending edits and reload before
   saving again. The editor will not overwrite a newer revision.

For a hosted environment, migrate the database, omit `ALLOW_DEMO_DATA` and
`MAILPIT_URL`, set `BETTER_AUTH_URL` to the HTTPS origin and use a separate
`BETTER_AUTH_SECRET`, `CONTRACT_ENCRYPTION_KEY`, and `CRON_SECRET`. Supply
`RESEND_API_KEY`, a verified `EMAIL_FROM` address and `BLOB_READ_WRITE_TOKEN`
for a **private** Vercel Blob store. Vercel Cron invokes `/api/v1/cron/sweep`
(every 15 minutes) and `/api/v1/cron/retention` (daily) with
`Authorization: Bearer $CRON_SECRET`.
Disable email link tracking to preserve the sign-in fragment. To provision an
admin, set `ADMIN_EMAIL` privately in the operator environment and run
`npm run admin:create` once. It refuses to promote an existing account. Never
seed a hosted production database.

`docker compose stop db mailpit` stops both services without deleting database data.
An isolated PostgreSQL 17 development database also works: set `DATABASE_URL`
to its direct connection URL and skip Compose. The migration user must be
able to install `btree_gist`. Do not use a production database for seeding
or tests. `ALLOW_DEMO_DATA=true` is for development and CI only.

## Availability engine

`loadAvailability(db, actor, artistId, eventDate, { now, city })` in
`src/server/booking/load-availability.ts` reads one artist's schedule. Pass a
server-verified artist or admin; missing and inaccessible artists return
`null`. The last argument is optional. `eventDate` is `YYYY-MM-DD` in
Europe/Bucharest; `now` and the returned half-open `free` ranges use epoch
milliseconds. The result also includes `status`, `minGigMinutes` and
`slotStepMinutes`. This is a read, not a reservation.

- An event day ends at the **next date's** cutoff. Temporal shifts nonexistent
  clocks forward and uses the first occurrence of repeated clocks. Cutoffs
  are minute-precision from 00:00 through 11:59. Lead and advance limits are
  inclusive counts of event dates.
- Weekly hours use ISO weekdays and inclusive validity dates. Working
  intervals combine; breaks subtract. Two null times denote the full event
  day. A date override replaces the pattern: `available` opens the whole
  day, `blocked` closes it, `custom_intervals` uses only its UTC intervals.
- Start times follow the step from each opening. An interval is returned
  only if a minimum gig fits. Existing blocked ranges already include that
  booking's own before and after buffers. The new gig must still fit setup
  before and teardown after without touching the inside of a stored block.
  Allow additional transfer time between gigs on the same day when the
  requested `city` differs; that travel is not stored on the booking.
  Date settings override artist settings, then global defaults; zero is
  explicit, null inherits.
- Soft statuses (`inquiry`, `held`, `contract_signed`, and active `waitlist_offer`
  draft reservations) block time only while an unreleased hold exists. Confirmed
  bookings always count. If soft holds remove the last fit, the result is `pending`.
  If no gig fits even without them, it is `unavailable`.
- The seeded artist `demo-orbita` has two Saturdays with 16:00–18:00 and
  20:00–23:00 free. `DEMO-LIVE` makes one `partial`; `DEMO-INQUIRY` leaves
  the other `available`.

## Migrations and fixtures

- Edit `src/server/db/schema.ts`, then run `npm run db:generate -- --name=description`.
  Use `npm run db:generate -- --custom --name=description` for hand-written
  SQL. Review and commit SQL and metadata together. Never edit an applied migration.
- Run `npm run db:migrate` separately from app startup. The initial migrations
  create the schema and global settings, enforce half-open `tstzrange` slots,
  exclude overlapping active blocks for one artist, and protect the audit log.
  Use a separate, non-owner runtime role with only SELECT and INSERT on
  `audit_log` when provisioning a hosted database.
- `npm run db:seed` inserts fictional users, two artists and Saturday hours
  (ISO weekday 6, Europe/Bucharest). It refreshes the dates of the reserved
  `DEMO-LIVE` partial day and `DEMO-INQUIRY` fixture and renews the inquiry
  hold. Rerun it before database tests on an older development database.
- `npm run import:wp -- --file=docs/wordpress-export.example.json --dry-run`
  validates a WordPress JSON export without writing to Postgres; omit
  `--dry-run` to import artists and confirmed bookings idempotently.
- Add legacy WordPress URL redirects in `config/redirects.json` and follow
  [docs/RUNBOOK.md](docs/RUNBOOK.md) for staging tests and Hostinger DNS cutover.

## Checks

After migrating and seeding:

```sh
npm run check:messages
npm run typecheck
npm run lint
npm test
npm run test:db
npm run build
npx playwright install chromium
npm run test:e2e
```

The Playwright suite starts the production build on `localhost:3100`. It checks
both languages, manual and system themes, persistence and the first content frame
without hydration on desktop and mobile Chromium. The artist flow uses a
desktop admin and mobile artist, an in-memory inbox on `127.0.0.1:38179`,
local photo storage and an ephemeral auth secret. It deliberately fails the
first invitation delivery to exercise resend, so one delivery failure is
expected in the server output. It requires a seeded test
database and `ALLOW_DEMO_DATA=true`, not live provider credentials.
GitHub Actions runs the checks on pushes and pull requests with fresh Postgres.

## Provisional defaults

These are not business decisions. The locale prefix is `as-needed` in
`src/i18n/routing.ts` pending the URL audit. Database hosting is undecided;
Better Auth uses the existing database. `global_settings` starts with a 04:00 cutoff, 24-hour inquiry,
72-hour avans hold, 24-hour claim, 60-minute minimum, 30-minute step and
zero before, after and travel buffers. The exclusion constraint implements **exclusive** inquiries;
supporting multi-inquiry mode requires a new migration before enabling it.
