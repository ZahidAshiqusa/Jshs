import { FormEvent, useEffect, useState } from 'react';
import { Check, Copy, Loader2, LogOut, RefreshCw, Settings, Smartphone } from 'lucide-react';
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
      return { error: raw && !raw.trim().startsWith('<') ? raw.slice(0, 180) : `Server error (${res.status})` } as T;
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setStatusNote(null);

    const digits = phoneNumber.replace(/\D/g, '');
    if (!digits || digits.length < 7) {
      setError('Enter a valid WhatsApp number with country code (for example, +923299931199).');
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
        body: JSON.stringify({ phoneNumber: phoneNumber.trim() }),
      });

      const data = await readJsonSafe<PairResponse>(res);
      if (!res.ok || data.error) {
        throw new Error(data.error || 'Could not generate pairing code.');
      }

      const targetClean = data.cleanNumber || digits;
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
    const digits = candidate.replace(/\D/g, '');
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
        body: JSON.stringify({ phoneNumber: candidate }),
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
      // Clipboard fallback ignored if blocked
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
  const canLogoutNumber =
    phoneNumber.replace(/\D/g, '').length >= 7 || Boolean(linkedNumber || connected || pairingCode);

  return (
    <div className="min-h-screen bg-[#0b1118] text-slate-100 flex flex-col justify-between">
      <header className="w-full border-b border-slate-800/80">
        <div className="max-w-5xl mx-auto px-6 py-4 flex items-center justify-between gap-4 sm:gap-8">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigateTo('/');
            }}
            className="text-lg font-semibold tracking-tight text-white whitespace-nowrap shrink-0 hover:text-emerald-400 transition-colors"
          >
            ZAID MD
          </a>
          <div className="hidden sm:flex items-center gap-3 text-xs text-slate-400">
            <span className="whitespace-nowrap">ZAID LTD.</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono whitespace-nowrap">+923299931199</span>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <a
              href={currentPath === '/settings' ? '/' : '/settings'}
              onClick={(e) => {
                e.preventDefault();
                navigateTo(currentPath === '/settings' ? '/' : '/settings');
              }}
              className="px-3.5 py-2 text-xs font-medium text-slate-100 bg-slate-900 border border-slate-700 rounded-lg hover:bg-slate-800 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Settings className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              <span>{currentPath === '/settings' ? 'Pair Bot' : 'Settings'}</span>
            </a>
            <a
              href="https://wa.me/923299931199"
              target="_blank"
              rel="noreferrer"
              className="px-3.5 py-2 text-xs font-medium text-slate-100 bg-slate-900 border border-slate-700 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              Contact Owner
            </a>
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        {currentPath === '/settings' ? (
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
        <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <section className="lg:col-span-5 space-y-6">
            <div className="space-y-3">
              <p className="text-xs font-medium text-emerald-400 tracking-wide">
                WhatsApp Multi-Device Pairing
              </p>
              <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-white [text-wrap:balance]">
                Link your number to ZAID MD
              </h1>
              <p className="text-sm leading-relaxed text-slate-400">
                Enter your mobile number with country code to generate a WhatsApp pairing code and activate your ZAID~ session.
              </p>
            </div>

            <div className="border-t border-slate-800 pt-5 space-y-3 text-sm text-slate-300">
              <p className="font-medium text-slate-200">How to link your device</p>
              <ol className="space-y-2 text-slate-400 text-[13px] leading-relaxed">
                <li>1. Enter your WhatsApp number with country code and select Pair Bot.</li>
                <li>2. Open WhatsApp on your phone, tap Linked Devices, then Link a Device.</li>
                <li>3. Choose Link with phone number instead and enter the pairing code.</li>
                <li>4. Need to relink? Click Logout to wipe the saved session for that number.</li>
              </ol>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>Powered By ZAID LTD.</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">+923299931199</span>
            </div>
          </section>

          <section className="lg:col-span-7">
            <div className="bg-[#121a24] border border-slate-800 rounded-xl p-6 sm:p-8 space-y-6">
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-2">
                  <label
                    htmlFor="phone-number"
                    className="block text-sm font-medium text-slate-200"
                  >
                    Mobile Number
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
                      placeholder="+923299931199"
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      disabled={loading || loggingOut}
                      className="w-full h-12 pl-10 pr-4 bg-[#0b1118] border border-slate-700 rounded-lg text-sm font-mono text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 transition-colors"
                    />
                  </div>
                  <p className="text-xs text-slate-500">
                    Include your country code without spaces, such as 923299931199.
                  </p>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="p-3.5 rounded-lg bg-red-950/50 border border-red-800/70 text-xs text-red-200 leading-relaxed"
                  >
                    {error}
                  </div>
                )}

                {statusNote && !pairingCode && !connected && (
                  <div
                    role="status"
                    className="p-3.5 rounded-lg bg-emerald-950/40 border border-emerald-700/60 text-xs text-emerald-200 leading-relaxed"
                  >
                    {statusNote}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="submit"
                    disabled={loading || loggingOut}
                    className="flex-1 min-w-[140px] h-11 px-5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                        <span>Generating Code...</span>
                      </>
                    ) : (
                      <span>Pair Bot</span>
                    )}
                  </button>

                  {canLogoutNumber && (
                    <button
                      type="button"
                      disabled={loading || loggingOut}
                      onClick={() => handleLogoutAndWipe()}
                      title="Log out WhatsApp and wipe saved session for this number to relink"
                      className="h-11 px-4 bg-red-950/40 hover:bg-red-900/50 disabled:opacity-60 border border-red-800/70 text-red-200 text-sm font-medium rounded-lg transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                    >
                      {loggingOut ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                          <span>Wiping...</span>
                        </>
                      ) : (
                        <>
                          <LogOut className="w-4 h-4" aria-hidden="true" />
                          <span>Logout</span>
                        </>
                      )}
                    </button>
                  )}

                  {(pairingCode || connected) && (
                    <button
                      type="button"
                      onClick={handleReset}
                      disabled={loading || loggingOut}
                      className="h-11 px-4 bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-sm font-medium rounded-lg transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                    >
                      <RefreshCw className="w-4 h-4" aria-hidden="true" />
                      <span>Reset</span>
                    </button>
                  )}
                </div>
              </form>

              {(pairingCode || connected) && (
                <div className="border-t border-slate-800 pt-6 space-y-5">
                  {pairingCode && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-4">
                        <div>
                          <p className="text-xs font-medium text-slate-400">
                            Pairing Code for +{linkedNumber}
                          </p>
                          {statusNote && (
                            <p className="text-xs text-slate-500 mt-0.5">{statusNote}</p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => copyValue(rawCode || pairingCode.replace(/-/g, ''), 'code')}
                          className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-900 border border-slate-700 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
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
                            className="h-12 sm:h-14 rounded-lg bg-[#0b1118] border border-slate-700 flex items-center justify-center font-mono text-lg sm:text-xl font-bold text-emerald-400"
                          >
                            {char}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {connected && (
                    <div className="p-4 rounded-lg bg-emerald-950/35 border border-emerald-800/60 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-0.5">
                          <p className="text-sm font-medium text-emerald-300">
                            Linked Successfully · +{linkedNumber}
                          </p>
                          {statusNote && (
                            <p className="text-xs text-slate-300">{statusNote}</p>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {sessionId && (
                            <button
                              type="button"
                              onClick={() => copyValue(sessionId, 'session')}
                              className="px-3 py-1.5 text-xs font-medium text-emerald-200 bg-emerald-950/70 border border-emerald-700/70 hover:bg-emerald-900/60 rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                            >
                              {copiedSession ? (
                                <>
                                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Copied ID</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Copy Session ID</span>
                                </>
                              )}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={loggingOut}
                            onClick={() => handleLogoutAndWipe(linkedNumber || undefined)}
                            className="px-3 py-1.5 text-xs font-medium text-red-200 bg-red-950/60 border border-red-800/70 hover:bg-red-900/60 disabled:opacity-60 rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                          >
                            {loggingOut ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            <span>Logout &amp; Relink</span>
                          </button>
                        </div>
                      </div>
                      {sessionId && (
                        <p className="font-mono text-xs text-slate-300 break-all bg-[#0b1118] border border-slate-800 rounded-md p-3">
                          {sessionId}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>
        </div>
        )}
      </main>

      <footer className="w-full border-t border-slate-800/80">
        <div className="max-w-5xl mx-auto px-6 py-4 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <span>ZAID MD</span>
          <span>Powered By ZAID LTD. · +923299931199</span>
        </div>
      </footer>
    </div>
  );
}
