# QuanticScreen

Your personal stock research dashboard — built with Next.js 16, Yahoo Finance, and SEC EDGAR data. **100% database-free** and ready for Vercel Hobby (free tier). No sign-up required. Watchlist, thesis notes, and daily snapshots are saved in your browser.

![Next.js](https://img.shields.io/badge/Next.js-16_App_Router-black)
![TypeScript](https://img.shields.io/badge/TypeScript-5-blue)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-38bdf8)
![Database](https://img.shields.io/badge/Database-None_(Zero_DB)-10b981)

---

## Overview

QuanticScreen is a personal stock research dashboard that combines Yahoo Finance market data and SEC EDGAR XBRL filings with a transparent multi-factor scoring engine. Search, score, and analyze stocks with zero database setup and zero login friction.

**Key capabilities:**

- **Zero-Database Architecture** — No Postgres and no external database required. Market data for the S&P 500 universe (503 listings) and any on-demand ticker lookup is cached server-side with Next.js 16's Data Cache (`unstable_cache` with 24-hour revalidation and cache tags), while personal state lives in browser `localStorage`
- **Curated Sector-Balanced Universe** — Built-in universe (`src/data/universe.json`) of the S&P 500 (503 listings) spanning all 11 GICS sectors so the screener, custom builder, and sector-relative factor scoring work out of the box
- **On-Demand Any-Ticker Lookups** — Searching or visiting any stock, ETF, or index outside the curated universe fetches and caches its quote, price history, and SEC EDGAR fundamentals automatically
- **Global Search** — Persistent search bar in the top navbar (next to the logo) works on every page, with type-ahead dropdown and Enter-to-jump support
- **Dashboard** — Hero search, pinned watchlist sidebar, and direct jump-off CTAs to every other surface
- **Stock Comparison** — Line up 2–4 stocks side by side with price, 52-week range, primary metrics (with revenue/earnings growth), analyst summary, factor scores, and preset rankings
- **Personal Watchlist** — Sidebar showing your pinned stocks with latest prices, sparklines, and one-click access to full reports (saved in browser `localStorage` under `quanticscreen.v1`, with one-time migration from legacy `qs_local_watchlist` pins)
- **Thesis Notes** — Per-stock investment thesis card on every `/ticker/[symbol]` page with thesis text, target / fair-value price (with live price vs. target comparison), conviction level (`low` / `medium` / `high`), tags, and created/updated timestamps — stored in your browser
- **Daily Digest & Local Score Snapshots** — `/digest` page comparing live factor scores and prices against your browser's last previous-day snapshot (captured at most once per calendar day, bounded to 60 days): biggest score changes, new 52-week highs/lows, big price moves, thesis vs. target & crossings, upcoming Yahoo Finance earnings (via a read-only proxy), and stale/missing data flags across watchlist ∪ thesis stocks
- **Scorecard vs SPY** — `/scorecard` page benchmarking QuanticScreen's equal-weight top-decile factor picks (retrospective backtest with explicit bias caveats), point-in-time browser-stored forward snapshots (no look-ahead bias once recorded), and your personal watchlist against SPY across 1M, 3M, 6M, and 12M horizons
- **JSON Backup & Restore** — Export and import your browser-stored watchlist, thesis notes, and daily snapshots as a validated `.json` file (with Replace or Merge confirmation) right from the Daily Digest page
- **Professional Stock Detail** — Sticky header with latest price, interactive chart with 8 range selectors (1D / 1W / 1M / 3M / 6M / 1Y / 5Y / Max), key-stats bar, two-column layout with factor scores, 5-year SEC EDGAR fundamental charts, ratios, growth metrics, flags, rankings, and a per-stock Data Health panel
- **SEC EDGAR Fundamentals & 5-Year Charts** — Free XBRL company facts from SEC EDGAR (10-K/10-Q filings) for Revenue, Net Income, Diluted EPS, Cash Flow (OCF & FCF), Equity, Debt, Cash, and derived ratios, plotted across 5 fiscal years plus TTM with graceful Yahoo Finance fallbacks
- **Data Health Monitoring** — Per-stock metric provenance (SEC EDGAR vs Yahoo Finance), as-of dates, staleness and cross-source verification flags, plus an overall `/data-health` overview showing live vs. degraded EDGAR status (Yahoo-only fallback visibility) across the tracked universe
- **Honest Data** — Missing values show as "—" and are left out of scoring instead of counting as zero. Every page shows when its data was fetched, and stock pages warn when a live refresh failed
- **Sector-Relative Factor Scores** — Value, Growth, Quality, Momentum and Health scored 0–100 against sector peers, with a composite, data coverage, and a "why this score" breakdown for every metric
- **Preset Scoring** — Weighted scoring across 8 default metrics (16 available in the builder), re-normalized over the metrics each company actually reports
- **8 Analytical Flags** — Undervalued, Strong Balance Sheet, Quality Moat, GARP, High-Risk Growth, Value Trap, Momentum Building, Debt Burden
- **5 Built-in Presets** — Overall, Value, Growth, Momentum, Quality — each with tuned flag boost weights
- **Advanced Screener** — TanStack Table v8 with sorting, minimum-score filters, column visibility, data coverage, pagination, and CSV export
- **Custom Logic Builder** — Build your own scoring strategy: select metrics, adjust weights, configure flag boosts, preview results
- **Dark Mode** — Professional finance-grade UI with dark theme and responsive design

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Framework | Next.js 16 (App Router + Data Cache) |
| Language | TypeScript 5 |
| Styling | Tailwind CSS 4 + shadcn/ui + Radix UI |
| Data Table | @tanstack/react-table v8 |
| Charts | Recharts |
| Server Caching | Next.js `unstable_cache` + `revalidateTag` (zero database) |
| Browser Persistence | `localStorage` (`quanticscreen.v1`) + JSON export/import |
| Data Sources | yahoo-finance2 v3+ & SEC EDGAR XBRL API (server-side) |
| Icons | lucide-react |
| Tests | Vitest |
| Deployment | Vercel Hobby (free tier) |

---

## Local Setup

### Prerequisites

- **Node.js 20.9+** (22 recommended) and npm

No database or external account is required to run locally!

### 1. Clone and install

```bash
git clone <your-repo-url>
cd quanticscreen
npm install
```

### 2. Environment variables (optional for local dev)

Copy the example file if you want to test `/api/cron` or set a custom SEC EDGAR User-Agent:

```bash
cp .env.local.example .env.local
```

```bash
# Bearer token for /api/cron (revalidates & warms the curated universe cache).
# The endpoint fails closed (401) until this is set.
CRON_SECRET=your-cron-secret-here

# Optional: SEC EDGAR User-Agent header ("AppName contact@example.com").
# Defaults to "QuanticScreen contact@example.com" if unset.
# Note: SEC rejects User-Agent values containing github.com.
# SEC_USER_AGENT=QuanticScreen contact@example.com

# Optional: load SEC EDGAR JSON fixtures (company_tickers.json + CIK##########.json)
# from a local directory for offline development/testing.
# SEC_FIXTURE_DIR=/path/to/edgar-fixtures
```

---

## Running Locally

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Everything works immediately with zero database configuration.

### Checks

```bash
npx tsc --noEmit   # Type check
npm run lint       # ESLint
npm test           # Unit tests (Vitest)
npm run build      # Production build (no environment variables needed)
```

GitHub Actions runs all four on every pull request and on pushes to `main` (`.github/workflows/ci.yml`).

---

## Database-Free Architecture & Caching

### Curated Built-in Universe

`src/data/universe.json` (exported via `src/lib/tickers.ts` as `UNIVERSE_STOCKS`, `UNIVERSE_TICKERS`, and `DEFAULT_TICKERS`) defines the **S&P 500** (**503 listings**, including dual share classes) covering all **11 GICS sectors** (22–83 stocks per sector). Source: Wikipedia's list of S&P 500 companies, retrieved 2026-12-30.

**Why the full 500 fits on Vercel Hobby.** Each ticker costs two Yahoo requests (a `quoteSummary` plus a short `chart` for RSI), fetched 8 at a time. Measured locally on 2026-12-30: the old 58-stock universe refreshed in 2.6 s; all 503 listings refreshed in 20.9 s at concurrency 8 (19.2 s at 16, where per-request latency rose, so concurrency stays at 8) with 0 failures. Through the real app, a cold `/api/stocks/process` for all 503 took 21.6 s and returned 679 KB, well under the 2 MB Data Cache item limit; a warm read took 30 ms. That leaves about 2x headroom under the cron's 45-second soft budget and the 60-second `maxDuration`, so no reduced 150–250 subset was needed. If Yahoo ever slows enough to trip the budget, the cron reports `timedOut: true` and caches only what it fetched.

- The screener (`/screener`), custom builder (`/builder`), peer factor scoring, and `/data-health` all operate over this curated universe.
- On-demand lookups for **any ticker outside the curated universe** (`/api/stocks/fetch`, `/api/stocks/history`, `/api/stocks/fundamentals`, `/ticker/[symbol]`) work seamlessly — metrics, 1Y price history, and EDGAR fundamentals are fetched and cached per ticker.

### Next.js 16 Server-Side Caching (`src/lib/market-cache.ts`)

All external market data is cached server-side with Next.js 16's `unstable_cache` (24-hour `revalidate: 86400`) and tagged for targeted invalidation via `revalidateTag(tag, { expire: 0 })`:

| Cache Domain | Cache Tag(s) | TTL | Behavior |
|--------------|--------------|-----|----------|
| Curated Universe | `universe-metrics` | 24h | Fetched concurrently (8 at a time) with per-ticker failure resilience so one failing ticker never breaks the universe |
| Per-Ticker Quote Metrics | `stock-metrics`, `stock-metrics:<TICKER>` | 24h | Works for universe and out-of-universe tickers; preserves `fetch_timestamp`; 15-minute force-refresh cooldown; stale fallback if Yahoo fails |
| 1-Year Price History | `price-history`, `price-history:<TICKER>` | 24h | Caches 1Y daily closes and trims `1M` / `3M` / `6M` / `1Y` subsets cleanly without extra Yahoo requests; `1D`, `1W`, `5Y`, `Max` fetch live |
| SEC EDGAR Fundamentals | `edgar-fundamentals`, `edgar-fundamentals:<TICKER>` | 24h | Lazy per-ticker fetch; transient errors are never cached for 24h and fall back cleanly to Yahoo Finance |

Outside a Next.js runtime (such as Vitest unit tests), `market-cache.ts` falls back cleanly to an equivalent in-process TTL + tag cache.

### Browser Storage (Notes, Watchlist & Snapshots)

Your personal watchlist, per-stock thesis notes, and daily score snapshots live entirely in the browser under a single versioned `localStorage` key (`quanticscreen.v1`):

- **One-time migration** — Existing pins stored under the legacy `qs_local_watchlist` key are automatically migrated into `quanticscreen.v1` once.
- **Daily score snapshots** — Visiting `/digest` (or `/screener`) records a snapshot of tracked stocks' current prices, 52-week ranges, and factor scores at most once per calendar day, keeping up to 60 days of history.
- **Client-side Daily Digest** — `/digest` compares live current scores against the most recent previous-day local snapshot (ignoring today's snapshot). Upcoming earnings are fetched on demand from Yahoo Finance via a read-only `GET /api/earnings` proxy.
- **Export & Import** — Use the **My Data** card on `/digest` to download a `.json` backup or restore/merge a validated backup file into another browser.

### SEC EDGAR Fundamentals & Graceful Degradation

- **Source & endpoints** — Uses SEC's free public ticker map (`sec.gov/files/company_tickers.json`) and XBRL company facts (`data.sec.gov/api/xbrl/companyfacts/CIK##########.json`), requiring no API key.
- **User-Agent & rate limit** — Every request sends a `User-Agent` taken from `SEC_USER_AGENT` (`AppName contact@example.com`). If unset, a non-github placeholder (`QuanticScreen contact@example.com`) is used and a warning is logged. Outbound SEC calls are serialized through an in-process throttle (≥150 ms between request starts, well under SEC's 10 req/s limit) with a 10 s timeout.
- **Graceful Yahoo-only fallback** — If SEC EDGAR returns 403/5xx/timeouts or is unreachable in production, every page and API endpoint continues working seamlessly using Yahoo Finance metrics, and `/data-health` surfaces the degraded EDGAR status and Yahoo-only fallback banner clearly.
- **5-Year Charts** — Stock detail pages display 5 fiscal years (plus TTM / Latest when newer than the last 10-K) for Revenue & Net Income, Diluted EPS, Operating & Free Cash Flow, and Equity / Total Debt / Cash, alongside the 5Y price history chart.
- **Data Health** — Each stock detail page has a **Data Health** tab showing coverage across 28 metrics, data source, as-of date, missing/stale flags (Yahoo > 3 days; EDGAR period end > 15 months), and cross-source verification (±5% tolerance vs Yahoo Finance). `/data-health` aggregates health across the tracked universe without bursting requests against SEC.

---

## Background Cron (Vercel Hobby Compatible)

The app includes a Vercel Cron job configured in `vercel.json`:

```json
{
  "crons": [
    {
      "path": "/api/cron",
      "schedule": "0 22 * * 1-5"
    }
  ]
}
```

This hits `GET /api/cron` once per weekday at 22:00 UTC, after the US market close (valid on Vercel Hobby free tier). On every run, the handler:

1. Verifies `Authorization: Bearer <CRON_SECRET>` (fails closed with `401` if `CRON_SECRET` is unset or empty).
2. Revalidates the `'universe-metrics'` and `'stock-metrics'` cache tags immediately (`{ expire: 0 }`).
3. Warms the S&P 500 universe concurrently (8 at a time) within a 45-second soft time budget (`maxDuration = 60` for Vercel Hobby).
4. Returns `{ refreshed, failed, universeSize, refreshedAt, timedOut }`.

---

## Deploying to Vercel (Hobby Free Tier)

1. **Push** your repo to GitHub
2. **Import** the project on [vercel.com](https://vercel.com)
3. **Add environment variables** in the Vercel dashboard:
   - `CRON_SECRET` — random secret token for `/api/cron`
   - `SEC_USER_AGENT` *(recommended)* — e.g. `QuanticScreen your-email@example.com` so SEC EDGAR accepts production requests
4. **Deploy** — zero database provisioning required; the weekday cron warms the curated universe cache automatically

---

## Project Structure

```
src/
├── data/
│   └── universe.json          # S&P 500 universe across all 11 GICS sectors
├── app/                       # Next.js App Router pages
│   ├── page.tsx               # Dashboard — search + watchlist sidebar
│   ├── screener/page.tsx      # Stock screener with TanStack table
│   ├── compare/page.tsx       # Side-by-side comparison
│   ├── ticker/[symbol]/       # Stock detail page
│   ├── builder/page.tsx       # Custom logic builder
│   ├── data-health/page.tsx   # Overall data-health & EDGAR status dashboard
│   ├── digest/page.tsx        # Client-computed Daily Digest + JSON backup/restore
│   ├── scorecard/page.tsx     # Scorecard vs SPY (backtest, forward snapshots & watchlist)
│   └── api/
│       ├── cron/              # Cache revalidation & universe warming (Vercel Cron)
│       ├── data-health/       # Overall data-health overview
│       ├── earnings/          # Read-only Yahoo Finance upcoming earnings proxy
│       ├── scorecard/         # Top-decile factor scorecard vs SPY + batched 1Y histories
│       └── stocks/
│           ├── search/        # Yahoo Finance search
│           ├── fetch/         # Fetch & score single stock (cached, 15m cooldown)
│           ├── fundamentals/  # SEC EDGAR + Yahoo merged 5-year fundamentals & TTM
│           ├── history/       # Price history (1Y cached + subset trimming)
│           └── process/       # Score curated universe (GET preset, POST custom)
├── components/
│   ├── Navbar.tsx             # Navigation bar
│   ├── GlobalSearch.tsx       # Type-ahead ticker search
│   ├── WatchlistSidebar.tsx   # Pinned stocks sidebar + PinButton (browser localStorage)
│   ├── ThesisCard.tsx         # Per-stock thesis note editor/viewer (browser localStorage)
│   ├── DataBackupCard.tsx     # JSON export & validated import (Replace / Merge)
│   ├── StockDetail.tsx        # Stock detail component
│   ├── FactorPanel.tsx        # Factor scores with "why this score" breakdown
│   ├── FundamentalsCharts.tsx # 5-year SEC EDGAR Recharts fundamental charts
│   ├── ScorecardCharts.tsx    # Indexed growth & horizon return comparison charts vs SPY
│   ├── DataHealthPanel.tsx    # Per-stock Data Health panel
│   ├── DataFreshness.tsx      # "Data as of" + cached-data warning badges
│   └── ui/                    # shadcn/ui primitives
├── lib/
│   ├── market-cache.ts        # Database-free Next.js Data Cache layer & universe batching
│   ├── tickers.ts             # Curated universe exports & sector metadata
│   ├── yahoo.ts               # Yahoo Finance data fetcher (v3+ API)
│   ├── edgar-parser.ts        # SEC EDGAR XBRL companyfacts parser & TTM logic
│   ├── edgar.ts               # Rate-limited, cached SEC EDGAR client + service health
│   ├── fundamentals.ts        # SEC EDGAR + Yahoo Finance source merge & verification
│   ├── data-health.ts         # Per-stock and overall data-health calculations
│   ├── factors.ts             # Sector-relative factor scores
│   ├── processor.ts           # Preset and custom-builder scoring
│   ├── rankings.ts            # Per-preset rankings
│   ├── screener.ts            # Screener dataset and minimum-score filters
│   ├── market.ts              # Last US market close
│   ├── format.ts              # Number/date formatting ("—" for missing values)
│   ├── local-store.ts         # Versioned localStorage store (quanticscreen.v1), migration, snapshots, JSON export/import
│   ├── useLocalStore.ts       # SSR-safe React subscription hook for quanticscreen.v1
│   ├── useWatchlist.ts        # Watchlist hook backed by quanticscreen.v1
│   ├── snapshots.ts           # Daily factor score snapshots & previous-day diffing
│   ├── digest.ts              # Deterministic Daily Digest engine
│   ├── scorecard.ts           # Horizon returns, equal-weight vs SPY, and forward snapshot math
│   ├── earnings.ts            # Cached, timeout-bounded Yahoo Finance earnings fetcher
│   ├── validation.ts          # Input validation for tickers, thesis notes, and dates
│   ├── useLocalStorageList.ts # Shared localStorage list hook (Compare page)
│   └── utils.ts               # Utility functions, CSV export
├── types/index.ts             # TypeScript interfaces
└── __tests__/                 # Unit tests
```

---

## Factor Scores

Each stock gets five factor scores from 0 to 100, computed on request in `src/lib/factors.ts`. Higher is always better.

| Factor | Metrics |
|--------|---------|
| Value | Earnings yield (1 ÷ P/E), free cash flow / EV, EBITDA / EV, price / book (lower is better) |
| Growth | Revenue growth, earnings growth |
| Quality | Return on equity, gross margin, net profit margin |
| Momentum | Price as % of 52-week high, position in the 52-week range |
| Health | Debt / equity (lower is better), cash ÷ (cash + debt), beta (lower is better) |

- **Percentile** — Each metric is ranked against the stocks in the same sector that report it: the share of peers the stock beats, counting ties (and itself) as half. Tied stocks get the same percentile.
- **Small sectors** — If fewer than 10 stocks in the sector report a metric, it is ranked against all stocks instead, and the breakdown says so. A stock with no one to compare against gets a neutral 50.
- **Factor score** — The average of the available metric percentiles.
- **Composite** — The average of the available factor scores, equally weighted.
- **Missing data** — Missing or meaningless values (such as a negative P/E, P/B or D/E, or the zero gross margin Yahoo reports for banks) are left out, never counted as 0. With no data at all, the score is "—". Coverage shows how many factors and metrics were available.

ETFs and funds are not scored. The stock page lists every metric with the stock's value, peer median, percentile and peer group.

---

## Preset Score Algorithm

The presets, rankings and custom builder use a separate score with the same thresholds for every sector. It can exceed 100.

1. **Normalize** each available metric to 0–100 using metric-specific functions. Missing values, and multiples that are zero or negative (P/E, forward P/E, P/B, PEG), are left out
2. **Weight** and average the normalized scores over the available metrics' weights → `base_score`, with `data_coverage` recording how many metrics were used
3. **Detect flags** using multi-metric threshold conditions
4. **Apply flag boosts** as percentage of base score
5. **Add factor boosts** (Value, Momentum, Quality, Growth: 0/10/20 each)
6. **Final score** = `base_score + (base_score × boost%) + factor_boosts`

Flags and factor boosts apply only when every metric they rely on is available.

---

## Scorecard (vs SPY)

`/scorecard` (backed by `GET /api/scorecard` and `src/lib/scorecard.ts`) evaluates factor picks and personal portfolios against the S&P 500 ETF (`SPY`) across **1M** (~21 trading / 30 calendar days), **3M** (~91 days), **6M** (~182 days), and **12M** (~365 days) horizons.

### Methodology

- **Top-Decile Selection** — Ranks all scored equities in the curated universe by their sector-relative composite factor score (`buildPeers` + `scoreFactors`), excluding stocks without a composite score, and selects the top 10% (minimum 5 stocks, equal-weighted).
- **Metrics Reported** — Equal-weight portfolio price return, SPY price return over the exact same window, excess return in percentage points (`portfolio − SPY`), hit rate (% of covered stocks beating SPY), and coverage count (`covered/total`, excluding stocks missing history rather than treating missing data as `0`).
- **Single-Call Price History Batching** — `GET /api/scorecard` fetches cached 1-year daily closes for `SPY`, the current top decile, and up to 30 optional `?tickers=...` symbols (used for watchlist and historical snapshot top-decile tickers) with bounded concurrency.

### Three Distinct Views

1. **Retrospective Backtest (Current Top Decile vs SPY)** — Badged **Backtest**. Applies today's top-decile factor picks to the past 12 months of prices with an indexed growth chart (Base = 100), horizon bar chart, and per-stock breakdown.
2. **Forward Tracking (Local Snapshots vs SPY)** — Badged **Forward Tracking**. Reads point-in-time score snapshots stored in your browser (`quanticscreen.v1`), freezes each snapshot date's top-decile picks with **no look-ahead bias once recorded**, tracks live "since snapshot" performance against SPY, and evaluates 1M / 3M / 6M / 12M forward buckets (marking unelapsed horizons as `Pending (Xd left)`). Includes a one-click **Capture Snapshot Now** button.
3. **Watchlist vs SPY** — Badged **Retrospective**. Evaluates equal-weight 1M / 3M / 6M / 12M retrospective price performance for your currently pinned watchlist tickers against SPY.

### Caveats

- **Look-ahead bias (Backtest & Watchlist views)** — Retrospective views apply current factor rankings or current watchlist membership to historical prices; actual past rankings or entry dates would have differed. Use **Forward Tracking** snapshots for point-in-time evaluation.
- **Survivorship bias** — The S&P 500 universe reflects current index constituents and excludes delisted, acquired, or demoted companies.
- **Price return only** — All return calculations use daily closing prices and exclude dividends, taxes, brokerage fees, and slippage.

---

## License

MIT
