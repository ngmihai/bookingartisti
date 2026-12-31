# User / Client Testing Flows

Covers every public visitor and client journey across **desktop (`1440×900`)** and **mobile (`375×667`, `390×844`, `320×800`)**.

Prerequisites: local server running (`npm run dev`), database seeded (`npm run db:seed`), Mailpit open at `http://127.0.0.1:8025`. See [docs/HOW_TO_TEST.md](../HOW_TO_TEST.md) for setup.

---

## 1. Homepage, Languages & Theme (Desktop + Mobile)

1. Open `http://localhost:3000` in **Window A**.
2. **Expected homepage minimalism:**
   - No decorative `"MUZICĂ PENTRU EVENIMENTUL TĂU"` eyebrow above the hero heading.
   - Headline (`Găsește artistul potrivit.`) and concise description are visible on both desktop and mobile.
   - Unified search bar appears cleanly above the featured artist roster.
   - If Ask is enabled (`AI_ASK_ENABLED=true`), the recommendation bar sits **flush** with the search bar above it, with the **Recomandă-mi artiști →** button cleanly **inside** the same container (no resize grip handle, no floating mascot).
3. **Theme toggle:** Click Sun / Moon, reload (`Cmd+R` / `Ctrl+R`).
   - Expected: follows OS preference initially, remembers manual Light/Dark choice across reloads and language switches with zero flash.
4. **Language switch:** Click **EN** → URL changes to `/en`, all copy switches to English. Click **RO** → returns to `/`.
5. **Mobile viewport check (`375×667`, `390×844`, `320×800`):**
   - Zero horizontal scrolling (`scrollWidth <= innerWidth`).
   - Header fits cleanly on 2 compact rows without clipping.
   - Search bar renders a clean 2-column grid on `375px` (`Nume artist` full-width, `Tip sau gen` + `Data evenimentului` paired, `Țara` + `Județul` paired, `Caută artiști →` full-width) and a clean single column on `320px`.

---

## 2. Unified Search, Searchable Country/County & Calendar DatePicker

1. Open `http://localhost:3000/artisti`.
2. **Searchable `Țara` (Country) dropdown:**
   - Click **Țara** (default `România`).
   - Expected: Desktop opens a clean anchored popover with an instant search box at the top; mobile (`< 640px`) opens a bottom sheet with a close button and pinned search box.
   - Type `germ` (no scrolling required) → list narrows to **Germania** → click it (or press `Enter`).
   - Expected: URL updates to `?country=DE`, label switches from `Județul` to `Regiunea`.
   - Click **Regiunea**, type `berl`, select **Berlin** → URL updates to `?country=DE&county=Berlin`.
3. **Searchable `Tip sau gen` (Style / Genre) dropdown:**
   - Open **Tip sau gen**, type `jazz` → select **Jazz**.
   - Test keyboard close: focus trigger, press `Enter`, then press `Escape` → popover closes and focus returns to the trigger.
4. **Custom Calendar DatePicker (`Data evenimentului`):**
   - Click **Data evenimentului** (shows `Alege data`, never ugly browser `dd/mm/yyyy`).
   - Expected: Localized Monday-first calendar popover (bottom sheet on mobile) with prev/next month buttons, **Sâmbăta viitoare** quick chip, and **Șterge** button when a date is selected.
   - Click **Sâmbăta viitoare** → URL updates with `?date=YYYY-MM-DD`, artist cards show live availability badges (`Disponibil`, `Parțial disponibil`, `În așteptare`).
5. **High-visibility Empty & Foreign Destination Callout Banners:**
   - Visit `/artisti?country=AL` (or pick **Albania** in `Țara`).
   - Expected: Prominent high-contrast callout banner with vermilion left accent bar (`Niciun artist cu baza în Albania`), explanation text (*"Nu am găsit artiști disponibili din Albania. Poți întreba artiștii de mai jos dacă se pot deplasa."*), **Disponibili la cerere pentru deplasare** badge next to the count, and a **Șterge filtrele** button.
   - Visit `/artisti?q=nonexistent-artist-xyz`.
   - Expected: Dashed empty-state card (`Niciun artist găsit`) with **Șterge filtrele** button.
   - Visit `/artisti?genre=nonexistent-genre`.
   - Expected: Same clear empty state and `<meta name="robots" content="noindex, follow">`.

---

## 3. Artist Profile, Gallery & Partial-Day Privacy

