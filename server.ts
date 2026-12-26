import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import {
  answerMatchQuestion,
  generateBallCommentary,
  generateInningsSummary,
  moderateChatMessage,
} from './server/ai.ts';
import {
  extractBearerToken,
  hashPassword,
  signToken,
  toPublicUser,
  verifyEnvAdminPasscode,
  verifyPassword,
  verifyToken,
} from './server/auth.ts';
import type { TokenPayload } from './server/auth.ts';
import {
  bucketForRuns,
  buildNextBall,
  computeLeaderboard,
  computeScorecard,
  createInitialDemoMatch,
  scorePrediction,
} from './server/cricket.ts';
import { loadStore, saveStoreImmediate, scheduleStoreFlush } from './server/store.ts';
import type {
  BallEvent,
  BallOutcomePreset,
  ChatMessage,
  InningsSummaryRecord,
  MatchRecord,
  PredictionBucket,
  PredictionRecord,
  UserRecord,
} from './server/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = path.resolve(__dirname, 'dist');

const DEMO_TICK_MS = Number(process.env.SIMULATOR_INTERVAL_MS || 2800);
const LOOP_RESET_DELAY_MS = 9000;
const CHAT_LIMIT_MAX = 5;
const CHAT_LIMIT_WINDOW_MS = 10_000;
const VALID_BUCKETS: ReadonlySet<string> = new Set(['0-5', '6-10', '11+']);
const VALID_PRESETS: ReadonlySet<string> = new Set([
  'dot',
  '1',
  '2',
  '3',
  '4',
  '6',
  'wide',
  'noball',
  'wicket',
]);

// Extended Request with verified user attached
interface AuthedRequest extends Request {
  authUser?: TokenPayload;
}

// Per-user sliding-window chat rate limiter (5 messages / 10 seconds)
const chatTimestamps = new Map<string, number[]>();

function checkChatRateLimit(userId: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - CHAT_LIMIT_WINDOW_MS;
  const recent = (chatTimestamps.get(userId) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= CHAT_LIMIT_MAX) {
    const oldest = recent[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + CHAT_LIMIT_WINDOW_MS - now) / 1000));
    chatTimestamps.set(userId, recent);
    return { allowed: false, retryAfterSec };
  }
  recent.push(now);
  chatTimestamps.set(userId, recent);
  return { allowed: true, retryAfterSec: 0 };
}

// WebSocket hub keyed by matchId
interface ClientMeta {
  ws: WebSocket;
  matchId: string;
  replaying: boolean;
  buffer: string[];
}

const roomClients = new Map<string, Set<ClientMeta>>();

function getRoom(matchId: string): Set<ClientMeta> {
  let set = roomClients.get(matchId);
  if (!set) {
    set = new Set();
    roomClients.set(matchId, set);
  }
  return set;
}

function sendSafe(meta: ClientMeta, payload: string): void {
  if (meta.ws.readyState !== WebSocket.OPEN) return;
  if (meta.replaying) {
    meta.buffer.push(payload);
    return;
  }
  meta.ws.send(payload);
}

function broadcastToMatch(matchId: string, event: unknown): void {
  const set = roomClients.get(matchId);
  if (!set || set.size === 0) return;
  const encoded = JSON.stringify(event);
  for (const meta of set) {
    sendSafe(meta, encoded);
  }
}

function getFanCount(matchId: string): number {
  return roomClients.get(matchId)?.size ?? 0;
}

function broadcastPresence(matchId: string): void {
  broadcastToMatch(matchId, {
    type: 'presence',
    matchId,
    viewers: getFanCount(matchId),
  });
}

