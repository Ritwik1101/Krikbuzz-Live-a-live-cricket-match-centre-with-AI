import { useMemo, useState } from 'react';
import { ListOrdered, Sparkles } from 'lucide-react';
import type { BallEvent, InningsScorecard, InningsSummaryRecord, MatchScorecard } from '../types.ts';

interface BallFeedPanelProps {
  balls: BallEvent[];
  scorecard: MatchScorecard | null;
  summaries: InningsSummaryRecord[];
  loading: boolean;
}

type FeedFilter = 'all' | 'wickets' | 'boundaries';
type MainTab = 'commentary' | 'scorecard';

function formatOutcome(ball: BallEvent): { label: string; className: string } {
  if (ball.isWicket) return { label: 'WICKET', className: 'text-red-700 font-semibold' };
  if (ball.runsBat === 6) return { label: 'SIX', className: 'text-brand font-semibold' };
  if (ball.runsBat === 4) return { label: 'FOUR', className: 'text-[#1758c9] font-semibold' };
  if (ball.extraType === 'wide') return { label: 'WIDE', className: 'text-amber-700 font-semibold' };
  if (ball.extraType === 'noball') return { label: 'NO BALL', className: 'text-amber-700 font-semibold' };
  if (ball.totalRuns === 0) return { label: 'DOT', className: 'text-slate-500 font-medium' };
  return { label: `${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'}`, className: 'text-slate-800 font-medium' };
}

