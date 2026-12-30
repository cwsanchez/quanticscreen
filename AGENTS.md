# AGENTS.md

## Cursor Cloud specific instructions

### Overview

QuanticScreen is a modern Next.js 16 (App Router) stock screening web app backed by Yahoo Finance and SEC EDGAR data with Next.js server-side Data Caching (`unstable_cache` / `revalidateTag`). **100% database-free** and no authentication required — fully public app. See `README.md` for full architecture and usage details.

### Running the app

```bash
npm install
npm run dev
```

The dev server starts on `http://localhost:3000`. No database setup is required.

### Environment variables

Copy `.env.local.example` to `.env.local` if needed:
- `CRON_SECRET` — Bearer token for the `/api/cron` endpoint (the endpoint fails closed with 401 until it is set)
- `SEC_USER_AGENT` *(optional)* — SEC EDGAR User-Agent header (`"AppName contact@example.com"`); defaults to `"QuanticScreen contact@example.com"`
- `SEC_FIXTURE_DIR` *(optional)* — local directory of recorded SEC EDGAR JSON fixtures for offline dev/testing

### Build & lint

```bash
npm run build # Production build
npm run lint # ESLint
npm test # Vitest unit tests
```

Use `npx tsc --noEmit` for type checking. CI runs type check, lint, tests, and build.

### Gotchas

- Missing metrics are `null`, never `0` or `'N/A'`. Read them with `getNullableNumber` and display them with the helpers in `src/lib/format.ts`.
- The app uses `yahoo-finance2` v3+ which requires instantiation: `const yf = new YahooFinance()`. The old static API is no longer supported.
- Yahoo Finance and SEC EDGAR may rate-limit or return errors — this is expected and non-blocking (EDGAR degrades gracefully to Yahoo-only fundamentals).
- The curated universe lives in `src/data/universe.json` (imported by `src/lib/tickers.ts`, 58 large-cap US stocks across all 11 GICS sectors).
- Server-side market data caching lives in `src/lib/market-cache.ts` (Next.js 16 `unstable_cache` with 24h `revalidate: 86400`, two-arg `revalidateTag(tag, { expire: 0 })`, bounded concurrency, and an in-process fallback for Vitest).
- The cron handler (`/api/cron`) revalidates universe & stock cache tags and warms the curated universe within a 45s soft budget (`maxDuration = 60` for Vercel Hobby).
- No authentication is used. All pages are fully public with no login or sign-up.
- Watchlist, thesis notes, and daily snapshots use 100% browser `localStorage` (`quanticscreen.v1`) — no server-side user storage.
- `vercel.json` configures a cron schedule (`0 22 * * 1-5`) that only runs when deployed to Vercel.
- Hot reload works normally in dev mode (`next dev`).
- Searching or visiting any ticker outside the curated universe fetches and caches it on demand.
