# Krikbuzz Live — Architecture

## 1. System Diagram

```text
                       ┌─────────────────────────────────────────────┐
                       │  React 19 + TypeScript + Vite PWA Client    │
                       │  - Live Scoreboard Hero & Ball-by-Ball Feed │
                       │  - Predictions, Leaderboard, Chat, Ask AI   │
                       │  - Voice Ask (Web Speech API)               │
                       │  - Offline Scorecard (SW + localStorage)    │
                       │  - Browser Wicket Notifications             │
                       └───────────────┬──────────────┬──────────────┘
                                       │ REST (HTTPS) │ WebSocket (/ws?matchId&since)
                                       ▼              ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│                  Express + Native `ws` Hub (`server.ts`)                     │
│  (Mirrored in Python FastAPI at `backend/main.py` — no Redis required)       │
│                                                                              │
│  ┌──────────────┐  ┌──────────────────┐  ┌──────────────────────────────┐    │
│  │ Auth & Roles │  │ Ball Simulator   │  │ Per-Match WS Room Hub        │    │
│  │ scrypt+salt  │  │ `demo` loop      │  │ - noServer upgrade on /ws    │    │
│  │ HMAC Bearer  │  │ every 2.8s       │  │ - replay buffer + seq dedupe │    │
│  │ fan / admin  │  │ monotonic `seq`  │  │ - broadcast < 10 ms (50 cli) │    │
│  └──────┬───────┘  └────────┬─────────┘  └──────────────┬───────────────┘    │
│         │                   │                           │                    │
│         ▼                   ▼                           ▼                    │
│  ┌────────────────────────────────────┐   ┌──────────────────────────────┐   │
│  │ Atomic JSON Store (`server/store`) │   │ Async AI Layer (`server/ai`) │   │
│  │ temp write + atomic rename         │   │ - 1-line ball commentary     │   │
│  │ `data/krikbuzz.json` (gitignored)  │   │   (non-blocking, timeout+    │   │
│  └────────────────────────────────────┘   │   30s cooldown fallback)     │   │
│                                           │ - Chat moderation (422)      │   │
│                                           │ - Grounded Ask Match Q&A     │   │
│                                           │ - 3-highlight innings summary│   │
│                                           └──────────────────────────────┘   │
└──────────────────────────────────────────────────────────────────────────────┘
```

In development, `server.ts` mounts Vite middleware (`middlewareMode: true`) on the same port `3000` HTTP server, attaches Vite's dev WebSocket to `/__vite_hmr`, and keeps `/ws` exclusively owned by the cricket match hub via `WebSocketServer({ noServer: true })`.

## 2. Data Model (`server/types.ts`)

| Collection | Key Fields | Purpose & Constraints |
| --- | --- | --- |
| `users` | `id`, `email`, `name`, `role` (`fan` \| `admin`), `passwordHash`, `salt`, `createdAt` | Unique lowercase `email`. Passwords hashed with `crypto.scrypt` + per-user random salt. Never exposed in API responses (`PublicUser` projection). |
| `matches` | `id`, `title`, `series`, `venue`, `status`, `totalOvers`, `teamA`, `teamB`, `currentInnings`, `target`, `matchCycle`, `nextSeq`, `cycleStartSeq`, `resultText` | Tracks live match metadata and monotonic `nextSeq` across looping `demo` cycles. |
| `balls` | `matchId`, `seq`, `cycle`, `innings`, `over`, `ballInOver`, `displayOver`, `legal`, `runsBat`, `extras`, `extraType`, `totalRuns`, `isWicket`, `dismissalText`, `striker`, `nonStriker`, `bowler`, `commentary`, `commentaryPending`, `timestamp` | Append-only event log. Strictly increasing integer `seq` per match. Scorecard (`runs`, `wickets`, `overs`, `runRate`, batters, bowlers, fall of wickets) is deterministically derived from `balls`. |
| `predictions` | `id`, `matchId`, `cycle`, `userId`, `userName`, `innings`, `over`, `bucket` (`0-5` \| `6-10` \| `11+`), `scored`, `actualRuns`, `actualBucket`, `pointsAwarded`, `createdAt` | Locked once any ball in `(cycle, innings, over)` exists (`409`). One prediction per `(userId, innings, over)` per cycle (`409`). Scored automatically on over completion (`10` exact, `3` adjacent, `0` otherwise). |
| `chat` | `id`, `matchId`, `userId`, `userName`, `role`, `text`, `createdAt` | Protected by Bearer auth, 5 messages / 10 s sliding-window rate limiter (`429` + `Retry-After`), and moderation (`422`). |
| `summaries` | `id`, `matchId`, `cycle`, `innings`, `battingTeam`, `finalScore`, `overs`, `summary`, `highlights[]`, `generatedAt` | Generated asynchronously once per completed innings with 3 grounded highlights. |

