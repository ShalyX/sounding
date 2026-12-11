# Sounding Background Push & Scheduler Setup

Sounding supports opt-in Web Push notifications when the Sounding tab is closed.

## Required Server-Only Environment Variables

Configure these in Vercel Project Settings (or `.env.local` for local testing — never commit `.env.local` or print secret values):

- `VAPID_PUBLIC_KEY` — Base64URL uncompressed P-256 public key (65 bytes)
- `VAPID_PRIVATE_KEY` — Base64URL P-256 private scalar (32 bytes, server-only)
- `VAPID_SUBJECT` — `mailto:...` or `https://...` contact URI
- `UPSTASH_REDIS_REST_URL` — Upstash Redis REST HTTPS URL (free tier works)
- `UPSTASH_REDIS_REST_TOKEN` — Upstash Redis REST token (server-only)
- `CRON_SECRET` — Random secret (at least 16 characters) used as `Authorization: Bearer <CRON_SECRET>` for `/api/push/cron`
- `COINGECKO_API_KEY` (or `COINGECKO_DEMO_API_KEY`) — Server-only CoinGecko key (falls back to CoinGecko public API if unset)

Generate a fresh VAPID keypair locally without committing it:

```bash
node -e "import('./api/_lib/webPush.ts').then(m => console.log(m.generateVapidKeys()))"
```

For local-only Vite development without Upstash Redis, you may set `SOUNDING_LOCAL_PUSH_STORE_PATH=.vercel/sounding-push-store.json` in `.env.local`. On Vercel (`VERCEL=1`), local filesystem storage is disabled and Upstash Redis REST is required.

## Scheduling Options

### 1. Upstash QStash (Production five-minute schedule)

Production uses the QStash EU schedule `sounding-production-push-5m`. It sends an authenticated `POST` to `https://sounding-chi.vercel.app/api/push/cron` on `*/5 * * * *` (UTC), with at most one retry and a 40-second request timeout. Keep the forwarded bearer header redacted in QStash. Never put the bearer in the URL, logs, or source control.

Verify the schedule by reading it back in QStash and checking **Vercel → Logs → Requests** for consecutive production `POST /api/push/cron` requests from `Upstash-QStash` with HTTP 200. The authenticated endpoint's durable cooldown lock avoids overlapping runs across QStash, the manual workflow, and the daily fallback. A successful scheduled request is evidence of an automatic check, not necessarily a new crossing or a delivered browser notification.

### 2. Vercel Hobby (Native daily fallback in `vercel.json`)

Vercel Hobby plans allow one daily cron expression per job. `vercel.json` configures:

- Path: `/api/push/cron`
- Schedule: `0 12 * * *` (daily at 12:00 UTC)

Vercel automatically sends `Authorization: Bearer $CRON_SECRET` when `CRON_SECRET` is configured.

### 3. GitHub Actions (Manual test and recovery)

Set the repository variable `SOUNDING_CRON_URL` to `https://<your-domain>/api/push/cron` and store the matching Vercel `CRON_SECRET` as a repository Actions secret. Run **Sounding push checks** with `workflow_dispatch` to send an authenticated test tick. Do not use the GitHub workflow as the production clock; observed schedule gaps made it unsuitable for the five-minute cadence. The endpoint returns HTTP 429 during its cooldown to avoid overlapping checks.

Verify `/api/push/config` reports `available: true` and `storageMode: "upstash-redis"`. Then inspect a workflow run for checked rules, sent notifications, and errors. Verify receipt with a consenting test browser and the app tab closed; a successful run with zero notifications does not prove delivery.

### 4. Optional Vercel Pro Schedule

If deployed on Vercel Pro, you can change the `schedule` in `vercel.json` from `0 12 * * *` to `*/5 * * * *` for native 5-minute ticks.