function InningsTable({ inn }: { inn: InningsScorecard }) {
  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between border-b border-slate-200 pb-2">
        <h3 className="text-sm font-semibold text-slate-900">
          {inn.battingTeamName} Innings
        </h3>
        <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
          {inn.runs}/{inn.wickets} ({inn.overs} ov)
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 text-slate-500">
              <th className="py-2 pr-3 font-medium">Batter</th>
              <th className="px-2 py-2 text-right font-medium">R</th>
              <th className="px-2 py-2 text-right font-medium">B</th>
              <th className="px-2 py-2 text-right font-medium">4s</th>
              <th className="px-2 py-2 text-right font-medium">6s</th>
              <th className="pl-2 py-2 text-right font-medium">SR</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {inn.batters.map((b) => (
              <tr key={b.name}>
                <td className="py-2.5 pr-3">
                  <div className="font-medium text-slate-900">
                    {b.name}
                    {b.onStrike ? '*' : ''}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {b.out ? b.dismissalText : b.atCrease ? 'not out' : 'batting'}
                  </div>
                </td>
                <td className="px-2 py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums">{b.runs}</td>
                <td className="px-2 py-2.5 text-right font-mono text-slate-600 tabular-nums">{b.balls}</td>
                <td className="px-2 py-2.5 text-right font-mono text-slate-600 tabular-nums">{b.fours}</td>
                <td className="px-2 py-2.5 text-right font-mono text-slate-600 tabular-nums">{b.sixes}</td>
                <td className="pl-2 py-2.5 text-right font-mono text-slate-600 tabular-nums">{b.strikeRate.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-xs text-slate-600">
        <span>Extras</span>
        <span className="font-mono tabular-nums">{inn.extras}</span>
      </div>

      <div className="overflow-x-auto pt-2">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 text-slate-500">
              <th className="py-2 pr-3 font-medium">Bowler</th>
              <th className="px-2 py-2 text-right font-medium">O</th>
              <th className="px-2 py-2 text-right font-medium">R</th>
              <th className="px-2 py-2 text-right font-medium">W</th>
              <th className="pl-2 py-2 text-right font-medium">Econ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {inn.bowlers.map((bw) => (
              <tr key={bw.name}>
                <td className="py-2 pr-3 font-medium text-slate-900">
                  {bw.name}
                  {bw.isCurrent ? ' (active)' : ''}
                </td>
                <td className="px-2 py-2 text-right font-mono text-slate-600 tabular-nums">{bw.overs}</td>
                <td className="px-2 py-2 text-right font-mono text-slate-600 tabular-nums">{bw.runs}</td>
                <td className="px-2 py-2 text-right font-mono font-semibold text-slate-900 tabular-nums">{bw.wickets}</td>
                <td className="pl-2 py-2 text-right font-mono text-slate-600 tabular-nums">{bw.economy.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function BallFeedPanel({ balls, scorecard, summaries, loading }: BallFeedPanelProps) {
  const [mainTab, setMainTab] = useState<MainTab>('commentary');
  const [filter, setFilter] = useState<FeedFilter>('all');

  const orderedBalls = useMemo(() => {
    const cycle = scorecard?.cycle;
    const relevant = cycle ? balls.filter((b) => b.cycle === cycle) : balls;
    const filtered = relevant.filter((b) => {
      if (filter === 'wickets') return b.isWicket;
      if (filter === 'boundaries') return b.runsBat === 4 || b.runsBat === 6;
      return true;
    });
    return [...filtered].sort((a, b) => b.seq - a.seq);
  }, [balls, filter, scorecard?.cycle]);

  return (
    <div className="space-y-5">
      {summaries.length > 0 && (
        <div className="space-y-4">
          {summaries.map((sum) => (
            <section
              key={sum.id}
              aria-label={`Innings ${sum.innings} AI summary`}
              className="space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <h2 className="inline-flex items-center gap-2 text-base font-semibold text-white">
                  <Sparkles className="h-4 w-4 text-white" aria-hidden="true" />
                  Innings {sum.innings} Summary · {sum.battingTeam}
                </h2>
                <span className="text-xs font-semibold text-white/90 tabular-nums">
                  {sum.finalScore} ({sum.overs} ov)
                </span>
              </div>
              <div className="surface-card p-5">
                <p className="text-sm leading-relaxed text-slate-700">{sum.summary}</p>
                <ul className="mt-3 space-y-2 text-sm text-slate-800">
                  {sum.highlights.map((hl, idx) => (
                    <li
                      key={`${sum.id}-${idx}`}
                      className="flex gap-2.5 rounded-lg bg-brand-soft/60 px-3 py-2"
                    >
                      <span className="text-xs font-bold text-brand tabular-nums">
                        0{idx + 1}.
                      </span>
                      <span>{hl}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          ))}
        </div>
      )}

      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 px-1">
          <h2 className="inline-flex items-center gap-2 text-base font-semibold text-white">
            <ListOrdered className="h-4 w-4 text-white" aria-hidden="true" />
            {mainTab === 'commentary' ? 'Ball-by-Ball Commentary' : 'Match Scorecard'}
          </h2>
          <span className="text-xs font-medium text-white/85 tabular-nums">
            {orderedBalls.length} balls
          </span>
        </div>

        <div className="surface-card overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-slate-100 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-5" role="tablist" aria-label="Match feed view">
            <button
              type="button"
              role="tab"
              aria-selected={mainTab === 'commentary'}
              onClick={() => setMainTab('commentary')}
              className={`min-h-[36px] border-b-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                mainTab === 'commentary'
                  ? 'border-brand text-brand'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              Ball-by-Ball
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mainTab === 'scorecard'}
              onClick={() => setMainTab('scorecard')}
              className={`min-h-[36px] border-b-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                mainTab === 'scorecard'
                  ? 'border-brand text-brand'
                  : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              Scorecard
            </button>
          </div>

          {mainTab === 'commentary' && (
            <div className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 p-1">
              {(
                [
                  { key: 'all', label: 'All' },
                  { key: 'boundaries', label: '4s & 6s' },
                  { key: 'wickets', label: 'Wickets' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setFilter(tab.key)}
                  className={`min-h-[32px] rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    filter === tab.key
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {mainTab === 'scorecard' ? (
          <div className="space-y-8 p-5">
            {scorecard ? (
              <>
                <InningsTable inn={scorecard.innings1} />
                {scorecard.innings2 && <InningsTable inn={scorecard.innings2} />}
              </>
            ) : (
              <p className="py-8 text-center text-sm text-slate-500">Loading scorecard...</p>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {loading && orderedBalls.length === 0 && (
              <div className="space-y-4 p-5">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="flex gap-4">
                    <div className="h-5 w-12 animate-pulse rounded bg-slate-200" />
                    <div className="flex-1 space-y-2">
                      <div className="h-4 w-40 animate-pulse rounded bg-slate-200" />
                      <div className="h-4 w-full animate-pulse rounded bg-slate-100" />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {!loading && orderedBalls.length === 0 && (
              <div className="px-6 py-12 text-center">
                <p className="text-sm font-medium text-slate-900">
                  {filter === 'all' ? 'Waiting for the next delivery' : `No ${filter} recorded yet`}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Live deliveries arrive automatically every few seconds over WebSocket.
                </p>
              </div>
            )}

            {orderedBalls.map((ball) => {
              const outcome = formatOutcome(ball);
              return (
                <article
                  key={ball.seq}
                  className="animate-ball-in flex gap-4 px-5 py-4 transition-colors hover:bg-slate-50/70"
                >
                  <div className="w-12 shrink-0 pt-0.5">
                    <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                      {ball.displayOver}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                      #{ball.seq}
                    </div>
                  </div>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span className={outcome.className}>{outcome.label}</span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="text-slate-600">
                        {ball.bowler} to {ball.striker}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="text-slate-500">{ball.battingTeam} Inn {ball.innings}</span>
                    </div>
                    <p className="text-sm leading-relaxed text-slate-800">
                      {ball.commentary}
                    </p>
                  </div>
                </article>
              );
            })}
          </div>
        )}
        </div>
      </section>
    </div>
  );
}