function attachWsHub(server: http.Server): WebSocketServer {
  const wss = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
  });

  server.on('upgrade', (req, socket, head) => {
    const pathname = (req.url || '').split('?')[0];
    if (pathname !== '/ws') {
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws, req) => {
    const baseUrl = `http://${req.headers.host || 'localhost'}`;
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(req.url || '/ws', baseUrl);
    } catch {
      ws.close(1008, 'Invalid URL');
      return;
    }

    const matchId = parsedUrl.searchParams.get('matchId')?.trim() || 'demo';
    const sinceRaw = parsedUrl.searchParams.get('since');
    const sinceSeq =
      sinceRaw !== null && sinceRaw !== '' && Number.isFinite(Number(sinceRaw))
        ? Math.max(0, Math.floor(Number(sinceRaw)))
        : 0;

    const store = loadStore();
    const match = store.matches.find((m) => m.id === matchId);
    if (!match) {
      ws.send(JSON.stringify({ type: 'error', message: `Match "${matchId}" not found.` }));
      ws.close(1008, 'Match not found');
      return;
    }

    const meta: ClientMeta = {
      ws,
      matchId,
      replaying: true,
      buffer: [],
    };
    const room = getRoom(matchId);
    room.add(meta);

    // Build initial snapshot & ordered replay balls strictly after sinceSeq.
    const scorecard = computeScorecard(match, store.balls);
    const replayBalls = store.balls
      .filter((b) => b.matchId === matchId && b.seq > sinceSeq)
      .sort((a, b) => a.seq - b.seq);

    const recentChat = store.chat
      .filter((c) => c.matchId === matchId)
      .slice(-40);
    const summaries = store.summaries
      .filter((s) => s.matchId === matchId && s.cycle === match.matchCycle)
      .sort((a, b) => a.innings - b.innings);
    const leaderboard = computeLeaderboard(matchId, store.predictions);

    if (ws.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          type: 'snapshot',
          matchId,
          scorecard,
          leaderboard,
          summaries,
          chat: recentChat,
          viewers: getFanCount(matchId),
          lastSeq: scorecard.lastSeq,
          replayCount: replayBalls.length,
        }),
      );

      // Replay missed balls strictly in ascending seq order before live buffer.
      for (const ball of replayBalls) {
        ws.send(JSON.stringify({ type: 'ball', ...ball, replayed: true }));
      }

      // Flush any live events queued while replay was running, avoiding duplicate seqs.
      const maxReplayedSeq = replayBalls.length > 0 ? replayBalls[replayBalls.length - 1].seq : sinceSeq;
      meta.replaying = false;
      const pending = meta.buffer;
      meta.buffer = [];
      for (const msg of pending) {
        try {
          const parsed = JSON.parse(msg) as { type?: string; seq?: number };
          if (parsed.type === 'ball' && typeof parsed.seq === 'number' && parsed.seq <= maxReplayedSeq) {
            continue;
          }
        } catch {
          // Send raw message if parsing fails.
        }
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(msg);
        }
      }
    } else {
      meta.replaying = false;
      meta.buffer = [];
    }

    broadcastPresence(matchId);

    ws.on('message', (data) => {
      const text = data.toString();
      if (text === 'ping') {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
        }
      }
    });

    ws.on('close', () => {
      room.delete(meta);
      broadcastPresence(matchId);
    });

    ws.on('error', () => {
      room.delete(meta);
      broadcastPresence(matchId);
    });
  });

  return wss;
}

// Track pending cycle reset timers so demo loop never double-fires
const resetTimers = new Map<string, ReturnType<typeof setTimeout>>();

function scoreCompletedOver(
  match: MatchRecord,
  innings: 1 | 2,
  overNumber: number,
): { updatedCount: number } {
  const store = loadStore();
  const overBalls = store.balls.filter(
    (b) =>
      b.matchId === match.id &&
      b.cycle === match.matchCycle &&
      b.innings === innings &&
      b.over === overNumber,
  );
  const actualRuns = overBalls.reduce((sum, b) => sum + b.totalRuns, 0);
  const actualBucket = bucketForRuns(actualRuns);

  let updatedCount = 0;
  for (const pred of store.predictions) {
    if (
      pred.matchId === match.id &&
      pred.cycle === match.matchCycle &&
      pred.innings === innings &&
      pred.over === overNumber &&
      !pred.scored
    ) {
      pred.scored = true;
      pred.actualRuns = actualRuns;
      pred.actualBucket = actualBucket;
      pred.pointsAwarded = scorePrediction(pred.bucket, actualBucket);
      updatedCount += 1;
    }
  }

  return { updatedCount };
}

