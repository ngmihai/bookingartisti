# Artist Testing Flows

Covers every workflow performed by an invited artist in the dashboard or via one-time email action links.

Prerequisites: local server running (`npm run dev`), database seeded (`npm run db:seed`), Mailpit open at `http://127.0.0.1:8025`. See [docs/HOW_TO_TEST.md](../HOW_TO_TEST.md).

---

## 1. Passwordless Sign-In (Magic Link)

1. Open **Window B (Incognito)** at `http://localhost:3000/login`.
2. Enter `demo-ecou@example.invalid` and click **Trimite-mi linkul**.
3. Open Mailpit (`http://127.0.0.1:8025`), copy the `/verify#<token>` link into Window B.
4. Window B opens the artist profile editor (`/dashboard/<artist-id>`) automatically. Reopening the link in a signed-out browser should show **Link invalid**.
5. Request a fresh link after one minute. Open it in another browser profile and check that **Intră în cont** is required. Reloading before pressing the button must leave the link usable. Invitations also require explicit confirmation.
6. **Negative test:** Enter an unknown email at `/login` → message is identical on screen, 0 emails delivered in Mailpit.

---

## 2. Profile, Photo & Curated Gallery Management

1. Edit **Prezentare scurtă (RO / EN)**, **Oraș de bază**, **Tip de artist**, **Biografie RO / EN**, **Evenimente**, **Genuri muzicale**, and **Linkuri** (`Instagram`, `TikTok`, `Facebook`, `Threads`, `X (Twitter)`, `YouTube`, `Spotify`, `Apple Music`, `SoundCloud`, `Site web`).
   - Click **+ Adaugă altă platformă** under **Alte platforme și rețele** to add any custom platform (e.g. `Bandcamp`, `Beatport`, `Mixcloud`), save, and confirm it renders on the public profile with an icon pill.
2. **30-second audio/video preview (`Mostră audio sau video (30 sec)`):**
   - Expand **Mostră audio sau video (30 sec)** after saving profile edits.
   - Upload an MP3, M4A, WAV, OGG, MP4, or WebM file up to 4 MB and click **Salvează mostra**.
   - Confirm the inline preview player renders, visitors can play up to 30 seconds directly on the artist card & profile, and draft artist previews return `404` to anonymous callers.
   - Click **Șterge mostra** to remove the clip and verify the file is cleaned up.
2. **Profile photo:**
   - Upload a JPEG/PNG/WebP under 4 MB.
   - Notice **Descrierea fotografiei** becomes required whenever a photo is present.
   - Save → verify server re-encodes to WebP square crop (EXIF stripped).
3. **Gallery (`Galerie`)**
   - Save profile edits first so gallery controls unlock.
   - Expand **Galerie**, upload a photo with required alt description (**Adaugă fotografie publică**).
   - Add a YouTube video link and optional title. Move it above the photo. Reload the editor and verify the order.
   - On the published profile, open **Video** on the portrait. Verify the YouTube link appears first, the next item is the photo and keyboard navigation works (`←`, `→`, `Escape`).
   - Cancel a removal, then confirm it. Check the portrait loses its gallery button when the last item is removed.
4. **Optimistic locking (stale edit protection):**
   - Open the same artist editor in two tabs. Save a change in Tab 1, then click **Salvează profilul** in Tab 2 → displays conflict warning without overwriting Tab 1's save.

---

## 3. Weekly Schedule & Single-Day Exceptions (Custom DatePicker)

1. Expand **Program** (`ScheduleEditor`) on the artist page.
2. **Weekly schedule (`Program săptămânal`):**
   - Verify each weekday sits in a clean card row that wraps neatly on mobile (`375×667`).
   - Toggle a weekday on/off, adjust `De la` / `Până la`, or click **Adaugă ore** for split intervals.
   - Click **Salvează programul** → verify public calendar reflects the updated availability immediately.
