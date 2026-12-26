# Krikbuzz Live

A mobile-first, real-time **IND vs AUS** T20 cricket match centre with WebSocket ball-by-ball replay, over predictions, live leaderboard, moderated fan chat, browser wicket notifications, and grounded Gemini AI commentary, Q&A, and innings highlights.

## Runtime Note

- The live cloud preview runs on **Node.js (Express + native `ws` WebSockets)** with server-side **Gemini (`gemini-helium`)** via `@google/genai` Interactions API because this preview container does not ship with `pip`/FastAPI.
- The matching **Python FastAPI** backend mirror (`backend/main.py`, `backend/schemas.py`, `backend/requirements.txt`) implements the identical REST, WebSocket, auth, rate-limit, moderation, and simulator contract using a self-contained in-memory WebSocket hub (no Redis required).

## API & WebSocket Contract

| Method / Protocol | Path | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Returns `{ "status": "ok" }` |
| `POST` | `/api/auth/signup` | Create fan account (`{ email, password, name }`) → `{ token, user }` |
| `POST` | `/api/auth/login` | Log in (`{ email, password }`) → `{ token, user }` |
| `POST` | `/api/auth/admin/claim` | First-run admin claim (or verify `ADMIN_PASSCODE` env secret) |
| `GET` | `/api/matches` | List matches with live scorecards and viewer counts |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Ordered replay of every ball with `seq > since` |
| `WS` | `/ws?matchId=<id>&since=<seq>` | Snapshot + ordered replay before live `{ type: "ball", seq }` stream |
| `POST` | `/api/matches/:id/predictions` | Submit `0-5`, `6-10`, or `11+` before over starts (Bearer auth) |
| `GET` | `/api/matches/:id/leaderboard` | Ranked fans (10 pts exact, 3 pts adjacent bucket) |
| `POST` | `/api/matches/:id/chat` | Real-time chat (5 msgs / 10s → `429`, moderation abuse → `422`) |
| `POST` | `/api/matches/:id/ask` | Grounded Q&A strictly from stored match data |
| `POST` | `/api/matches/:id/simulate` | Trigger next delivery (**admin only**, `403` for fans) |

## Walkthrough Notes

### 1. How a Reconnecting Fan Never Misses (or Duplicates) a Ball
- Every delivery gets a server-assigned, strictly increasing integer `seq` **before** persistence and broadcast.
- When a fan disconnects and reconnects, the client opens `/ws?matchId=demo&since=<lastSeenSeq>`.
- On the server, the new socket is flagged `replaying = true` with an in-memory outbound buffer. The hub emits the current snapshot and every persisted ball with `seq > since` in strict ascending order, then drains buffered live events while skipping any `seq <= maxReplayedSeq`.
- On the client, ball insertions deduplicate by `seq`, making replay + live crossover completely idempotent.

### 2. How We Stop AI From Inventing Stats
- **One-line commentary** runs *asynchronously* after the ball has already been broadcast (so LLM latency never blocks the `< 1s` feed SLA) and receives only that delivery's exact JSON facts.
- **Ask the match** builds a deterministic stats snapshot directly from stored balls (totals, batters, bowlers, overs, fall of wickets, target/required rate) and injects *only* that JSON into Gemini with strict instructions to reply `"I cannot answer that from the stored match data."` whenever a stat is missing, future, or external.
- **Innings summaries** summarize only the completed innings JSON scorecard into 3 grounded highlights.

### 3. What Breaks First at 100,000 Concurrent Fans (and How to Scale)
1. **Single-node WebSocket fan-out & file descriptors**: One Node/Python process hits CPU/GC and OS socket limits around ~10k–30k active sockets. **Fix**: Run multiple stateless WS gateways behind an L4/L7 load balancer connected via a pub/sub broker.
2. **Synchronous JSON file writes**: Single-file atomic rewrites become a lock/IOPS bottleneck under heavy chat and predictions. **Fix**: Move users/balls/predictions/chat to **PostgreSQL** with indexed `(match_id, seq)` and unique `(match_id, user_id, innings, over)` constraints, plus read replicas for `/balls` replay bursts.
3. **Chat broadcast amplification**: At 100k viewers, broadcasting every fan chat line to everyone becomes O(N × chat rate). **Fix**: Shard chat into rooms/channels or batch/throttle chat ticks every 250–500 ms.
4. **LLM rate limits and latency**: Calling Gemini per user question or per ball across concurrent matches hits quota limits. **Fix**: Generate ball commentary *once* per delivery in a background queue (cached in DB) and cache common `Ask the match` questions keyed by `(matchId, lastSeq, normalizedQuestion)`.

## Running Tests

```bash
npx tsx tests/unit.test.ts
npx tsx tests/contract.test.ts
```

## Running the Python FastAPI Mirror Locally

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
uvicorn backend.main:app --reload --port 8000
```

## Deploying with Vercel

Vercel serverless functions do **not** keep long-lived WebSockets (`/ws`) or background simulator loops running. Deploy as a split:

1. **Backend (persistent host — Render, Railway, Fly.io, or Cloud Run)**:
   - Run the Python FastAPI backend (`uvicorn backend.main:app --host 0.0.0.0 --port $PORT`) **or** the Node server (`npm start`).
   - Set `GEMINI_API_KEY`, `ADMIN_PASSCODE`, `SESSION_SECRET`, and `CORS_ORIGINS=<your-vercel-url>`.
2. **Frontend (Vercel)**:
   - Push this repo to GitHub and import it into Vercel (`vercel.json` is already configured for Vite + `dist/`).
   - Set `VITE_API_ORIGIN=https://<your-backend-url>` in Vercel **Environment Variables** and deploy.

