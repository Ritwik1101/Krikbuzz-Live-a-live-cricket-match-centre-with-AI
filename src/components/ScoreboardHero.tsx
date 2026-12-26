import { Bell, BellOff, Radio, Users } from 'lucide-react';
import type { BallEvent, ConnectionState, MatchScorecard } from '../types.ts';

interface ScoreboardHeroProps {
  scorecard: MatchScorecard | null;
  connectionState: ConnectionState;
  viewers: number;
  alertsEnabled: boolean;
  onToggleAlerts: () => void;
}

function ballChipLabel(ball: BallEvent): string {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return 'Wd';
  if (ball.extraType === 'noball') return ball.runsBat > 0 ? `${ball.runsBat}Nb` : 'Nb';
  return String(ball.runsBat);
}

function ballChipStyle(ball: BallEvent): string {
  if (ball.isWicket) return 'bg-red-600 text-white border-red-600';
  if (ball.runsBat === 6) return 'bg-brand text-white border-brand';
  if (ball.runsBat === 4) return 'bg-brand-soft text-brand border-brand-border';
  if (ball.extraType !== 'none') return 'bg-amber-500 text-white border-amber-500';
  return 'bg-slate-100 text-slate-800 border-slate-200';
}

export function ScoreboardHero({
  scorecard,
  connectionState,
  viewers,
  alertsEnabled,
  onToggleAlerts,
}: ScoreboardHeroProps) {
  if (!scorecard) {
    return (
      <section aria-label="Loading live scoreboard" className="space-y-3">
        <div className="h-5 w-48 animate-pulse rounded bg-white/25" />
        <div className="surface-card p-6">
          <div className="h-12 w-64 animate-pulse rounded bg-slate-200" />
          <div className="mt-4 h-4 w-72 animate-pulse rounded bg-slate-100" />
        </div>
      </section>
    );
  }

  const activeInn = scorecard.currentInnings === 2 && scorecard.innings2
    ? scorecard.innings2
    : scorecard.innings1;
  const previousInn = scorecard.currentInnings === 2 ? scorecard.innings1 : null;
  const strikerStats = activeInn.batters.find((b) => b.name === scorecard.striker);
  const nonStrikerStats = activeInn.batters.find((b) => b.name === scorecard.nonStriker);
  const bowlerStats = activeInn.bowlers.find((bw) => bw.name === scorecard.currentBowler);

  const connLabel =
    connectionState === 'live'
      ? 'Live'
      : connectionState === 'reconnecting'
        ? 'Reconnecting'
        : connectionState === 'connecting'
          ? 'Connecting'
          : 'Offline';

  const connDotClass =
    connectionState === 'live'
      ? 'bg-white'
      : connectionState === 'reconnecting' || connectionState === 'connecting'
        ? 'bg-amber-300'
        : 'bg-red-300';

  return (
    <section aria-label="Live scoreboard" className="space-y-3">
      {/* Section heading & live controls directly on the #2177FE blue background */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-white sm:text-3xl">
            <Radio className="h-6 w-6 text-white shrink-0" aria-hidden="true" />
            <span>{scorecard.title}</span>
          </h1>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-white/85">
            <span className="inline-flex items-center gap-1.5 font-semibold text-white">
              <span className={`h-2 w-2 rounded-full ${connDotClass}`} aria-hidden="true" />
              {connLabel}
            </span>
            <span aria-hidden="true" className="text-white/50">·</span>
            <span>{scorecard.venue}</span>
            <span aria-hidden="true" className="text-white/50">·</span>
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Users className="h-3.5 w-3.5 text-white/80" aria-hidden="true" />
              {viewers} watching
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={onToggleAlerts}
          className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
            alertsEnabled
              ? 'border-white bg-white text-brand shadow-xs'
              : 'border-white/35 bg-white/15 text-white hover:bg-white/25'
          }`}
          aria-pressed={alertsEnabled}
        >
          {alertsEnabled ? <Bell className="h-3.5 w-3.5 text-brand" /> : <BellOff className="h-3.5 w-3.5 text-white" />}
          {alertsEnabled ? 'Wicket Alerts On' : 'Wicket Alerts'}
        </button>
      </div>

      {/* Floating pure white scorecard section */}
      <div className="surface-card flex flex-col gap-5 p-5 sm:p-6 lg:p-7">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-7">
            <div className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1">
              <span className="rounded-lg bg-brand-soft px-2.5 py-1 text-base font-bold tracking-tight text-brand sm:text-lg">
                {activeInn.battingTeamCode}
              </span>
              <span className="text-4xl font-bold tracking-tight text-slate-900 tabular-nums sm:text-5xl">
                {activeInn.runs}/{activeInn.wickets}
              </span>
              <span className="text-lg font-medium text-slate-500 tabular-nums">
                ({activeInn.overs}/{scorecard.totalOvers} ov)
              </span>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-600">
              <span className="tabular-nums">
                CRR <strong className="font-semibold text-brand">{activeInn.runRate.toFixed(2)}</strong>
              </span>
              {previousInn && (
                <>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span className="tabular-nums text-slate-600">
                    {previousInn.battingTeamCode} {previousInn.runs}/{previousInn.wickets} ({previousInn.overs})
                  </span>
                </>
              )}
              {scorecard.resultText ? (
                <>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span className="font-semibold text-brand">
                    {scorecard.resultText} — restarting loop shortly
                  </span>
                </>
              ) : scorecard.target !== null && scorecard.requiredRuns !== null ? (
                <>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span className="font-semibold tabular-nums text-amber-700">
                    Need {scorecard.requiredRuns} off {scorecard.remainingBalls} balls
                    {scorecard.requiredRunRate !== null ? ` (RRR ${scorecard.requiredRunRate.toFixed(2)})` : ''}
                  </span>
                </>
              ) : (
                <>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span className="text-slate-500">1st Innings · {activeInn.bowlingTeamCode} bowling</span>
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 text-sm sm:grid-cols-2 lg:col-span-5 lg:text-right">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-3 lg:justify-end">
                <span className="truncate font-semibold text-slate-900">{scorecard.striker}*</span>
                <span className="text-xs font-semibold text-brand tabular-nums shrink-0">
                  {strikerStats ? `${strikerStats.runs} (${strikerStats.balls})` : '0 (0)'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 lg:justify-end">
                <span className="truncate text-slate-600">{scorecard.nonStriker}</span>
                <span className="text-xs font-medium text-slate-500 tabular-nums shrink-0">
                  {nonStrikerStats ? `${nonStrikerStats.runs} (${nonStrikerStats.balls})` : '0 (0)'}
                </span>
              </div>
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-2 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-4 lg:flex-col lg:items-end lg:justify-center lg:gap-0.5">
              <span className="truncate text-xs text-slate-500">Bowling: {scorecard.currentBowler}</span>
              <span className="text-xs font-semibold text-slate-900 tabular-nums shrink-0">
                {bowlerStats ? `${bowlerStats.wickets}/${bowlerStats.runs} (${bowlerStats.overs} ov)` : '0/0 (0.0 ov)'}
              </span>
            </div>
          </div>
        </div>

        {/* Current over ball sequence */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-xs font-semibold text-slate-500 tabular-nums">
              Over {scorecard.currentOver + 1}
            </span>
            {scorecard.currentOverBalls.length === 0 ? (
              <span className="text-xs text-slate-400">New over about to begin</span>
            ) : (
              scorecard.currentOverBalls.map((ball) => (
                <span
                  key={ball.seq}
                  className={`inline-flex h-8 min-w-[32px] items-center justify-center rounded-full border px-2 text-xs font-semibold tabular-nums ${ballChipStyle(ball)}`}
                  title={`${ball.displayOver} — ${ball.commentary}`}
                >
                  {ballChipLabel(ball)}
                </span>
              ))
            )}
          </div>
          <span className="text-xs font-medium text-slate-400 tabular-nums">
            seq #{scorecard.lastSeq}
          </span>
        </div>
      </div>
    </section>
  );
}
