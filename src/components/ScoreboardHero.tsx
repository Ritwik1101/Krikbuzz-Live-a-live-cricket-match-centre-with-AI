import { Bell, BellOff, Users } from 'lucide-react';
import type { BallEvent, ConnectionState, MatchScorecard } from '../types.ts';

interface ScoreboardHeroProps {
  scorecard: MatchScorecard | null;
  connectionState: ConnectionState;
  viewers: number;
  alertsEnabled: boolean;
  onToggleAlerts: () => void;
}

const STADIUM_IMAGE = '/src/assets/images/hero_cricket_stadium_1798284545883.jpg';

function ballChipLabel(ball: BallEvent): string {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return 'Wd';
  if (ball.extraType === 'noball') return ball.runsBat > 0 ? `${ball.runsBat}Nb` : 'Nb';
  return String(ball.runsBat);
}

function ballChipStyle(ball: BallEvent): string {
  if (ball.isWicket) return 'bg-red-600 text-white border-red-600';
  if (ball.runsBat === 6) return 'bg-emerald-600 text-white border-emerald-600';
  if (ball.runsBat === 4) return 'bg-sky-600 text-white border-sky-600';
  if (ball.extraType !== 'none') return 'bg-amber-500 text-white border-amber-500';
  return 'bg-white/15 text-white border-white/25';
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
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-slate-900 p-6 text-white">
        <div className="h-5 w-48 animate-pulse rounded bg-white/15" />
        <div className="mt-4 h-12 w-64 animate-pulse rounded bg-white/15" />
        <div className="mt-4 h-4 w-80 animate-pulse rounded bg-white/15" />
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
      ? 'bg-emerald-400'
      : connectionState === 'reconnecting' || connectionState === 'connecting'
        ? 'bg-amber-400'
        : 'bg-red-400';

  return (
    <section
      aria-label="Live scoreboard"
      className="relative overflow-hidden rounded-xl border border-slate-200 bg-slate-950 text-white"
    >
      <img
        src={STADIUM_IMAGE}
        alt="Daytime view of the cricket stadium outfield and pitch"
        referrerPolicy="no-referrer"
        className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center opacity-35"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-t from-slate-950/95 via-slate-950/80 to-slate-950/65"
      />

      <div className="relative z-10 flex flex-col gap-6 p-5 sm:p-6 lg:p-7">
        {/* Top metadata row */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-200">
            <span className="inline-flex items-center gap-1.5 font-semibold text-white">
              <span className={`h-2 w-2 rounded-full ${connDotClass}`} aria-hidden="true" />
              {connLabel}
            </span>
            <span aria-hidden="true" className="text-white/40">·</span>
            <span>{scorecard.title}</span>
            <span aria-hidden="true" className="hidden sm:inline text-white/40">·</span>
            <span className="hidden sm:inline text-slate-300">{scorecard.venue}</span>
          </div>

          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5 font-mono text-xs text-slate-200 tabular-nums">
              <Users className="h-3.5 w-3.5 text-slate-300" aria-hidden="true" />
              {viewers} watching
            </span>
            <button
              type="button"
              onClick={onToggleAlerts}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-md border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/20 whitespace-nowrap shrink-0"
              aria-pressed={alertsEnabled}
            >
              {alertsEnabled ? <Bell className="h-3.5 w-3.5 text-emerald-300" /> : <BellOff className="h-3.5 w-3.5 text-slate-300" />}
              {alertsEnabled ? 'Wicket Alerts On' : 'Wicket Alerts'}
            </button>
          </div>
        </div>

        {/* Main score + live crease stats */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-end">
          <div className="lg:col-span-7">
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <span className="font-display text-xl font-semibold tracking-tight text-slate-100">
                {activeInn.battingTeamCode}
              </span>
              <span className="font-mono text-4xl font-bold tracking-tight text-white tabular-nums sm:text-5xl">
                {activeInn.runs}/{activeInn.wickets}
              </span>
              <span className="font-mono text-lg text-slate-200 tabular-nums">
                ({activeInn.overs}/{scorecard.totalOvers} ov)
              </span>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-200">
              <span className="font-mono tabular-nums">
                CRR <strong className="font-semibold text-white">{activeInn.runRate.toFixed(2)}</strong>
              </span>
              {previousInn && (
                <>
                  <span aria-hidden="true" className="text-white/40">·</span>
                  <span className="font-mono tabular-nums text-slate-300">
                    {previousInn.battingTeamCode} {previousInn.runs}/{previousInn.wickets} ({previousInn.overs})
                  </span>
                </>
              )}
              {scorecard.resultText ? (
                <>
                  <span aria-hidden="true" className="text-white/40">·</span>
                  <span className="font-semibold text-emerald-300">
                    {scorecard.resultText} — restarting loop shortly
                  </span>
                </>
              ) : scorecard.target !== null && scorecard.requiredRuns !== null ? (
                <>
                  <span aria-hidden="true" className="text-white/40">·</span>
                  <span className="font-mono tabular-nums text-amber-300">
                    Need {scorecard.requiredRuns} off {scorecard.remainingBalls} balls
                    {scorecard.requiredRunRate !== null ? ` (RRR ${scorecard.requiredRunRate.toFixed(2)})` : ''}
                  </span>
                </>
              ) : (
                <>
                  <span aria-hidden="true" className="text-white/40">·</span>
                  <span className="text-slate-300">1st Innings · {activeInn.bowlingTeamCode} bowling</span>
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2 lg:col-span-5 lg:text-right">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-3 lg:justify-end">
                <span className="truncate font-medium text-white">{scorecard.striker}*</span>
                <span className="font-mono text-xs text-slate-200 tabular-nums shrink-0">
                  {strikerStats ? `${strikerStats.runs} (${strikerStats.balls})` : '0 (0)'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 lg:justify-end">
                <span className="truncate text-slate-300">{scorecard.nonStriker}</span>
                <span className="font-mono text-xs text-slate-300 tabular-nums shrink-0">
                  {nonStrikerStats ? `${nonStrikerStats.runs} (${nonStrikerStats.balls})` : '0 (0)'}
                </span>
              </div>
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-white/15 pt-2 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-4 lg:flex-col lg:items-end lg:justify-center lg:gap-0.5">
              <span className="truncate text-xs text-slate-300">Bowling: {scorecard.currentBowler}</span>
              <span className="font-mono text-xs text-white tabular-nums shrink-0">
                {bowlerStats ? `${bowlerStats.wickets}/${bowlerStats.runs} (${bowlerStats.overs} ov)` : '0/0 (0.0 ov)'}
              </span>
            </div>
          </div>
        </div>

        {/* Current over ball sequence */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/15 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 font-mono text-xs text-slate-300 tabular-nums">
              Over {scorecard.currentOver + 1}
            </span>
            {scorecard.currentOverBalls.length === 0 ? (
              <span className="text-xs text-slate-400">New over about to begin</span>
            ) : (
              scorecard.currentOverBalls.map((ball) => (
                <span
                  key={ball.seq}
                  className={`inline-flex h-8 min-w-[32px] items-center justify-center rounded-full border px-2 font-mono text-xs font-semibold tabular-nums ${ballChipStyle(ball)}`}
                  title={`${ball.displayOver} — ${ball.commentary}`}
                >
                  {ballChipLabel(ball)}
                </span>
              ))
            )}
          </div>
          <span className="font-mono text-xs text-slate-400 tabular-nums">
            seq #{scorecard.lastSeq}
          </span>
        </div>
      </div>
    </section>
  );
}
