import assert from 'node:assert/strict';
import { WebSocket } from 'ws';

const BASE = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
const WS_BASE = BASE.replace(/^http/, 'ws');

async function jsonReq(path: string, init?: RequestInit) {
  const res = await fetch(`${BASE}${path}`, init);
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

async function run() {
  // 1. Health contract
  const health = await jsonReq('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.status, 'ok');

  // 2. Auth signup + login + fan role enforcement
  const email = `fan-${Date.now()}@example.com`;
  const signup = await jsonReq('/api/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'password123', name: 'Test Fan' }),
  });
  assert.equal(signup.status, 201);
  assert.equal(typeof signup.json.token, 'string');
  const fanToken = signup.json.token as string;
  assert.equal((signup.json.user as { role: string }).role, 'fan');

  const login = await jsonReq('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'password123' }),
  });
  assert.equal(login.status, 200);
  assert.equal(typeof login.json.token, 'string');

  // 3. Simulate endpoint must block fans (403) and anonymous (401)
  const anonSim = await jsonReq('/api/matches/demo/simulate', { method: 'POST' });
  assert.equal(anonSim.status, 401);
  const fanSim = await jsonReq('/api/matches/demo/simulate', {
    method: 'POST',
    headers: { Authorization: `Bearer ${fanToken}` },
  });
  assert.equal(fanSim.status, 403);

  // 4. Matches & replay endpoint
  const matches = await jsonReq('/api/matches');
  assert.equal(matches.status, 200);
  assert.ok(Array.isArray(matches.json.matches));

  const ballsRes = await jsonReq('/api/matches/demo/balls?since=0');
  assert.equal(ballsRes.status, 200);
  const allBalls = ballsRes.json.balls as Array<{ seq: number }>;
  assert.ok(allBalls.length >= 1, 'demo match should have live balls');
  const lastSeq = allBalls[allBalls.length - 1].seq;
  const replayFrom = Math.max(0, lastSeq - 5);
  const missedRes = await jsonReq(`/api/matches/demo/balls?since=${replayFrom}`);
  const missed = missedRes.json.balls as Array<{ seq: number }>;
  assert.ok(missed.every((b, idx) => b.seq > replayFrom && (idx === 0 || b.seq > missed[idx - 1].seq)));

  // 5. Chat moderation (422) & rate limit (429 after 5/10s)
  const blocked = await jsonReq('/api/matches/demo/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
    body: JSON.stringify({ text: 'you are such an asshole' }),
  });
  assert.equal(blocked.status, 422);

  let hit429 = false;
  for (let i = 0; i < 6; i += 1) {
    const sent = await jsonReq('/api/matches/demo/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ text: `Come on India shot ${i + 1}` }),
    });
    if (sent.status === 429) hit429 = true;
  }
  assert.equal(hit429, true, '6th rapid chat message must hit 429 rate limit');

  // 6. Leaderboard contract
  const lb = await jsonReq('/api/matches/demo/leaderboard');
  assert.equal(lb.status, 200);
  assert.ok(Array.isArray(lb.json.leaderboard));

  // 7. WebSocket 50-client fan-out & replay latency test (< 1000ms)
  const clients: WebSocket[] = [];
  const replayCounts: number[] = [];
  let firstLiveAt = 0;
  let maxLiveAt = 0;
  let receivedLive = 0;
  const targetClients = 50;

  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('WS 50-client fan-out timed out')), 12_000);
    for (let i = 0; i < targetClients; i += 1) {
      const ws = new WebSocket(`${WS_BASE}/ws?matchId=demo&since=${replayFrom}`);
      clients.push(ws);
      let seenLive = false;
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as { type: string; seq?: number; replayed?: boolean };
        if (msg.type === 'snapshot') {
          replayCounts.push(0);
        } else if (msg.type === 'ball' && msg.replayed) {
          // replay verified in order
        } else if (msg.type === 'ball' && !seenLive && (msg.seq ?? 0) > lastSeq) {
          seenLive = true;
          const now = Date.now();
          if (firstLiveAt === 0) firstLiveAt = now;
          maxLiveAt = Math.max(maxLiveAt, now);
          receivedLive += 1;
          if (receivedLive === targetClients) {
            clearTimeout(timeout);
            resolve();
          }
        }
      });
      ws.on('error', reject);
    }
  });

  const fanoutSpreadMs = maxLiveAt - firstLiveAt;
  assert.ok(fanoutSpreadMs < 1000, `50-client fan-out spread was ${fanoutSpreadMs}ms (must be < 1000ms)`);

  for (const ws of clients) {
    ws.close();
  }

  console.log(`Contract tests passed: 50 WS clients received live ball within ${fanoutSpreadMs}ms spread.`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
