# Admin / Agency Testing Flows

Covers every workflow performed by an agency administrator (`admin@example.invalid`).

Prerequisites: local server running (`npm run dev`), database seeded (`npm run db:seed`), Mailpit open at `http://127.0.0.1:8025`. See [docs/HOW_TO_TEST.md](../HOW_TO_TEST.md).

---

## 1. Admin Sign-In & Roster Overview

1. Open **Window B (Incognito)** at `http://localhost:3000/login`.
2. Enter `admin@example.invalid` → click **Trimite-mi linkul**.
3. Open Mailpit (`http://127.0.0.1:8025`). Preview the link in a separate browser profile first. Verify that **Intră în cont** appears without signing in. Then open the same link in Window B without pressing the button in the other profile.
4. Expected: lands on **Lista artiștilor** (`/dashboard`) showing navigation links: **Lista artiștilor**, **Rezervări**, **Listă de așteptare**, and (when `MCP_ENABLED=true`) **Conexiuni AI**.

---

## 2. Inviting Artists & Managing Drafts / Publishing

1. On `/dashboard`, use **Invită un artist**:
   - Display name: `Formația Test`
   - Email: `formatia-test@example.invalid`
   - Profile slug: `formatia-test`
   - Language: `RO` (or `EN`)
   - Click **Trimite invitația**.
2. Expected:
   - Artist appears in the roster as **Profil privat în lucru** + **Cont neactivat**.
   - Invitation email arrives in Mailpit with a one-time sign-in link.
   - Confirm duplicate email/slug is rejected cleanly.
   - Test **Retrimite invitația** (verifies cooldown message if triggered within 1 minute).
3. Open the artist's editor (`/dashboard/<id>`):
   - Set **Ordine pe prima pagină (`featuredRank`)** (admin-only field) to control homepage spotlight order.
   - Click **Publică profilul** → artist becomes live on `/artisti` and `/sitemap.xml`.
   - Click **Retrage în ciornă** → artist and profile photo return `404` for anonymous visitors (note public image cache TTL of 5 min if previously fetched).

---

## 3. Managing All Bookings

1. Open **Rezervări** (`/dashboard/bookings`).
2. Test status filter pills (`Toate`, `Așteaptă confirmarea artistului`, `Confirmat de artist`, `Contract semnat`, `Confirmat`, `Refuzat`, `Expirat`, `Anulat`).
3. Click **Deschide →** on any booking (`/dashboard/bookings/<id>`):
   - **Inquiry actions:** Enter optional total fee, avans amount, currency (`RON` / `EUR`), and confirm or decline.
   - **Hold extension (`Prelungește termenul`):** Enter extra hours + **mandatory reason** → verify updated deadline and new entry in **Jurnal de activitate** (`audit_log`).
   - **Manual Avans Confirmation (`markAvansPaid`):** On a `contract_signed` booking, enter optional payment reference (e.g. `OP-TEST-001`) and click **Marchează avansul ca plătit** → booking moves to `Confirmat`, client receives confirmation email, and audit trail records `booking.avans_paid`.
   - **Share link rotation:** Click **Generează un link nou (revocă linkul vechi)** → verify previous `/rezervare/<old-token>` returns `404`, new link works.
   - **Signed contract & sensitive fields:** Download signed PDF via short-lived signed URL. If the contract template has encrypted ID fields enabled, confirm only admin & the booking's artist can view decrypted values (never visible on share links, emails, ICS, or MCP).
   - **Cancellation:** Cancel a booking with optional reason → verify slot is freed and eligible waitlist promotion fires.

---

## 4. Waiting List Oversight & Priority Override

1. Open **Listă de așteptare** (`/dashboard/waitlist`).
2. Inspect waiting entries across all artists (email verification badge, requested interval, status).
3. On an eligible waiting entry whose date/interval is free, click **Oferă prioritar**, enter a **mandatory reason**, and confirm.
   - Expected: exclusive offer hold is created, client receives claim email in Mailpit, and override is logged in `audit_log`.
4. Confirm attempting an override on a still-blocked interval fails cleanly with an overlap error.

---

## 5. Agency AI Connections & Approvals (`/dashboard/agency`)

When `MCP_ENABLED=true`, follow the full OAuth 2.1 + proposal approval test checklist in **[SYSTEM_AND_AI_FLOWS.md](SYSTEM_AND_AI_FLOWS.md)**.

---

## 6. Mobile Admin Ergonomics (`375×667`)

1. Toggle DevTools mobile view (`375×667`) while signed in as admin.
2. Check `/dashboard`, `/dashboard/bookings`, `/dashboard/bookings/<id>`, and `/dashboard/waitlist`.
   - Expected: zero horizontal overflow, full `44px` tap targets on all nav links and buttons, stacked single-column cards.

---

## 7. Receiving "Ask the Agency" Concierge Leads

1. From **Window A (Client)**, trigger **Cere o alternativă agenției →** on `/artisti?country=AL` or an empty search and submit a test inquiry.
2. Open Mailpit (`http://127.0.0.1:8025`).
   - Expected: Active admin account (`admin@example.invalid`) receives an email with subject *"Cerere nouă pentru recomandare de artiști"*, containing client contact details, approximate date, location, and message.
   - Verify `audit_log` contains `concierge.request_created` with zero PII (`hasDate`, `hasLocation`, `locale` only).
