import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Link2,
  Loader2,
  Moon,
  Search,
  Send,
  Sun,
} from 'lucide-react';

interface FlowInputPageProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

interface PopupSessionMeta {
  command: string;
  prefix: string;
  heading: string;
  description: string;
  fieldLabel: string;
  helperText: string;
  submitLabel: string;
  example: string;
  isUrl: boolean;
  expiresAt: number;
  botPhone: string;
  chatIsGroup: boolean;
}

type ViewState = 'loading' | 'ready' | 'submitting' | 'sent' | 'error';

function formatCountdown(msRemaining: number): string {
  const totalSec = Math.max(0, Math.floor(msRemaining / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function FlowInputPage({ theme, onToggleTheme }: FlowInputPageProps) {
  const token = useMemo(() => {
    if (typeof window === 'undefined') return '';
    const params = new URLSearchParams(window.location.search);
    return (params.get('t') || params.get('token') || '').trim();
  }, []);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const [viewState, setViewState] = useState<ViewState>('loading');
  const [session, setSession] = useState<PopupSessionMeta | null>(null);
  const [inputValue, setInputValue] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [fatalError, setFatalError] = useState<string>('This popup link is invalid or has expired.');
  const [sentSummary, setSentSummary] = useState<{ query: string; botPhone: string }>({
    query: '',
    botPhone: '',
  });
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    if (!token) {
      setFatalError('No popup token was provided. Send the command again in WhatsApp to get a fresh button.');
      setViewState('error');
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/flow-input/session?t=${encodeURIComponent(token)}`);
        const data = (await res.json().catch(() => ({}))) as {
          success?: boolean;
          session?: PopupSessionMeta;
          error?: string;
        };
        if (cancelled) return;
        if (!res.ok || !data.success || !data.session) {
          setFatalError(data.error || 'This link has expired. Send the command again in WhatsApp.');
          setViewState('error');
          return;
        }
        setSession(data.session);
        setViewState('ready');
      } catch {
        if (cancelled) return;
        setFatalError('Unable to reach the server right now. Check your connection and try again.');
        setViewState('error');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (viewState === 'ready') {
      const id = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 120);
      return () => window.clearTimeout(id);
    }
  }, [viewState]);

  useEffect(() => {
    if (!session || viewState !== 'ready') return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setNowTick(now);
      if (now >= session.expiresAt) {
        setFatalError('This popup link expired after 10 minutes. Send the command again in WhatsApp.');
        setViewState('error');
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [session, viewState]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!session || viewState !== 'ready') return;

    const trimmed = inputValue.trim();
    if (!trimmed) {
      setFieldError(session.isUrl ? 'Please paste a link before sending.' : 'Please type a name or keyword before sending.');
      inputRef.current?.focus();
      return;
    }

    if (session.isUrl) {
      try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          setFieldError('Only https:// or http:// links are supported.');
          return;
        }
      } catch {
        setFieldError('Please paste a valid link starting with https://');
        return;
      }
    }

    setFieldError(null);
    setViewState('submitting');

    try {
      const res = await fetch('/api/flow-input/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          input: trimmed,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        reason?: string;
        query?: string;
        botPhone?: string;
        error?: string;
      };

      if (!res.ok || !data.success) {
        if (data.reason === 'expired' || data.reason === 'already_used' || data.reason === 'not_found') {
          setFatalError(data.error || 'This link is no longer valid.');
          setViewState('error');
          return;
        }
        setFieldError(data.error || 'Could not send your request. Please try again.');
        setViewState('ready');
        return;
      }

      setSentSummary({
        query: data.query || trimmed,
        botPhone: String(data.botPhone || session.botPhone || '').replace(/\D/g, ''),
      });
      setViewState('sent');
    } catch {
      setFieldError('Network error while sending to WhatsApp. Please try again.');
      setViewState('ready');
    }
  }

  const returnHref = sentSummary.botPhone ? `https://wa.me/${sentSummary.botPhone}` : '';
  const msLeft = session ? Math.max(0, session.expiresAt - nowTick) : 0;

  return (
    <div className="min-h-screen w-full swiss-canvas flex flex-col justify-between p-4 sm:p-6">
      {/* Compact minimal header */}
      <div className="w-full max-w-md mx-auto flex items-center justify-between pt-1 pb-4">
        <span className="font-display text-sm font-bold tracking-tight text-[var(--ink-primary)] whitespace-nowrap">
          ZAID MD
        </span>
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
          className="min-h-[44px] min-w-[44px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--ink-primary)] inline-flex items-center justify-center hover:bg-[var(--bg-well)] transition-colors cursor-pointer"
        >
          {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
        </button>
      </div>

      {/* Centered mobile-first popup card */}
      <main className="w-full max-w-md mx-auto my-auto">
        <div className="swiss-surface rounded-3xl p-6 sm:p-8 shadow-sm">
          <AnimatePresence mode="wait">
            {viewState === 'loading' && (
              <motion.div
                key="loading"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16 }}
                className="py-10 flex flex-col items-center justify-center gap-3 text-center"
              >
                <Loader2 className="w-6 h-6 animate-spin text-[var(--accent-primary)]" aria-hidden="true" />
                <p className="text-sm text-[var(--ink-secondary)]">Opening input box...</p>
              </motion.div>
            )}

            {(viewState === 'ready' || viewState === 'submitting') && session && (
              <motion.form
                key="form"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                onSubmit={handleSubmit}
                className="space-y-6"
              >
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-xs text-[var(--ink-secondary)]">
                    <span className="font-mono text-[var(--ink-primary)]">
                      {session.prefix}
                      {session.command}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{session.chatIsGroup ? 'Group chat' : 'Direct chat'}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">Expires in {formatCountdown(msLeft)}</span>
                  </div>
                  <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--ink-primary)] text-balance">
                    {session.heading}
                  </h1>
                  <p className="text-sm leading-relaxed text-[var(--ink-secondary)]">
                    {session.description}
                  </p>
                </div>

                <div className="space-y-2">
                  <label
                    htmlFor="popup-input-field"
                    className="block text-xs font-semibold text-[var(--ink-primary)]"
                  >
                    {session.fieldLabel}
                  </label>
                  <div className="relative">
                    {session.isUrl ? (
                      <Link2
                        className="w-4 h-4 text-[var(--ink-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
                    ) : (
                      <Search
                        className="w-4 h-4 text-[var(--ink-muted)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
                    )}
                    <input
                      ref={inputRef}
                      id="popup-input-field"
                      type={session.isUrl ? 'url' : 'text'}
                      inputMode={session.isUrl ? 'url' : 'search'}
                      enterKeyHint="send"
                      autoComplete="off"
                      disabled={viewState === 'submitting'}
                      maxLength={300}
                      value={inputValue}
                      onChange={(e) => {
                        setInputValue(e.target.value);
                        if (fieldError) setFieldError(null);
                      }}
                      placeholder={session.example || session.helperText || 'Type here...'}
                      className="swiss-input w-full min-h-[48px] pl-10 pr-4 rounded-xl text-base disabled:opacity-60"
                    />
                  </div>
                  {session.helperText && !fieldError && (
                    <p className="text-xs text-[var(--ink-muted)]">{session.helperText}</p>
                  )}
                  {fieldError && (
                    <p
                      role="alert"
                      className="text-xs flex items-start gap-1.5"
                      style={{ color: 'var(--danger-text)' }}
                    >
                      <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
                      <span>{fieldError}</span>
                    </p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={viewState === 'submitting'}
                  className="swiss-btn-primary w-full min-h-[48px] px-5 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 active:scale-[0.99] transition-transform"
                >
                  {viewState === 'submitting' ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      <span>Sending to WhatsApp...</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" aria-hidden="true" />
                      <span>{session.submitLabel || 'Send to WhatsApp'}</span>
                    </>
                  )}
                </button>
              </motion.form>
            )}

            {viewState === 'sent' && (
              <motion.div
                key="sent"
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                className="space-y-5 text-center py-2"
              >
                <div className="mx-auto w-12 h-12 rounded-2xl bg-[var(--accent-soft)] text-[var(--accent-primary)] flex items-center justify-center">
                  <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
                </div>
                <div className="space-y-1.5">
                  <h1 className="font-display text-xl font-bold text-[var(--ink-primary)] text-balance">
                    Sent to your WhatsApp chat
                  </h1>
                  <p className="text-sm text-[var(--ink-secondary)] leading-relaxed break-words">
                    Delivering results for <span className="font-semibold text-[var(--ink-primary)]">{sentSummary.query}</span> right now.
                  </p>
                </div>
                {returnHref ? (
                  <a
                    href={returnHref}
                    rel="noopener noreferrer"
                    className="swiss-btn-primary w-full min-h-[48px] px-5 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2"
                  >
                    <span>Return to WhatsApp</span>
                    <ExternalLink className="w-4 h-4" aria-hidden="true" />
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => window.close()}
                    className="swiss-btn-secondary w-full min-h-[48px] px-5 rounded-xl text-sm font-semibold cursor-pointer"
                  >
                    Close Window
                  </button>
                )}
                <p className="text-xs text-[var(--ink-muted)]">
                  You can safely close this page and check your chat.
                </p>
              </motion.div>
            )}

            {viewState === 'error' && (
              <motion.div
                key="error"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                className="space-y-5 text-center py-2"
              >
                <div
                  className="mx-auto w-12 h-12 rounded-2xl flex items-center justify-center border"
                  style={{
                    backgroundColor: 'var(--danger-bg)',
                    borderColor: 'var(--danger-border)',
                    color: 'var(--danger-text)',
                  }}
                >
                  <AlertCircle className="w-6 h-6" aria-hidden="true" />
                </div>
                <div className="space-y-1.5">
                  <h1 className="font-display text-xl font-bold text-[var(--ink-primary)] text-balance">
                    Link unavailable
                  </h1>
                  <p className="text-sm leading-relaxed text-[var(--ink-secondary)]">
                    {fatalError}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => window.close()}
                  className="swiss-btn-secondary w-full min-h-[48px] px-5 rounded-xl text-sm font-semibold cursor-pointer"
                >
                  Close Window
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </main>

      {/* Quiet minimal footer */}
      <footer className="w-full max-w-md mx-auto pt-4 pb-1 text-center text-xs text-[var(--ink-muted)]">
        Powered By ZAID LTD. · Single-use encrypted link
      </footer>
    </div>
  );
}
