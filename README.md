# BookingArtisti.com

M2: invite-only accounts and private artist profiles on the Next.js,
TypeScript, Tailwind, next-intl and Drizzle/Postgres foundation.
The public page remains a bilingual placeholder.
See [the plan](docs/PLAN.md) and [agent instructions](AGENTS.md).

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

Open [Romanian](http://localhost:3000/) or [English](http://localhost:3000/en).
The theme follows the operating system until a visitor chooses a preference.
The switcher saves visitor preferences in localStorage and signed-in
preferences on the current user's database row.

## Artist access

1. Open [Sign in](http://localhost:3000/en/login) and enter `admin@example.invalid`
   from the fictional seed. Read the message in [local Mailpit](http://127.0.0.1:8025).
   Use the same hostname and port as `BETTER_AUTH_URL` in your browser.
2. Open the link and press Continue. The link expires in 15 minutes and can be
   used once. The token travels in a URL fragment and is submitted only on
   confirmation. Each account can request one link per minute.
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
`BETTER_AUTH_SECRET`. Supply `RESEND_API_KEY`, a verified `EMAIL_FROM`
address and `BLOB_READ_WRITE_TOKEN` for a **private** Vercel Blob store.
Disable email link tracking to preserve the sign-in fragment. To provision an
admin, set `ADMIN_EMAIL` privately in the operator environment and run
`npm run admin:create` once. It refuses to promote an existing account. Never
seed a hosted production database.

`docker compose stop db mailpit` stops both services without deleting database data.
An isolated PostgreSQL 17 development database also works: set `DATABASE_URL`
to its direct connection URL and skip Compose. The migration user must be
able to install `btree_gist`. Do not use a production database for seeding
or tests. `ALLOW_DEMO_DATA=true` is for development and CI only.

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
zero buffers. The exclusion constraint implements **exclusive** inquiries;
supporting multi-inquiry mode requires a new migration before enabling it.
