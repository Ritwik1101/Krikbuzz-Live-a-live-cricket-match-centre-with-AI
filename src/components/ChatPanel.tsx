import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { MessageSquare, Send } from 'lucide-react';
import { ApiError, sendChatMessage } from '../api.ts';
import type { ChatMessage, PublicUser } from '../types.ts';

interface ChatPanelProps {
  matchId: string;
  messages: ChatMessage[];
  user: PublicUser | null;
  token: string | null;
  onRequireAuth: () => void;
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function ChatPanel({ matchId, messages, user, token, onRequireAuth }: ChatPanelProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldownSec, setCooldownSec] = useState(0);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const timer = window.setTimeout(() => setCooldownSec((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldownSec]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !token) {
      onRequireAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;

    setError(null);
    setSending(true);
    try {
      await sendChatMessage(matchId, trimmed, token);
      setText('');
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        setCooldownSec(err.retryAfterSec ?? 5);
      }
      setError(err instanceof Error ? err.message : 'Unable to send message.');
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="space-y-2.5">
      <div className="flex items-center justify-between px-1">
        <h2 className="inline-flex items-center gap-2 text-base font-semibold text-white">
          <MessageSquare className="h-4 w-4 text-white" aria-hidden="true" />
          Fan Chat
        </h2>
        <span className="text-xs font-medium text-white/85">5 msgs / 10s · Moderated</span>
      </div>

      <div className="surface-card flex h-[500px] flex-col overflow-hidden">

      <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4" aria-live="polite">
        {messages.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-500">
            No chat messages yet. Say hello to fellow fans.
          </p>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} className="space-y-0.5 text-sm">
              <div className="flex items-baseline gap-2 text-xs">
                <span className={`font-semibold ${msg.role === 'admin' ? 'text-brand' : 'text-slate-900'}`}>
                  {msg.userName}
                  {msg.role === 'admin' ? ' (Admin)' : ''}
                </span>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  {formatTime(msg.createdAt)}
                </span>
              </div>
              <p className="break-words leading-relaxed text-slate-700">{msg.text}</p>
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>

      <div className="border-t border-slate-200 bg-brand-soft/40 p-4 space-y-2">
        {error && (
          <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </p>
        )}
        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            type="text"
            maxLength={320}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={user ? 'Cheer, react, or call the next shot' : 'Sign in to join fan chat'}
            aria-label="Chat message"
            className="min-h-[44px] flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/20"
          />
          <button
            type="submit"
            disabled={sending || cooldownSec > 0 || (Boolean(user) && !text.trim())}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md bg-brand px-3.5 text-sm font-medium text-white transition-colors hover:bg-brand-hover disabled:opacity-50 whitespace-nowrap shrink-0"
            aria-label="Send message"
          >
            {cooldownSec > 0 ? `${cooldownSec}s` : <Send className="h-4 w-4" />}
          </button>
        </form>
        </div>
      </div>
    </section>
  );
}
