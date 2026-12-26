/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { HelpCircle, MessageSquare, Radio, Trophy, X } from 'lucide-react';
import { fetchBallsSince, fetchMatchDetail, fetchMyPredictions } from './api.ts';
import { AdminSimulateBar } from './components/AdminSimulateBar.tsx';
import { AskMatchPanel } from './components/AskMatchPanel.tsx';
import { AuthModal } from './components/AuthModal.tsx';
import { BackendDrawer } from './components/BackendDrawer.tsx';
import { BallFeedPanel } from './components/BallFeedPanel.tsx';
import { ChatPanel } from './components/ChatPanel.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { PredictionsPanel } from './components/PredictionsPanel.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { ScoreboardHero } from './components/ScoreboardHero.tsx';
import type {
  BallEvent,
  ChatMessage,
  ConnectionState,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchScorecard,
  MobileTab,
  PredictionRecord,
  PublicUser,
  RailTab,
} from './types.ts';

const MATCH_ID = 'demo';
const OFFLINE_CACHE_KEY = 'krikbuzz_offline_scorecard_v1';

interface CachedScorecardState {
  scorecard: MatchScorecard;
  balls: BallEvent[];
  summaries: InningsSummaryRecord[];
  lastSeq: number;
}

function readOfflineCache(): CachedScorecardState | null {
  try {
    const raw = window.localStorage.getItem(OFFLINE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedScorecardState>;
    if (!parsed.scorecard || !Array.isArray(parsed.balls)) return null;
    return {
      scorecard: parsed.scorecard,
      balls: parsed.balls,
      summaries: Array.isArray(parsed.summaries) ? parsed.summaries : [],
      lastSeq: typeof parsed.lastSeq === 'number' ? parsed.lastSeq : parsed.scorecard.lastSeq ?? 0,
    };
  } catch {
    return null;
  }
}

export default function App() {
  const [scorecard, setScorecard] = useState<MatchScorecard | null>(null);
  const [balls, setBalls] = useState<BallEvent[]>([]);
  const [summaries, setSummaries] = useState<InningsSummaryRecord[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [viewers, setViewers] = useState<number>(1);
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting');
  const [loading, setLoading] = useState<boolean>(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Auth held strictly in React state memory (never localStorage/sessionStorage).
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);
  const [backendDrawerOpen, setBackendDrawerOpen] = useState<boolean>(false);

  // Layout tabs
  const [mobileTab, setMobileTab] = useState<MobileTab>('feed');
  const [railTab, setRailTab] = useState<RailTab>('predict');

  // Wicket alert opt-in & live toast
  const [alertsEnabled, setAlertsEnabled] = useState<boolean>(false);
  const [wicketToast, setWicketToast] = useState<{ seq: number; text: string } | null>(null);

  const lastSeqRef = useRef<number>(0);
  const alertsEnabledRef = useRef<boolean>(false);
  alertsEnabledRef.current = alertsEnabled;

  const mergeBall = useCallback((incoming: BallEvent, isLive: boolean) => {
    setBalls((prev) => {
      if (prev.some((b) => b.seq === incoming.seq)) {
        return prev;
      }
      const next = [...prev, incoming];
      return next.length > 260 ? next.slice(-220) : next;
    });
    if (incoming.seq > lastSeqRef.current) {
      lastSeqRef.current = incoming.seq;
    }

    if (isLive && incoming.isWicket) {
      const msg = `WICKET! ${incoming.striker} out (${incoming.dismissalText ?? `b ${incoming.bowler}`}) on ${incoming.displayOver}.`;
      setWicketToast({ seq: incoming.seq, text: msg });
      if (
        alertsEnabledRef.current &&
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted'
      ) {
        try {
          new Notification('Krikbuzz Live · Wicket!', { body: msg });
        } catch {
          // Notification API may be restricted in sandboxed frames.
        }
      }
    }
  }, []);

  // Auto-dismiss wicket toast after 5 seconds
  useEffect(() => {
    if (!wicketToast) return;
    const timer = window.setTimeout(() => setWicketToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [wicketToast]);

  // Hydrate cached public scorecard immediately for instant offline rendering
  useEffect(() => {
    const cached = readOfflineCache();
    if (cached) {
      setScorecard((prev) => prev ?? cached.scorecard);
      setBalls((prev) => (prev.length > 0 ? prev : cached.balls));
      setSummaries((prev) => (prev.length > 0 ? prev : cached.summaries));
      if (cached.lastSeq > lastSeqRef.current) {
        lastSeqRef.current = cached.lastSeq;
      }
      setLoading(false);
    }
  }, []);

  // Persist latest public scorecard snapshot for offline PWA use (never auth tokens)
  useEffect(() => {
    if (!scorecard) return;
    try {
      const payload: CachedScorecardState = {
        scorecard,
        balls: balls.slice(-60),
        summaries,
        lastSeq: lastSeqRef.current,
      };
      window.localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota or private browsing errors.
    }
  }, [scorecard, balls, summaries]);

  // Initial HTTP fetch for fast zero-latency content
  useEffect(() => {
    let active = true;
    Promise.all([fetchMatchDetail(MATCH_ID), fetchBallsSince(MATCH_ID, 0)])
      .then(([detail, ballRes]) => {
        if (!active) return;
        setScorecard(detail.scorecard);
        setSummaries(detail.summaries);
        setViewers(detail.viewers);
        setBalls(ballRes.balls);
        const maxSeq = ballRes.balls.reduce((m, b) => Math.max(m, b.seq), lastSeqRef.current);
        lastSeqRef.current = Math.max(lastSeqRef.current, maxSeq, detail.scorecard.lastSeq);
        setErrorBanner(null);
      })
      .catch((err) => {
        if (!active) return;
        const cached = readOfflineCache();
        if (cached) {
          setScorecard(cached.scorecard);
          setBalls(cached.balls);
          setSummaries(cached.summaries);
          setErrorBanner('Offline mode — showing your last cached scorecard until connection returns.');
        } else {
          setErrorBanner(err instanceof Error ? err.message : 'Unable to load match data.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Refresh personal predictions whenever user signs in or scorecard cycle advances
  const refreshMyPredictions = useCallback(async (authToken: string) => {
    try {
      const res = await fetchMyPredictions(MATCH_ID, authToken);
      setMyPredictions(res.predictions);
    } catch {
      // Ignore transient errors
    }
  }, []);

  useEffect(() => {
    if (token) {
      void refreshMyPredictions(token);
    } else {
      setMyPredictions([]);
    }
  }, [token, scorecard?.cycle, scorecard?.currentOver, refreshMyPredictions]);

  // Live WebSocket connection with automatic reconnect replay via ?since=<lastSeq>
  useEffect(() => {
    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      if (disposed) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const configuredWs = (import.meta.env.VITE_WS_ORIGIN as string | undefined)?.trim().replace(/\/+$/, '');
      const configuredApi = (import.meta.env.VITE_API_ORIGIN as string | undefined)?.trim().replace(/\/+$/, '');
      const wsBase =
        configuredWs ||
        (configuredApi ? configuredApi.replace(/^http/, 'ws') : `${protocol}//${window.location.host}`);
      const since = lastSeqRef.current;
      const url = `${wsBase}/ws?matchId=${encodeURIComponent(MATCH_ID)}&since=${since}`;
      setConnectionState(attempt === 0 ? 'connecting' : 'reconnecting');

      ws = new WebSocket(url);

      ws.onopen = () => {
        attempt = 0;
        setConnectionState('live');
        setErrorBanner(null);
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(String(event.data)) as Record<string, unknown>;
          const type = data.type;

          if (type === 'snapshot') {
            setScorecard(data.scorecard as MatchScorecard);
            if (Array.isArray(data.leaderboard)) setLeaderboard(data.leaderboard as LeaderboardEntry[]);
            if (Array.isArray(data.summaries)) setSummaries(data.summaries as InningsSummaryRecord[]);
            if (Array.isArray(data.chat)) setChatMessages(data.chat as ChatMessage[]);
            if (typeof data.viewers === 'number') setViewers(data.viewers);
            if (typeof data.lastSeq === 'number' && data.lastSeq > lastSeqRef.current) {
              lastSeqRef.current = data.lastSeq;
            }
            setLoading(false);
          } else if (type === 'ball') {
            const ballEvent = data as unknown as BallEvent;
            const isLive = !ballEvent.replayed;
            mergeBall(ballEvent, isLive);
            if (data.scorecard) {
              setScorecard(data.scorecard as MatchScorecard);
            }
          } else if (type === 'commentary_update') {
            const seq = data.seq as number;
            const commentary = data.commentary as string;
            setBalls((prev) =>
              prev.map((b) => (b.seq === seq ? { ...b, commentary, commentaryPending: false } : b)),
            );
          } else if (type === 'leaderboard_update') {
            if (Array.isArray(data.leaderboard)) {
              setLeaderboard(data.leaderboard as LeaderboardEntry[]);
            }
          } else if (type === 'chat' && data.message) {
            const msg = data.message as ChatMessage;
            setChatMessages((prev) => {
              if (prev.some((m) => m.id === msg.id)) return prev;
              const next = [...prev, msg];
              return next.length > 100 ? next.slice(-80) : next;
            });
          } else if (type === 'innings_summary' && data.summary) {
            const summary = data.summary as InningsSummaryRecord;
            setSummaries((prev) => {
              if (prev.some((s) => s.id === summary.id)) return prev;
              return [...prev, summary].sort((a, b) => a.innings - b.innings);
            });
          } else if (type === 'match_reset') {
            setScorecard(data.scorecard as MatchScorecard);
            setSummaries([]);
            if (Array.isArray(data.leaderboard)) {
              setLeaderboard(data.leaderboard as LeaderboardEntry[]);
            }
          } else if (type === 'presence' && typeof data.viewers === 'number') {
            setViewers(data.viewers);
          }
        } catch {
          // Ignore malformed frames
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        setConnectionState('reconnecting');
        attempt += 1;
        const delay = Math.min(8000, 600 * Math.pow(1.6, attempt - 1));
        reconnectTimer = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [mergeBall]);

  const handleToggleAlerts = async () => {
    if (alertsEnabled) {
      setAlertsEnabled(false);
      return;
    }
    if (typeof window !== 'undefined' && 'Notification' in window) {
      try {
        if (Notification.permission === 'default') {
          await Notification.requestPermission();
        }
      } catch {
        // Fall back to in-app wicket toast banner if browser blocks permission prompt.
      }
    }
    setAlertsEnabled(true);
  };

  const handleAuthenticated = (newToken: string, newUser: PublicUser) => {
    setToken(newToken);
    setUser(newUser);
  };

  const handleLogout = () => {
    setToken(null);
    setUser(null);
    setMyPredictions([]);
  };

  const handleNavJump = (target: 'feed' | RailTab) => {
    if (target === 'feed') {
      setMobileTab('feed');
    } else {
      setRailTab(target);
      setMobileTab(target);
    }
  };

  return (
    <div className="blue-canvas-bg flex min-h-screen flex-col pb-20 text-slate-900 lg:pb-0">
      {/* Compact single-row Top Bar floating seamlessly on the #2177FE blue canvas */}
      <header className="sticky top-0 z-30 h-14 border-b border-white/15 bg-brand/95 backdrop-blur-sm">
        <div className="mx-auto flex h-full max-w-[1280px] items-center justify-between gap-8 px-4 sm:px-6">
          <button
            type="button"
            onClick={() => handleNavJump('feed')}
            className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            Krikbuzz Live
          </button>

          <nav className="hidden lg:flex items-center gap-7" aria-label="Primary navigation">
            {(
              [
                { key: 'feed', label: 'Match Centre' },
                { key: 'predict', label: 'Predictions' },
                { key: 'chat', label: 'Fan Chat' },
                { key: 'ask', label: 'Ask Match' },
              ] as const
            ).map((item) => {
              const active = item.key !== 'feed' && railTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    if (item.key === 'feed') {
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }
                    handleNavJump(item.key);
                  }}
                  className={`border-b-2 py-4 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-white text-white font-semibold'
                      : 'border-transparent text-white/80 hover:border-white/50 hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            {user ? (
              <button
                type="button"
                onClick={handleLogout}
                className="min-h-[36px] rounded-lg border border-white/35 bg-white/15 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/25 whitespace-nowrap shrink-0"
                title={`Signed in as ${user.email} (${user.role}). Click to sign out.`}
              >
                {user.name} · Sign Out
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="min-h-[36px] rounded-lg bg-white px-4 py-1.5 text-xs font-semibold text-brand shadow-xs transition-colors hover:bg-brand-soft whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Non-blocking live wicket toast */}
      {wicketToast && (
        <div
          role="status"
          aria-live="assertive"
          className="fixed top-16 right-4 z-40 flex max-w-sm items-start gap-3 rounded-lg border border-red-300 bg-red-700 px-4 py-3 text-sm font-medium text-white shadow-lg"
        >
          <span className="flex-1 leading-snug">{wicketToast.text}</span>
          <button
            type="button"
            onClick={() => setWicketToast(null)}
            className="rounded p-0.5 text-white/80 hover:bg-white/15 hover:text-white"
            aria-label="Dismiss wicket notification"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <main className="mx-auto w-full max-w-[1280px] flex-1 space-y-6 px-4 py-5 sm:px-6 lg:py-7">
        {errorBanner && (
          <div
            role="alert"
            className="surface-card border-l-4 border-amber-500 px-4 py-3 text-sm font-medium text-amber-900"
          >
            {errorBanner}
          </div>
        )}

        <ScoreboardHero
          scorecard={scorecard}
          connectionState={connectionState}
          viewers={viewers}
          alertsEnabled={alertsEnabled}
          onToggleAlerts={() => void handleToggleAlerts()}
        />

        {user?.role === 'admin' && token && (
          <AdminSimulateBar matchId={MATCH_ID} token={token} />
        )}

        {/* Desktop 2-column broadcast layout */}
        <div className="hidden lg:grid lg:grid-cols-12 lg:items-start lg:gap-6">
          <div className="lg:col-span-7 xl:col-span-8">
            <BallFeedPanel
              balls={balls}
              scorecard={scorecard}
              summaries={summaries}
              loading={loading}
            />
          </div>

          <aside className="space-y-5 lg:col-span-5 xl:col-span-4 lg:sticky lg:top-20">
            <div
              className="grid grid-cols-3 gap-1 rounded-xl bg-white/15 p-1 backdrop-blur-sm"
              role="tablist"
              aria-label="Interactive match tools"
            >
              {(
                [
                  { key: 'predict', label: 'Predict' },
                  { key: 'chat', label: 'Chat' },
                  { key: 'ask', label: 'Ask Match' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={railTab === tab.key}
                  onClick={() => setRailTab(tab.key)}
                  className={`min-h-[38px] rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    railTab === tab.key
                      ? 'bg-white text-brand shadow-xs'
                      : 'text-white/90 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {railTab === 'predict' && (
              <PredictionsPanel
                matchId={MATCH_ID}
                scorecard={scorecard}
                user={user}
                token={token}
                myPredictions={myPredictions}
                leaderboard={leaderboard}
                onPredictionSaved={(pred) => setMyPredictions((prev) => [pred, ...prev])}
                onRequireAuth={() => setAuthModalOpen(true)}
              />
            )}
            {railTab === 'chat' && (
              <ChatPanel
                matchId={MATCH_ID}
                messages={chatMessages}
                user={user}
                token={token}
                onRequireAuth={() => setAuthModalOpen(true)}
              />
            )}
            {railTab === 'ask' && <AskMatchPanel matchId={MATCH_ID} />}
          </aside>
        </div>

        {/* Mobile single-column tabbed content */}
        <div className="lg:hidden">
          {mobileTab === 'feed' && (
            <BallFeedPanel
              balls={balls}
              scorecard={scorecard}
              summaries={summaries}
              loading={loading}
            />
          )}
          {mobileTab === 'predict' && (
            <PredictionsPanel
              matchId={MATCH_ID}
              scorecard={scorecard}
              user={user}
              token={token}
              myPredictions={myPredictions}
              leaderboard={leaderboard}
              onPredictionSaved={(pred) => setMyPredictions((prev) => [pred, ...prev])}
              onRequireAuth={() => setAuthModalOpen(true)}
            />
          )}
          {mobileTab === 'chat' && (
            <ChatPanel
              matchId={MATCH_ID}
              messages={chatMessages}
              user={user}
              token={token}
              onRequireAuth={() => setAuthModalOpen(true)}
            />
          )}
          {mobileTab === 'ask' && <AskMatchPanel matchId={MATCH_ID} />}
        </div>
      </main>

      <footer className="border-t border-white/15 bg-transparent">
        <div className="mx-auto flex max-w-[1280px] flex-col items-start justify-between gap-2 px-4 py-5 text-xs text-white/85 sm:flex-row sm:items-center sm:px-6">
          <span>Krikbuzz Live · IND vs AUS</span>
          <button
            type="button"
            onClick={() => setBackendDrawerOpen(true)}
            className="font-semibold text-white underline underline-offset-2 hover:text-white/80"
          >
            View Python FastAPI Mirror
          </button>
        </div>
      </footer>

      {/* Fixed bottom thumb-zone tab bar on mobile (clean white floating surface) */}
      <nav
        aria-label="Mobile match navigation"
        className="fixed right-0 bottom-0 left-0 z-30 grid h-14 grid-cols-4 bg-white shadow-[0_-4px_20px_rgba(9,45,112,0.14)] lg:hidden"
      >
        {(
          [
            { key: 'feed', label: 'Live', Icon: Radio },
            { key: 'predict', label: 'Predict', Icon: Trophy },
            { key: 'chat', label: 'Chat', Icon: MessageSquare },
            { key: 'ask', label: 'Ask', Icon: HelpCircle },
          ] as const
        ).map(({ key, label, Icon }) => {
          const active = mobileTab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setMobileTab(key)}
              aria-current={active ? 'page' : undefined}
              className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                active ? 'text-brand' : 'text-slate-500'
              }`}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={handleAuthenticated}
      />

      <BackendDrawer
        open={backendDrawerOpen}
        onClose={() => setBackendDrawerOpen(false)}
      />

      <OfflineIndicator />
    </div>
  );
}
