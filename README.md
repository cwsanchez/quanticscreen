# QuanticScreen

Your personal stock research dashboard — built with Next.js, Supabase, and Yahoo Finance data. No sign-up required. Personal watchlist saved in your browser. Background data grows automatically.

![Next.js](https://img.shields.io/badge/Next.js-App_Router-black)
![TypeScript](https://img.shields.io/badge/TypeScript-5-blue)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-38bdf8)
![Supabase](https://img.shields.io/badge/Supabase-Postgres-3ecf8e)

---

## Overview

QuanticScreen is a personal stock research dashboard that combines Yahoo Finance data with a transparent multi-factor scoring engine. Search, score, and analyze stocks with depth and flexibility. Every page is fully public — no login, no sign-up, no friction.

**Key capabilities:**

- **Global Search** — Persistent search bar in the top navbar (next to the logo) works on every page, with type-ahead dropdown and Enter-to-jump support
- **Dashboard** — Hero search, pinned watchlist sidebar, and direct jump-off CTAs to every other surface
- **Stock Comparison** — Line up 2 – 4 stocks side by side with price, 52-week range, primary metrics (with revenue/earnings growth), analyst summary, factor scores, and preset rankings
- **Personal Watchlist** — Sidebar showing your pinned stocks with latest prices, sparklines, and one-click access to full reports (saved in browser `localStorage` under `quanticscreen.v1`, with one-time migration from legacy `qs_local_watchlist` pins)
- **Thesis Notes** — Per-stock investment thesis card on every `/ticker/[symbol]` page with thesis text, target / fair-value price (with live price vs. target comparison), conviction level (`low` / `medium` / `high`), tags, and created/updated timestamps — stored in your browser
- **Daily Digest & Local Score Snapshots** — `/digest` page comparing live M2 factor scores and prices against your browser's last previous-day snapshot (captured at most once per calendar day, bounded to 60 days): biggest score changes, new 52-week highs/lows, big price moves, thesis vs. target & crossings, upcoming Yahoo Finance earnings (via a read-only proxy), and stale/missing data flags across watchlist ∪ thesis stocks
- **JSON Backup & Restore** — Export and import your browser-stored watchlist, thesis notes, and daily snapshots as a validated `.json` file (with Replace or Merge confirmation) right from the Daily Digest page
- **Professional Stock Detail** — Sticky header with latest price, interactive chart with 8 range selectors (1D / 1W / 1M / 3M / 6M / 1Y / 5Y / Max), key-stats bar, two-column layout with factor scores, 5-year SEC EDGAR fundamental charts, ratios, growth metrics, flags, rankings, and a per-stock Data Health panel
- **SEC EDGAR Fundamentals & 5-Year Charts** — Free XBRL company facts from SEC EDGAR (10-K/10-Q filings) for Revenue, Net Income, Diluted EPS, Cash Flow (OCF & FCF), Equity, Debt, Cash, and derived ratios, plotted across 5 fiscal years plus TTM with graceful Yahoo Finance fallbacks
- **Data Health Monitoring** — Per-stock metric provenance (SEC EDGAR vs Yahoo Finance), as-of dates, staleness and cross-source verification flags, plus an overall `/data-health` overview across all stored stocks
- **Honest Data** — Missing values show as "—" and are left out of scoring instead of counting as zero. Every page shows when its data was fetched, and stock pages warn when a live refresh failed
- **Sector-Relative Factor Scores** — Value, Growth, Quality, Momentum and Health scored 0–100 against sector peers, with a composite, data coverage, and a "why this score" breakdown for every metric
- **Preset Scoring** — Weighted scoring across 8 default metrics (16 available in the builder), re-normalized over the metrics each company actually reports
- **8 Analytical Flags** — Undervalued, Strong Balance Sheet, Quality Moat, GARP, High-Risk Growth, Value Trap, Momentum Building, Debt Burden
- **5 Built-in Presets** — Overall, Value, Growth, Momentum, Quality — each with tuned flag boost weights
- **Advanced Screener** — TanStack Table v8 with sorting, minimum-score filters, column visibility, data coverage, pagination, and CSV export
- **Custom Logic Builder** — Build your own scoring strategy: select metrics, adjust weights, configure flag boosts, preview results
- **Auto-Insert Tickers** — Searching a ticker that doesn't exist in the database automatically fetches and inserts it
- **Smart Background Population** — Cron job automatically populates ~500 prioritized tickers (S&P 500 + top market-cap + frequently searched) and refreshes recently viewed and stale stocks, so the database grows naturally
- **Dark Mode** — Professional finance-grade UI with dark theme and responsive design

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Framework | Next.js (App Router) |
| Language | TypeScript 5 |
| Styling | Tailwind CSS 4 + shadcn/ui + Radix UI |
| Data Table | @tanstack/react-table v8 |
| Charts | Recharts |
| Database | Supabase (PostgreSQL) |
| Data Sources | yahoo-finance2 v3+ & SEC EDGAR XBRL API (server-side) |
| Icons | lucide-react |
| Tests | Vitest |
| Deployment | Vercel |

---

## Local Setup

### Prerequisites

- **Node.js 20.9+** (22 recommended) and npm
- A free [Supabase](https://supabase.com) project

### 1. Clone and install

```bash
git clone <your-repo-url>
cd quanticscreen
npm install
```

### 2. Set up Supabase (database only)

1. Go to your [Supabase Dashboard](https://supabase.com/dashboard) and create a project (or use an existing one).
2. Open the **SQL Editor** and run each migration in order:
   - `supabase/migrations/001_initial_schema.sql` — core tables
   - `supabase/migrations/002_user_watchlists.sql` — watchlist table (unused; kept for schema compatibility)
   - `supabase/migrations/003_ai_reviews.sql` — recently-viewed tracking, plus a legacy table the app no longer uses
   - `supabase/migrations/004_stock_news.sql` — legacy table the app no longer uses
   - `supabase/migrations/005_stock_quote_type.sql` — security type (equity, ETF, …) per ticker
   - `supabase/migrations/006_rls_and_security.sql` — row level security; blocks direct access with the public keys (requires Postgres 15+)

This creates the following tables and views:

| Object | Purpose |
|--------|---------|
| `stocks` | Ticker reference table (ticker, company name, sector, industry, security type) |
| `metric_fetches` | Raw metric data from Yahoo Finance |
| `latest_metrics` | View — most recent metrics per ticker |
| `processed_results` | Scoring results (unused; scores are computed on request) |
| `price_history` | Historical price data (JSON) |
| `metadata` | Key-value store for app state (e.g. last fetch time) |

---

## Environment Variables

Copy the example file and fill in your values:

```bash
cp .env.local.example .env.local
```

Then edit `.env.local` with your actual keys. You can find these in your **Supabase Dashboard → Project Settings → API**:

```bash
# Supabase project URL (Settings → API → Project URL)
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co

# Supabase Publishable key (Settings → API → Project API keys → "Publishable key")
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-publishable-key-here

# Supabase Secret key (Settings → API → Project API keys → "Secret key")
# Server-side only — never expose to client
SUPABASE_SERVICE_ROLE_KEY=your-secret-key-here

# Bearer token for /api/cron. The endpoint rejects every request until this is set.
CRON_SECRET=your-cron-secret-here

# Optional (local development / testing only):
# SEC EDGAR User-Agent header, "AppName contact-email". If unset, a placeholder is used and a warning is logged.
# SEC rejects User-Agent values containing github.com.
# SEC_USER_AGENT=YourApp your-email@example.com

# Load SEC EDGAR JSON fixtures (company_tickers.json + CIK##########.json) from a local directory instead of the network
# SEC_FIXTURE_DIR=/path/to/edgar-fixtures
```

> **Supabase UI label mapping:**
> - `NEXT_PUBLIC_SUPABASE_ANON_KEY` → the **"Publishable key"** in the Supabase dashboard
> - `SUPABASE_SERVICE_ROLE_KEY` → the **"Secret key"** in the Supabase dashboard

---

## Running Locally

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). You should see the dashboard with a search bar.

If your Supabase connection is configured correctly and you've run the migrations, the app is fully functional. Just search any ticker to start — it will be auto-fetched and added to the database.

### Checks

```bash
npx tsc --noEmit   # Type check
npm run lint       # ESLint
npm test           # Unit tests (Vitest)
npm run build      # Production build (no environment variables needed)
```

GitHub Actions runs all four on every pull request and on pushes to `main` (`.github/workflows/ci.yml`).

---

## How Data Gets Populated

There are two ways stocks enter the database:

1. **On-demand search** — Searching a ticker that doesn't exist auto-fetches it from Yahoo Finance and inserts it. Viewing a ticker also marks it as "recently viewed" so the cron prioritizes keeping its metrics fresh.
2. **Background cron job** — Every run populates missing tickers from a prioritized ~500-ticker list and refreshes metrics for recently viewed and stale stocks.

No manual seeding is required. The database grows naturally over time.

### Caching and freshness

- Stock metrics are reused for 24 hours, then re-fetched the next time the stock is viewed.
- The Refresh button re-fetches immediately, limited to once every 15 minutes per ticker.
- If Yahoo Finance fails, the last stored metrics are shown with a warning.
- One year of daily prices is cached for 24 hours. Intraday, 5Y, and Max charts are always fetched live.

### Browser Storage (Notes, Watchlist & Snapshots)

Your personal watchlist, per-stock thesis notes, and daily score snapshots live entirely in the browser under a single versioned `localStorage` key (`quanticscreen.v1`) — no database or account is used for M4 data:

- **One-time migration** — Existing pins stored under the legacy `qs_local_watchlist` key are automatically migrated into `quanticscreen.v1` once.
- **Daily score snapshots** — Visiting `/digest` (or `/screener`) records a snapshot of all stored stocks' current prices, 52-week ranges, and M2 factor scores at most once per calendar day, keeping up to 60 days of history.
- **Client-side Daily Digest** — `/digest` compares live current scores against the most recent previous-day local snapshot (ignoring today's snapshot). Upcoming earnings are fetched on demand from Yahoo Finance via a read-only `GET /api/earnings` proxy.
- **Export & Import** — Use the **My Data** card on `/digest` to download a `.json` backup or restore/merge a validated backup file into another browser.

### SEC EDGAR fundamentals & Data Health

- **Source & endpoints** — Uses SEC's free public ticker map (`sec.gov/files/company_tickers.json`) and XBRL company facts (`data.sec.gov/api/xbrl/companyfacts/CIK##########.json`), requiring no API key.
- **User-Agent & rate limit** — Every request sends a `User-Agent` taken from the `SEC_USER_AGENT` env var (`AppName contact-email`). If it is unset, a placeholder without github.com is sent and a warning is logged. SEC rejects User-Agent values containing github.com and `Accept-Encoding: gzip, deflate`. Outbound SEC calls are serialized through an in-process throttle (≥150 ms between request starts, well under SEC's 10 req/s limit) with a 10 s timeout.
- **In-memory caching** — The ticker→CIK map is cached for 24 hours, parsed company facts for 12 hours, and unknown tickers / error responses for 15 minutes. Concurrent requests for the same CIK are deduplicated. If EDGAR is unavailable, the app falls back to Yahoo Finance without breaking the page.
- **5-Year Charts** — Stock detail pages display 5 fiscal years (plus TTM / Latest when newer than the last 10-K) for Revenue & Net Income, Diluted EPS, Operating & Free Cash Flow, and Equity / Total Debt / Cash, alongside the 5Y price history chart.
- **Data Health** — Each stock detail page has a **Data Health** tab showing coverage across 28 metrics, data source, as-of date, missing/stale flags (Yahoo > 3 days; EDGAR period end > 15 months), and cross-source verification (±5% tolerance vs Yahoo Finance). The `/data-health` page aggregates health across all stored stocks from stored Yahoo metrics plus in-memory cached EDGAR data so loading it never hammers SEC.

---

## Background Cron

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

This hits `GET /api/cron` once per weekday at 22:00 UTC, after the US market close (a schedule that is valid on the Vercel Hobby plan). On every run, the handler:

1. **Populates missing priority tickers** — up to 15 tickers from the ~500-ticker list that aren't in the database yet.
2. **Refreshes stale metrics** — up to 35 tickers not fetched since the last market close: recently viewed ones first, then the oldest data.
3. **Prunes** metric entries older than 7 days, always keeping the latest per ticker.

Fetches are spaced out with randomized delays to avoid rate limits, and no new fetch starts after 270 seconds so the run fits Vercel's 300-second limit. In practice that time limit, not the ticker limits, usually ends a run.

The endpoint requires `Authorization: Bearer <CRON_SECRET>` and returns 401 if `CRON_SECRET` is not configured. Vercel sends this header automatically once the variable is set.

---

## Deploying to Vercel

1. **Push** your repo to GitHub
2. **Import** the project on [vercel.com](https://vercel.com)
3. **Add environment variables** in the Vercel dashboard:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` (the Publishable key from Supabase)
   - `SUPABASE_SERVICE_ROLE_KEY` (the Secret key from Supabase)
   - `CRON_SECRET`
4. **Deploy** — the cron job runs every weekday after the US market close

---

## Project Structure

```
src/
├── app/                        # Next.js App Router pages
│   ├── page.tsx               # Dashboard — search + watchlist sidebar
│   ├── screener/page.tsx      # Stock screener with TanStack table
│   ├── compare/page.tsx       # Side-by-side comparison
│   ├── ticker/[symbol]/       # Stock detail page
│   ├── builder/page.tsx       # Custom logic builder
│   ├── data-health/page.tsx   # Overall data-health dashboard
│   ├── digest/page.tsx        # Client-computed Daily Digest + JSON backup/restore
│   └── api/
│       ├── cron/              # Background population + refresh (Vercel Cron)
│       ├── data-health/       # Overall data-health overview
│       ├── earnings/          # Read-only Yahoo Finance upcoming earnings proxy
│       └── stocks/
│           ├── search/        # Yahoo Finance search
│           ├── fetch/         # Fetch & score single stock (auto-inserts, marks recently viewed)
│           ├── fundamentals/  # SEC EDGAR + Yahoo merged 5-year fundamentals & TTM
│           ├── history/       # Price history for the chart ranges
│           └── process/       # Score all stocks (GET preset, POST custom)
├── components/
│   ├── Navbar.tsx             # Navigation bar
│   ├── GlobalSearch.tsx       # Type-ahead ticker search
│   ├── WatchlistSidebar.tsx   # Pinned stocks sidebar + PinButton (browser localStorage)
│   ├── ThesisCard.tsx         # Per-stock thesis note editor/viewer (browser localStorage)
│   ├── DataBackupCard.tsx     # JSON export & validated import (Replace / Merge)
│   ├── StockDetail.tsx        # Stock detail component
│   ├── FactorPanel.tsx        # Factor scores with "why this score" breakdown
│   ├── FundamentalsCharts.tsx # 5-year SEC EDGAR Recharts fundamental charts
│   ├── DataHealthPanel.tsx    # Per-stock Data Health panel
│   ├── DataFreshness.tsx      # "Data as of" + cached-data warning badges
│   └── ui/                    # shadcn/ui primitives
├── lib/
│   ├── supabase.ts            # Supabase client (service role for DB ops)
│   ├── db.ts                  # Supabase database operations
│   ├── yahoo.ts               # Yahoo Finance data fetcher (v3+ API)
│   ├── edgar-parser.ts        # SEC EDGAR XBRL companyfacts parser & TTM logic
│   ├── edgar.ts               # Rate-limited, cached SEC EDGAR client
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
│   ├── snapshots.ts           # Daily M2 score snapshots & previous-day diffing
│   ├── digest.ts              # Deterministic Daily Digest engine
│   ├── earnings.ts            # Cached, timeout-bounded Yahoo Finance earnings fetcher
│   ├── validation.ts          # Input validation for tickers, thesis notes, and dates
│   ├── useLocalStorageList.ts # Shared localStorage list hook (Compare page)
│   ├── tickers.ts             # Default + prioritized ticker lists
│   └── utils.ts               # Utility functions, CSV export
├── types/index.ts              # TypeScript interfaces
└── __tests__/                  # Unit tests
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

## License

MIT
