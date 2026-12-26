# Krikbuzz Live

A mobile-first, real-time **IND vs AUS** T20 cricket match centre with sub-second WebSocket fan-out, lossless reconnect replay, over predictions, live leaderboard, rate-limited & moderated fan chat, offline PWA scorecard, voice Q&A, browser wicket notifications, and grounded Gemini AI commentary.

## Live & Repository Links

- **Architecture**: See [`ARCHITECTURE.md`](./ARCHITECTURE.md) for the system diagram, data model, replay protocol, AI guardrails, and 100k-fan scaling analysis.
- **Environment variables**: See [`.env.example`](./.env.example).

## Feature Status

| Requirement | Status | Details |
| --- | --- | --- |
| **M1** Auth & roles | Done | `scrypt` + per-user salt, HMAC-SHA256 Bearer tokens, server-enforced `fan` and `admin` roles (`401`/`403`). |
| **M2** Live feed & data model | Done | Monotonic integer `seq` per ball, legal-ball overs, exact extras/CRR/batter/bowler/fall-of-wickets scorecard. |
| **M3** Realtime & replay | Done | Native `ws` hub fans out live balls in `< 10 ms` (verified with 50 concurrent clients). Reconnecting clients pass `?since=<seq>` and receive missed balls in order before live buffered events. |
| **M4** Predictions & leaderboard | Done | Next-over buckets (`0-5`, `6-10`, `11+`), locked on first ball (`409`), no duplicates (`409`), scored `10` exact / `3` adjacent / `0` otherwise, live leaderboard updates. |
| **M5** Fan chat | Done | Realtime per-match chat, `5 msgs / 10s` sliding-window rate limit (`429` + `Retry-After`), abuse moderation (`422`). |
| **M6** Grounded AI | Done | Non-blocking 1-line commentary from ball facts only; grounded `Ask the match` Q&A that declines unanswerable questions. |
| **M7** Product quality | Done | Mobile-first responsive `#2177FE` blue-and-white Poppins UI, loading/empty/error states, ARIA roles & keyboard basics. |
| **G1** Redis pub/sub | Optional (skipped) | Self-contained in-memory hub used instead; scaling design documented in `ARCHITECTURE.md`. |
| **G2** AI innings summary | Done | 3 grounded highlights emitted asynchronously when each innings completes. |
| **Bonus 1** Wicket notifications | Done | Browser Notification API opt-in toggle + in-app toast banner for live wickets. |
| **Bonus 2** Offline PWA scorecard | Done | Web App Manifest, PNG/maskable/iOS icons, Workbox service worker, offline indicator, cached public scorecard restore, and in-app install button. |
| **Bonus 3** Voice "Ask the match" | Done | Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`) mic input with transcript auto-submit and graceful browser/permission fallbacks. |

## Runtime Architecture Note

- **Primary live server**: **Node.js (Express + native `ws`)** in `server.ts`, running the `demo` simulator every `2800ms` (looping forever with monotonic `seq`) and server-side Gemini AI via `@google/genai` Interactions API.
- **Python FastAPI mirror**: `backend/main.py`, `backend/schemas.py`, and `backend/requirements.txt` implement the matching REST/WS contract using an in-memory `MatchHub` (no Redis required).

## Quick Setup (Local)

### 1. Environment Variables
Copy `.env.example` to `.env` and fill in your values (never commit `.env`):

```bash
cp .env.example .env
```

Key variables:
- `GEMINI_API_KEY` — Gemini API key for commentary, moderation, Ask the match, and innings summaries.
- `ADMIN_PASSCODE` — Optional passcode required for `POST /api/auth/admin/claim` (if unset, first caller claims admin).
- `SESSION_SECRET` — Optional HMAC signing secret for Bearer tokens (random in-memory fallback if unset).
- `SIMULATOR_INTERVAL_MS` — Demo delivery cadence in ms (default `2800`).
- `VITE_API_TARGET` — Standalone Vite proxy target for the FastAPI mirror (default `http://127.0.0.1:8000`).
- `VITE_API_ORIGIN` / `VITE_WS_ORIGIN` — Optional split-host origins (leave empty for single-host deploys).

