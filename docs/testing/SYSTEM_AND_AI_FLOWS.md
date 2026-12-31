# System, Recommendation (Ask) & Agency MCP Testing Flows

Covers feature-flagged recommendation search (**Ask**), **Agency MCP OAuth 2.1**, scheduled cron endpoints, concurrency/race checks, and search latency benchmarks.

Prerequisites: local server running on a disposable PostgreSQL 17 database (`ALLOW_DEMO_DATA=true`). See [docs/HOW_TO_TEST.md](../HOW_TO_TEST.md).

---

## 1. Disabled-by-Default Security Gate

With default `.env` (`AI_ASK_ENABLED=false`, `MCP_ENABLED=false`):

```sh
curl -i -X POST http://localhost:3000/api/v1/ask -H 'Content-Type: application/json' -d '{}'
# Expected: 404

curl -i -X POST http://localhost:3000/api/mcp -H 'Content-Type: application/json' -d '{}'
# Expected: 404
```

---

## 2. Homepage Recommendation / Ask (Demo Mode)

Run with loopback demo flags (keeps external LLM credentials empty):

```sh
AI_ASK_ENABLED=true ASK_DEMO=true npm run build
AI_ASK_ENABLED=true ASK_DEMO=true npm run test:e2e -- --project=desktop --project=mobile search.spec.ts
```

Manual checks on `/` (desktop `1440×900` & mobile `375×667`):
1. Confirm the recommendation container sits **flush** with the search bar above it, with **Recomandă-mi artiști →** cleanly **inside** the same container.
2. Confirm copy says *"Sau descrie pe scurt ce eveniment organizezi"* with zero `"AI"` marketing bloat.
3. Click **Nuntă** chip → input prefills cleanly (no resize corner grip).
4. Submit → renders grounded artist cards from Postgres with real match reasons (`Potrivit pentru acest tip de eveniment`), no login wall, and zero bookings/holds created.
5. Test refinement bar: click **Alege o dată** (custom shadcn-style Calendar DatePicker pill, never native browser date picker) and **În București**.
6. Verify privacy guard: no prompt or client PII is logged; only allowlisted music terms reach any remote provider.

---

## 3. Agency MCP Server (OAuth 2.1 PKCE + Human-Approved Proposals)

Register a local fixture OAuth client (callback address is never visited by tests):

```sh
export BETTER_AUTH_URL=http://localhost:3100
export AI_ASK_ENABLED=true ASK_DEMO=true
export TEST_AGENCY=true MCP_ENABLED=true MCP_WRITES_ENABLED=true

npm run agency:register -- ChatGPT https://example.invalid/return
npm run build
npm run test:e2e -- --project=desktop artists.spec.ts search.spec.ts
```

What this verifies automatically:
1. OAuth protected-resource & authorization-server metadata advertise `S256` PKCE only (`plain` rejected with `400`).
2. Unauthenticated `/api/mcp` returns `401`.
3. Admin approves consent at `/dashboard/agency` (only admins can view/consent/revoke; artists get `404`).
4. Streamable HTTP MCP initializes (`bookingartisti`), exposes read tools + write proposal tools (`19` total when `MCP_WRITES_ENABLED=true`).
5. **Proposal safety:**
   - Submitting `update_artist_profile` returns `pending` and **does not mutate** the database before dashboard approval.
   - Replaying the exact same `idempotency_key` + payload returns the same `proposalId`.
   - Reusing the same `idempotency_key` with a different payload is rejected.
   - Approving inside `/dashboard/agency` applies the change atomically, increments `profileRevision`, and writes `audit_log` with `actor_type = 'ai'` and `on_behalf_of`.
   - Submitting a stale revision is rejected cleanly.
   - Private client contacts for `propose_booking` must be entered inside the dashboard review screen — never passed through the model.
   - Confirmed-event cancellation via MCP is blocked by policy.
6. Clicking **Revoke access** in `/dashboard/agency` immediately causes `/api/mcp` calls to return `401`.

---

## 4. Scheduled Jobs (Cron Sweep & Retention)

```sh
CRON_SECRET_VAL=$(grep '^CRON_SECRET=' .env | cut -d= -f2-)

# Unauthorized -> 401
curl -i http://localhost:3000/api/v1/cron/sweep
curl -i http://localhost:3000/api/v1/cron/retention

# Authorized -> 200 JSON summary (idempotent, safe to run twice)
curl -i -H "Authorization: Bearer ${CRON_SECRET_VAL}" http://localhost:3000/api/v1/cron/sweep
curl -i -H "Authorization: Bearer ${CRON_SECRET_VAL}" http://localhost:3000/api/v1/cron/retention
```

---

## 5. Concurrency & Search Latency Benchmarks

```sh
# Proves Postgres GiST exclusion constraint lets exactly 1 of 2 racing inquiries win,
# tests DST cutoffs, waitlist promotion order, and approval replay guards:
npm run test:db

# Rebuild search index & benchmark 500 fictional artists with real weekly schedule evaluation:
npm run search:reindex
npm run benchmark:search
```

---

## 6. Legacy Redirects, Security Headers & Health Check

Covered automatically by `tests/e2e/launch.spec.ts`:
- `GET /api/v1/health` → `200 {"ok":true,"db":"up"}` (`Cache-Control: no-store`).
- `GET /robots.txt` → disallows `/dashboard`, `/contract`, `/rezervare`, `/api/`.
- Legacy redirects `/artist/demo-orbita` → `/artisti/demo-orbita` (`301`/`308`).
- Security headers: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `CSP frame-ancestors 'none'`, `Permissions-Policy`, `Referrer-Policy: no-referrer` + `X-Robots-Tag: noindex` on private routes.
