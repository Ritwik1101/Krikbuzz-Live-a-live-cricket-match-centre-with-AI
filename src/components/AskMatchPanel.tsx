import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { HelpCircle, Mic, MicOff, Send } from 'lucide-react';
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

interface SpeechRecognitionResultLike {
  0: { transcript: string };
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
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
  const [listening, setListening] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<QaItem[]>([]);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  useEffect(() => {
    setVoiceSupported(Boolean(getSpeechRecognitionCtor()));
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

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

  const handleToggleVoice = () => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setError('Voice input is not supported in this browser. Please type your question.');
      return;
    }

    setError(null);
    const recognition = new Ctor();
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => setListening(true);
    recognition.onend = () => setListening(false);
    recognition.onerror = (event) => {
      setListening(false);
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setError('Microphone permission denied. Allow mic access or type your question.');
      } else if (event.error !== 'aborted' && event.error !== 'no-speech') {
        setError('Could not capture voice clearly. Please try again.');
      }
    };
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim() ?? '';
      if (transcript) {
        setQuestion(transcript);
        void submitQuestion(transcript);
      }
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      setListening(false);
      setError('Could not start voice capture. Please try again.');
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  return (
    <section className="space-y-2.5">
      <div className="flex items-center justify-between gap-2 px-1">
        <h2 className="inline-flex items-center gap-2 text-base font-semibold text-white">
          <HelpCircle className="h-4 w-4 text-white" aria-hidden="true" />
          Ask the Match
        </h2>
        {voiceSupported && (
          <span className="text-xs font-medium text-white/90">
            {listening ? 'Listening...' : 'Voice ready'}
          </span>
        )}
      </div>

      <div className="surface-card flex min-h-[420px] flex-col overflow-hidden">
        <div className="border-b border-slate-100 px-5 py-3">
          <p className="text-xs text-slate-500">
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
            Ask by typing or tap the mic to ask about scorers, wickets, overs, or targets.
          </p>
        )}

        <div className="space-y-4">
          {history.map((item) => (
            <article key={item.id} className="space-y-1.5 border-t border-slate-100 pt-3">
              <p className="text-xs font-semibold text-slate-900">{item.question}</p>
              <p className="text-sm leading-relaxed text-slate-700">{item.answer}</p>
              <p className="text-[11px] text-slate-400 tabular-nums">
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
          placeholder={listening ? 'Listening for your question...' : 'Ask about this match...'}
          aria-label="Ask the match a question"
          className="min-h-[44px] flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/20"
        />
        <button
          type="button"
          onClick={handleToggleVoice}
          disabled={loading}
          aria-pressed={listening}
          aria-label={listening ? 'Stop voice input' : 'Ask with voice'}
          title={voiceSupported ? (listening ? 'Stop listening' : 'Ask with voice') : 'Voice input unsupported in this browser'}
          className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border transition-colors shrink-0 disabled:opacity-50 ${
            listening
              ? 'border-red-500 bg-red-600 text-white hover:bg-red-700'
              : 'border-brand-border bg-white text-brand hover:bg-brand-soft'
          }`}
        >
          {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        </button>
        <button
          type="submit"
          disabled={loading || !question.trim()}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md bg-brand px-3.5 text-sm font-medium text-white hover:bg-brand-hover disabled:opacity-50 whitespace-nowrap shrink-0"
          aria-label="Submit question"
        >
          <Send className="h-4 w-4" />
        </button>
        </form>
      </div>
    </section>
  );
}
