import { useState } from 'react';
import { Check, Target, Trophy } from 'lucide-react';
import { submitPrediction } from '../api.ts';
import type {
  LeaderboardEntry,
  MatchScorecard,
  PredictionBucket,
  PredictionRecord,
  PublicUser,
} from '../types.ts';

interface PredictionsPanelProps {
  matchId: string;
  scorecard: MatchScorecard | null;
  user: PublicUser | null;
  token: string | null;
  myPredictions: PredictionRecord[];
  leaderboard: LeaderboardEntry[];
  onPredictionSaved: (pred: PredictionRecord) => void;
  onRequireAuth: () => void;
}

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: '0-5', label: '0–5 runs', hint: 'Quiet over' },
  { value: '6-10', label: '6–10 runs', hint: 'Steady scoring' },
  { value: '11+', label: '11+ runs', hint: 'Big over' },
];

export function PredictionsPanel({
  matchId,
  scorecard,
  user,
  token,
  myPredictions,
  leaderboard,
  onPredictionSaved,
  onRequireAuth,
}: PredictionsPanelProps) {
  const [submittingBucket, setSubmittingBucket] = useState<PredictionBucket | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Target the next unstarted over in the current innings (or innings 2 over 1 if final over running).
  const target = (() => {
    if (!scorecard) return null;
    const nextOver = scorecard.currentOver + 1;
    if (nextOver < scorecard.totalOvers) {
      return { innings: scorecard.currentInnings, over: nextOver };
    }
    if (scorecard.currentInnings === 1) {
      return { innings: 2 as const, over: 0 };
    }
    return null;
  })();

  const existingForTarget = target
    ? myPredictions.find((p) => p.innings === target.innings && p.over === target.over)
    : undefined;

  const handlePick = async (bucket: PredictionBucket) => {
    if (!user || !token) {
      onRequireAuth();
      return;
    }
    if (!target) return;
    setError(null);
    setNotice(null);
    setSubmittingBucket(bucket);
    try {
      const res = await submitPrediction(matchId, target.innings, target.over, bucket, token);
      onPredictionSaved(res.prediction);
      setNotice(`Locked in ${bucket} runs for Innings ${target.innings}, Over ${target.over + 1}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit prediction.');
    } finally {
      setSubmittingBucket(null);
    }
  };

  return (
    <div className="space-y-6">
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 px-1">
          <h2 className="inline-flex items-center gap-2 text-base font-semibold text-white">
            <Target className="h-4 w-4 text-white" aria-hidden="true" />
            Next Over Prediction
          </h2>
          <span className="text-xs font-medium text-white/85">10 pts exact · 3 adj</span>
        </div>

        <div className="surface-card p-5">
          {target ? (
            <div className="space-y-4">
              <p className="text-sm text-slate-600">
                Predict runs in{' '}
                <strong className="font-semibold text-slate-900">
                  Innings {target.innings}, Over {target.over + 1}
                </strong>
                . Locks on the first delivery.
              </p>

              {existingForTarget ? (
                <div className="flex items-center justify-between gap-3 rounded-xl bg-brand-soft px-4 py-3 text-sm text-slate-900">
                  <span>
                    Your pick: <strong className="font-semibold text-brand">{existingForTarget.bucket}</strong> runs
                  </span>
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-brand text-white shrink-0">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-100">
                  {BUCKETS.map((b) => (
                    <button
                      key={b.value}
                      type="button"
                      disabled={submittingBucket !== null}
                      onClick={() => void handlePick(b.value)}
                      className="flex min-h-[52px] w-full items-center justify-between px-4 py-2.5 text-left transition-colors hover:bg-brand-soft/80 disabled:opacity-50"
                    >
                      <div>
                        <span className="text-sm font-semibold text-slate-900 tabular-nums">
                          {b.label}
                        </span>
                        <span className="ml-2 text-xs text-slate-500">{b.hint}</span>
                      </div>
                      <span
                        className="h-5 w-5 rounded-full border-2 border-brand-border shrink-0"
                        aria-hidden="true"
                      />
                    </button>
                  ))}
                </div>
              )}

            {!user && (
              <p className="text-xs text-slate-500">
                <button
                  type="button"
                  onClick={onRequireAuth}
                  className="font-medium text-brand underline underline-offset-2 hover:text-brand-hover"
                >
                  Sign in
                </button>{' '}
                to lock in your prediction and climb the leaderboard.
              </p>
            )}
          </div>
        ) : (
          <p className="mt-3 text-sm text-slate-500">
            Final over in progress. Next predictions open when the next match loop starts.
          </p>
        )}

        {notice && (
          <p className="mt-3 text-xs font-medium text-brand">{notice}</p>
        )}
        {error && (
          <p role="alert" className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </p>
        )}

        {myPredictions.length > 0 && (
          <div className="mt-5 border-t border-slate-100 pt-4">
            <h3 className="mb-2 text-xs font-semibold text-slate-600">Your Predictions</h3>
            <ul className="divide-y divide-slate-100 text-xs">
              {myPredictions.slice(0, 5).map((p) => (
                <li key={p.id} className="flex items-center justify-between py-2">
                  <span className="text-slate-700">
                    Inn {p.innings} · Ov {p.over + 1}{' '}
                    <span className="font-mono font-medium text-slate-900">({p.bucket})</span>
                  </span>
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      !p.scored
                        ? 'text-slate-500'
                        : p.pointsAwarded === 10
                          ? 'text-brand'
                          : p.pointsAwarded === 3
                            ? 'text-amber-700'
                            : 'text-slate-400'
                    }`}
                  >
                    {p.scored ? `+${p.pointsAwarded} (${p.actualRuns}r)` : 'Pending'}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        </div>
      </section>

      <section className="space-y-2.5">
        <div className="flex items-center justify-between px-1">
          <h2 className="inline-flex items-center gap-2 text-base font-semibold text-white">
            <Trophy className="h-4 w-4 text-white" aria-hidden="true" />
            Leaderboard
          </h2>
          <span className="text-xs font-medium text-white/85">{leaderboard.length} fans</span>
        </div>

        <div className="surface-card overflow-hidden">

        {leaderboard.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-slate-500">
            No predictions scored yet. Make the first pick above.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2.5 pl-5 pr-2 w-10 font-medium">#</th>
                  <th className="px-2 py-2.5 font-medium">Fan</th>
                  <th className="px-2 py-2.5 text-right font-medium">Exact</th>
                  <th className="py-2.5 pl-2 pr-5 text-right font-medium">Pts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {leaderboard.slice(0, 12).map((row) => (
                  <tr
                    key={row.userId}
                    className={user?.id === row.userId ? 'bg-brand-soft' : undefined}
                  >
                    <td className="py-2.5 pl-5 pr-2 font-mono text-slate-500 tabular-nums">
                      {row.rank}
                    </td>
                    <td className="px-2 py-2.5 font-medium text-slate-900 truncate max-w-[140px]">
                      {row.userName}
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono text-slate-600 tabular-nums">
                      {row.exactHits}
                    </td>
                    <td className="py-2.5 pl-2 pr-5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                      {row.points}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        </div>
      </section>
    </div>
  );
}