### 2. Run the Node.js Full-Stack Server (Recommended)

```bash
npm install
npm run dev      # Dev server + live WebSocket hub + demo simulator on http://localhost:3000
npm run build    # Production Vite PWA build -> dist/
npm start        # Production server (serves dist/ + /api + /ws)
```

### 3. Run the Python FastAPI Mirror (Optional)

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
uvicorn backend.main:app --reload --port 8000
```

## Test Logins & Roles

No hardcoded passwords or privileged default accounts are committed to this repository.

- **Fan account**: Sign up with any email/password (`>= 6` chars) via the **Sign In → Sign Up** modal or `POST /api/auth/signup`.
- **Admin account**: Set `ADMIN_PASSCODE` in your runtime environment secrets, then open **Sign In → Admin Setup** (or call `POST /api/auth/admin/claim` with `{ email, name, passcode }`) to unlock the Admin Simulator bar and `POST /api/matches/:id/simulate`.
  - If `ADMIN_PASSCODE` is unset on a fresh local run, the first claim sets the admin password once.

## Required API & WebSocket Contract

| Method / Protocol | Path | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Returns `{ "status": "ok" }` |
| `POST` | `/api/auth/signup` | Create fan account (`{ email, password, name }`) → `{ token, user }` |
| `POST` | `/api/auth/login` | Log in (`{ email, password }`) → `{ token, user }` |
| `POST` | `/api/auth/admin/claim` | Claim/verify admin role (`ADMIN_PASSCODE` or one-time claim) |
| `GET` | `/api/matches` | List matches with live scorecards and viewer counts |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Ordered replay of every ball with `seq > since` |
| `WS` | `/ws?matchId=<id>&since=<seq>` | Snapshot + ordered replay before live `{ "type": "ball", "seq": ... }` |
| `POST` | `/api/matches/:id/predictions` | Submit `0-5`, `6-10`, or `11+` before over starts (Bearer auth) |
| `GET` | `/api/matches/:id/leaderboard` | Ranked fans (`10` exact, `3` adjacent) |
| `POST` | `/api/matches/:id/chat` | Real-time chat (`5 / 10s` → `429`, abuse → `422`) |
| `POST` | `/api/matches/:id/ask` | Grounded Q&A strictly from stored match data |
| `POST` | `/api/matches/:id/simulate` | Trigger next delivery (**admin only**, `403` for fans) |

## Running Tests

```bash
npx tsx tests/unit.test.ts        # Scoring, legal-ball overs, extras, wicket rotation
npx tsx tests/contract.test.ts    # Auth/roles, replay, 50-client WS fan-out (<1s), 429 & 422
```

## AI Usage Log

### In-App AI Features (`server/ai.ts`)
- **Ball-by-ball commentary** (`gemini-3.5-flash-lite`, Interactions API): Generates 1-line commentary strictly from the single delivery JSON after the ball has already been broadcast. Guarded by a `10s` timeout, `30s` failure cooldown, in-flight lock, and viewer-presence check (`0` viewers skips LLM calls).
- **Chat moderation** (`gemini-helium` + local abuse filter): Classifies abusive/harassing chat messages and blocks them with HTTP `422`. Guarded by a `1200ms` timeout with deterministic local fallback.
- **Ask the match** (`gemini-helium`): Answers fan questions exclusively from the computed match scorecard JSON snapshot, declining missing/future/external queries.
- **Innings summaries** (`gemini-helium`): Produces 3 grounded highlights when each innings completes, with a `6s` timeout and deterministic stats fallback.

### Development Tooling Disclosure
- Built interactively using AI-assisted coding workflows inside Google AI Studio Build for scaffolding, React/TypeScript UI refinement, Express + `ws` hub implementation, FastAPI mirror generation, Vite PWA configuration, and automated debugging/testing.
