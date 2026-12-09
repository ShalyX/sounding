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

### 1. Vercel Hobby (Native Daily Cron — Default in `vercel.json`)

Vercel Hobby plans allow one daily cron expression per job. `vercel.json` configures:

- Path: `/api/push/cron`
- Schedule: `0 12 * * *` (daily at 12:00 UTC)

Vercel automatically sends `Authorization: Bearer $CRON_SECRET` when `CRON_SECRET` is configured.

### 2. Free External Scheduler (For 5–15 Minute Checks on Hobby)

To check watched prices more often than once a day without upgrading to Vercel Pro, point any external scheduler (such as GitHub Actions `schedule` or cron-job.org) at `POST https://<your-domain>/api/push/cron` with header `Authorization: Bearer <CRON_SECRET>`. Note `/api/push/cron` enforces a ~55-second minimum cooldown between runs (`HTTP 429` if called too frequently).

Example GitHub Actions workflow (`.github/workflows/push-cron.yml`, with `CRON_SECRET` and `SOUNDING_CRON_URL` stored in repository Secrets):

```yaml
name: Sounding Push Cron
on:
  schedule:
    - cron: '*/10 * * * *'
  workflow_dispatch:
jobs:
  tick:
    runs-on: ubuntu-latest
    steps:
      - name: Trigger Sounding cron tick
        run: |
          curl --fail-with-body -sS -X POST \
            -H "Authorization: Bearer ${{ secrets.CRON_SECRET }}" \
            "${{ secrets.SOUNDING_CRON_URL }}/api/push/cron"
```

### 3. Optional Vercel Pro Schedule

If deployed on Vercel Pro, you can change the `schedule` in `vercel.json` from `0 12 * * *` to `*/5 * * * *` for native 5-minute ticks.