1. Open **Georgiana Lobonț** (`/artisti/georgiana-lobont`) — the featured #1 test artist with real photo, 3-image gallery, folk demo audio, 7 official social links, and Fri–Sun post-midnight schedule — or **Orbita Demo** (`/artisti/demo-orbita`).
2. **Mobile back link:** On `375×667`, verify the **← Artiști** back link is visible and tappable.
3. **Gallery lightbox:**
   - At 320px and 375px, check that Orbita’s five labeled actions fit on one row. On Georgiana’s profile, check that four listening actions appear above four social and website links with no divider. Open **Distribuie** and check the six colored icons and text labels fit.
   - At 1280px, check that Georgiana’s eight actions share one row. Availability starts directly below the profile, with no duplicate jump button.
   - Click **Galerie** on the portrait to open the viewer with `1 / 3` counter, **← / →** buttons, backdrop click to close, and `Escape` / Arrow keys support.
4. **Partly booked day privacy & pending Sunday:**
   - On `/artisti/georgiana-lobont`, click the **orange Saturday** (`GL-DEMO-PARTIAL`, two Saturdays ahead) → shows *"Artistul cântă și în Cluj-Napoca. Orele de mai jos sunt libere."* with afternoon and late-night (`03:00 a doua zi`) intervals.
   - Click the **dashed yellow Sunday** (`GL-DEMO-PENDING`, the day after) → shows waiting-list signup.
   - On `/artisti/demo-orbita`, click the **orange Saturday** (`DEMO-LIVE`) → shows `Brașov` only (`16:00 – 18:00`, `20:00 – 23:00`).
   - **Privacy check:** Only the city is shown — never client name, email, phone, venue, or event type.

---

## 4. Full 3-Step Booking Wizard & Mobile Bottom Sheet

1. Open **Ecou Demo** (`/artisti/demo-ecou`).
2. **Step 1 — `1. Dată și ore`:**
   - Click a **green Saturday** (`Disponibil`).
   - Test quick duration chips (`1 h`, `2 h`, `3 h`, `4 h`, `Eveniment complet`, and `Seară · 18–23` if it fits).
   - Watch the live timeline bar update.
   - **Multi-day / mobile check:** Click **Adaugă la cerere**.
     - On desktop: accented **Cererea ta** bar appears above the calendar.
     - On mobile (`375×667`): single sticky bottom bar appears — tap **Vezi ⌃** to open the bottom sheet, inspect/remove intervals, or tap **Continuă →**.
   - **Adjacent-month shortcut:** Navigate to `2027-02`, click dimmed `6 martie Disponibil` → switches cleanly to `2027-03` with a *"Mutat la martie 2027"* notice.
3. **Step 2 — `2. Detalii`:**
   - Event type: `Nuntă`
   - City: `Sibiu` (verify country/county context label if coming from search)
   - Venue (optional): `Sala Thalia`
   - Full name: `Andrei Popescu`
   - Email: `andrei@example.invalid`
   - Phone: use the international country code selector (`+40` default) + number
   - Message: `Concert acustic`
   - Click **Verifică cererea →**.
4. **Step 3 — `3. Confirmare`:**
   - Review all summary sections. Test **Modifică detaliile** to confirm typed inputs stay preserved.
   - Click **Trimite solicitarea**.
5. **Tracking / Share page (`/rezervare/<token>`):**
   - Displays `BA-XXXXXXXX`, status **Așteaptă confirmarea artistului**, actual **Cererea expiră la** deadline in Bucharest time (based on the artist’s hold duration and capped at the first event start), and **Trimite pe WhatsApp** (`https://wa.me/...`).
   - **Privacy check:** `andrei@example.invalid`, phone number, and `Sala Thalia` must **never** appear on the public tracking page.
   - **Mailpit check:** 3 emails arrive (artist action email, admin notice, client tracking link).

---

## 5. Contract Signing & PDF Download

1. After the artist confirms (see [ARTIST_FLOWS.md](ARTIST_FLOWS.md)), open the confirmation email sent to `andrei@example.invalid` in Mailpit.
2. Open the `/contract/<token>` link.
3. Fill required fields, tick **all three checkboxes**, and click **Semnează și generează contractul PDF**.
4. Click **Descarcă contractul PDF**.
   - Verify clean light-mode A4 layout and exact Romanian comma-below diacritics (`ă, â, î, ș, ț`).
   - Verify both client and artist received the signed PDF notice in Mailpit.

---

## 6. Waiting List (Join, Verify Email, Claim Offer, Withdraw)

