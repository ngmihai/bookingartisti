# BookingArtisti.com — Rebuild Plan

Living document v1.9, 30 Dec 2026 (Europe/Bucharest). Source: plan page v0.4.

A from-scratch Next.js rebuild centred on one booking engine: date and hour-interval availability with per-artist day cutoffs, a WhatsApp inquiry that holds the chosen intervals until the artist confirms, a 3-day avans hold, a waiting list, a lawyer-reviewed contract with configurable fields, artist profiles, light and dark mode, and EN/RO. Payments are designed to plug in later as their own phase.

Items marked **Proposal** are suggestions that are not yet decided. Open items are listed in [Open decisions](#18-open-decisions).

## Contents

1. Goal and principles
2. Architecture and stack
3. Data model
4. Artist profiles
5. Booking state machine
6. Reservation by hour interval and WhatsApp inquiry
7. Waiting list
8. Public date status
9. Day cutoff and timezones
10. Contract, PDF and share links
11. Payments: plug-in design and Phase 2
12. i18n (EN + RO)
13. Light and dark mode
14. Calendar sync
15. AI layer (MCP, ID cards, WhatsApp)
16. Phased roadmap
17. Risks and mitigations
18. Open decisions
19. Changelog

## 1. Goal and principles

**Approved v1.4 scope.** Curated performers only. Visitors can describe their event or use the catalogue search in RO or EN. No registration. One primary action, accessible hours, one real booking flow. The homepage always shows conventional search first. When enabled, Ask is visible directly below it without a mode switch. No marketplace extras.

The problem to solve: a client can lock a date and hour interval with an artist, pay the avans and sign a contract, with no manager in the loop and no double bookings. Web, admin, ChatGPT and WhatsApp are only channels into that one flow. Since v0.2 the first step is an inquiry that the artist confirms, usually after talking on WhatsApp.

| Principle | What it means in practice |
| --- | --- |
| One booking engine | All rules (availability, holds, waitlist, contracts, payments) live in one server-side domain layer. Every channel calls it. |
| AI is a client, not a backdoor | The MCP server and any WhatsApp agent call the same API as the website, with scoped credentials, an actor type of ai in the audit log, and a human confirmation before anything commits. |
| The database is the referee | Overlaps are prevented by a Postgres exclusion constraint, not by app code or UI state. The UI status is a hint; the constraint is the truth. |
| Payments plug in, they are not baked in | The MVP has a payment state and a provider interface. The avans is marked paid manually. Stripe Connect replaces that later without touching the booking logic. |
| Scope discipline | The old site failed under stacked integrations. Each integration gets its own phase, its own done-criteria and a way to switch it off. |
| Time is data, not strings | Every booking is a UTC time range. The event day is derived from a configurable cutoff, never stored as the source of truth. |

> **What the open questions block.** The three unanswered business questions (who sells and receives the money, fixed vs negotiated price, volume and channels) do not block Phase 1. Question 1 blocks Phase 2 entirely and also decides which party signs the contract template in Phase 0. See Open decisions.

## 2. Architecture and stack

```mermaid
flowchart LR
  web["Public website<br/>Next.js, RO + EN"] --> api["Booking API (domain service)<br/>Rules, actors, audit, idempotency"]
  dash["Artist and admin dashboards<br/>Next.js, role-gated"] --> api
  mcp["MCP server / ChatGPT app<br/>Phase 4"] -.-> api
  wa["WhatsApp agent<br/>Phase 4, last"] -.-> api
  jobs["Scheduled jobs<br/>Hold expiry, waitlist, reminders"] --> api
  api --> db[("Postgres<br/>Exclusion constraint, audit log")]
```

| Concern | Choice | Why | Alternative |
| --- | --- | --- | --- |
| App | Next.js App Router, TypeScript, new GitHub repo, single repo (no monorepo yet) | Your strength. Server Actions for the UI and Route Handlers (`/api/v1`) for external clients, both calling the same domain functions. | Separate Node API (Fastify/Nest). More moving parts than a solo maintainer needs. |
| Hosting | Vercel | Zero-ops deploys from GitHub, preview URLs per PR, built-in cron. See the decision record below. | Hostinger Node hosting, or a VPS with Coolify/Docker. |
| Database | Managed Postgres: Neon or Supabase | Needs `tstzrange`, the `btree_gist` extension and exclusion constraints. Both support them. Lean Neon for plain Postgres; Supabase if you want Auth and Storage bundled. | Self-hosted Postgres on a VPS. Cheaper, but you own backups and upgrades. |
| ORM / migrations | Drizzle, plus hand-written SQL migrations | Range types and exclusion constraints need raw SQL under any ORM. Drizzle keeps that visible and typed; Prisma treats ranges as unsupported types. | Prisma with raw SQL for the booking core. |
| Auth | Better Auth with emailed magic links on the existing Postgres database. Roles: admin, artist | Admin creates artists and sends an invite. Artists never self-register. Database hosting remains independent. | Supabase Auth, Clerk. |
| Time | Luxon or the Temporal polyfill with the IANA zone Europe/Bucharest | Never add 24h to a timestamp. See the cutoff section. | date-fns-tz. |
| Validation | Zod, shared by forms, Server Actions, API and later MCP tool schemas | One schema per use case, reused everywhere. | Valibot. |
| i18n | next-intl, JSON files per locale in the repo | App Router support, ICU plurals, typed keys, localized pathnames. | Paraglide, i18next. |
| Email | Resend plus React Email, one template per locale | Simple API, good deliverability tooling. Needs SPF, DKIM and DMARC on the domain. | Postmark, Amazon SES. |
| PDF | `@react-pdf/renderer` with an embedded font that has full Romanian diacritics | Same React mental model. Test ă, â, î, ș, ț (comma-below) in the PDF early. | Headless Chromium rendering. Heavier on Vercel. |
| File storage | Private bucket (Cloudflare R2 or Vercel Blob), short-lived signed URLs | Contract PDFs are personal data. Never public URLs. | Supabase Storage. |
| Jobs | Vercel Cron as the heartbeat, Inngest for durable steps and retries | Hold expiry, waitlist promotion, reminders and email retries need retries and idempotency. | pg_cron, or a worker on a VPS. |
| Images | Vercel Blob or Supabase Storage, served and resized with `next/image`, uploads validated and re-encoded on the server | Artist profile pictures and gallery media are public files, unlike contract PDFs, so they can sit in a public bucket behind the CDN. Re-encoding strips EXIF location data. | Cloudinary, if you want on-the-fly transforms, face cropping and video. |
| Bot protection | Cloudflare Turnstile on hold and waitlist forms | Stops hold-squatting and waitlist spam. | hCaptcha. |
| Theming | Light and dark mode with next-themes, Tailwind class strategy and CSS variables as design tokens. Defaults to the system setting (`prefers-color-scheme`), with a compact manual toggle (light / dark) remembered in a cookie or localStorage, and in `users.theme_preference` (`system` initial DB default) for logged-in users | next-themes sets the class before paint, so there is no flash of the wrong theme on load. Tokens keep both themes consistent across public pages and dashboards. Emails and contract PDFs always stay light. | A hand-written theme script and CSS variables, without the library. |
| Quality | Vercel built-in logs (the MVP relies on these only; error tracking is deferred), Vitest (availability and waitlist logic), Playwright (booking happy path), GitHub Actions CI | The booking core is pure logic over time ranges. It deserves real tests. | — |

Public search, homepage Ask, admin operations and MCP use the same domain services. Postgres enforces shared request budgets. No Stripe, Sentry, two-way sync, document extraction or WhatsApp automation in R0–R10.

### Decision record: hosting on Vercel + managed Postgres, not Hostinger Node

**Why Vercel + managed Postgres**

- Scheduled jobs are reliable. Hostinger Node hosting kills timers on redeploy, and hold expiry cannot depend on in-process timers.
- No cold-start sleeping of idle apps, which would hurt a public booking page.
- No 120-second request ceiling or shared-plan process caps to work around, which matters for PDF generation and later AI calls.
- Preview deployments per pull request, so the business can review changes before they go live.
- Hostinger stays useful for domain, DNS and email, so nothing there changes.

**What you accept**

- A second vendor and bill (Vercel plus the database). Commercial use needs a paid Vercel plan; check current plan limits on cron frequency before relying on the free tier.
- The Hostinger subscription is partly unused for the app itself.
- Serverless function limits mean heavy work (large PDFs, later ID extraction) goes through background steps.
- Revisit if the business insists on keeping everything in Hostinger. Next.js can run there, at the cost of the limits listed on the left.

DNS cutover note: pointing the website at Vercel must not touch the MX, SPF, DKIM and DMARC records that keep email working. Change only the web records.

## 3. Data model

Key columns only. All timestamps are `timestamptz`. Money is stored as integer minor units plus a currency code, and the price columns are nullable until the pricing model is decided.

| Table | Key columns | Notes |
| --- | --- | --- |
| users | id, email, name, role (admin \| artist), locale, theme_preference (system \| light \| dark, default system), status | Admin has god-level permissions. Artists are created by an admin. theme_preference stores the theme choice of logged-in users; visitors keep it in a cookie or localStorage. |
| artists | id, user_id, slug, display_name, profile_revision, is_public, created_by, profile_image_id, base_city, whatsapp_phone | Slug is language-neutral. A revision check prevents stale edits from replacing newer saves. Public pages read only is_public artists. whatsapp_phone is where the prefilled inquiry goes; it may belong to the artist or to a manager (open decision). |
| artist_translations | artist_id, locale, bio, tagline, seo_title, seo_description | Per-locale content. Unique on (artist_id, locale). |
| artist_media | id, artist_id, kind (profile \| gallery \| video_link \| audio_preview \| video_preview), storage_key or url, mime_type, width, height, alt_text, sort, is_public | Profile picture, optional gallery, and optional 30-second audio/video sample. Images are re-encoded on upload; previews stream via HTTP Range. |
| genres / artist_genres / genre_translations | id, key; artist_id, genre_id; genre_id, locale, label | Genre tags on the public profile, translated. |
| artist_links | id, artist_id, kind (instagram \| tiktok \| facebook \| threads \| x \| youtube \| spotify \| apple_music \| soundcloud \| website \| other), label, url, sort | Social, streaming, website, and arbitrary custom platform links (`kind = 'other'` with `label`). |
| event_types / event_type_translations | id, key; event_type_id, locale, label | Translated labels for the kinds of events a client can pick. |
| global_settings | day_cutoff (default 04:00), timezone (Europe/Bucharest), inquiry_hours (proposal 24), hold_hours (default 72), waitlist_claim_hours, min_gig_minutes, buffer_before_min, buffer_after_min, travel_buffer_min, slot_step_minutes, inquiry_mode (exclusive \| multi), default_locale (ro) | Single row. The bottom of the precedence chain. The configurable starting values are 60 minutes minimum, a 30-minute step and zero buffers. |
| artist_settings | artist_id, day_cutoff (nullable), inquiry_hours (nullable), hold_hours (nullable), min_gig_minutes (nullable), buffer_before_min, buffer_after_min, travel_buffer_min, lead_time_days, max_advance_days, waitlist_enabled, show_gig_city (default true), notify_email (default true), notify_whatsapp (default true), inquiry_mode (nullable), ics_token_hash | Null means inherit from global_settings. travel_buffer_min is added on top of the normal buffers when a second gig on the same day is in a different city (proposal). show_gig_city lets an artist hide the city on a partly booked day. notify_email and notify_whatsapp let each artist configure whether they receive inquiry/contract/avans email alerts and whether clients see the wa.me prompt after submitting. |
| availability_rules | artist_id, weekday, is_available, window_start, window_end, valid_from, valid_to | Weekly pattern. Window times are clock times within the event day, so 18:00–04:00 is valid. |
| date_overrides | artist_id, event_date, kind (available \| blocked \| custom_intervals), day_cutoff (nullable), buffer_before_min (nullable), buffer_after_min (nullable), travel_buffer_min (nullable), note | Per-date exception. Unique on (artist_id, event_date). Can also override the cutoff and buffers for that day. |
| date_override_intervals | id, date_override_id, start_at timestamptz, end_at timestamptz, location_city | The intervals the artist says are available on that specific day, as stored UTC instants. Replaces the single custom window. Empty with kind = blocked means the day is closed. |
| bookings | id, reference, artist_id, event_type_id, client_name, client_email, client_phone, client_locale, event_date (derived), location_city, location_venue (private), status, source (web \| admin \| mcp \| whatsapp), details jsonb, avans_amount_minor, fee_minor, currency, inquiry_sent_at, artist_confirmed_at, artist_declined_reason | Header for one reservation. It groups one or more intervals. location_city is shown publicly on a partly booked day; location_venue and client details never are. Price fields stay nullable until pricing is decided. |
| booking_slots | id, booking_id, artist_id, event_date (derived), event_range tstzrange, blocked_range tstzrange, status (copied from bookings), is_waitlist_offer | One row per chosen date and hour interval, so a reservation can cover several dates. blocked_range is event_range plus that booking's own before and after buffers. Extra travel time for a different city is applied at read time for the candidate city, not stored, so it is not double-counted. The exclusion constraint lives here and covers active bookings as well as open waitlist offers (`status = 'draft' AND is_waitlist_offer = true`). |
| holds | id, booking_id, kind (inquiry \| client \| waitlist_offer), expires_at, released_at, release_reason | One active hold per booking. An inquiry hold runs for inquiry_hours and waits for the artist; a client hold runs for hold_hours and waits for the avans. Expiry is applied by the write path and the sweep job. |
| booking_action_tokens | id, booking_id, purpose (artist_confirm \| artist_decline), token_hash, expires_at, used_at, created_for (artist \| admin) | One-time links in the inquiry notification, so the artist can review and confirm without hunting in the dashboard. The link opens a page; the action itself needs a button press, so link previews cannot trigger it. |
| waitlist_entries | id, artist_id, event_date, requested_range (the interval wanted), contact fields, locale, status, created_at, offered_at, claim_expires_at, claim_token_hash, email_verified_at, verify_token_hash, verify_expires_at, withdraw_token_hash, offer_booking_id | FIFO by created_at. Partial unique index enforces one active (`waiting`/`offered`) entry per `(artist_id, event_date, lower(client_email))`. See the Waiting list section. |
| client_portal_tokens | id, email, token_hash, expires_at, created_at | 15-minute passwordless client lookup links for `/rezervarile-mele` and `/en/my-bookings`. Hashed SHA-256 tokens travel in `#fragment`; zero email enumeration. |
| contract_templates | id, key, locale, version, body, field_schema jsonb, status (draft \| published), approved_by, approved_at, content_hash | Immutable once published. A change means a new version. field_schema lists every form field: key, type, label per locale, required, enabled, sensitivity (normal \| sensitive), validation and which contract placeholder it fills. ID fields (CI series and number, CNP, address, issuing authority, expiry date) are defined but off until switched on. |
| contracts | id, booking_id, template_id, locale, field_values (normal jsonb), sensitive_values (encrypted jsonb), consents jsonb, pdf_key, pdf_sha256, signed_at, signer_ip, signer_user_agent, emailed_at, retention_until, purged_at | The frozen record. Never regenerated, only superseded. Fields marked sensitive in the schema are stored encrypted, and purged after retention_until by a scheduled job. |
| booking_share_tokens | id, booking_id, token_hash, scope (read), expires_at, revoked_at, last_viewed_at | Opaque random token, only the hash is stored, so links can be revoked. |
| payments (placeholder) | id, booking_id, kind (avans \| balance \| refund), amount_minor, currency, provider (manual \| stripe), provider_ref, status, paid_at, marked_by | The MVP writes provider = manual. Stripe fills the rest later. |
| notification_outbox | id, kind, to, locale, payload, dedupe_key, status, attempts | Idempotent email sending with retries. Reused for WhatsApp later. |
| audit_log | id, at, actor_type (client \| artist \| admin \| system \| ai), actor_id, on_behalf_of, action, entity_type, entity_id, before jsonb, after jsonb, request_id, ip | Append-only. The application role has no UPDATE or DELETE. |

```mermaid
erDiagram
  users ||--o| artists : "has"
  artists ||--|| artist_settings : "configured by"
  artists ||--o{ availability_rules : "weekly pattern"
  artists ||--o{ date_overrides : "per-date exceptions"
  date_overrides ||--o{ date_override_intervals : "intervals"
  artists ||--o{ artist_media : "profile picture, gallery"
  artists ||--o{ bookings : "receives"
  artists ||--o{ waitlist_entries : "queue"
  bookings ||--o{ booking_slots : "intervals"
  bookings ||--o{ holds : "inquiry / avans / offer"
  bookings ||--o{ contracts : "signed"
  contract_templates ||--o{ contracts : "version used"
  bookings ||--o{ booking_share_tokens : "share links"
  bookings ||--o{ booking_action_tokens : "artist confirm links"
  bookings ||--o{ payments : "placeholder"
```

### The overlap guard

It lives on `booking_slots`, one row per chosen interval. An inquiry waiting for the artist, and a held, signed or confirmed booking, block their range for that artist; declined, expired and cancelled ones do not. Ranges are half-open, so a gig ending at 04:00 never collides with one starting at 04:00. In `inquiry_mode = multi` the constraint is not applied to inquiries; see the inquiry section.

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE booking_slots
  ADD CONSTRAINT booking_slots_no_overlap
  EXCLUDE USING gist (
    artist_id WITH =,
    blocked_range WITH &&
  )
  WHERE (status IN ('inquiry', 'held', 'contract_signed', 'confirmed')
    OR (status = 'draft' AND is_waitlist_offer));
```

A partial-index predicate cannot call `now()`, so expiry cannot live inside the constraint. The write path therefore frees stale holds in the same transaction, right before the insert, and the sweep job catches the rest.

```sql
-- same transaction as the INSERT into bookings
UPDATE booking_slots s SET status = 'expired'
FROM holds h
WHERE h.booking_id = s.booking_id
  AND h.released_at IS NULL
  AND h.expires_at < now()
  AND s.status IN ('inquiry', 'held', 'contract_signed')
  AND s.artist_id = $1
  AND s.blocked_range && $2;
-- the matching bookings rows are set to 'expired' in the same statement chain

-- then INSERT one booking_slots row per chosen interval.
-- SQLSTATE 23P01 (exclusion violation) means an interval is taken:
-- return "slot taken" and offer the waiting list.
```

Additive migrations after 0009 cover canonical identities, destination and schedule revisions, notification leases, audit attribution, rate limits, artist_event_types, bilingual artist_search_documents, ask_daily_usage, Better Auth OAuth storage and MCP connections, proposals and receipts. See committed migrations for column definitions.

## 4. Artist profiles

R3 adds one primary performer category, optional event suitability, bilingual taglines, six gallery photos and up to three featured media links. Admins curate featured ordering and control publication. Artists manage their own media and schedules with revision checks.

Artists get a public profile, managed by the artist and the admin. It is part of the MVP.

**Admin and artist sign-in:** Opening a valid login link in the requesting browser profile signs the user in automatically. A short-lived HttpOnly cookie binds each request to its link. A different browser, a missing match, an invitation or an account switch requires explicit confirmation. The email link remains single-use and expires after 15 minutes. A GET alone cannot consume it. Booking action links still require review and a button press.

**M2 decision:** Admin invitations create private drafts. A display name is sufficient to save a draft. Flag missing Romanian and English bios and a missing profile picture, but do not block draft saves. A photo always needs alt text. Genres, city and links are optional. The gallery is not part of M2; the public site belongs to M4.

| Field | Status | Notes |
| --- | --- | --- |
| Profile picture | Requested | Square crop, re-encoded on upload (strips EXIF location), served in several sizes with next/image, alt text required. |
| Display name and bio (RO + EN) | Minimal set | Bio in artist_translations, with the same fallback chain as the rest of the site. |
| Genres | Proposal | Tags from a translated genre list, usable as a filter on the artist listing. |
| Base city | Proposal | Useful next to the gig city shown on partly booked days. |
| Links (Instagram, TikTok, Facebook, Threads, X, YouTube, Spotify, Apple Music, SoundCloud, website, custom) | Optional | Plain links with platform icons and repeatable custom platforms (`kind = 'other'`). No embedded players on cards, keeping pages fast. |
| 30s audio/video preview | Optional | First-party uploaded audio/video clip (up to 4 MB), streamed via HTTP Range (`/api/v1/previews/[id]`) with a 30-second cap and zero preload until clicked. |
| Media gallery | Optional | The portrait opens a gallery with up to six photos and three YouTube links in an order chosen by the artist. Videos open on YouTube. |

## 5. Booking state machine

```mermaid
stateDiagram-v2
  [*] --> draft : client picks dates and intervals
  draft --> inquiry : submit, send WhatsApp inquiry
  inquiry --> held : artist confirms
  inquiry --> declined : artist declines
  inquiry --> expired : no answer in time
  held --> contract_signed : contract signed
  contract_signed --> confirmed : avans paid
  confirmed --> completed : event ended
  held --> expired : timer
  contract_signed --> expired : timer
  held --> cancelled
  contract_signed --> cancelled
  confirmed --> cancelled : policy
  declined --> promotion : waitlist promotion
  expired --> promotion : waitlist promotion
  cancelled --> promotion : waitlist promotion
  promotion --> inquiry : offer claimed (becomes an inquiry)
```

States:

- **draft**: client picked dates and intervals. Nothing is blocked.
- **inquiry**: pending artist confirmation. Intervals blocked, `expires_at = now + inquiry_hours`.
- **held**: artist confirmed. Awaiting avans, `expires_at = now + 3 days`.
- **contract_signed**: form and checkboxes done. Avans still due.
- **confirmed**: avans paid.
- **completed**, **expired**, **declined**, **cancelled**: terminal states.

| Transition | Trigger | Side effects (all in one transaction, audit-logged) |
| --- | --- | --- |
| draft → inquiry | Client picks one or more dates with hour intervals, fills in contact details, event city and type (Turnstile passed and abuse limits checked, no initial email verification), and sends the WhatsApp inquiry | Insert booking and one booking_slots row per interval; the exclusion constraint decides the winner. Create an inquiry hold with expires_at = now + inquiry_hours. Build the prefilled WhatsApp message. Email the artist and admin a notice with confirm and decline links. Show the client the share link. |
| inquiry → held | Artist (or admin) confirms, from the dashboard or from the link in the notification | Release the inquiry hold and create the avans hold with expires_at = now + hold_hours. The artist can adjust the interval or the agreed terms first (proposal). Send the client the contract form link and the avans deadline. |
| inquiry → declined | Artist or admin declines, with an optional reason | Release the intervals. Offer them to the waiting list if anyone is waiting, otherwise email the client. |
| inquiry → expired | inquiry_hours passed with no answer | Release the intervals, email the client, trigger waitlist promotion. |
| held → contract_signed | Client completes the contract form and ticks all three boxes | Freeze template version, generate PDF, store hash, IP and timestamp, email the PDF to both parties. The hold deadline does not move. |
| contract_signed → confirmed | Avans marked paid by admin or artist (MVP). Later: Stripe webhook | Both paths call the same markAvansPaid(bookingId, source). Release hold, queue confirmations and calendar update. |
| held / contract_signed → expired | expires_at passed (lazy expiry on write, plus sweep job) | Release hold, email the client, trigger waitlist promotion for the freed range. |
| any active → cancelled | Client, artist or admin cancels | Release the range, apply the cancellation policy (open decision), trigger waitlist promotion. |
| confirmed → completed | Sweep job after event_range ends | Unlocks later steps such as payout release and a review request. |

Admin can extend a hold or move a booking, always with a reason in the audit log. A booking whose date is closer than the hold length needs its own rule (open decision). Since v0.2 a reservation starts as an inquiry that the artist must confirm, so the first hold is the inquiry hold.

An approved MCP request always starts as an inquiry. Only manual markAvansPaid can confirm. Approval is separate from authentication and bound to the exact change. Expired holds cannot be extended. Preserve after-buffers through completion.

## 6. Reservation by hour interval and WhatsApp inquiry

1. **Pick dates and intervals.** The client opens the artist calendar, picks one or more dates, and for each date picks an hour interval from the free intervals. On a partly booked day the free intervals are shown together with the city of the existing gig.
2. **Fill in the request.** Name, phone, email, event type, event city and a message. The client sees that the intervals are a request and are subject to discussion with the artist.
3. **Inquiry is recorded and the slot is held.** The system creates the booking in state inquiry, which blocks the chosen intervals (plus buffers) for inquiry_hours. The client gets a share link to follow the status.
4. **WhatsApp message is prepared.** MVP: the confirmation page shows a button that opens WhatsApp with a prefilled message (wa.me link with the text URL-encoded) to the artist or agency number. It contains the reference code, artist, dates, intervals, event type and city, and a link to the inquiry. The client has to press send; the site cannot know whether it was sent. The email notice to the artist is the reliable fallback.
5. **Artist confirms or declines.** The artist confirms in the dashboard, or opens the one-time link in the email notice (a token that opens a review page; confirming needs a button press). Later, a WhatsApp Business Platform template can carry the notice, and later still the AI agent can confirm through the same API after a human says yes.
6. **Contract and avans.** After confirmation the booking is held, awaiting the avans for 3 days, and the client completes the contract form as before.

| Question | Proposal |
| --- | --- |
| How long does an inquiry block the slot? | inquiry_hours, proposed 24 hours, configurable globally, per artist and extendable by admin. Open decision. |
| Can several inquiries wait on the same interval? | Proposal: exclusive. The first inquiry blocks the interval; others can join the waiting list for it, and if it is declined or expires the next one is offered. Alternative: multi, where several inquiries coexist and the artist picks one; then the constraint does not apply to inquiries, and confirming one declines the rest. Open decision. |
| What if the client never presses send in WhatsApp? | The inquiry still exists and the artist is notified by email, so the slot is not lost. The dashboard shows whether the WhatsApp button was clicked, not whether the message arrived. |
| Who receives the WhatsApp inquiry? | The number in artists.whatsapp_phone, which can be the artist or a manager. Open decision. |
| Can the artist change the interval on confirm? | Proposal: yes, within the free time of that day. The changed intervals are re-checked against the constraint, and the client sees the new interval on the share link. |
| Several dates in one reservation | All intervals are inserted together. If one is taken, the whole reservation fails with a clear message. Whether a single contract and one avans cover all dates is an open decision. |
| Later: WhatsApp Business Platform | Approved templates can notify the artist without the client pressing send, and can carry reply buttons. Needs a verified business, template approval and per-conversation cost. Phase 3. |

A wa.me link is just a link. It carries no confirmation back to the site, so the artist action in the dashboard or on the token link is what moves the booking forward. That keeps one source of truth.

R6 supports deep-linked dates, destination-aware travel, valid time presets and manual hours. Show configured deadlines. Recover actual conflicting times without dropping other selections.

## 7. Waiting list

Use canonical contact uniqueness, a configurable two-hour verification window, destination-aware claims and FIFO priority on lazy and scheduled release.

The waiting list is a first-class part of the MVP, not an add-on. It is how a held date stays useful: if the first client does not pay the avans, the next person gets a fair, time-boxed chance.

| Question | Rule (proposed) |
| --- | --- |
| Who can join | Anyone, with a verified email, when the requested interval is pending (blocked by an inquiry or a hold awaiting the avans), or when the requested time range overlaps one. Joining on a date that is already confirmed is an open decision; recommended yes, as a low-priority 'tell me if it frees up'. |
| Order | FIFO by created_at, among entries whose requested range is actually free after the release. A later entry can be offered the date if an earlier one asked for a longer range that is still blocked. |
| Limits | One active entry per email, artist and date. A cap on active holds per contact (for example two) to prevent hold-squatting. Turnstile on both forms. |
| Offer | When a range is released, the first eligible entry gets exclusive access for waitlist_claim_hours (default proposal: 24h). The system creates a hold of kind waitlist_offer so nobody else can grab the range. |
| Claim | The entry follows an emailed one-time link. Claiming converts the offer into an inquiry, which the artist confirms as usual, and then the avans and contract flow continues (proposal). |
| Miss | If the claim window ends, the entry becomes lapsed (it must rejoin to be considered again) and the next eligible entry is offered the range. If nobody is eligible, the date returns to available. |
| Transparency | The client sees the queue position as a count ('2 people ahead'), never names. |
| Override | Admin or artist can offer a freed range to a specific entry or client, bypassing the queue. This is audit-logged with a reason. |

```mermaid
stateDiagram-v2
  [*] --> waiting : joins list (email verified)
  waiting --> offered : range freed, first eligible
  offered --> claimed : link used in time
  offered --> lapsed : window ended
  waiting --> withdrawn : client leaves
  waiting --> closed : event date passed
  claimed --> [*] : becomes an inquiry for the artist
```

Promotion steps:

1. **Release event.** A booking moves to declined, expired or cancelled and its range is freed. This enqueues `promote_waitlist(artist, range)` as an idempotent job.
2. **Lock and select.** In one transaction, lock the artist's waiting entries (`FOR UPDATE SKIP LOCKED`) and pick the oldest whose requested range no longer overlaps any active booking or offer.
3. **Reserve.** Insert a `waitlist_offer` hold for that range. The exclusion constraint guarantees nobody else can take it while the offer is open.
4. **Notify.** Queue the offer email in the client's locale with a one-time claim link. WhatsApp joins this step in Phase 3.
5. **Expire the offer.** A scheduled step at `claim_expires_at` releases the hold, marks the entry lapsed and re-runs promotion for the next entry.

## 8. Public date status

Search by artist name only in the first field, with separate type or genre, event country (Romania by default), county or region, and date controls. Prefer known local bases in the selected county. Carry this context into booking and collect the exact locality there. Never infer a city for travel calculations from a county. Batch schedule and range reads with one snapshot. Prefer local performers and label other cities without implying distance or willingness to travel. Respect hidden cities. No availability cache for discovery.

Each calendar date shows one of four statuses. They are derived per event day (using the day cutoff) from the artist's availability intervals for that day, minus confirmed bookings and minus inquiries and holds. Each booking's own before and after buffers are already included in `blocked_range`. Extra travel time for a different city is applied when reading availability for a candidate city. The day availability comes from the per-date intervals if the artist set them, otherwise from the weekly rules.

| Status | EN / RO label | Rule | Call to action |
| --- | --- | --- | --- |
| available | Available / Disponibil | A gig still fits and no confirmed block touches the open intervals. Inquiries and holds reduce the free intervals without making the day partial. | Pick an hour interval and send an inquiry |
| partial | Partially available / Parțial disponibil | A confirmed booking blocks part of the day, but a free interval of at least min_gig_minutes remains after buffers and travel time. | See the city of the existing gig and the remaining intervals, then pick one and send an inquiry. The interval is subject to discussion on WhatsApp. |
| pending | Pending / În așteptare | Without inquiries and holds, a free interval would remain. With them, none does. Someone sent an inquiry or started a booking and has not paid the avans. | Join the waiting list for an interval |
| unavailable | Unavailable / Indisponibil | Closed by the weekly rules or an override, in the past or outside the booking horizon, or confirmed bookings leave no free interval of min_gig_minutes. | Optional: tell me if it frees up |

Inquiry, held and contract_signed bookings all count as soft (pending) blocks, because the booking is not confirmed in any of them. Only confirmed bookings are hard blocks. A day is partial only when a confirmed booking blocks part of it and something remains; if the only block is an inquiry or a hold and part remains, the day is shown as available with the free intervals, since nothing is settled yet.

**M3 approach.** Calculate free intervals in the server domain layer using Temporal and a read-only Postgres query. This keeps the rules testable without a database and uses stored UTC ranges rather than reconstructing bookings from local dates. The alternative of showing a partial day for a soft block alone was rejected: an inquiry is not a confirmed gig. Soft blocks count only while an unreleased hold exists; M5 must keep that invariant when writing inquiries and holds. The simplified single-window example below illustrates the status; the engine returns both the status and the remaining bookable intervals. See the README for the configurable defaults and interval conventions.

```typescript
type Interval = { start: number; end: number }; // epoch ms, half-open [start, end)
type DateStatus = "available" | "partial" | "pending" | "unavailable";

function dateStatus(
  window: Interval | null,    // artist's open window for this event day, from rules and overrides
  confirmed: Interval[],      // blocked_range of confirmed bookings, clipped to the window
  soft: Interval[],           // blocked_range of inquiry, held and contract_signed bookings
  minSlotMs: number,          // min_gig_minutes
): DateStatus {
  if (!window) return "unavailable";

  const freeHard = subtract(window, confirmed);
  if (!hasSlot(freeHard, minSlotMs)) return "unavailable";

  const freeSoft = subtract(freeHard, soft);
  if (!hasSlot(freeSoft, minSlotMs)) return "pending";

  return confirmed.length > 0 ? "partial" : "available";
}
```

- Multiple gigs per day are now part of the flow: a partly booked day offers its remaining intervals. Those intervals are computed as free time after the existing gig plus its buffers and travel time.
- On a partial day the client sees the city of the existing gig, never the venue, the client or the event type, and only the city, so travel feasibility is clear without exposing anyone. If several gigs exist that day, list the distinct cities. The city is shown unless the artist turns `show_gig_city` off.
- **M4 approach.** Public pages list only `is_public` artists at `/artisti` and `/en/artists`. Admins can publish or unpublish an artist from the dashboard profile editor (audit-logged); artists keep editing drafts without self-publishing. The month is read live from the availability engine; a cache can wait until booking writes exist to invalidate it. The visitor can select step-aligned intervals on one or more dates across months. Sending the inquiry is M5, and the public calendar does not apply intercity travel because the visitor has not chosen an event city yet. The visible month pager covers the current Bucharest month and the next 12 months.
- The artist can set the available intervals for one specific day in the dashboard, including buffers and travel time for that day. These per-date intervals replace the weekly window for that day.
- Read months live. The hold request itself never trusts the cache; it goes through the constraint.
- Unit-test `dateStatus` heavily, including DST days, spill-over gigs and zero-length edge cases.

## 9. Day cutoff and timezones

An event day is the span from one cutoff to the next, in Europe/Bucharest local time. With a 04:00 cutoff, the event day of 13 Dec runs from 13 Dec 04:00 to 14 Dec 04:00, so a gig finishing at 04:00 on the 14th does not block the 14th.

| Level (highest wins) | Where it lives | Example |
| --- | --- | --- |
| 1. Per-date override | date_overrides.day_cutoff | Set 06:00 for one New Year's Eve. |
| 2. Artist setting | artist_settings.day_cutoff | This artist's day always starts at 05:00. |
| 3. Global default | global_settings.day_cutoff | 04:00 for everyone else. |

> **No gaps, no overlaps.** Define the event day D as [cutoff(D), cutoff(D+1)). Because the end of D is by definition the start of D+1, an override on one date moves the boundary for both neighbouring days and can never create a gap or an overlap.

| Case | Local time (Europe/Bucharest) | UTC | Result |
| --- | --- | --- | --- |
| Event day 13 Dec 2026, winter, UTC+2 | 13 Dec 04:00 → 14 Dec 04:00 | 13 Dec 02:00Z → 14 Dec 02:00Z | 24 h |
| Gig 13 Dec 22:00 → 14 Dec 04:00 | Ends exactly at the cutoff | 13 Dec 20:00Z → 14 Dec 02:00Z | Belongs to 13 Dec. 14 Dec stays available. |
| Gig 13 Dec 23:00 → 14 Dec 05:00 | Runs 1 h past the cutoff | 13 Dec 21:00Z → 14 Dec 03:00Z | 14 Dec becomes partial, or unavailable if the leftover is shorter than min_gig_minutes. |
| Spring DST, 27 → 28 Mar 2027 | 27 Mar 04:00 EET → 28 Mar 04:00 EEST | 27 Mar 02:00Z → 28 Mar 01:00Z | 23 h long day |
| Autumn DST, 30 → 31 Oct 2027 | 30 Oct 04:00 EEST → 31 Oct 04:00 EET | 30 Oct 01:00Z → 31 Oct 02:00Z | 25 h long day |

- Source of truth: `event_range` and `blocked_range` in UTC. `event_date` is a derived column kept for queries and display.
- Never compute a day as start + 24h. Build each boundary from the local date and cutoff, then convert it, as above.
- Changing a cutoff later never moves existing bookings. They keep their stored ranges; only the display of the day changes.
- Romania switches clocks at 03:00 local time, so a 04:00 cutoff always exists and is unambiguous. A cutoff between 03:00 and 04:00 would not exist on the spring switch day; the library must resolve it forward, and a test must prove it.
- Validate the cutoff setting to a sane range (for example 00:00–11:59) so a typo cannot swallow a whole day.

Schedule edits increment a separate revision, preserve active commitments and never move stored booking instants.

## 10. Contract, PDF and share links

1. **Template.** A lawyer-revised template per locale, stored as a versioned, immutable record with its own field schema. The schema defines every form field, including optional ID fields that can be switched on. Publishing needs an approver and a timestamp.
2. **Form.** The client completes the fields enabled in the template version, prefilled from the inquiry where possible. Three separate checkboxes, all unticked by default: accept the contract terms, confirm the data is correct, confirm they have read the privacy notice. The legal basis for processing is the contract, not consent, so these are acknowledgements, not GDPR consent.
3. **ID fields.** Which ID fields the template requires (CI series and number, CNP, home address, issuing authority, expiry date, or others) is decided per template with the lawyer, and each can be switched on or off. Fields marked sensitive are encrypted at rest, visible only to the admin and the artist of that booking, excluded from share links, emails and logs, and deleted or anonymised after the retention period. Romanian Law 190/2018 restricts CNP processing, so the lawyer must confirm each ID field and its purpose.
4. **Freeze.** Render the PDF in the contract's locale. Store the template id and version, field values, timestamp, IP, user agent and the SHA-256 of the PDF. Never regenerate; corrections create a new, superseding contract.
5. **Deliver.** Email the PDF to the client and the artist through the outbox, in the contract's language. The private file stays in storage behind signed URLs.

| Field group | Examples | Default in schema | Handling |
| --- | --- | --- | --- |
| Identity and contact | Full name, email, phone | On, required | Normal personal data. |
| Event | Event type, date, intervals, city, venue | On | Venue is private and never shown publicly. |
| Billing | Company name, CUI, billing address, or individual address | Proposal: on if invoicing needs it | Depends on who invoices whom (open decision). |
| National ID | CI series and number, CNP, issuing authority, expiry date, address on the ID | Off, switchable per template | Sensitive. Encrypted, access limited, retention set, lawyer confirmation required. |
| Other | Any extra field the lawyer adds | Off | Defined in the schema without code changes. |

A click-through acceptance with this audit trail is not a qualified electronic signature. Ask the lawyer whether it is enough for the expected avans amounts, and which language version prevails.

Pin submissions to the reviewed template version and hash. Sensitive fields stay disabled pending approval. Exclude sensitive values from emailed documents. Private PDF retention requires separate legal approval. Never persist raw links in the outbox.

### Share links

| Share link | Design |
| --- | --- |
| Token | 32 random bytes, URL-safe. Only the SHA-256 hash is stored, so links can be revoked and rotated. Opaque beats a self-contained signed JWT for exactly that reason. |
| Scope | Read-only. Shows artist, date, status, a deadline countdown while held, and event basics. It excludes personal documents, CNP and payment details. |
| Hardening | noindex, Referrer-Policy: no-referrer, optional expiry, view tracking via last_viewed_at, rate limiting. |
| Who can create | The client, the artist and admin. Later, the MCP server and WhatsApp agent can generate links through the same API. |

## 11. Payments: plug-in design and Phase 2

MCP can record an agreed manual deposit after dashboard approval. Payments are their own large phase. Phase 1 only has to make them easy to add: a payment record, a provider interface and a single entry point that confirms a booking.

```typescript
interface PaymentProvider {
  key: "manual" | "stripe";
  // Phase 1 (manual): returns instructions. Phase 2 (stripe): returns a Checkout/PaymentIntent reference.
  requestAvans(booking: BookingRef, amount: Money): Promise<PaymentRequest>;
  refund(paymentId: string, amount: Money): Promise<void>;
}

// The ONLY place a booking becomes confirmed:
async function markAvansPaid(
  bookingId: string,
  source: { provider: "manual" | "stripe"; actorId?: string; providerRef?: string },
): Promise<void>;
// Phase 1: admin or artist clicks "mark as paid". Phase 2: the Stripe webhook calls the same function.
```

Phase 2 plan, once the open money questions are answered:

| Topic | Options and notes |
| --- | --- |
| Stripe Connect | Romania is supported. Artists onboard once as connected accounts (individual, PFA or SRL) with Stripe-hosted onboarding. The agency commission is split automatically, with no manual transfers. |
| Destination charges + application_fee | The agency is merchant of record, the client sees the agency, and the agency carries refunds and chargebacks. Fits if the agency sells the booking and signs the contract. |
| Direct charges | The artist is merchant of record and carries refunds and disputes; the agency takes its fee off the top. Fits if the contract is between client and artist, with the agency as intermediary. |
| Separate charges and transfers | The platform charges, then transfers later. Gives control over when the artist is paid, which suits 'pay out after the event'. Check Stripe's rules on how long funds can be held before choosing. |
| Delayed payouts | Hold the artist's share until after the event or the cancellation window passes, so a cancellation does not require clawing back money from a bank account. |
| Commission basis | On the avans only, or on the full fee? Open decision. It changes what is split now versus later. |
| Invoicing | RO e-Factura through the SmartBill API. Who invoices whom (artist to client plus agency to artist for commission, or agency to client) is open and needs the accountant. Not every artist may be able to issue invoices. |
| Webhooks | Verify signatures, store event ids, process idempotently, and make every state change go through markAvansPaid and the audit log. |
| Compliance | Refund and cancellation policy, Stripe Connect terms, reconciliation reports for the accountant. |

## 12. i18n (EN + RO)

| Area | Approach |
| --- | --- |
| Library | next-intl. UI strings in `messages/ro.json` and `messages/en.json` inside the repo, namespaced per feature. Local JSON is the right call at this size: versioned, reviewed in PRs, no extra service. |
| Routing | Locale-prefixed routes, Romanian default. Recommended: `localePrefix` as-needed (RO at `/`, EN at `/en`) if the existing Romanian URLs are unprefixed, since that minimises redirects; use always (`/ro`, `/en`) if you prefer explicitness. Decide after the URL audit in Phase 0. |
| SEO | hreflang alternates plus x-default, a sitemap with alternates, localized pathnames (for example `/artisti/[slug]` and `/en/artists/[slug]`), html lang set per locale, canonical URLs per locale. No automatic language redirect for crawlers. |
| Plurals | ICU message format. Romanian has one, few and other plural categories, so never concatenate strings. |
| Missing keys | A CI script fails the build if ro.json and en.json differ in keys. TypeScript-typed message keys catch typos. |
| DB content | Artist bios, taglines and event-type labels live in translations tables, with a fallback chain of requested locale, then ro, then any available. The admin UI flags missing translations. |
| Dates and money | Intl formatting with timeZone Europe/Bucharest. Currency of display is tied to the pricing decision (open). |
| Email and PDF | The booking stores client_locale. Emails use it. A contract PDF is rendered in the chosen locale and frozen. Each locale needs its own lawyer-reviewed template. |
| Typography | Use proper comma-below ș and ț (U+0219, U+021B) and check them in both web fonts and the PDF font. |

## 13. Light and dark mode

- The app supports light and dark mode. By default it follows the user's system setting (`prefers-color-scheme`).
- A compact manual toggle shows only light and dark. Highlight the resolved OS mode until the visitor makes a choice. The choice is remembered per user: in a cookie or localStorage for visitors, and in `users.theme_preference` (default `system`) for logged-in users.
- No flash of the wrong theme on load: use next-themes with Tailwind's class strategy and CSS variables as design tokens. next-themes sets the class before paint.
- Emails and contract PDFs always stay light.

## 14. Calendar sync

| Phase | Scope | Notes |
| --- | --- | --- |
| Phase 1 | Outbound ICS feed per artist at an unguessable URL (token hash stored, rotatable) | Works with Apple Calendar and Google Calendar subscriptions. Stable UID per booking, SEQUENCE bumped on change, held bookings as TENTATIVE, cancelled ones as CANCELLED. Subscribed calendars refresh on the client's schedule and can lag by hours, so say so in the UI. Keep client personal data out of the feed. |
| Phase 3 | Two-way Google Calendar via OAuth | Push bookings out, read busy time back in as blocks. Needs token refresh handling, push-notification channel renewal and a rule for which external events block dates (open decision). |
| Not planned | Apple two-way | Apple has no public calendar API, only CalDAV. Apple users get the ICS feed. |

Preserve calendar UIDs on adjustments and issue cancellations for removed performances.

## 15. AI layer (MCP, ID cards, WhatsApp)

R7 brings forward anonymous, read-only Ask with validated search intent, factual localized cards and no stored chat. R8–R9 bring forward scoped OAuth MCP for agency admins with explicit dashboard approval and replay-safe receipts. Artist access stays off. The remaining items below are future scope.

Order of work: first an MCP server (a ChatGPT app) so artists work inside ChatGPT, then ID-card field extraction, then a WhatsApp agent last. Each calls the same booking API under a scoped actor.

| Piece | Design | Guardrails |
| --- | --- | --- |
| MCP server | Tools such as list_availability, set_availability, propose_booking, commit_booking, create_share_link. Verify current ChatGPT app and connector requirements for the plan artists would use before committing to this route. | OAuth per artist, so an artist can only act on their own calendar. propose_booking returns a summary and a proposal id; commit_booking needs explicit human confirmation. Idempotency keys. Rate limits. Audit entries with actor_type ai and on_behalf_of. |
| ID-card extraction | Upload, extract fields with a vision model, show the fields for the user to confirm, then delete the image. | Explicit notice and legal basis, a data processing agreement with the provider and zero-retention settings if available, immediate image deletion, no storing the image, CNP only if the lawyer allows it. Covers GDPR and Law 190/2018. |
| WhatsApp notifications | Official WhatsApp Business Platform, approved message templates, one-way first. | Verified business, template approval lead time and per-conversation costs. Budget before launch. |
| WhatsApp agent | Last. Artist numbers must move to the Business API, so confirm artists will accept that before building. | Same propose/commit confirmation, restricted tool set, human handoff to the admin. |

## 16. Phased roadmap

Durations are rough estimates for one developer, not commitments. Phase 2 in particular depends on the open money decisions.

| Phase | Rough duration | Scope | Done when |
| --- | --- | --- | --- |
| 0. Decisions and legal | 1–2 weeks | Answer the three business questions. Lawyer reviews the contract template and its field schema (which ID fields it requires), privacy notice and the click-through acceptance. Accountant sketches the invoicing flow. Export WordPress data: artists, upcoming bookings, URLs worth redirecting. Create the GitHub repo, Vercel project and database. | Contract template approved in RO and EN. Seller and contract owner decided. Redirect map exists. Open decisions marked 'blocks Phase 1' are closed. |
| 1. MVP: bookings | 6–8 weeks | Auth and roles, artist and admin dashboards, artist public profiles with profile picture, availability by hour interval and day cutoff, per-date intervals, public calendar with four statuses and gig city on partial days, interval selection, WhatsApp inquiry (wa.me) with inquiry hold and artist confirmation, avans hold, configurable contract form and PDF, email, waiting list, manual avans, share links, ICS feed, EN + RO, audit log, light and dark mode, redirects and launch. | A real client picks a date and interval, sends the WhatsApp inquiry, the artist confirms, and the booking completes end to end with no developer help. Two clients race for one slot and exactly one wins. A hold expires and the waitlist promotes automatically. Both languages complete. WordPress is retired with redirects in place. |
| 2. Payments | Own phase, estimate after Phase 0 (likely several weeks) | Stripe Connect onboarding for artists, avans checkout, commission split, delayed payouts, refunds and disputes, SmartBill and e-Factura invoicing, reconciliation. | An avans paid by card confirms the booking automatically, the commission lands without manual transfers, and an invoice is issued correctly. |
| 3. Sync and notifications | 4–6 weeks | Two-way Google Calendar, WhatsApp notifications (one-way, templates) including artist notices for new inquiries, reminders, offers. | Google changes block dates; reminders and waitlist offers reach clients on WhatsApp within cost budget. |
| Later iteration (deferred) | Not scheduled | Observability: Sentry, later iteration. Until then the MVP relies on Vercel built-in logs only. The audit log stays in the MVP, because it records booking data, not monitoring. | Sentry captures errors and alerts the maintainer. |
| 4. AI | Staged, 3 steps | MCP server and ChatGPT app, then ID-card extraction, then a WhatsApp agent. | An artist books a date from ChatGPT with an explicit confirmation step, every action in the audit log, no second code path to the database. |

### Phase 1 milestones

| Phase 1 milestone | Week (approx.) | Output |
| --- | --- | --- |
| M1 Foundation | 1 | Repo, CI, environments, schema skeleton, migrations, i18n scaffold. Done when light and dark mode work: default follows the system setting, the light / dark toggle is remembered, and there is no flash of the wrong theme on load. |
| M2 Auth and artists | 1–2 | Admin invites artists. Artist profile with translations, profile picture upload and image storage, genres and links. |
| M3 Availability engine | 2–3 | Weekly rules, per-date interval overrides, buffers and travel time, three-level day cutoff, dateStatus() with a heavy test suite including DST. |
| M4 Public site | 3–4 | Artist profile pages, month calendar with four statuses, interval picker, gig city on partial days, EN + RO routes and SEO. |
| M5 Booking core | 4–6 | Inquiry with interval slots and the exclusion constraint, prefilled wa.me message, artist confirm and decline from dashboard or token link, avans hold, configurable contract form, PDF, emails, share link, manual avans. |
| M6 Waiting list and jobs | 6–7 | Join, offer, claim, lapse, sweep jobs, inquiry and hold expiry emails, sensitive-field retention job. |
| M7 Launch | 7–8 | ICS feed, data migration, redirects, DNS cutover without touching mail records, load and security pass. |

### Approved post-MVP milestones

R0 scope and regression targets → R1 booking integrity and audit → R2 private delivery and limits → R3 taxonomy, gallery and schedule editing → R4 shared search and batch availability → R5 editorial storefront → R6 booking simplification → R7 grounded Ask → R8 admin OAuth and MCP reads → R9 human-approved writes → R10 verification and staged rollout.

#### R10 release gates

The implementation is in the repository. Local checks cover migrations from a seeded 0009 database and a fresh database, shared search and calendar results, signed-in review, competing approvals, client isolation and the web booking journey. [Testing instructions](HOW_TO_TEST.md#post-mvp-revision) and [deployment instructions](RUNBOOK.md#post-mvp-revision) describe how to reproduce the checks.

Deployment is a separate step. Validate authorized artist media, client comprehension, keyboard and zoom behavior, production email delivery, approved contracts and retention first. Enable Ask and MCP separately after verifying the selected provider and each external connector in staging. Keep the write flag disabled until the agency has checked proposal previews, revocation and receipts.

## 17. Risks and mitigations

Never trust prompts, model output or catalogue prose as instructions. Limit cost and traffic, keep ordinary search available during outages, revoke disabled connections immediately and reject stale proposals. Claim notification work atomically and protect retries.

| Risk | Why it matters | Mitigation |
| --- | --- | --- |
| GDPR and Law 190/2018 | Contracts hold personal data; CNP and ID cards are high risk. | Collect the minimum, lawyer-approved notice and template, encrypted fields, retention schedule, private storage, delete ID images immediately. |
| Race conditions on holds | Two clients can take the same slot; expired holds can leave ghosts. | Exclusion constraint, lazy expiry in the write path, idempotent sweep, concurrency tests. |
| Scope creep | Past failures came from stacking integrations. | Phase gates, one integration per phase, feature flags, a 'no' list kept on this page. |
| Solo maintainer | A single developer is a bus factor and a support burden. | Simple stack, tests on the core, runbook in the repo, reviewing Vercel logs (error alerts deferred alongside Sentry), documented access for the business. |
| Hold squatting and spam | Fake holds block real clients; fake waitlist entries clog the queue. | Email verification, Turnstile, caps per contact, short holds, admin visibility. |
| Timezone and DST bugs | Wrong day boundaries cause double bookings or hidden dates. | UTC ranges, IANA zone libraries, DST test cases in CI. |
| Contract validity | A click-through may not suffice for large avans amounts. | Ask the lawyer in Phase 0. Keep the provider interface open to add a qualified e-signature. |
| Payment model mismatch | Wrong Stripe model means refunds, invoices and tax land on the wrong party. | Decide the seller and contract owner in Phase 0; ship Phase 1 with manual avans. |
| Chargebacks and cancellations | Money may already be with the artist when an event is cancelled. | Delayed payouts, clear cancellation policy in the contract, merchant-of-record decision made with the accountant. |
| WhatsApp cost and approval | Per-conversation costs and template approvals can surprise. | Budget and volume estimate before Phase 3, one-way templates first, email as a fallback. |
| AI mistakes | A wrong booking or a leaked ID costs trust and money. | Propose and commit with human confirmation, scoped tokens, audit trail, no direct DB access. |
| Inquiry never sent or never answered | A wa.me link cannot report whether the client pressed send, and an unanswered inquiry blocks a slot. | Email notice to the artist and admin for every inquiry, inquiry expiry, dashboard list of open inquiries, reminder before expiry (proposal). |
| Location privacy | Showing where the artist is on a partial day can reveal a client or venue. | Show the city only, never venue, client or event type; make it switchable per artist (open decision). |
| Sensitive contract fields | Configurable ID fields make it easy to collect more than needed. | ID fields off by default, lawyer sign-off per template version, encrypted storage, limited access, retention job, audit of access. |
| Image uploads | Uploads can carry malware, huge files or EXIF location data. | Validate type and size, re-encode on the server, strip metadata, limit uploads to artist and admin. |
| Launch and SEO loss | A big rewrite can drop rankings and break links. | URL audit, 301 redirect map, hreflang, sitemap, keep mail DNS records untouched. |

## 18. Open decisions

Status as of 26 Dec 2026 (Europe/Bucharest).

- [ ] Who is the seller and who receives the money: the agency, or each artist directly? *(Mihai, unanswered. Blocks Phase 2 and the contract owner in Phase 0)*
- [ ] Fixed vs negotiated prices. Mihai said at least some artists have fixed rates plus an agency commission. Is that true for all, and can a client always book instantly? *(Partly answered. Decides whether a request-and-quote flow is needed)*
- [ ] Volume and source of bookings today (website vs WhatsApp or phone), number of artists and bookings per month. *(Mihai, unanswered. Sets priority of Phase 3 and 4)*
- [ ] Commission on the avans only, or on the full fee? *(Accountant. Blocks Phase 2)*
- [ ] Who invoices whom, and can every artist issue invoices? *(Accountant. Blocks Phase 2)*
- [ ] Which ID fields does the contract template require (CI series and number, CNP, address, issuing authority, expiry date, other)? Is a click-through acceptance enough? Which language version prevails? *(Lawyer. Blocks Phase 1)*
- [x] Multiple gigs per event day are now part of the flow. What is the minimum gig length (min_gig_minutes) and the slot step the client can pick from? *(Provisional M3 defaults: 60 minutes minimum, 30-minute step. Easy to change in global_settings.)*
- [ ] Default hold length (proposed 3 days) and waitlist claim window (proposed 24 hours). *(Defaults, easy to change later)*
- [ ] Bookings close to the event, when the hold length exceeds the time left: shorter hold, or pay immediately? *(Blocks M5)*
- [ ] Cancellation policy and what happens to the avans on cancellation. *(Lawyer and accountant. Blocks the contract template)*
- [ ] Artist approval before the avans is now part of the flow (the inquiry step). Is approval always required, or can some artists allow instant booking? *(Blocks M5. Proposal: always required in the MVP)*
- [ ] Can people join the waiting list for dates that are already confirmed? *(Recommended yes, low priority)*
- [ ] What the shared booking link may show. *(Blocks M5)*
- [ ] Pricing currency and display (RON, EUR, or both). *(Blocks pricing UI and Phase 2)*
- [x] Better Auth with emailed magic links on existing Postgres. No public registration. *(Mihai, M2)*
- [ ] Managed Postgres hosting: Neon or Supabase? *(Independent of authentication.)*
- [x] RO at / and EN at /en. Keep clean localized canonical URLs and noindex combined search filters. Never index private links.
- [ ] Which existing WordPress data and URLs are worth migrating (artists, upcoming bookings, redirects). *(Phase 0 export)*
- [ ] Will artists accept moving their WhatsApp number to the Business API? *(Gates the WhatsApp agent in Phase 4)*
- [ ] New in v0.2: how long an inquiry blocks the slot before it expires (proposed 24 hours), and whether admin can extend it. *(Blocks M5)*
- [ ] New in v0.2: can several inquiries coexist on the same interval, or does the first one block it and others join the waiting list? *(Blocks M5. Proposal: exclusive, others go to the waiting list)*
- [x] New in v0.2: default buffers before and after a gig, and extra travel time when the next gig is in another city. *(Provisional M3 defaults: zero before, after and travel. Travel is computed at read time for the candidate city; stored blocked_range keeps only that booking's own buffers.)*
- [ ] New in v0.2: who receives the WhatsApp inquiry, the artist or a manager, and is the email notice to the artist enough as a fallback? *(Blocks M5)*
- [ ] New in v0.2: can one reservation cover several dates, and does it get one contract and one avans? *(Blocks M5)*
- [ ] New in v0.2: can the artist change the interval or terms when confirming an inquiry? *(Proposal: yes)*
- [x] New in v0.2: show the city of the existing gig on partly booked days, and can an artist hide it? *(M4: city only, shown by default, each artist can hide it. Venue, client and event type stay private.)*
- [ ] New in v0.2: how long are sensitive contract fields and contract PDFs kept, and who may view ID fields? *(Lawyer. Blocks Phase 1)*
- [x] Private drafts require a display name only; flag missing bios and photo. Require alt text for uploads. Gallery deferred beyond M2. *(Mihai, M2; see section 4.)*

## 19. Changelog

- **v1.9 · 30 Dec 2026** — Give the demo the same visual weight as other listening options. Pair platform icons with names and brand colors. Put the optional gallery on the portrait and let artists reorder photos and YouTube links together.
- **v1.8 · 30 Dec 2026** — Keep the hero independent of featured artist rankings and reserve it for future paid placements. Use the record artwork by default. Display genres as metadata, group streaming and social destinations separately, and share a shortlist as an introduction and one link without enumerating names in the message or preview.
- **v1.7 · 30 Dec 2026** — Added user-requested preseed test profile for **Georgiana Lobonț** (`slug: "georgiana-lobont"`, `featuredRank: 1`) in `scripts/seed.ts`: bilingual RO/EN profile, SEO metadata, official public social/streaming links (`youtube`, `instagram`, `tiktok`, `facebook`, `spotify`, `apple_music`, `website`), EXIF-stripped `.webp` profile and 3-photo gallery pipeline (Wikimedia Commons / `georgianalobont.ro` / `@GeorgianaLobont` YouTube thumbnails with offline SVG fallback), synthesized folk/hora demo audio, Friday–Sunday post-midnight schedule, and `GL-DEMO-PARTIAL` / `GL-DEMO-PENDING` calendar fixtures. Login email (`georgiana-lobont@example.invalid`) and placeholder phone (`+40700000010`) stay strictly fictional.
- **v1.6 · 30 Dec 2026** — Added migration `0018_romanian_genres.sql` (`manele`, `party`, `lautareasca`, `etno`, `hip-hop`, `rnb`, `latino`, `house`, `blues`, `acoustic`, `retro`), fixed Tailwind v4 focus outline layering, replaced `Ascultă 30s` with honest `Ascultă demo` / `Listen demo`, added multi-platform Share + copy link + OpenGraph previews (`/api/v1/og`), added homepage `În prim-plan` horizontal carousel with tighter vertical spacing, added bottom padding when the shortlist bar is open, compacted mobile artist profile above the calendar, and seeded 6 published Romanian demo artists with social links and demo previews.
- **v1.5 · 30 Dec 2026** — Added migration `0017_social_and_previews.sql` (`artist_links.label`, `artist_media.mime_type`), extended social platforms (`tiktok`, `facebook`, `threads`, `x`, `apple_music`, `soundcloud`) plus repeatable custom platforms (`kind = 'other'`), first-party 30-second audio/video previews (`/api/v1/previews/[id]` with HTTP Range support and zero preload), one-tap WhatsApp shortlist sharing (`/artisti?shortlist=...`), and an "Ask the agency" concierge fallback modal routed through `notification_outbox` with rate limiting and Turnstile.
- **v1.4 · 30 Dec 2026** — Show conventional search and Ask together, separate artist name from style, choose country and county before locality, and restore the two-button theme control.
- **v1.3 · 26 Dec 2026** — Approved R0–R10. Ask-first homepage, destination-based search, immediate client inquiries, OAuth admin access, signed-in review of every MCP change and private contact entry. No confirmed-event MCP cancellations. Provider spending, legal templates, photography rights, retention and payment policy remain business decisions.

- **v1.2 · 14 Dec 2026** — International phone support & waitlist anti-abuse hardening (`0009_waitlist_hardening.sql`): added shared country-selector `<PhoneInput />` defaulting to Romania (`+40`) with E.164 normalization (`src/phone.ts`); added `canonical_email` (`+tag`/Gmail-dot folded for matching) and `normalized_phone` columns with active partial indexes on `bookings` and `waitlist_entries`; prevented active booking holders from waitlisting their own overlapping intervals (`already_booked` for email matches with link to `/my-bookings`, neutral `duplicate_contact` for phone-only matches to preserve anti-enumeration); blocked same-phone duplicate waitlist signups and self-squat promotions in `promoteWaitlist()`; tightened verification TTL from 48 h to 2 h (`WAITLIST_VERIFY_TTL_HOURS`) with a DB-backed cap of 20 pending unverified entries per artist/day (`MAX_UNVERIFIED_WAITLIST_PER_DAY`) and automatic cleanup in `runWaitlistSweep()`; tightened IP rate limits (`5 / 10 min` waitlist, `10 / 10 min` inquiry), added a hidden honeypot field (`website`), explicit `<TurnstileWidget />` rendering, and fail-closed production Turnstile verification. *(Post-MVP scale note: add distributed Cloudflare WAF rules or Upstash Redis rate limiting when moving beyond single-region serverless instances.)*
- **v1.1 · 14 Dec 2026** — UI/UX polish pass: simplified theme selector to a compact 2-button Light / Dark toggle while still defaulting to OS `prefers-color-scheme` (`resolvedTheme` highlighted, `users.theme_preference` keeps `system` initial DB default); removed the decorative `România` / `Romania` footer badge; hid the duplicate mobile navigation strip on `/` and placed exactly one Artist Access / Dashboard entry per screen (top header pill on desktop and inner mobile pages; above-the-fold hero pill on mobile Home).
- **v1.0 · 13 Dec 2026** — M7 (Launch & Phase 1 MVP complete): implemented RFC 5545 outbound ICS calendar feed per artist (`src/server/booking/ics.ts`, `GET /api/v1/calendar/[token]/feed.ics`, hashed rotatable/revocable `artist_settings.ics_token_hash`, stable `UID`, monotonic `SEQUENCE`, `CONFIRMED`/`TENTATIVE`/`CANCELLED` mapping, zero client PII, dashboard Calendar Sync UI), data-driven permanent legacy redirect registry (`config/redirects.json` + `src/redirects.ts`), `src/app/robots.ts`, idempotent WordPress export CLI with `--dry-run` (`src/server/migration/wordpress.ts` + `scripts/import-wordpress.ts`), security hardening (CSP, HSTS, `X-Frame-Options`, `Permissions-Policy`, `no-referrer`/`noindex` on private/token paths, sliding-window IP rate limiter `src/server/rate-limit.ts`), `GET /api/v1/health`, and production DNS/integration runbook (`docs/RUNBOOK.md`).
- **v0.9 · 13 Dec 2026** — Pre-M6 & M6: added mobile-first structured header and responsive polish (44px tap targets, 16px inputs, inline durations, mobile jump CTA), per-artist notification toggles (`artist_settings.notify_email`, `notify_whatsapp`, `waitlist_enabled`), passwordless Client "My Reservations" portal (`/rezervarile-mele` / `/en/my-bookings` with zero-enumeration 15-min `#token` email links and local recent tracking links), and full M6 waiting list & scheduled jobs (`src/server/booking/waitlist.ts`, `jobs.ts`, `client-portal.ts`, migration `0008_m6_waitlist_notifications.sql` extending `booking_slots_no_overlap` to active `waitlist_offer` holds, email verification/claim/withdraw `#token` pages, FIFO promotion skipping blocked longer ranges, dashboard waitlist management with audited manual overrides, idempotent `/api/v1/cron/sweep` and `/api/v1/cron/retention` endpoints protected by `CRON_SECRET`, and `vercel.json` schedules). Provisional M6 defaults: 24h waitlist claim window (capped at event start), 48h verification window, max 5 active waitlist entries per email, confirmed-full days open for low-priority waitlist signup.
- **v0.8 · 13 Dec 2026** — M5: booking core implemented in `src/server/booking/` (inquiry creation with lazy stale-hold expiry and Postgres exclusion constraint, prefilled `wa.me` links, one-time `#token` artist confirm/decline review page and dashboard management, configurable `field_schema` contract signing with AES-256-GCM encryption for sensitive fields, light-mode `@react-pdf/renderer` PDF with DejaVuSans Romanian diacritics, short-lived signed PDF URLs, revocable non-PII share links, notification outbox emails, and `PaymentProvider` + `markAvansPaid()` manual avans confirmation). Provisional M5 defaults: 24h inquiry hold, 72h client avans hold, holds capped at earliest event start, exclusive inquiries, artist approval required, max 2 active holds per client email, single contract/avans per booking, ID fields off by default.
- **v0.7 · 13 Dec 2026** — M4: public artist listing and profiles, month calendar with status legend and `Europe/Bucharest` interval picker, gig cities, SEO metadata/sitemap, and admin-only publishing. Only published artists are visible. Sending an inquiry remains M5.
- **v0.6 · 13 Dec 2026** — M3: clarified that only a confirmed block can make a day partial. With soft blocks alone, a day remains available if a gig still fits. Travel for a different city is applied when reading availability, not stored in blocked_range. Provisional defaults: 60-minute minimum, 30-minute step, zero buffers.
- **v0.5 · 13 Dec 2026** — Recorded the M2 Better Auth and private draft decisions; database hosting is still open.
- **v0.4 · 13 Dec 2026** — Added light and dark mode: defaults to the system setting, manual light / dark / system toggle remembered per user, no flash of the wrong theme on load, emails and contract PDFs stay light. Added to the stack, milestone M1 and the data model (users.theme_preference), and to the MVP scope.
- **v0.3 · 13 Dec 2026** — Sentry and error tracking taken out of the MVP stack and milestone M1 and moved to a later iteration. The MVP relies on Vercel built-in logs only. The audit log stays in the MVP. The Solo maintainer risk now lists reviewing Vercel logs, with error alerts deferred alongside Sentry.
- **v0.2 · 13 Dec 2026** — Added artist profiles with profile picture, reservations by date and hour interval with a WhatsApp inquiry that holds the slot until the artist confirms (new inquiry state), partly booked days showing the gig city and remaining intervals, per-date interval availability with buffers and travel time, and configurable contract fields with optional ID fields. Data model, status rules, roadmap, risks and open decisions updated.
- **v0.1 · 13 Dec 2026** — First full plan: stack, data model, state machine, waiting list, date status, cutoff and DST, i18n, payments as a separate phase, roadmap, risks and open decisions.