function scheduleDemoLoopReset(matchId: string): void {
  if (resetTimers.has(matchId)) return;
  const timer = setTimeout(() => {
    resetTimers.delete(matchId);
    const store = loadStore();
    const match = store.matches.find((m) => m.id === matchId);
    if (!match) return;

    // Preserve monotonic seq across looped demo cycles so replay tests never collide.
    const nextSeq = match.nextSeq;
    const nextCycle = match.matchCycle + 1;
    const fresh = createInitialDemoMatch(new Date().toISOString());
    match.status = 'live';
    match.currentInnings = 1;
    match.target = null;
    match.resultText = null;
    match.matchCycle = nextCycle;
    match.nextSeq = nextSeq;
    match.cycleStartSeq = nextSeq;
    match.teamA = fresh.teamA;
    match.teamB = fresh.teamB;
    match.updatedAt = fresh.updatedAt;

    saveStoreImmediate(store);
    const scorecard = computeScorecard(match, store.balls);
    broadcastToMatch(match.id, {
      type: 'match_reset',
      matchId: match.id,
      cycle: match.matchCycle,
      scorecard,
      summaries: [],
      leaderboard: computeLeaderboard(match.id, store.predictions),
    });
  }, LOOP_RESET_DELAY_MS);
  resetTimers.set(matchId, timer);
}

const commentaryInFlight = new Set<string>();

function triggerAsyncCommentary(ball: BallEvent, matchId: string): void {
  // Skip background commentary when no clients are watching or a previous call is still running.
  if (getFanCount(matchId) === 0 || commentaryInFlight.has(matchId)) {
    return;
  }
  const store = loadStore();
  const match = store.matches.find((m) => m.id === matchId);
  if (!match) return;
  const scorecard = computeScorecard(match, store.balls);

  commentaryInFlight.add(matchId);
  void generateBallCommentary(ball, scorecard)
    .then((aiLine) => {
      const currentStore = loadStore();
      const targetBall = currentStore.balls.find((b) => b.matchId === matchId && b.seq === ball.seq);
      if (!targetBall) return;
      targetBall.commentaryPending = false;
      if (aiLine) {
        targetBall.commentary = aiLine;
      }
      scheduleStoreFlush();
      broadcastToMatch(matchId, {
        type: 'commentary_update',
        matchId,
        seq: targetBall.seq,
        commentary: targetBall.commentary,
      });
    })
    .finally(() => {
      commentaryInFlight.delete(matchId);
    });
}

function triggerAsyncInningsSummary(matchId: string, cycle: number, innings: 1 | 2): void {
  const store = loadStore();
  const match = store.matches.find((m) => m.id === matchId);
  if (!match) return;

  const already = store.summaries.some(
    (s) => s.matchId === matchId && s.cycle === cycle && s.innings === innings,
  );
  if (already) return;

  const scorecard = computeScorecard(match, store.balls);
  const inn = innings === 2 ? scorecard.innings2 : scorecard.innings1;
  if (!inn) return;

  void generateInningsSummary(inn, match.title).then((res) => {
    const currentStore = loadStore();
    if (
      currentStore.summaries.some(
        (s) => s.matchId === matchId && s.cycle === cycle && s.innings === innings,
      )
    ) {
      return;
    }
    const summaryRecord: InningsSummaryRecord = {
      id: `sum-${matchId}-${cycle}-${innings}`,
      matchId,
      cycle,
      innings,
      battingTeam: inn.battingTeamName,
      finalScore: `${inn.runs}/${inn.wickets}`,
      overs: inn.overs,
      summary: res.summary,
      highlights: res.highlights,
      generatedAt: new Date().toISOString(),
    };
    currentStore.summaries.push(summaryRecord);
    scheduleStoreFlush();
    broadcastToMatch(matchId, {
      type: 'innings_summary',
      matchId,
      summary: summaryRecord,
    });
  });
}

