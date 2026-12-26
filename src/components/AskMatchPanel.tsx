import { useState } from 'react';
import type { FormEvent } from 'react';
import { Send } from 'lucide-react';
import { askMatch } from '../api.ts';

interface AskMatchPanelProps {
  matchId: string;
}

interface QaItem {
  id: number;
  question: string;
  answer: string;
  asOfSeq: number;
  grounded: boolean;
}

const SUGGESTIONS = [
  'Who is the top scorer?',
  'Who has taken the most wickets?',
  'What is the current score and run rate?',
  'What will India score in the final over?',
];

export function AskMatchPanel({ matchId }: AskMatchPanelProps) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<QaItem[]>([]);

  const submitQuestion = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    setError(null);
    setLoading(true);
    try {
      const res = await askMatch(matchId, trimmed);
      setHistory((prev) => [
        {
          id: Date.now(),
          question: trimmed,
          answer: res.answer,
          asOfSeq: res.asOfSeq,
          grounded: res.grounded,
        },
        ...prev,
      ]);
      setQuestion('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to answer right now.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  return (
    <section className="flex min-h-[420px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="border-b border-slate-200 bg-brand-soft/60 px-5 py-3">
        <h2 className="text-sm font-semibold text-slate-900">Ask the Match</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Answered strictly from stored ball-by-ball facts. Unanswerable questions are declined.
        </p>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-5">
        <div className="flex flex-wrap gap-2">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              disabled={loading}
              onClick={() => void submitQuestion(s)}
              className="rounded-md border border-brand-border bg-brand-soft/50 px-2.5 py-1.5 text-left text-xs text-slate-700 transition-colors hover:border-brand hover:bg-brand-soft hover:text-brand disabled:opacity-50"
            >
              {s}
            </button>
          ))}
        </div>

        {error && (
          <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </p>
        )}

        {loading && (
          <div className="space-y-2 rounded-lg border border-brand-border bg-brand-soft/40 p-4">
            <div className="h-3.5 w-32 animate-pulse rounded bg-brand-border/60" />
            <div className="h-4 w-full animate-pulse rounded bg-brand-border/60" />
          </div>
        )}

        {history.length === 0 && !loading && (
          <p className="py-6 text-center text-sm text-slate-500">
            Ask about top scorers, bowling figures, overs, or target equations.
          </p>
        )}

        <div className="space-y-4">
          {history.map((item) => (
            <article key={item.id} className="space-y-1.5 border-t border-slate-100 pt-3">
              <p className="text-xs font-semibold text-slate-900">{item.question}</p>
              <p className="text-sm leading-relaxed text-slate-700">{item.answer}</p>
              <p className="font-mono text-[11px] text-slate-400 tabular-nums">
                {item.grounded ? 'Grounded in match data' : 'Declined — outside stored data'} · seq #{item.asOfSeq}
              </p>
            </article>
          ))}
        </div>
      </div>

      <form onSubmit={handleSubmit} className="flex items-center gap-2 border-t border-slate-200 bg-brand-soft/40 p-4">
        <input
          type="text"
          maxLength={300}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about this match..."
          aria-label="Ask the match a question"
          className="min-h-[44px] flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/20"
        />
        <button
          type="submit"
          disabled={loading || !question.trim()}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md bg-brand px-3.5 text-sm font-medium text-white hover:bg-brand-hover disabled:opacity-50 whitespace-nowrap shrink-0"
          aria-label="Submit question"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </section>
  );
}
