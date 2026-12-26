import { useState } from 'react';
import { simulateNextBall } from '../api.ts';
import type { BallOutcomePreset } from '../types.ts';

interface AdminSimulateBarProps {
  matchId: string;
  token: string;
}

const PRESETS: Array<{ label: string; value?: BallOutcomePreset; style?: string }> = [
  { label: 'Next Ball' },
  { label: 'Dot', value: 'dot' },
  { label: '1', value: '1' },
  { label: '4', value: '4', style: 'text-[#1758c9] border-brand-border hover:bg-brand-soft' },
  { label: '6', value: '6', style: 'text-brand border-brand hover:bg-brand-soft font-semibold' },
  { label: 'Wide', value: 'wide', style: 'text-amber-800 border-amber-300 hover:bg-amber-50' },
  { label: 'Wicket', value: 'wicket', style: 'text-red-800 border-red-300 hover:bg-red-50' },
];

export function AdminSimulateBar({ matchId, token }: AdminSimulateBarProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trigger = async (outcome?: BallOutcomePreset) => {
    setBusy(true);
    setError(null);
    try {
      await simulateNextBall(matchId, token, outcome);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Simulation request failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Admin simulation controls" className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-1">
        <h2 className="text-sm font-semibold text-white">Admin Simulator</h2>
        <span className="text-xs text-white/80">Demo loops every 2.8s</span>
      </div>
      <div className="surface-card flex flex-wrap items-center gap-2 px-4 py-3">
        {PRESETS.map((p) => (
          <button
            key={p.label}
            type="button"
            disabled={busy}
            onClick={() => void trigger(p.value)}
            className={`min-h-[36px] rounded-lg border px-3 py-1 text-xs font-medium transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 ${
              p.style ?? 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'
            }`}
          >
            {p.label}
          </button>
        ))}
        {error && <p role="alert" className="w-full text-xs text-red-700">{error}</p>}
      </div>
    </section>
  );
}