function simulateDelivery(matchId: string, preset?: BallOutcomePreset): {
  ball: BallEvent;
  scorecard: ReturnType<typeof computeScorecard>;
} | null {
  const store = loadStore();
  const match = store.matches.find((m) => m.id === matchId);
  if (!match) return null;

  if (match.status === 'completed') {
    // Allow immediate restart when admin triggers simulate on completed demo match.
    const nextSeq = match.nextSeq;
    const nextCycle = match.matchCycle + 1;
    const existingTimer = resetTimers.get(match.id);
    if (existingTimer) {
      clearTimeout(existingTimer);
      resetTimers.delete(match.id);
    }
    match.status = 'live';
    match.currentInnings = 1;
    match.target = null;
    match.resultText = null;
    match.matchCycle = nextCycle;
    match.nextSeq = nextSeq;
    match.cycleStartSeq = nextSeq;
  }

  const built = buildNextBall(match, store.balls, preset);
  const ball = built.ball;

  store.balls.push(ball);
  match.nextSeq = ball.seq + 1;
  match.updatedAt = ball.timestamp;

  // Keep memory/disk bounded for long-running loops while retaining at least 1,200 recent balls.
  if (store.balls.length > 1200) {
    store.balls = store.balls.slice(-1000);
  }

  let leaderboardUpdated = false;
  if (built.overCompleted && built.completedOverNumber !== null) {
    const scored = scoreCompletedOver(match, ball.innings, built.completedOverNumber);
    leaderboardUpdated = scored.updatedCount > 0;
  }

  // Handle innings & match completion transitions
  let finishedInnings: (1 | 2) | null = null;
  if (built.inningsEnded) {
    finishedInnings = ball.innings;
    const interimCard = computeScorecard(match, store.balls);

    if (ball.innings === 1) {
      match.target = interimCard.innings1.runs + 1;
      match.currentInnings = 2;
      match.status = 'live';
    } else if (built.matchEnded) {
      const inn1Runs = interimCard.innings1.runs;
      const inn2Runs = interimCard.innings2?.runs ?? 0;
      const inn2Wkts = interimCard.innings2?.wickets ?? 0;
      match.status = 'completed';
      if (inn2Runs > inn1Runs) {
        match.resultText = `${match.teamB.name} won by ${10 - inn2Wkts} wickets`;
      } else if (inn1Runs > inn2Runs) {
        match.resultText = `${match.teamA.name} won by ${inn1Runs - inn2Runs} runs`;
      } else {
        match.resultText = 'Match tied';
      }
      if (match.id === 'demo') {
        scheduleDemoLoopReset(match.id);
      }
    }
  }

  const scorecard = computeScorecard(match, store.balls);
  saveStoreImmediate(store);

  // 1. Broadcast delivery immediately (never blocked by AI latency).
  broadcastToMatch(match.id, {
    type: 'ball',
    ...ball,
    scorecard,
  });

  if (leaderboardUpdated) {
    broadcastToMatch(match.id, {
      type: 'leaderboard_update',
      matchId: match.id,
      leaderboard: computeLeaderboard(match.id, store.predictions),
    });
  }

  // 2. Fire non-blocking AI commentary & optional innings summary.
  triggerAsyncCommentary(ball, match.id);
  if (finishedInnings !== null) {
    triggerAsyncInningsSummary(match.id, match.matchCycle, finishedInnings);
  }

  return { ball, scorecard };
}

