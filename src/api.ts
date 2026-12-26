import type {
  AdminStatus,
  BackendFile,
  BallEvent,
  BallOutcomePreset,
  ChatMessage,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchScorecard,
  PredictionBucket,
  PredictionRecord,
  PublicUser,
} from './types.ts';

export class ApiError extends Error {
  status: number;
  retryAfterSec?: number;

  constructor(message: string, status: number, retryAfterSec?: number) {
    super(message);
    this.status = status;
    this.retryAfterSec = retryAfterSec;
  }
}

const API_ORIGIN = (import.meta.env.VITE_API_ORIGIN as string | undefined)?.trim().replace(/\/+$/, '') ?? '';

async function requestJson<T>(
  path: string,
  options?: {
    method?: string;
    body?: unknown;
    token?: string | null;
  },
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options?.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const res = await fetch(`${API_ORIGIN}${path}`, {
    method: options?.method ?? 'GET',
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = {};
  }

  if (!res.ok) {
    const detail =
      typeof parsed.detail === 'string'
        ? parsed.detail
        : `Request failed (${res.status} ${res.statusText})`;
    const retryAfterSec =
      typeof parsed.retryAfterSec === 'number'
        ? parsed.retryAfterSec
        : Number(res.headers.get('Retry-After')) || undefined;
    throw new ApiError(detail, res.status, retryAfterSec);
  }

  return parsed as T;
}

export async function fetchMatchDetail(matchId: string) {
  return requestJson<{
    match: { id: string; title: string; series: string; venue: string; format: string; status: string };
    scorecard: MatchScorecard;
    summaries: InningsSummaryRecord[];
    viewers: number;
  }>(`/api/matches/${encodeURIComponent(matchId)}`);
}

export async function fetchBallsSince(matchId: string, since: number) {
  return requestJson<{ balls: BallEvent[] }>(
    `/api/matches/${encodeURIComponent(matchId)}/balls?since=${encodeURIComponent(String(since))}`,
  );
}

export async function signup(email: string, password: string, name: string) {
  return requestJson<{ token: string; user: PublicUser }>('/api/auth/signup', {
    method: 'POST',
    body: { email, password, name },
  });
}

export async function login(email: string, password: string) {
  return requestJson<{ token: string; user: PublicUser }>('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
}

export async function fetchAdminStatus() {
  return requestJson<AdminStatus>('/api/auth/admin-status');
}

export async function claimAdmin(email: string, name: string, passcode: string) {
  return requestJson<{ token: string; user: PublicUser }>('/api/auth/admin/claim', {
    method: 'POST',
    body: { email, name, passcode },
  });
}

export async function fetchLeaderboard(matchId: string) {
  return requestJson<{ leaderboard: LeaderboardEntry[] }>(
    `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
  );
}

export async function fetchMyPredictions(matchId: string, token: string) {
  return requestJson<{ predictions: PredictionRecord[] }>(
    `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
    { token },
  );
}

export async function submitPrediction(
  matchId: string,
  innings: 1 | 2,
  over: number,
  bucket: PredictionBucket,
  token: string,
) {
  return requestJson<{ prediction: PredictionRecord }>(
    `/api/matches/${encodeURIComponent(matchId)}/predictions`,
    {
      method: 'POST',
      body: { innings, over, bucket },
      token,
    },
  );
}

export async function sendChatMessage(matchId: string, text: string, token: string) {
  return requestJson<{ message: ChatMessage }>(
    `/api/matches/${encodeURIComponent(matchId)}/chat`,
    {
      method: 'POST',
      body: { text },
      token,
    },
  );
}

export async function askMatch(matchId: string, question: string) {
  return requestJson<{ answer: string; grounded: boolean; asOfSeq: number }>(
    `/api/matches/${encodeURIComponent(matchId)}/ask`,
    {
      method: 'POST',
      body: { question },
    },
  );
}

export async function simulateNextBall(
  matchId: string,
  token: string,
  outcome?: BallOutcomePreset,
) {
  return requestJson<{ ball: BallEvent; scorecard: MatchScorecard }>(
    `/api/matches/${encodeURIComponent(matchId)}/simulate`,
    {
      method: 'POST',
      body: outcome ? { outcome } : {},
      token,
    },
  );
}

export async function fetchBackendFiles() {
  return requestJson<{ files: BackendFile[] }>('/api/backend-files');
}
