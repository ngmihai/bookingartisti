# AGENTS.md — BookingArtisti.com

Standing rules for any coding agent working in this repository. **Read `docs/PLAN.md` first.** It is the source of truth for the product, the data model, the state machine and the milestones. **Ask before deviating from it**, and record any agreed deviation in `docs/PLAN.md`.

## Project

A booking site for an artist booking agency in Romania. A client picks an artist, a date and hour intervals and sends a WhatsApp inquiry. The artist confirms, the client signs a contract and pays an avans (deposit). Phase 1 is the baseline. The approved post-MVP scope is R0–R10 in docs/PLAN.md. Keep the catalogue exclusively for curated music and stage performers.

## Stack and conventions

- **Framework:** Next.js App Router, TypeScript with `"strict": true`. No `any` without a written reason.
- **Styling and theme:** Tailwind CSS with next-themes (class strategy) and CSS variables as design tokens. Light and dark mode, default follows the system setting (`prefers-color-scheme`). Show only Light and Dark, preselect the resolved OS theme until a manual choice is made. The choice is remembered in a cookie or localStorage, and in `users.theme_preference` for logged-in users. No flash of the wrong theme on load. Emails and contract PDFs always stay light.
- **i18n:** next-intl with `ro` as the default locale and `en` as the second. Message files `messages/ro.json` and `messages/en.json` in the repo. Never hard-code UI strings. ICU plurals, no string concatenation. Keep the key sets of both files identical (CI check).
- **Database:** Postgres (Neon or Supabase, decision pending; develop against local Postgres in Docker or a dev branch). ORM: Drizzle, plus hand-written SQL migrations for range types and the exclusion constraint.
- **Migrations:** every schema change is a committed migration. Never edit an applied migration; add a new one.
- **Seed data:** provide a seed script with fictional artists, availability rules and bookings, including partly booked days and pending inquiries. Never use real personal data.
- **Validation:** Zod schemas shared by forms, Server Actions and route handlers.

## Architecture rules

- **One booking service layer.** All booking rules live in a server-side domain layer (for example `src/server/booking/`). Server Actions and route handlers (`/api/v1`) are thin: validate input, check the actor, call the service, return the result. No booking logic in components, actions or route handlers.
- **The database is the referee.** Overlaps are prevented by the Postgres exclusion constraint on `booking_slots.blocked_range` (see PLAN.md section 3). Never rely on a pre-check in app code alone. Map SQLSTATE `23P01` to a "slot taken" result and offer the waiting list.
- **State transitions** follow the state machine in PLAN.md section 5: `draft → inquiry → held → contract_signed → confirmed → completed`, with declined, expired and cancelled paths. Every transition runs in one transaction and writes to the append-only `audit_log`.
- **Payments:** the only way a booking becomes `confirmed` is `markAvansPaid(bookingId, source)`. In the MVP the source is `manual` (admin or artist clicks "mark as paid"). Keep the `PaymentProvider` interface so Stripe can plug in later.
- **Jobs:** expiry of inquiries and holds, waitlist promotion and the retention job are idempotent and safe to run twice. Free stale holds lazily in the write path as well as in the sweep.

## Time

- Store all instants in UTC (`timestamptz`, `tstzrange`). Display and interpret everything in `Europe/Bucharest`.
- An event day runs from one cutoff to the next (default 04:00). Precedence: per-date override, then artist setting, then global default.
- Never compute a day as "start + 24h". Build boundaries from the local date and cutoff with an IANA-aware library (Luxon or Temporal). Ranges are half-open `[start, end)`.
- Test the DST switch days (last Sunday of March and of October).

## Scope guardrails for the MVP

- **No Stripe** or any payment integration. The avans is marked paid manually through `markAvansPaid()`.
- **No Sentry** or other error-tracking service. Rely on Vercel's built-in logs. The audit log stays, because it is booking data.
- AI is limited to anonymous read-only artist discovery and authenticated agency MCP. No identity extraction, autonomous actions or WhatsApp Business API. WhatsApp is only a prefilled `wa.me` link. The artist confirms in the dashboard or through a one-time link in the email notice.
- **No two-way calendar sync.** Only the outbound ICS feed per artist.
- Do not add integrations, libraries or abstractions that the current milestone does not need. If something seems missing, ask.

## Discovery and operations

- Keep the conventional search visible first on the homepage alongside Ask when enabled. Search by artist name only in the first field. Select country (default Romania) and county before collecting the locality during booking. Use one URL-driven search, one availability projection and one server-side booking engine. No client accounts required for discovery or inquiries. Verify email for waitlist and private access.
- Use warm RO/EN copy, one primary action, large targets, keyboard access and realistic deadlines. Validate gallery media and publication. Test phone through desktop layouts.
- Keep provider calls feature-gated and bounded by shared abuse limits and a spend ceiling. Never log prompts or send client records, contacts, private URLs or contract values to models. Use explicit AI-safe projections.
- MCP uses scoped OAuth, initially admin only. Every write needs an independent signed-in dashboard review, payload-bound approval, idempotency key and delegated audit. Enter client contacts only in the dashboard. No MCP confirmed cancellations until policy approval.
- Audit business mutations transactionally with sanitized changes. Persist only token hashes, including in notification workflows. Test batch parity, grounding, permission isolation and approval replay.

## Security and GDPR

- Contract fields are defined by the template's `field_schema`. ID fields (CI series and number, CNP, address, etc.) are off unless switched on. Fields marked sensitive are **encrypted at rest** (for example AES-256-GCM with a key from the environment), visible only to the admin and the artist of that booking, and excluded from share links, emails, calendar feeds and logs.
- **Never log PII**: no names, emails, phone numbers, ID data, tokens or form payloads in logs or error output. Log ids and request ids only.
- Store only hashes of share tokens, action tokens and ICS tokens. Tokens are random and revocable. Action links open a review page; the action needs a button press.
- Contract PDFs live in private storage and are served through short-lived signed URLs.
- Check authorization on the server for every dashboard action: an artist may only touch their own data; the admin may act on all artists.
- Re-encode uploaded images on the server and strip EXIF metadata. Validate type and size.
- Secrets only in environment variables. Commit `.env.example`, never real secrets.

## Tests and quality

- **Vitest** for the booking engine: `dateStatus()`, day cutoff and DST, interval subtraction and buffers, state transitions, waitlist promotion order, and a concurrency test that proves two simultaneous inquiries for the same interval yield exactly one winner.
- **Playwright** smoke tests: switch language RO/EN, switch theme, browse an artist calendar, send an inquiry, artist confirms, client signs the contract, admin marks the avans paid.
- Before finishing any task run type-check, lint, unit tests and the smoke tests, and report the results honestly.
- CI (GitHub Actions) runs the same checks on every push.

## Working style

- Work milestone by milestone (M1–M7 and R0–R10 in PLAN.md section 16). Commit per milestone with a clear message.
- Open decisions in PLAN.md are not yours to settle. Use the proposal noted there as a configurable default, keep it easy to change, and list the assumption in your report.
- When something in PLAN.md is ambiguous or contradicts the code, stop and ask.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