1. Pick a **dashed yellow day** (`În așteptare`) — e.g. on an artist whose Saturday is held by an inquiry.
2. Enter name, email (`elena@example.invalid`), phone, optional city, and hours → click **Înscrie-mă pe lista de așteptare**.
3. Open Mailpit → click `/lista-asteptare/confirma#<token>` → press **Confirmă înscrierea** (loading the page alone must **not** verify).
4. Once the blocking inquiry is declined or expires (see [ADMIN_FLOWS.md](ADMIN_FLOWS.md) or [SYSTEM_AND_AI_FLOWS.md](SYSTEM_AND_AI_FLOWS.md)), Elena receives `/lista-asteptare/revendica#<token>`.
5. Open the claim link, enter city `Cluj-Napoca`, and press **Revendică și trimite solicitarea** → converts atomically into a live `BA-XXXXXXXX` inquiry.
6. Test withdrawing from an active waiting entry via the emailed withdrawal link (`/lista-asteptare/retrage#<token>`) or inside **Rezervările mele**.

---

## 7. Client "Rezervările mele" Portal (`/rezervarile-mele`)

1. Open `http://localhost:3000/rezervarile-mele`.
2. **Local recent links:** Verify the booking sent in this browser appears under **Vizualizate recent pe acest dispozitiv**.
3. **Email lookup (zero-enumeration check):**
   - Submit `nobody@example.invalid` → shows neutral *"Verifică-ți căsuța de e-mail..."*, **0 emails** sent in Mailpit.
   - Submit `andrei@example.invalid` → identical message on screen, private 15-minute `#token` email arrives in Mailpit.
4. Open the `/rezervarile-mele#<token>` link → verify all bookings, status badges, **Descarcă contractul PDF**, and waiting list entries appear.

---

## 8. Demo Audio/Video Preview on Cards & Profiles

1. Open `http://localhost:3000/artisti`.
2. On **Orbita Demo**, tap **Demo** (top-right pill over the card artwork).
   - Expected: Does **not** navigate away, shows live countdown based on the actual file duration (capped at 30 s, never hardcoded `0:30`), and plays clean audio synthesized by `db:seed`.
3. Tap **Demo** on **Ecou Demo** while Orbita is playing.
   - Expected: Orbita stops automatically so only 1 sample ever plays at once.
4. Open `/artisti/demo-orbita` and verify the compact mobile header shows avatar, name, genres, **Demo** and labeled streaming and social links. Check **Salvează** and **Distribuie** in the top row and availability below the links.
5. Range streaming check:
   ```sh
   curl -i -H "Range: bytes=0-63" http://localhost:3000/api/v1/previews/00000000-0000-4000-8000-000000000111
   # Expected: HTTP/1.1 206 Partial Content
   ```

---

## 9. Multi-Platform Share, Shortlist Bar & Rich Link Previews

1. On `/` or `/artisti`, tap the **heart** button (top-left of each card) on **Orbita Demo** and **Ecou Demo**.
2. Check the saved count, **Distribuie** and clear button on one row. Scroll to the bottom and check the last card clears the bar by about 18px.
3. Tap **Distribuie**. Check **Copiază link** first, then the app grid including Instagram, then **Mai multe aplicații…** on devices with native sharing. Verify that only an intro and a single URL are shared. Facebook needs a public URL for a preview and the person writes their own caption. On localhost, check the explanation instead.
4. Verify `/api/v1/og?slug=demo-orbita&locale=ro` and `/api/v1/og?shortlist=demo-orbita,demo-ecou&locale=ro` return `200 image/png` `1200×630` preview cards with crisp Romanian diacritics.
5. Tap **2 artiști salvați →** → opens `/artisti?shortlist=demo-orbita,demo-ecou` with the shortlist banner and only those 2 artists.

---

## 10. "Ask the Agency" Concierge Fallback

1. Visit `/artisti?country=AL`, `/artisti?q=nonexistent-artist-xyz`, or a sold-out date search.
2. Click **Cere o alternativă agenției →**.
3. Expected: Accessible modal (bottom sheet on mobile) opens prefilled with the current date and destination (`Albania`).
4. Fill details, name, email, phone and submit → confirmation card appears and active admins receive the lead email in Mailpit (`http://127.0.0.1:8025`).
5. When `AGENCY_WHATSAPP_PHONE` is configured in `.env`, verify **Scrie direct pe WhatsApp** also appears inside the modal.