### Scoreboard Calculation
- **Legal balls only** increment overs (`overs = "${floor(legalBalls / 6)}.${legalBalls % 6}"`) and run rate (`runs / (legalBalls / 6)`).
- Wides and no-balls add extra runs without consuming a legal delivery or increasing a batter's balls faced.
- Strike rotates on odd runs and at over completion; wickets advance the next batter in the IND/AUS squad lineup.

## 3. Lossless Reconnect Replay Protocol

1. Server assigns monotonic integer `seq` **before** persisting and broadcasting every delivery.
2. Client tracks `lastSeqRef.current` in memory (and caches the last public scorecard snapshot for offline PWA display).
3. On disconnect, client reconnects with exponential backoff to `/ws?matchId=demo&since=<lastSeq>`.
4. Server marks the new socket `replaying = true` with an outbound `buffer[]`:
   - Sends `snapshot` (scorecard, leaderboard, summaries, recent chat, viewer count).
   - Emits every stored ball where `seq > since` in strictly ascending `seq` order (`replayed: true`).
   - Sets `replaying = false` and flushes `buffer[]`, skipping any live ball whose `seq <= maxReplayedSeq`.
5. Client merges incoming balls idempotently by `seq`, guaranteeing zero missed and zero duplicated deliveries.

## 4. AI Grounding & Safety Guardrails

| Feature | Model | Guardrail | Failure / Timeout Behavior |
| --- | --- | --- | --- |
| Ball-by-ball commentary | `gemini-3.5-flash-lite` | Prompt contains only the single delivery JSON + current match score. Runs **asynchronously after** WS broadcast so feed SLA is never blocked. | `10s` timeout + `30s` cooldown circuit breaker; skips calls when `0` viewers are connected or another call is in flight; keeps factual baseline line. |
| Chat moderation | Local abuse regex + `gemini-helium` | Blocks abusive/harassing language with HTTP `422`. | `1200ms` timeout; falls back cleanly to local profanity/harassment filter so rate-limiting remains fast and deterministic. |
| Ask the match | `gemini-helium` | Injects deterministic JSON scorecard computed from stored balls only. Explicitly instructed to decline future/external/missing facts with `"I cannot answer that from the stored match data."` | Returns HTTP `502` on hard upstream errors; never fabricates numbers. |
| Innings summary | `gemini-helium` | Summarizes completed innings scorecard JSON into exactly 3 grounded highlights. | `6s` timeout; falls back to deterministic factual summary built directly from innings stats. |

## 5. Key Trade-offs & Scaling to 100,000 Fans

### Intentional Trade-offs
- **Atomic JSON store vs. PostgreSQL**: Chosen for zero-setup portability and instant reviewer startup without external DB credentials. Atomic temp-write-and-rename prevents partial writes on crashes, while keeping memory bounded (`1200` max stored balls, `400` max chat messages).
- **Single-node in-memory WS hub vs. Redis pub/sub**: Avoids extra infrastructure per requirement (Redis marked optional). In our contract test, 50 concurrent WS clients receive live broadcasts within `< 10 ms`.
- **In-memory auth tokens on client**: Bearer tokens stay exclusively in React state memory (never `localStorage`/`sessionStorage`). Only public read-only scorecard data is cached for the offline PWA.
- **Node live runtime + Python FastAPI mirror**: This container environment ships without `pip`/FastAPI, so Express + `ws` powers the live preview and tests while `backend/main.py` mirrors the REST/WS contract.

### What Breaks First at 100,000 Concurrent Fans
1. **Single-process WebSocket fan-out & file descriptors**: One Node/Python process saturates CPU/GC and OS socket limits around ~10k–30k active sockets. **Next step**: Deploy stateless WS gateway pods behind an L4/L7 load balancer connected via a pub/sub backplane.
2. **Whole-file JSON rewrites**: Atomic JSON dumps become an I/O bottleneck under heavy chat and prediction writes. **Next step**: Migrate to PostgreSQL with indexed `(match_id, seq)` on `balls` and unique `(match_id, cycle, user_id, innings, over)` on `predictions`, plus read replicas for `/balls?since=` reconnect bursts.
3. **Chat fan-out amplification**: Broadcasting every chat message individually to 100k sockets scales as O(N × chat rate). **Next step**: Shard chat rooms/channels and coalesce outbound batches every 250–500 ms.
4. **LLM quota & latency**: Calling Gemini per user question hits API rate limits during big moments. **Next step**: Queue commentary generation once per delivery (cached in DB) and cache Ask responses by `(matchId, lastSeq, normalizedQuestion)`.