function startDemoSimulatorLoop() {
  const interval = setInterval(() => {
    const store = loadStore();
    const demo = store.matches.find((m) => m.id === 'demo');
    if (!demo || demo.status === 'completed') {
      return;
    }
    simulateDelivery('demo');
  }, DEMO_TICK_MS);
  interval.unref?.();
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ detail: 'Authentication required. Provide Authorization: Bearer <token>.' });
    return;
  }
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ detail: 'Invalid or expired token.' });
    return;
  }
  req.authUser = payload;
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    if (req.authUser?.role !== 'admin') {
      res.status(403).json({ detail: 'Admin role required.' });
      return;
    }
    next();
  });
}

function createApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Health check matching exact contract
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok' });
  });

  // Expose whether initial admin claim is available (never returns secrets)
  app.get('/api/auth/admin-status', (_req: Request, res: Response) => {
    const store = loadStore();
    const envConfigured = Boolean(process.env.ADMIN_PASSCODE?.trim());
    const claimed = Boolean(store.adminClaimHash);
    res.json({
      envConfigured,
      claimed,
      canClaimInitialAdmin: !envConfigured && !claimed,
    });
  });

  app.post('/api/auth/signup', (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    const name = typeof body?.name === 'string' ? body.name.trim() : '';

    if (!email || !email.includes('@') || email.length > 120) {
      res.status(400).json({ detail: 'A valid email address is required.' });
      return;
    }
    if (password.length < 6 || password.length > 128) {
      res.status(400).json({ detail: 'Password must be at least 6 characters.' });
      return;
    }
    if (name.length < 2 || name.length > 60) {
      res.status(400).json({ detail: 'Display name must be between 2 and 60 characters.' });
      return;
    }

    const store = loadStore();
    if (store.users.some((u) => u.email === email)) {
      res.status(409).json({ detail: 'An account with this email already exists.' });
      return;
    }

    const { hash, salt } = hashPassword(password);
    const user: UserRecord = {
      id: `usr-${crypto.randomUUID().slice(0, 12)}`,
      email,
      name,
      role: 'fan',
      passwordHash: hash,
      salt,
      createdAt: new Date().toISOString(),
    };
    store.users.push(user);
    saveStoreImmediate(store);

    const token = signToken(user);
    res.status(201).json({
      token,
      user: toPublicUser(user),
    });
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body?.password === 'string' ? body.password : '';

    if (!email || !password) {
      res.status(400).json({ detail: 'Email and password are required.' });
      return;
    }

    const store = loadStore();
    const user = store.users.find((u) => u.email === email);
    if (!user || !verifyPassword(password, user.passwordHash, user.salt)) {
      res.status(401).json({ detail: 'Invalid email or password.' });
      return;
    }

    const token = signToken(user);
    res.json({
      token,
      user: toPublicUser(user),
    });
  });

  // Admin setup/login: uses ADMIN_PASSCODE env var if set, otherwise one-time first-run claim.
  app.post('/api/auth/admin/claim', (req: AuthedRequest, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : 'admin@krikbuzz.local';
    const name = typeof body?.name === 'string' ? body.name.trim() : 'Match Admin';
    const passcode = typeof body?.passcode === 'string' ? body.passcode : '';

    if (passcode.length < 6 || passcode.length > 128) {
      res.status(400).json({ detail: 'Admin password must be at least 6 characters.' });
      return;
    }

    const store = loadStore();
    const envConfigured = Boolean(process.env.ADMIN_PASSCODE?.trim());

    if (envConfigured) {
      if (!verifyEnvAdminPasscode(passcode)) {
        res.status(403).json({ detail: 'Invalid admin passcode.' });
        return;
      }
    } else if (!store.adminClaimHash || !store.adminClaimSalt) {
      const claim = hashPassword(passcode);
      store.adminClaimHash = claim.hash;
      store.adminClaimSalt = claim.salt;
    } else {
      if (!verifyPassword(passcode, store.adminClaimHash, store.adminClaimSalt)) {
        res.status(403).json({ detail: 'Admin account is already claimed. Enter the claimed admin password.' });
        return;
      }
    }

    let adminUser = store.users.find((u) => u.email === email);
    if (adminUser) {
      adminUser.role = 'admin';
      if (name.length >= 2) adminUser.name = name;
    } else {
      const hashed = hashPassword(passcode);
      adminUser = {
        id: `adm-${crypto.randomUUID().slice(0, 10)}`,
        email,
        name: name.length >= 2 ? name : 'Match Admin',
        role: 'admin',
        passwordHash: hashed.hash,
        salt: hashed.salt,
        createdAt: new Date().toISOString(),
      };
      store.users.push(adminUser);
    }

    saveStoreImmediate(store);
    const token = signToken(adminUser);
    res.json({
      token,
      user: toPublicUser(adminUser),
    });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
    const store = loadStore();
    const user = store.users.find((u) => u.id === req.authUser?.sub);
    if (!user) {
      res.status(401).json({ detail: 'Account not found.' });
      return;
    }
    res.json({ user: toPublicUser(user) });
  });

  // Matches
  app.get('/api/matches', (_req: Request, res: Response) => {
    const store = loadStore();
    const matches = store.matches.map((match) => ({
      id: match.id,
      title: match.title,
      series: match.series,
      venue: match.venue,
      format: match.format,
      status: match.status,
      totalOvers: match.totalOvers,
      currentInnings: match.currentInnings,
      teamA: { code: match.teamA.code, name: match.teamA.name },
      teamB: { code: match.teamB.code, name: match.teamB.name },
      scorecard: computeScorecard(match, store.balls),
      viewers: getFanCount(match.id),
      updatedAt: match.updatedAt,
    }));
    res.json({ matches });
  });

  app.get('/api/matches/:id', (req: Request, res: Response) => {
    const store = loadStore();
    const match = store.matches.find((m) => m.id === req.params.id);
    if (!match) {
      res.status(404).json({ detail: 'Match not found.' });
      return;
    }
    const scorecard = computeScorecard(match, store.balls);
    const summaries = store.summaries
      .filter((s) => s.matchId === match.id && s.cycle === match.matchCycle)
      .sort((a, b) => a.innings - b.innings);
    res.json({
      match: {
        id: match.id,
        title: match.title,
        series: match.series,
        venue: match.venue,
        format: match.format,
        status: match.status,
      },
      scorecard,
      summaries,
      viewers: getFanCount(match.id),
    });
  });

  // Ball feed with replay cursor ?since=<seq>
  app.get('/api/matches/:id/balls', (req: Request, res: Response) => {
    const store = loadStore();
    const match = store.matches.find((m) => m.id === req.params.id);
    if (!match) {
      res.status(404).json({ detail: 'Match not found.' });
      return;
    }
    const sinceRaw = typeof req.query.since === 'string' ? Number(req.query.since) : 0;
    const since = Number.isFinite(sinceRaw) ? Math.max(0, Math.floor(sinceRaw)) : 0;

    const balls = store.balls
      .filter((b) => b.matchId === match.id && b.seq > since)
      .sort((a, b) => a.seq - b.seq);

    res.json({ balls });
  });

  // Predictions: authenticated fan picks 0-5 | 6-10 | 11+ before the over starts
  app.post('/api/matches/:id/predictions', requireAuth, (req: AuthedRequest, res: Response) => {
    const store = loadStore();
    const match = store.matches.find((m) => m.id === req.params.id);
    if (!match) {
      res.status(404).json({ detail: 'Match not found.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const innings = Number(body?.innings);
    const over = Number(body?.over);
    const bucket = typeof body?.bucket === 'string' ? body.bucket.trim() : '';

    if (innings !== 1 && innings !== 2) {
      res.status(400).json({ detail: 'innings must be 1 or 2.' });
      return;
    }
    if (!Number.isInteger(over) || over < 0 || over >= match.totalOvers) {
      res.status(400).json({ detail: `over must be an integer between 0 and ${match.totalOvers - 1}.` });
      return;
    }
    if (!VALID_BUCKETS.has(bucket)) {
      res.status(400).json({ detail: 'bucket must be one of "0-5", "6-10", or "11+".' });
      return;
    }

    // Lock check: once any ball of that innings/over has been bowled (or innings already passed), reject.
    const overStarted =
      innings < match.currentInnings ||
      store.balls.some(
        (b) =>
          b.matchId === match.id &&
          b.cycle === match.matchCycle &&
          b.innings === innings &&
          b.over === over,
      );
    if (overStarted) {
      res.status(409).json({ detail: `Predictions for innings ${innings}, over ${over + 1} are locked.` });
      return;
    }

    const userId = req.authUser!.sub;
    const duplicate = store.predictions.some(
      (p) =>
        p.matchId === match.id &&
        p.cycle === match.matchCycle &&
        p.userId === userId &&
        p.innings === innings &&
        p.over === over,
    );
    if (duplicate) {
      res.status(409).json({ detail: 'You already submitted a prediction for this over.' });
      return;
    }

    const record: PredictionRecord = {
      id: `prd-${crypto.randomUUID().slice(0, 10)}`,
      matchId: match.id,
      cycle: match.matchCycle,
      userId,
      userName: req.authUser!.name,
      innings: innings as 1 | 2,
      over,
      bucket: bucket as PredictionBucket,
      scored: false,
      actualRuns: null,
      actualBucket: null,
      pointsAwarded: 0,
      createdAt: new Date().toISOString(),
    };

    store.predictions.push(record);
    saveStoreImmediate(store);

    broadcastToMatch(match.id, {
      type: 'leaderboard_update',
      matchId: match.id,
      leaderboard: computeLeaderboard(match.id, store.predictions),
    });

    res.status(201).json({ prediction: record });
  });

  app.get('/api/matches/:id/predictions/me', requireAuth, (req: AuthedRequest, res: Response) => {
    const store = loadStore();
    const match = store.matches.find((m) => m.id === req.params.id);
    if (!match) {
      res.status(404).json({ detail: 'Match not found.' });
      return;
    }
    const mine = store.predictions
      .filter(
        (p) => p.matchId === match.id && p.cycle === match.matchCycle && p.userId === req.authUser!.sub,
      )
      .sort((a, b) => (b.innings - a.innings) || (b.over - a.over));
    res.json({ predictions: mine });
  });

  app.get('/api/matches/:id/leaderboard', (req: Request, res: Response) => {
    const store = loadStore();
    const match = store.matches.find((m) => m.id === req.params.id);
    if (!match) {
      res.status(404).json({ detail: 'Match not found.' });
      return;
    }
    res.json({ leaderboard: computeLeaderboard(match.id, store.predictions) });
  });

  // Fan chat: auth required, rate limit 5 msgs / 10s (429), AI moderation blocks abuse (422)
  app.get('/api/matches/:id/chat', (req: Request, res: Response) => {
    const store = loadStore();
    const match = store.matches.find((m) => m.id === req.params.id);
    if (!match) {
      res.status(404).json({ detail: 'Match not found.' });
      return;
    }
    const messages = store.chat.filter((m) => m.matchId === match.id).slice(-80);
    res.json({ messages });
  });

  app.post('/api/matches/:id/chat', requireAuth, async (req: AuthedRequest, res: Response) => {
    const store = loadStore();
    const match = store.matches.find((m) => m.id === req.params.id);
    if (!match) {
      res.status(404).json({ detail: 'Match not found.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!text || text.length > 320) {
      res.status(400).json({ detail: 'Chat message must be between 1 and 320 characters.' });
      return;
    }

    const rate = checkChatRateLimit(req.authUser!.sub);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({
        detail: `Rate limit reached (5 messages per 10 seconds). Try again in ${rate.retryAfterSec}s.`,
        retryAfterSec: rate.retryAfterSec,
      });
      return;
    }

    const moderation = await moderateChatMessage(text);
    if (!moderation.allowed) {
      res.status(422).json({
        detail: moderation.reason || 'Message blocked by moderation.',
        blocked: true,
      });
      return;
    }

    const message: ChatMessage = {
      id: `chat-${crypto.randomUUID().slice(0, 10)}`,
      matchId: match.id,
      userId: req.authUser!.sub,
      userName: req.authUser!.name,
      role: req.authUser!.role,
      text,
      createdAt: new Date().toISOString(),
    };

    store.chat.push(message);
    if (store.chat.length > 400) {
      store.chat = store.chat.slice(-300);
    }
    scheduleStoreFlush();

    broadcastToMatch(match.id, {
      type: 'chat',
      message,
    });

    res.status(201).json({ message });
  });

  // Grounded Ask the Match Q&A
  app.post('/api/matches/:id/ask', async (req: Request, res: Response) => {
    const store = loadStore();
    const match = store.matches.find((m) => m.id === req.params.id);
    if (!match) {
      res.status(404).json({ detail: 'Match not found.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const question = typeof body?.question === 'string' ? body.question.trim() : '';
    if (question.length < 2 || question.length > 300) {
      res.status(400).json({ detail: 'Question must be between 2 and 300 characters.' });
      return;
    }

    const scorecard = computeScorecard(match, store.balls);
    try {
      const result = await answerMatchQuestion(question, scorecard);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to answer right now.';
      res.status(502).json({ detail: message });
    }
  });

  // Admin-only ball simulation endpoint
  app.post('/api/matches/:id/simulate', requireAdmin, (req: AuthedRequest, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const presetRaw = typeof body.outcome === 'string' ? body.outcome.trim() : '';
    const preset = presetRaw && VALID_PRESETS.has(presetRaw) ? (presetRaw as BallOutcomePreset) : undefined;

    const result = simulateDelivery(req.params.id, preset);
    if (!result) {
      res.status(404).json({ detail: 'Match not found.' });
      return;
    }
    res.status(201).json(result);
  });

  // Python FastAPI mirror source viewer route (read-only allowlist)
  app.get('/api/backend-files', (_req: Request, res: Response) => {
    const allowlist: Record<string, string> = {
      'backend/main.py': path.resolve(__dirname, 'backend', 'main.py'),
      'backend/schemas.py': path.resolve(__dirname, 'backend', 'schemas.py'),
      'backend/requirements.txt': path.resolve(__dirname, 'backend', 'requirements.txt'),
    };
    const files = Object.entries(allowlist)
      .filter(([, p]) => fs.existsSync(p))
      .map(([name, p]) => ({ name, content: fs.readFileSync(p, 'utf8') }));
    res.json({ files });
  });

  return app;
}

async function startServer() {
  loadStore();
  const app = createApp();
  const server = http.createServer(app);
  attachWsHub(server);

  const isProd =
    process.env.NODE_ENV === 'production' ||
    (fs.existsSync(path.join(DIST_DIR, 'index.html')) && process.env.npm_lifecycle_event === 'start');
  const port = Number(process.env.PORT ?? 3000);

  if (isProd) {
    app.use(express.static(DIST_DIR));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: {
          server,
          path: '/__vite_hmr',
        },
        hmr: process.env.DISABLE_HMR === 'true' ? false : true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(port, '0.0.0.0', () => {
    console.log(`Krikbuzz Live server listening on http://0.0.0.0:${port}`);
    startDemoSimulatorLoop();
  });
}

startServer().catch((err) => {
  console.error('Failed to start Krikbuzz Live server:', err);
  process.exit(1);
});
