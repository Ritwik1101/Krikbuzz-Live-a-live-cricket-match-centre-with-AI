import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInitialDemoMatch, seedInitialDemoBalls } from './cricket.ts';
import type { DatabaseState } from './types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const DB_FILE = path.resolve(DATA_DIR, 'krikbuzz.json');

function createSeedState(): DatabaseState {
  const now = new Date().toISOString();
  const demoMatch = createInitialDemoMatch(now);
  const seededBalls = seedInitialDemoBalls(demoMatch);
  demoMatch.updatedAt = now;

  return {
    adminClaimHash: null,
    adminClaimSalt: null,
    users: [],
    matches: [demoMatch],
    balls: seededBalls,
    predictions: [],
    chat: [
      {
        id: 'chat-welcome-1',
        matchId: 'demo',
        userId: 'system',
        userName: 'Krikbuzz Desk',
        role: 'admin',
        text: 'Welcome to IND vs AUS live at Bengaluru. Over predictions lock on the first ball of each over.',
        createdAt: now,
      },
    ],
    summaries: [],
  };
}

let cachedState: DatabaseState | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

export function loadStore(): DatabaseState {
  if (cachedState) {
    return cachedState;
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) {
    const initial = createSeedState();
    saveStoreImmediate(initial);
    cachedState = initial;
    return initial;
  }

  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<DatabaseState>;
    if (!Array.isArray(parsed.matches) || !parsed.matches.some((m) => m.id === 'demo')) {
      const initial = createSeedState();
      saveStoreImmediate(initial);
      cachedState = initial;
      return initial;
    }
    cachedState = {
      adminClaimHash: parsed.adminClaimHash ?? null,
      adminClaimSalt: parsed.adminClaimSalt ?? null,
      users: Array.isArray(parsed.users) ? parsed.users : [],
      matches: parsed.matches,
      balls: Array.isArray(parsed.balls) ? parsed.balls : [],
      predictions: Array.isArray(parsed.predictions) ? parsed.predictions : [],
      chat: Array.isArray(parsed.chat) ? parsed.chat : [],
      summaries: Array.isArray(parsed.summaries) ? parsed.summaries : [],
    };
    return cachedState;
  } catch {
    const initial = createSeedState();
    saveStoreImmediate(initial);
    cachedState = initial;
    return initial;
  }
}

export function saveStoreImmediate(state: DatabaseState): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}

export function scheduleStoreFlush(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    if (cachedState) {
      saveStoreImmediate(cachedState);
    }
  }, 400);
}
