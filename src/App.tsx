import { FormEvent, useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Copy,
  KeyRound,
  Loader2,
  LogOut,
  Play,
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

const CAPABILITIES = [
  {
    num: '01',
    title: 'Live Mid-Call Media Changer',
    desc: 'Hot-swap video clips, looped Full HD portraits, or audio tracks while a call is already active without disconnecting.',
    icon: Video,
  },
  {
    num: '02',
    title: 'Meta-Style Typewriter Menus',
    desc: 'Progressive edit reveals glide smoothly into Style 5 carousels, Style 6 rich buttons, tables, and interactive code sheets.',
    icon: Sparkles,
  },
  {
    num: '03',
    title: 'Private Self-DM Recordings',
    desc: 'Capture custom and anti-call streams automatically, send strictly to your linked number DM, and erase local server copies immediately.',
    icon: ShieldCheck,
  },
];

const TYPEWRITER_STAGES = [
  'Initializing studio session...',
  'Loading dual image & video cards...',
  'Composing Style 6 interactive menu...',
];

function MenuPreviewShowcase() {
  const [stage, setStage] = useState(3);
  const [runKey, setRunKey] = useState(0);

  const replay = useCallback(() => {
    setStage(0);
    setRunKey((k) => k + 1);
  }, []);

  useEffect(() => {
    if (stage >= 3) return;
    const delay = stage === 0 ? 480 : stage === 1 ? 520 : 540;
    const id = window.setTimeout(() => setStage((s) => Math.min(3, s + 1)), delay);
    return () => window.clearTimeout(id);
  }, [stage, runKey]);

  return (
    <div className="studio-surface rounded-2xl p-5 sm:p-6 space-y-5 flex flex-col justify-between h-full">
      <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
        <div className="space-y-0.5">
          <h3 className="text-sm font-semibold text-white">Menu Animation Preview</h3>
          <p className="text-xs text-slate-400">How Style 6 menus unfold inside WhatsApp.</p>
        </div>
        <button
          type="button"
          onClick={replay}
          className="h-8 px-3 studio-well hover:border-white/[0.22] text-xs font-medium text-slate-200 rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
        >
          <Play className="w-3 h-3 text-emerald-400" aria-hidden="true" />
          <span>Replay</span>
        </button>
      </div>

      <div className="studio-well rounded-xl p-4 sm:p-5 min-h-[212px] flex flex-col justify-center">
        <AnimatePresence mode="wait">
          {stage < 3 ? (
            <motion.div
              key={`loading-${runKey}-${stage}`}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              className="space-y-3"
            >
              <p className="text-[11px] font-mono text-emerald-400">Step {stage + 1} of 3 · Editing message</p>
              <p className="text-sm font-mono text-slate-200">
                {TYPEWRITER_STAGES[stage]}
                <span className="inline-block w-2 h-4 ml-1 align-middle bg-emerald-400 studio-caret" />
              </p>
              <div className="h-1 w-full bg-white/[0.06] rounded-full overflow-hidden">
                <motion.div
                  className="h-full bg-emerald-500"
                  initial={{ width: `${(stage / 3) * 100}%` }}
                  animate={{ width: `${((stage + 1) / 3) * 100}%` }}
                  transition={{ duration: 0.42, ease: 'easeOut' }}
                />
              </div>
            </motion.div>
          ) : (
            <motion.div
              key={`ready-${runKey}`}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-white">ZAID MD · Rich Command Sheet</p>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Dual cover image &amp; video carousel ready with native interactive actions.
                  </p>
                </div>
                <Sparkles className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
              </div>

              <div className="grid grid-cols-3 gap-2 pt-1 text-center text-xs font-medium">
                <div className="py-2 rounded-lg bg-emerald-500/12 border border-emerald-500/30 text-emerald-200">
                  Live Call
                </div>
                <div className="py-2 rounded-lg bg-white/[0.04] border border-white/[0.09] text-slate-200">
                  Code Sheet
                </div>
                <div className="py-2 rounded-lg bg-white/[0.04] border border-white/[0.09] text-slate-200">
                  Carousel
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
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

  function navigateTo(nextPath: '/' | '/settings', hash?: string) {
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', hash ? `${nextPath}${hash}` : nextPath);
    }
    setCurrentPath(nextPath);
    if (hash) {
      window.setTimeout(() => {
        const el = document.querySelector(hash);
        if (el) el.scrollIntoView({ behavior: 'smooth' });
      }, 60);
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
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
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen studio-backdrop text-slate-100 flex flex-col">
        {/* Clean 3-Zone Top Header */}
        <header className="sticky top-0 z-40 w-full studio-header">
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
              className="flex items-center gap-2.5 text-white hover:text-emerald-300 transition-colors whitespace-nowrap shrink-0"
            >
              <span className="w-2.5 h-2.5 rounded-[3px] bg-emerald-400 shrink-0" aria-hidden="true" />
              <span className="font-display text-[15px] font-semibold tracking-[0.04em]">ZAID MD</span>
            </a>

            <nav className="hidden md:flex items-center gap-7 text-xs font-medium text-slate-400">
              <a
                href="#pair"
                onClick={(e) => {
                  e.preventDefault();
                  navigateTo('/', '#pair');
                }}
                className="hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                Pair Bot
              </a>
              <a
                href="#capabilities"
                onClick={(e) => {
                  e.preventDefault();
                  navigateTo('/', '#capabilities');
                }}
                className="hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                Capabilities
              </a>
              <a
                href="#guide"
                onClick={(e) => {
                  e.preventDefault();
                  navigateTo('/', '#guide');
                }}
                className="hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                How It Works
              </a>
              <a
                href="https://wa.me/923299931199"
                target="_blank"
                rel="noreferrer"
                className="hover:text-white transition-colors inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <span>Support</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
              </a>
            </nav>

            <button
              type="button"
              onClick={() => navigateTo(isSettings ? '/' : '/settings')}
              className="h-9 px-4 text-xs font-semibold text-white studio-btn-primary rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Settings className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isSettings ? 'Pair Bot' : 'Owner Studio'}</span>
            </button>
          </div>
        </header>

        {/* Main Content */}
        <main className="flex-1 w-full">
          {isSettings ? (
            <div className="max-w-[1400px] mx-auto px-4 sm:px-6 py-6 sm:py-8">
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
            </div>
          ) : (
            <>
              {/* Atmospheric Split Hero Band */}
              <section id="pair" className="relative w-full overflow-hidden border-b border-white/[0.07]">
                {/* Generated Obsidian Architectural Glass Backdrop */}
                <div className="absolute inset-0 bg-[#060a0e]" aria-hidden="true">
                  <img
                    src="/src/assets/images/studio_obsidian_hero_1797633226004.jpg"
                    alt=""
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover object-right opacity-55"
                  />
                  <div className="absolute inset-0 bg-gradient-to-r from-[#060a0e] via-[#060a0e]/82 to-[#060a0e]/45" />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#060a0e] via-transparent to-[#060a0e]/55" />
                  <div className="absolute inset-0 studio-grid-lines opacity-60" />
                </div>

                <div className="relative max-w-6xl mx-auto px-4 sm:px-6 py-14 sm:py-20 lg:py-24 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
                  {/* Editorial Hero Left */}
                  <motion.div
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                    className="lg:col-span-6 space-y-7"
                  >
                    <div className="space-y-4">
                      <p className="text-xs font-medium tracking-[0.06em] text-emerald-400">
                        WhatsApp Multi-Device Studio
                      </p>
                      <h1 className="font-display text-4xl sm:text-5xl lg:text-[3.75rem] font-semibold tracking-[-0.035em] text-white leading-[1.04] [text-wrap:balance]">
                        Command WhatsApp in high definition.
                      </h1>
                      <p className="text-sm sm:text-base leading-relaxed text-slate-300/90 max-w-lg">
                        Link your device in seconds with an 8-character pairing code, then orchestrate live voice and video calls, animated Meta-style menus, and private self-DM recordings from one refined console.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => navigateTo('/settings')}
                        className="h-11 px-5 bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.14] text-sm font-medium text-white rounded-xl transition-colors inline-flex items-center gap-2 whitespace-nowrap"
                      >
                        <span>Explore Owner Studio</span>
                        <ArrowRight className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                      </button>
                      <a
                        href="#capabilities"
                        onClick={(e) => {
                          e.preventDefault();
                          navigateTo('/', '#capabilities');
                        }}
                        className="h-11 px-4 text-sm font-medium text-slate-300 hover:text-white transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <span>See capabilities</span>
                      </a>
                    </div>

                    <div className="pt-4 border-t border-white/[0.1] grid grid-cols-3 gap-4 max-w-md text-xs">
                      <div className="space-y-1">
                        <p className="font-medium text-white">1080×1920</p>
                        <p className="text-slate-400">Anti-call visual</p>
                      </div>
                      <div className="space-y-1 border-l border-white/[0.1] pl-4">
                        <p className="font-medium text-white">Style 1 – 6</p>
                        <p className="text-slate-400">Typewriter menus</p>
                      </div>
                      <div className="space-y-1 border-l border-white/[0.1] pl-4">
                        <p className="font-medium text-white">Self-DM Only</p>
                        <p className="text-slate-400">Auto-purge rec</p>
                      </div>
                    </div>
                  </motion.div>

                  {/* Primary Pairing Console Card */}
                  <motion.div
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.3, delay: 0.05, ease: [0.22, 1, 0.36, 1] }}
                    className="lg:col-span-6"
                  >
                    <div className="studio-glass-card rounded-2xl p-6 sm:p-8 space-y-6">
                      <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] pb-5">
                        <div className="space-y-1">
                          <h2 className="font-display text-xl font-semibold tracking-tight text-white">
                            Pair your WhatsApp number
                          </h2>
                          <p className="text-xs text-slate-400">
                            Pakistani numbers (03XX) normalize automatically to 923XX.
                          </p>
                        </div>
                        <KeyRound className="w-5 h-5 text-emerald-400/80 shrink-0 mt-0.5" aria-hidden="true" />
                      </div>

                      <form onSubmit={handleSubmit} className="space-y-4">
                        <div className="space-y-2">
                          <label
                            htmlFor="phone-number"
                            className="block text-xs font-medium text-slate-300"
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
                            <p className="text-xs text-emerald-400 font-mono">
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

                        <div className="flex flex-wrap items-center gap-2.5 pt-1">
                          <button
                            type="submit"
                            disabled={loading || loggingOut}
                            className="flex-1 min-w-[170px] h-11 px-5 studio-btn-primary disabled:opacity-60 disabled:cursor-not-allowed text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 whitespace-nowrap"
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
                              className="h-11 px-4 studio-well hover:border-white/[0.22] text-slate-200 text-sm font-medium rounded-xl transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                            >
                              <RefreshCw className="w-4 h-4" aria-hidden="true" />
                              <span>Reset</span>
                            </button>
                          )}
                        </div>
                      </form>

                      {/* Animated Pairing Code Output */}
                      <AnimatePresence>
                        {(pairingCode || connected) && (
                          <motion.div
                            initial={{ opacity: 0, y: 8 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -4 }}
                            transition={{ duration: 0.2 }}
                            className="border-t border-white/[0.08] pt-6 space-y-5"
                          >
                            {pairingCode && (
                              <div className="space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                  <div className="space-y-0.5">
                                    <p className="text-xs font-medium text-slate-300">
                                      Pairing code for <span className="font-mono text-white">+{linkedNumber}</span>
                                    </p>
                                    {statusNote && (
                                      <p className="text-xs text-slate-400">{statusNote}</p>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => copyValue(rawCode || pairingCode.replace(/-/g, ''), 'code')}
                                    className="h-8 px-3 text-xs font-medium text-slate-200 studio-well hover:border-white/[0.22] rounded-lg inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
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
                                    <motion.div
                                      key={`${char}-${idx}`}
                                      initial={{ opacity: 0, scale: 0.88, y: 6 }}
                                      animate={{ opacity: 1, scale: 1, y: 0 }}
                                      transition={{
                                        duration: 0.18,
                                        delay: idx * 0.03,
                                        ease: [0.22, 1, 0.36, 1],
                                      }}
                                      className="h-12 sm:h-14 rounded-xl bg-black/50 border border-emerald-500/25 flex items-center justify-center font-mono text-lg sm:text-xl font-bold text-emerald-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
                                    >
                                      {char}
                                    </motion.div>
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
                                      className="h-8 px-3 text-xs font-semibold text-white studio-btn-primary rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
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
                          </motion.div>
                        )}
                      </AnimatePresence>

                      <p className="text-[11px] text-slate-400 border-t border-white/[0.08] pt-4 leading-relaxed">
                        Open WhatsApp → Linked Devices → Link with phone number, then enter your 8-character code.
                      </p>
                    </div>
                  </motion.div>
                </div>
              </section>

              {/* Editorial Capabilities Band */}
              <section id="capabilities" className="max-w-6xl mx-auto px-4 sm:px-6 py-20 sm:py-24">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center">
                  <div className="lg:col-span-5">
                    <div className="relative aspect-[4/3] rounded-2xl overflow-hidden bg-[#0a1016] border border-white/[0.1] shadow-[0_28px_60px_-24px_rgba(0,0,0,0.85)]">
                      <img
                        src="/src/assets/images/studio_feature_media_1797633226227.jpg"
                        alt="Precision dark glass and anodized optical lens studio surface"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#060a0e]/90 to-transparent" />
                      <p className="absolute left-5 bottom-4 text-xs font-medium text-slate-200 tracking-wide">
                        Full HD media engine &amp; dual-stream routing
                      </p>
                    </div>
                  </div>

                  <div className="lg:col-span-7 space-y-8">
                    <div className="space-y-3">
                      <p className="text-xs font-medium tracking-[0.06em] text-emerald-400">
                        Studio Capabilities
                      </p>
                      <h2 className="font-display text-3xl sm:text-4xl font-semibold tracking-[-0.03em] text-white leading-[1.1] [text-wrap:balance]">
                        Built for live calls, rich menus, and complete privacy.
                      </h2>
                    </div>

                    <div className="divide-y divide-white/[0.08] border-t border-b border-white/[0.08]">
                      {CAPABILITIES.map((cap) => {
                        const Icon = cap.icon;
                        return (
                          <div key={cap.num} className="py-5 flex items-start gap-5 group">
                            <span className="font-mono text-xs text-emerald-400/80 pt-1 shrink-0">
                              {cap.num}
                            </span>
                            <div className="flex-1 space-y-1 min-w-0">
                              <h3 className="text-base font-semibold text-white group-hover:text-emerald-300 transition-colors">
                                {cap.title}
                              </h3>
                              <p className="text-sm text-slate-400 leading-relaxed">{cap.desc}</p>
                            </div>
                            <Icon
                              className="w-4 h-4 text-slate-500 group-hover:text-emerald-400 transition-colors shrink-0 mt-1"
                              aria-hidden="true"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </section>

              {/* Interactive Menu Preview + How It Works Strip */}
              <section id="guide" className="border-t border-white/[0.07] bg-black/25">
                <div className="max-w-6xl mx-auto px-4 sm:px-6 py-20 sm:py-24 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
                  <div className="lg:col-span-6">
                    <MenuPreviewShowcase />
                  </div>

                  <div className="lg:col-span-6 flex flex-col justify-between space-y-8 py-1">
                    <div className="space-y-3">
                      <p className="text-xs font-medium tracking-[0.06em] text-emerald-400">
                        Quick Setup
                      </p>
                      <h2 className="font-display text-3xl sm:text-4xl font-semibold tracking-[-0.03em] text-white leading-[1.1]">
                        Ready in three simple steps.
                      </h2>
                    </div>

                    <div className="space-y-5">
                      <div className="flex items-start gap-4">
                        <span className="font-mono text-xs text-slate-500 pt-0.5 shrink-0">01</span>
                        <div className="space-y-0.5">
                          <p className="text-sm font-semibold text-white">Generate your pairing code</p>
                          <p className="text-xs text-slate-400 leading-relaxed">
                            Enter your local 03XX or international number above to receive an 8-character code.
                          </p>
                        </div>
                      </div>
                      <div className="flex items-start gap-4">
                        <span className="font-mono text-xs text-slate-500 pt-0.5 shrink-0">02</span>
                        <div className="space-y-0.5">
                          <p className="text-sm font-semibold text-white">Link from WhatsApp mobile</p>
                          <p className="text-xs text-slate-400 leading-relaxed">
                            Tap Linked Devices → Link with phone number, then type your generated code.
                          </p>
                        </div>
                      </div>
                      <div className="flex items-start gap-4">
                        <span className="font-mono text-xs text-slate-500 pt-0.5 shrink-0">03</span>
                        <div className="space-y-0.5">
                          <p className="text-sm font-semibold text-white">Customize inside Owner Studio</p>
                          <p className="text-xs text-slate-400 leading-relaxed">
                            Upload dual menu media, configure your Full HD anti-call loop, and manage live calls effortlessly.
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={() => navigateTo('/', '#pair')}
                        className="h-10 px-5 studio-btn-primary text-xs font-semibold text-white rounded-xl inline-flex items-center gap-2 whitespace-nowrap"
                      >
                        <span>Start Pairing</span>
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              </section>
            </>
          )}
        </main>

        {/* Minimalist Footer */}
        <footer className="w-full border-t border-white/[0.07] bg-[#05080c]">
          <div
            className={`${
              isSettings ? 'max-w-[1400px]' : 'max-w-6xl'
            } mx-auto px-4 sm:px-6 py-5 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500`}
          >
            <div className="flex items-center gap-2.5 text-slate-400">
              <span className="w-2 h-2 rounded-[2px] bg-emerald-500/80" aria-hidden="true" />
              <span className="font-display font-medium tracking-wide text-slate-200">ZAID MD</span>
            </div>
            <span className="font-mono">Powered By ZAID LTD. · +92 329 9931199</span>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}
