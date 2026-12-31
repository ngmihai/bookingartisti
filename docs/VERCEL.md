# BookingArtisti first Vercel deployment

Use a fresh database and a stable HTTPS hostname. Start with a test subdomain if the main domain already serves visitors. Keep staging data and secrets separate.

## 1. Set up four services

1. **Vercel Pro**. Import the Git repository as Next.js, Node 24, root directory `.`, default build. The [cron schedule](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs) runs every 15 minutes. Connect a [private Blob store](https://vercel.com/docs/vercel-blob/security) and confirm `BLOB_READ_WRITE_TOKEN` is present in Production.
2. **[Neon](https://neon.com/docs/extensions/extension-explorer)**. Create a Postgres 17 database near your Vercel functions. Copy the direct owner connection string with SSL. Migrations enable `btree_gist` and `pg_trgm`.
3. **[Resend](https://resend.com/domains)**. Verify a sender subdomain such as `mail.bookingartisti.com` using the DNS records shown. Disable click and open tracking. Create a sending API key. Keep your existing mailbox records.
4. **[Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/)**. Create a Managed widget for the exact hostname visitors use. Save both keys.

## 2. Prepare the database once

From the repository on your Mac, use Node 24 and `psql`. Paste the direct owner URL at the hidden prompt. Use a real inbox for the first admin. Run each step only after the previous one succeeds.

```zsh
npm ci
read -rs 'DATABASE_URL?Neon direct owner URL: '
export DATABASE_URL
npm run db:migrate
read 'ADMIN_EMAIL?Your admin email: '
ADMIN_EMAIL="$ADMIN_EMAIL" npm run admin:create
psql "$DATABASE_URL"
```

Inside psql, create a restricted login. Set a new random password at the prompts and store it securely.

```sql
CREATE ROLE app_runtime LOGIN;
\password app_runtime
GRANT USAGE ON SCHEMA public TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_runtime;
REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_log FROM app_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_runtime;
\q
```

Run `unset DATABASE_URL ADMIN_EMAIL` in Terminal. Use the **app_runtime** connection string and password in Vercel. Keep the owner URL for migrations only. Reapply grants for new tables after future migrations. Never run `db:seed` against hosted data.

## 3. Vercel → Project → Settings → Environment Variables → Production

| Variable | Value |
|---|---|
| `DATABASE_URL` | Neon runtime URL with SSL |
| `BETTER_AUTH_URL` | Exact public origin, e.g. `https://bookingartisti.com` |
| `RESEND_API_KEY` | Resend sending key |
| `EMAIL_FROM` | e.g. `rezervari@mail.bookingartisti.com` on the verified domain |
| `BLOB_READ_WRITE_TOKEN` | Connected private store token |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Public widget key |
| `TURNSTILE_SECRET_KEY` | Private widget key |
| `BETTER_AUTH_SECRET`, `MAIL_LINK_SECRET`, `CONTRACT_ENCRYPTION_KEY`, `CRON_SECRET` | Four separate values. Run `openssl rand -hex 32` four times and save each securely. |

Leave `ALLOW_DEMO_DATA`, `MAILPIT_URL`, `ASK_DEMO`, AI and MCP flags unset. Optional `AGENCY_WHATSAPP_PHONE` uses international format. No WhatsApp API or payment gateway is needed.

## 4. Deploy and check

1. Push the reviewed app, migrations and lockfile to the connected Git branch. Exclude secrets, local databases and media. Deploy again after setting variables.
2. Add the hostname under Domains. Apply only the web DNS records Vercel shows. Preserve existing email DNS.
3. Open `/api/v1/health` and check for `"db":"up"`. Verify both jobs under Cron Jobs. The sweep runs every 15 minutes and retention runs daily.
4. Open `/login` with the admin inbox. Invite an artist, upload a photo, add hours, publish, and test a Turnstile inquiry and email delivery. A new database starts with no artists.
5. **Before real bookings**, publish reviewed Romanian and English contract versions with `status=published`, `approved_by` and `approved_at`. The starter templates cannot be used for production signing. Verify signing, PDF download and manual deposit in staging. See [the runbook](RUNBOOK.md) for the full rehearsal.
