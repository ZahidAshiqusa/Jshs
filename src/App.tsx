import { FormEvent, useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Copy,
  KeyRound,
  Loader2,
  LogOut,
  RefreshCw,
  Settings,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Video,
} from 'lucide-react';
import SettingsPage from './SettingsPage';

interface PairResponse {
  success?: boolean;
  alreadyConnected?: boolean;
  code?: string;
  rawCode?: string;
  cleanNumber?: string;
  sessionId?: string | null;
  message?: string;
  error?: string;
}

interface LogoutSessionResponse {
  success?: boolean;
  cleanNumber?: string;
  message?: string;
  error?: string;
}

function normalizePkPreview(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.startsWith('0') && digits.length === 11) return `92${digits.slice(1)}`;
  return digits;
}

export default function App() {
  const [currentPath, setCurrentPath] = useState<string>(() =>
    window.location.pathname.startsWith('/settings') ? '/settings' : '/'
  );
  const [settingsToken, setSettingsToken] = useState<string | null>(null);
  const [settingsNumber, setSettingsNumber] = useState<string | null>(null);

  const [phoneNumber, setPhoneNumber] = useState('');
  const [loading, setLoading] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [rawCode, setRawCode] = useState<string | null>(null);
  const [linkedNumber, setLinkedNumber] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedSession, setCopiedSession] = useState(false);

  useEffect(() => {
    const onPopState = () => {
      setCurrentPath(window.location.pathname.startsWith('/settings') ? '/settings' : '/');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  function navigateTo(nextPath: '/' | '/settings') {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
    setCurrentPath(nextPath);
  }

  useEffect(() => {
    if (!linkedNumber || connected) return;

    const timer = window.setInterval(async () => {
      try {
        const res = await fetch(`/api/pair/status?phoneNumber=${encodeURIComponent(linkedNumber)}`);
        if (!res.ok) return;
        const data = (await res.json()) as {
          connected?: boolean;
          sessionId?: string | null;
        };
        if (data.connected) {
          setConnected(true);
          if (data.sessionId) setSessionId(data.sessionId);
          setStatusNote('Device linked and active.');
        }
      } catch {
        // Ignore transient network polling errors
      }
    }, 3000);

    return () => window.clearInterval(timer);
  }, [linkedNumber, connected]);

  async function readJsonSafe<T>(res: Response): Promise<T> {
    const raw = await res.text();
    try {
      return (raw ? JSON.parse(raw) : {}) as T;
    } catch {
      return {
        error: raw && !raw.trim().startsWith('<') ? raw.slice(0, 180) : `Server error (${res.status})`,
      } as T;
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setStatusNote(null);

    const normalized = normalizePkPreview(phoneNumber);
    if (!normalized || normalized.length < 7) {
      setError('Enter a valid WhatsApp number (e.g. 03299931199 or +923299931199).');
      return;
    }

    setLoading(true);
    setPairingCode(null);
    setRawCode(null);
    setConnected(false);
    setSessionId(null);

    try {
      const res = await fetch('/api/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phoneNumber: normalized }),
      });

      const data = await readJsonSafe<PairResponse>(res);
      if (!res.ok || data.error) {
        throw new Error(data.error || 'Could not generate pairing code.');
      }

      const targetClean = data.cleanNumber || normalized;
      setLinkedNumber(targetClean);

      if (data.alreadyConnected) {
        setConnected(true);
        setSessionId(data.sessionId || null);
        setStatusNote(data.message || `WhatsApp +${targetClean} is already linked.`);
      } else {
        setPairingCode(data.code || 'ZA1D-K1NG');
        setRawCode(data.rawCode || (data.code || 'ZA1DK1NG').replace(/[^A-Z0-9]/gi, ''));
        setStatusNote('Enter this code on WhatsApp within 3 minutes.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to request pairing code.');
    } finally {
      setLoading(false);
    }
  }

  async function handleLogoutAndWipe(targetOverride?: string) {
    const candidate = (targetOverride || linkedNumber || phoneNumber).trim();
    const digits = normalizePkPreview(candidate);
    if (!digits || digits.length < 7) {
      setError('Enter the WhatsApp number you want to log out and wipe before relinking.');
      return;
    }

    setError(null);
    setLoggingOut(true);

    try {
      const res = await fetch('/api/session/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phoneNumber: digits }),
      });

      const data = await readJsonSafe<LogoutSessionResponse>(res);
      if (!res.ok || data.error) {
        throw new Error(data.error || 'Failed to log out and wipe session.');
      }

      const cleanTarget = data.cleanNumber || digits;
      setPairingCode(null);
      setRawCode(null);
      setLinkedNumber(null);
      setConnected(false);
      setSessionId(null);
      if (!phoneNumber.trim()) {
        setPhoneNumber(`+${cleanTarget}`);
      }
      setStatusNote(
        data.message || `Logged out and wiped session for +${cleanTarget}. Ready to link again.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to log out and wipe session.');
    } finally {
      setLoggingOut(false);
    }
  }

  async function copyValue(value: string, target: 'code' | 'session') {
    try {
      await navigator.clipboard.writeText(value);
      if (target === 'code') {
        setCopiedCode(true);
        window.setTimeout(() => setCopiedCode(false), 1800);
      } else {
        setCopiedSession(true);
        window.setTimeout(() => setCopiedSession(false), 1800);
      }
    } catch {
      // Ignore blocked clipboard access
    }
  }

  function handleReset() {
    setPhoneNumber('');
    setPairingCode(null);
    setRawCode(null);
    setLinkedNumber(null);
    setConnected(false);
    setSessionId(null);
    setStatusNote(null);
    setError(null);
  }

  const displayCharacters = (rawCode || pairingCode?.replace(/-/g, '') || '').split('');
  const normalizedPreview = normalizePkPreview(phoneNumber);
  const canLogoutNumber =
    normalizedPreview.length >= 7 || Boolean(linkedNumber || connected || pairingCode);
  const isSettings = currentPath === '/settings';

  return (
    <div className="min-h-screen studio-backdrop text-slate-100 flex flex-col">
      {/* Crisp 3-Zone Top Header */}
      <header className="sticky top-0 z-30 w-full bg-[#090e14]/88 backdrop-blur-md border-b border-white/[0.08]">
        <div
          className={`${
            isSettings ? 'max-w-[1400px]' : 'max-w-6xl'
          } mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4`}
        >
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigateTo('/');
            }}
            className="flex items-center gap-2.5 text-white hover:text-emerald-400 transition-colors whitespace-nowrap shrink-0"
          >
            <span className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Sparkles className="w-4 h-4" aria-hidden="true" />
            </span>
            <span className="flex flex-col leading-none">
              <span className="text-sm font-semibold tracking-tight">ZAID MD</span>
              <span className="text-[11px] text-slate-500 font-medium mt-0.5">Studio Console</span>
            </span>
          </a>

          <div className="hidden md:flex items-center gap-2 text-xs text-slate-400">
            <span className="whitespace-nowrap">ZAID LTD.</span>
            <span className="text-slate-600" aria-hidden="true">/</span>
            <span className="font-mono text-slate-300 whitespace-nowrap">+92 329 9931199</span>
          </div>

          <nav className="flex items-center gap-2 shrink-0">
            <a
              href={isSettings ? '/' : '/settings'}
              onClick={(e) => {
                e.preventDefault();
                navigateTo(isSettings ? '/' : '/settings');
              }}
              className="h-9 px-3.5 text-xs font-medium text-slate-100 bg-[#101722] border border-white/[0.12] rounded-lg hover:bg-[#141d2b] hover:border-white/[0.2] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Settings className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              <span>{isSettings ? 'Pair Bot' : 'Owner Studio'}</span>
            </a>
            <a
              href="https://wa.me/923299931199"
              target="_blank"
              rel="noreferrer"
              className="hidden sm:inline-flex h-9 px-3.5 text-xs font-medium text-slate-300 bg-transparent border border-white/[0.1] rounded-lg hover:text-white hover:border-white/[0.22] transition-colors items-center gap-1 whitespace-nowrap"
            >
              <span>Support</span>
              <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            </a>
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main
        className={`flex-1 w-full ${
          isSettings ? 'max-w-[1400px] px-4 sm:px-6 py-6 sm:py-8' : 'max-w-6xl px-4 sm:px-6 py-10 sm:py-16 flex items-center'
        } mx-auto`}
      >
        {isSettings ? (
          <SettingsPage
            token={settingsToken}
            cleanNumber={settingsNumber}
            onAuthenticated={(tok, num) => {
              setSettingsToken(tok);
              setSettingsNumber(num);
            }}
            onLogout={() => {
              setSettingsToken(null);
              setSettingsNumber(null);
            }}
            onSessionWiped={(wipedClean) => {
              setPairingCode(null);
              setRawCode(null);
              setLinkedNumber(null);
              setConnected(false);
              setSessionId(null);
              setPhoneNumber(`+${wipedClean}`);
              setStatusNote(`Session logged out and wiped for +${wipedClean}. Ready to link again.`);
            }}
          />
        ) : (
          <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-start lg:items-center">
            {/* Editorial Left Column */}
            <section className="lg:col-span-5 space-y-8">
              <div className="space-y-4">
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-emerald-400">
                  WhatsApp Multi-Device Studio
                </p>
                <h1 className="text-3xl sm:text-5xl font-semibold tracking-[-0.03em] text-white leading-[1.08] [text-wrap:balance]">
                  Link, automate &amp; broadcast in full HD.
                </h1>
                <p className="text-sm sm:text-[15px] leading-relaxed text-slate-400 max-w-md">
                  Generate your 8-character WhatsApp pairing code below, then manage live voice/video calls, animated Meta-style menus, and private self-DM call recordings from the Owner Studio.
                </p>
              </div>

              {/* Clean Capability Index */}
              <div className="border-t border-white/[0.08] pt-6 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 gap-4">
                <div className="flex items-start gap-3">
                  <span className="w-8 h-8 rounded-lg studio-well flex items-center justify-center text-emerald-400 shrink-0 mt-0.5">
                    <Video className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <div className="space-y-0.5">
                    <p className="text-sm font-medium text-slate-100">Live Call Media Changer</p>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      Swap videos, images, or audio live mid-call without dropping the connection.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <span className="w-8 h-8 rounded-lg studio-well flex items-center justify-center text-emerald-400 shrink-0 mt-0.5">
                    <Sparkles className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <div className="space-y-0.5">
                    <p className="text-sm font-medium text-slate-100">Typewriter Rich Menus</p>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      Animated Meta-style loading into carousels, rich buttons, tables, and code sheets.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <span className="w-8 h-8 rounded-lg studio-well flex items-center justify-center text-emerald-400 shrink-0 mt-0.5">
                    <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <div className="space-y-0.5">
                    <p className="text-sm font-medium text-slate-100">Private Self-DM Recordings</p>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      Auto-record custom &amp; anti-call streams, deliver to your DM, and erase server copies.
                    </p>
                  </div>
                </div>
              </div>
            </section>

            {/* Primary Pairing Console */}
            <section className="lg:col-span-7">
              <div className="studio-surface rounded-2xl p-6 sm:p-8 space-y-6">
                <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] pb-5">
                  <div className="space-y-1">
                    <h2 className="text-lg font-semibold tracking-tight text-white">
                      Pair your WhatsApp number
                    </h2>
                    <p className="text-xs text-slate-400">
                      Local Pakistani numbers (03XX) normalize automatically to 923XX.
                    </p>
                  </div>
                  <KeyRound className="w-5 h-5 text-slate-500 shrink-0 mt-0.5" aria-hidden="true" />
                </div>

                <form onSubmit={handleSubmit} className="space-y-4">
                  <div className="space-y-2">
                    <label
                      htmlFor="phone-number"
                      className="block text-xs font-medium uppercase tracking-wider text-slate-400"
                    >
                      WhatsApp Mobile Number
                    </label>
                    <div className="relative">
                      <Smartphone
                        className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        id="phone-number"
                        type="tel"
                        inputMode="tel"
                        autoComplete="tel"
                        placeholder="03299931199 or +923299931199"
                        value={phoneNumber}
                        onChange={(e) => setPhoneNumber(e.target.value)}
                        disabled={loading || loggingOut}
                        className="w-full h-12 pl-10 pr-4 studio-well rounded-xl text-sm font-mono text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500/80 transition-colors"
                      />
                    </div>
                    {normalizedPreview.length >= 10 && phoneNumber.trim().startsWith('03') && (
                      <p className="text-xs text-emerald-400/90 font-mono">
                        Normalized target: +{normalizedPreview}
                      </p>
                    )}
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="p-3.5 rounded-xl bg-red-950/45 border border-red-800/60 text-xs text-red-200 leading-relaxed"
                    >
                      {error}
                    </div>
                  )}

                  {statusNote && !pairingCode && !connected && (
                    <div
                      role="status"
                      className="p-3.5 rounded-xl bg-emerald-950/35 border border-emerald-700/50 text-xs text-emerald-200 leading-relaxed"
                    >
                      {statusNote}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      type="submit"
                      disabled={loading || loggingOut}
                      className="flex-1 min-w-[160px] h-11 px-5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-semibold rounded-xl transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap"
                    >
                      {loading ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                          <span>Generating Code...</span>
                        </>
                      ) : (
                        <span>Generate Pairing Code</span>
                      )}
                    </button>

                    {canLogoutNumber && (
                      <button
                        type="button"
                        disabled={loading || loggingOut}
                        onClick={() => handleLogoutAndWipe()}
                        className="h-11 px-4 bg-red-950/35 hover:bg-red-900/45 disabled:opacity-60 border border-red-800/60 text-red-200 text-sm font-medium rounded-xl transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                      >
                        {loggingOut ? (
                          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <LogOut className="w-4 h-4" aria-hidden="true" />
                        )}
                        <span>{loggingOut ? 'Wiping...' : 'Logout'}</span>
                      </button>
                    )}

                    {(pairingCode || connected) && (
                      <button
                        type="button"
                        onClick={handleReset}
                        disabled={loading || loggingOut}
                        className="h-11 px-4 studio-well hover:bg-[#141d2b] text-slate-200 text-sm font-medium rounded-xl transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                      >
                        <RefreshCw className="w-4 h-4" aria-hidden="true" />
                        <span>Reset</span>
                      </button>
                    )}
                  </div>
                </form>

                {/* Pairing Code Output */}
                {(pairingCode || connected) && (
                  <div className="border-t border-white/[0.08] pt-6 space-y-5">
                    {pairingCode && (
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="space-y-0.5">
                            <p className="text-xs font-medium text-slate-300">
                              Pairing Code for <span className="font-mono text-white">+{linkedNumber}</span>
                            </p>
                            {statusNote && (
                              <p className="text-xs text-slate-500">{statusNote}</p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => copyValue(rawCode || pairingCode.replace(/-/g, ''), 'code')}
                            className="h-8 px-3 text-xs font-medium text-slate-200 studio-well hover:bg-[#141d2b] rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                          >
                            {copiedCode ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Copy Code</span>
                              </>
                            )}
                          </button>
                        </div>

                        <div className="grid grid-cols-8 gap-1.5 sm:gap-2">
                          {displayCharacters.map((char, idx) => (
                            <div
                              key={`${char}-${idx}`}
                              className="h-12 sm:h-14 rounded-xl studio-well flex items-center justify-center font-mono text-lg sm:text-xl font-bold text-emerald-400"
                            >
                              {char}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {connected && (
                      <div className="p-4 sm:p-5 rounded-xl bg-emerald-950/28 border border-emerald-700/45 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="space-y-0.5">
                            <p className="text-sm font-semibold text-emerald-300">
                              Connected · <span className="font-mono">+{linkedNumber}</span>
                            </p>
                            {statusNote && (
                              <p className="text-xs text-slate-300">{statusNote}</p>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => navigateTo('/settings')}
                              className="h-8 px-3 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                            >
                              <Settings className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Open Studio</span>
                            </button>
                            {sessionId && (
                              <button
                                type="button"
                                onClick={() => copyValue(sessionId, 'session')}
                                className="h-8 px-3 text-xs font-medium text-emerald-200 bg-emerald-950/60 border border-emerald-700/60 hover:bg-emerald-900/50 rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                              >
                                {copiedSession ? (
                                  <>
                                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>Copied ID</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                                    <span>Copy Session</span>
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                        </div>
                        {sessionId && (
                          <p className="font-mono text-[11px] text-slate-300 break-all studio-well rounded-lg p-3 leading-relaxed">
                            {sessionId}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Concise How-To Footer */}
                <div className="border-t border-white/[0.08] pt-5 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-slate-400">
                  <div>
                    <span className="font-mono text-slate-500 mr-1.5">01</span>
                    Enter number &amp; generate code
                  </div>
                  <div>
                    <span className="font-mono text-slate-500 mr-1.5">02</span>
                    WhatsApp → Linked Devices
                  </div>
                  <div>
                    <span className="font-mono text-slate-500 mr-1.5">03</span>
                    Link with phone number
                  </div>
                </div>
              </div>
            </section>
          </div>
        )}
      </main>

      <footer className="w-full border-t border-white/[0.08]">
        <div
          className={`${
            isSettings ? 'max-w-[1400px]' : 'max-w-6xl'
          } mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500`}
        >
          <span>ZAID MD Studio</span>
          <span className="font-mono">Powered By ZAID LTD. · +92 329 9931199</span>
        </div>
      </footer>
    </div>
  );
}
