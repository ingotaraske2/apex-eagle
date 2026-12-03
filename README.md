# APEX Eagle 🦅

> AI-powered day trading co-pilot — with scheduled email alerts

APEX Eagle is a React trading co-pilot with a choice of AI providers after login. Local mode combines Yahoo Finance prices/candles with CNBC and MarketWatch news, sends the snapshot to your YUnit worker, and renders its structured signals using the same cards, charts and portfolio view as Claude mode. Claude mode adds web search, institutional flow analysis and a Sonnet/Haiku quality gate. The watchlist is fully user-managed, with saved categories, portfolio value and risk factor. A separate scheduled Cloudflare Worker uses Claude to email BUY signals every Monday and Wednesday at 07:00 CET.

---

## What it does

**Web app (manual use)**
- Manage your own watchlist — add, remove, and group tickers into user-defined categories
- Set portfolio budget, risk % (1–5%), and max leverage (up to 5×) — persisted in your browser
- Hit Analyze → gets live prices, dark pool, options flow, institutional signals
- Outcome loop: Claude Sonnet generates signals, Claude Haiku grader verifies quality (up to 3 iterations)
- Shows candlestick chart, RSI, SMA20/50, position sizing, SL/TP levels, sentiment summary

**Scheduler (automatic)**
- Runs every Monday and Wednesday at 06:00 UTC (07:00 CET)
- Analyzes AMD, NVDA, GOOGL in aggressive mode (3% risk)
- If any BUY signal with confidence ≥ 65% is found → sends a detailed HTML email

---

## Repository structure

```
apex-eagle/
├── src/
│   ├── App.jsx           ← React app (APEX Eagle v4)
│   └── main.jsx          ← Vite entry point
├── worker/
│   └── scheduler.js      ← Cloudflare Worker cron script
├── wrangler.toml         ← Worker config + cron schedule
├── package.json
├── vite.config.js
├── index.html
├── README.md             ← this file
└── docs/
    └── CONFIGURATION.md  ← full setup guide
```

---

## Quick start

### Run locally with the YUnit worker

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite (usually `http://localhost:5173`). Keep the YUnit gateway and its model worker running at `http://localhost:8080`.

1. Choose **Sign in with local worker** and use your authorized gateway email/password and CAPTCHA. This works without Firebase configuration. Alternatively, use the existing Google sign-in.
2. After login, choose **Local worker** or **Claude API key**. Google sign-in does not grant gateway access: the local option requires a worker account too.
3. In Settings, select tickers, set portfolio/risk parameters and optionally add market notes. Analyze fetches current available prices, five-minute OHLCV, daily indicators and news independently, then submits a read-only advisory job to YUnit. Two assets per job are recommended for the current model's 2,048-token response budget; the app accepts up to eight within its context limits.
4. Inspect the shared signal cards, candlestick/SMA/RSI charts, entry/stop/target details, bull/bear cases, position sizing and Portfolio view. Local cards open expanded. The graph uses the last 80 observed five-minute candles. **Market evidence** shows source timestamps and headlines. Change provider or reconnect under **Settings → AI Provider**.

Local mode makes no Anthropic requests, including quote lookup, grading and enrichment. Prices/candles and ticker news come from Yahoo Finance; separate market-wide news feeds come from CNBC and MarketWatch. All three providers must supply usable information before a new job is submitted. The news feeds are not independent quote confirmations. Each source is labelled and dated, and archived headlines older than seven days cannot count toward the source requirement. Inference runs in the configured YUnit model. The gateway uses Supabase Auth and CAPTCHA, so sign-in needs an internet connection. Worker tokens remain in memory and require signing in again after reload; passwords and refresh tokens are not saved.

The app uses public chart/RSS endpoints, which may rate-limit or change. Quotes are the latest available observations, with [exchange delays](https://help.yahoo.com/kb/finance/article-exchanges-data-delays-sln2310.html) and closed-session timestamps shown; this is not a streaming feed. APEX calculates indicators from real candles and never invents replacement candles or volume. Missing ticker news/daily data is reported; missing all quotes or an independent provider blocks the job. Dark-pool, options-flow and institutional feeds are unavailable in local mode and are labelled accordingly.

The local model returns compact signal JSON. APEX validates requested tickers, confidence, stop/target direction, stop caps and at least 1.5:1 reward/risk. Unsupported setups become HOLD; HOLD has no fabricated risk levels or execution checklist. Confidence and sentiment remain model estimates. Claude's separate grading loop is not used locally. Earlier text-format jobs remain readable; run Analyze again to obtain the structured format.

The existing gateway contract is used without changes: `/test/config`, `/test/me`, and create/status/results under `/v1/jobs`, with `target: S4-MOCK`, `execution_mode: simulate`, no SAP references and timestamped market data as untrusted TXT context. Successful jobs have lifecycle state `completed` and decision status `calculated`. No approval or execution routes are called. A missing model, denied/expired session, review state or timeout is surfaced explicitly; submissions are not automatically retried. Pending job IDs and the matching observed chart snapshot are retained in tab session storage, scoped to the worker account, so polling can resume after a code refresh or reconnect. Recovery uses GET requests only. Recent prior APEX answers are also recovered from the caller-owned job list.

Optional configuration: copy `.env.example` to `.env.local` and change `YUNIT_LOCAL_WORKER_URL` to another local HTTP origin, then restart Vite. Only loopback hosts are accepted. Ensure `localhost` is allowed by the worker's CAPTCHA site key. `npm run build && npm run preview` also supports both local proxies. Static hosting alone does not provide these proxies; local-worker mode is intended for the local Vite server.

### Cloud deployment with Claude

See **[DEPLOYMENT.md](DEPLOYMENT.md)** for the condensed deployment guide and **[docs/CONFIGURATION.md](docs/CONFIGURATION.md)** for the full walkthrough (note: the older CONFIGURATION.md still references Anthropic — DEPLOYMENT.md is the source of truth for current env vars).

**In brief:**
1. Fork or clone this repo
2. Connect to Cloudflare Pages (GitHub native integration) — set `VITE_FIREBASE_*` env vars
3. Connect Worker to same repo with `worker/scheduler.js` as entry point
4. Set 2 Worker secrets in Cloudflare dashboard: `ANTHROPIC_API_KEY` and `RESEND_API_KEY`
5. Open the deployed app → sign in with Google → choose Claude and enter your Anthropic API key → analyze

---

## Cost

| Component | Free tier |
|---|---|
| Cloudflare Pages | Free, unlimited bandwidth |
| Cloudflare Worker + Cron | 100K req/day free, cron free |
| Resend | 3,000 emails/month free |
| Anthropic API | Pay per use (~$0.05–0.20/run on Sonnet + Haiku) |

---

## Tech stack

- **Frontend:** React 18 + Vite
- **Charts:** HTML Canvas (no charting library)
- **AI:** Local YUnit job worker (configured GPT-OSS model), or Claude signals + Haiku grading
- **Local market data:** Yahoo Finance quotes/candles/ticker news, CNBC and MarketWatch market-wide news, fetched independently of the model
- **Auth:** Firebase Google OAuth or authorized YUnit gateway account with CAPTCHA
- **Scheduler:** Cloudflare Worker + Cron Triggers
- **Email:** Resend
- **Hosting:** Cloudflare Pages

---

## Risk disclosure

AI signals are for informational purposes only. Day trading involves substantial risk of loss. Past performance does not guarantee future results. Never invest more than you can afford to lose. All trades are executed manually on your broker of choice.