3. **Single-day exception (`Excepție pentru o zi`):**
   - Click **Data** → opens the custom localized Calendar DatePicker (with **Sâmbăta viitoare** quick chip).
   - Test **Închis** (`blocked`), **Deschis toată ziua** (`available`), **Anumite ore** (`custom_intervals` with cutoff/setup/teardown/travel minutes), and **Revino la programul săptămânal** (`restore`).
   - Confirm blocked days cannot silently cancel existing bookings.

---

## 4. Booking Rules, Privacy & Notification Toggles

1. Scroll to **Reguli de rezervare și notificări**:
   - **Când expiră cererile noi** — Choose 48 h and save. Reload the profile and check that a new request for an event next month shows 48 hours at review. Send it, note its expiry, then restore the agency default. Check that the existing request keeps its deadline and the next request shows the default.
   - **Durată minimă pe rezervare (`minGigMinutes`):** Change from `Implicit (1 h)` to `3 h` and save → reload public profile → quick chips hide `1 h` and `2 h`, default slot length is `3 h`. Restore back to `Implicit (1 h)` after testing.
   - **Arată orașul unui eveniment confirmat (`showGigCity`):** Disable on `Orbita Demo` and save → reload `/artisti/demo-orbita` partial day → *"Artistul cântă și în Brașov..."* disappears. Re-enable afterwards.
   - **Notificări e-mail (`notifyEmail`)** and **WhatsApp CTA (`notifyWhatsapp`):** Verify new inquiries hide the WhatsApp button when disabled.
   - **Permite lista de așteptare (`waitlistEnabled`):** Disable and verify pending days hide the waitlist signup form.

---

## 5. Confirming or Declining an Inquiry

### Option A — One-time email action link
1. When a client sends an inquiry (see [USER_FLOWS.md](USER_FLOWS.md)), open the email sent to `demo-ecou@example.invalid` in Mailpit.
2. Open the `/rezervare/actiune#<token>` URL in Window B.
3. **Scanner safety check:** Refreshing or simply loading the URL must keep booking status at `inquiry`.
4. Press **Confirmă rezervarea** (or **Refuză solicitarea** with optional reason).
   - Expected on confirm: client receives contract signing link email; status becomes `held` (72h deadline).
   - Expected on decline: interval immediately frees up (or promotes first eligible waitlist entry).

### Option B — Artist Dashboard
1. Click **Rezervări** in the dashboard bar → open a booking (`Deschide →`).
2. Review client contact, venue, schedule, WhatsApp click status, contract status, and audit trail.
3. Test confirming/declining, cancelling, or marking avans paid on your own booking.

---

## 6. Outbound ICS Calendar Sync (Apple / Google Calendar)

1. On your artist dashboard page, scroll to **Sincronizare calendar (ICS)**.
2. Click **Generează link calendar**.
3. Copy the `/api/v1/calendar/<token>/feed.ics` URL immediately (only the hash is stored).
4. Fetch it with `curl -i "<URL>"` or open in browser:
   - Expected: `200 OK`, `Content-Type: text/calendar; charset=utf-8`, `BEGIN:VCALENDAR`.
   - **Privacy check:** Contains `UID`, `STATUS` (`CONFIRMED`/`TENTATIVE`/`CANCELLED`), and gig city only — **zero** client name, email, phone, or venue.
5. Click **Revocă linkul** and re-fetch the old URL → must immediately return `404`.

---

## 7. Role & Isolation Security Checks

1. Signed in as `demo-ecou@example.invalid`, attempt to visit Orbita Demo's editor URL (`/dashboard/00000000-0000-4000-8000-000000000011`).
   - Expected: `404` (never leaks another artist's data).
2. Attempt to visit `/dashboard/agency`.
   - Expected: `404` (admin only).
3. Attempt to self-publish a draft artist.
   - Expected: **Publică profilul** button is not shown to artists — only admins can publish/unpublish.
