import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  ArrowDownRight,
  Minus,
  RefreshCw,
  Volume2,
  VolumeX,
  Search,
  Copy,
  Check,
  Clock,
  ChevronRight,
} from 'lucide-react';
import SignalDetailDrawer, { type SignalItem } from './SignalDetailDrawer';

interface HistorySummary {
  total: number;
  settled: number;
  pending: number;
  wins: number;
  losses: number;
  doji: number;
  rawWinRate: number | null;
  galeRecovered: number;
  galeLosses: number;
  galePending: number;
  recoveryWinRate: number | null;
}

interface SignalsResponse {
  ok: boolean;
  timeframe: '1m' | '5m';
  cycleId: number;
  serverTime: number;
  lastUpdatedAt: number | null;
  nextRefreshAt: number;
  nextCandleAt: number;
  candleDurationMs: number;
  refreshing: boolean;
  error: string | null;
  counts: {
    total: number;
    livePairs: number;
    active: number;
    strong: number;
    call: number;
    put: number;
    wait: number;
  };
  accuracy: HistorySummary;
  sources: {
    twelveDataConfigured: boolean;
    forexMarketOpen: boolean;
    rateLimitedUntil: number | null;
    twelveDataCallsToday: number;
    twelveDataCallsThisMin: number;
    binanceActivePairs: number;
    krakenActivePairs: number;
    twelveDataActivePairs: number;
  };
  signals: SignalItem[];
}

interface HistoryRecord {
  key: string;
  pairId: string;
  symbol: string;
  group: string;
  decimals: number;
  source: string;
  timeframe: '1m' | '5m';
  direction: 'CALL' | 'PUT';
  strength: 'Strong' | 'Moderate' | 'Weak';
  score: number;
  entryPrice: number;
  closePrice: number | null;
  entryTime: number;
  expiryTime: number;
  result: 'PENDING' | 'WIN' | 'LOSS' | 'DOJI';
  galeResult: string;
  galeClosePrice: number | null;
  summaryTriggers: string[];
  mtfBias: string;
}

interface HistoryResponse {
  ok: boolean;
  timeframe: string;
  summary: HistorySummary;
  records: HistoryRecord[];
}

type CategoryFilter = 'all' | 'strong' | 'forex' | 'crypto';
type HistoryFilter = 'all' | 'win' | 'loss' | 'pending';

function fmtPrice(value: number | null | undefined, decimals: number): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return value.toFixed(decimals);
}

function fmtClock(ts: number | null | undefined, tzMode: 'PKT' | 'UTC'): string {
  if (!ts) return '—';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: tzMode === 'PKT' ? 'Asia/Karachi' : 'UTC',
    }).format(new Date(ts));
  } catch {
    return '—';
  }
}

function fmtCountdown(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function playStrongSignalChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.09);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.3);
  } catch {
    // Audio playback blocked by browser autoplay policy
  }
}

function directionTone(dir: 'CALL' | 'PUT' | 'WAIT'): string {
  if (dir === 'CALL') return 'text-[#0E6B47] dark:text-[#5FD1A2]';
  if (dir === 'PUT') return 'text-[#B91C1C] dark:text-[#FCA5A5]';
  return 'text-[var(--ink-muted)]';
}

export default function SignalsPage() {
  const [timeframe, setTimeframe] = useState<'1m' | '5m'>('1m');
  const [tzMode, setTzMode] = useState<'PKT' | 'UTC'>('PKT');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [soundEnabled, setSoundEnabled] = useState(false);

  const [data, setData] = useState<SignalsResponse | null>(null);
  const [historyData, setHistoryData] = useState<HistoryResponse | null>(null);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [selectedPairId, setSelectedPairId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [clockOffsetMs, setClockOffsetMs] = useState(0);

  const lastChimedCycleRef = useRef<number>(0);

  const loadSignals = useCallback(
    async ({ manual = false }: { manual?: boolean } = {}) => {
      if (manual) setRefreshing(true);
      try {
        const [sigRes, histRes] = await Promise.all([
          fetch(`/api/signals?timeframe=${timeframe}`),
          fetch(`/api/signals/history?timeframe=${timeframe}&limit=60`),
        ]);
        if (!sigRes.ok) throw new Error(`Signals feed returned HTTP ${sigRes.status}`);
        const sigJson = (await sigRes.json()) as SignalsResponse;
        setData(sigJson);
        setError(null);
        if (sigJson.serverTime) {
          setClockOffsetMs(sigJson.serverTime - Date.now());
        }
        if (histRes.ok) {
          const histJson = (await histRes.json()) as HistoryResponse;
          setHistoryData(histJson);
        }
        // Optional chime only when user enabled sound and a fresh cycle has a Strong setup
        if (
          soundEnabled &&
          sigJson.cycleId > lastChimedCycleRef.current &&
          lastChimedCycleRef.current > 0 &&
          sigJson.counts.strong > 0
        ) {
          playStrongSignalChime();
        }
        if (sigJson.cycleId > 0) {
          lastChimedCycleRef.current = sigJson.cycleId;
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to fetch live market signals.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [timeframe, soundEnabled]
  );

  // Initial load + switch on timeframe change
  useEffect(() => {
    setLoading(true);
    loadSignals();
  }, [loadSignals]);

  // 1-second countdown tick + auto-sync right after each minute boundary
  useEffect(() => {
    const interval = window.setInterval(() => {
      const current = Date.now() + clockOffsetMs;
      setNowMs(current);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [clockOffsetMs]);

  useEffect(() => {
    const poll = window.setInterval(() => {
      loadSignals();
    }, 15000);
    return () => window.clearInterval(poll);
  }, [loadSignals]);

  const handleCopySignal = useCallback(
    async (sig: SignalItem) => {
      const windowLabel = `${fmtClock(sig.entryTime, tzMode)}–${fmtClock(sig.expiryTime, tzMode)} ${tzMode}`;
      const text = `${sig.symbol} · ${sig.direction} · ${sig.timeframe} · ${sig.score}% (${sig.strength}) · Entry ${fmtPrice(sig.entryPrice, sig.decimals)} · ${windowLabel}`;
      try {
        await navigator.clipboard.writeText(text);
        setCopiedId(sig.id);
        window.setTimeout(() => setCopiedId((prev) => (prev === sig.id ? null : prev)), 1800);
      } catch {
        // Ignore clipboard denial in restricted iframe
      }
    },
    [tzMode]
  );

  const countdownMs = data ? Math.max(0, data.nextCandleAt - nowMs) : 0;

  const topSpotlight = useMemo(() => {
    const list = data?.signals || [];
    return list.filter((s) => s.hasLiveData && (s.direction === 'CALL' || s.direction === 'PUT')).slice(0, 3);
  }, [data]);

  const filteredSignals = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (data?.signals || []).filter((sig) => {
      if (category === 'strong' && sig.strength !== 'Strong') return false;
      if (category === 'forex' && sig.group !== 'forex' && sig.group !== 'commodity') return false;
      if (category === 'crypto' && sig.group !== 'crypto') return false;
      if (q) {
        return (
          sig.symbol.toLowerCase().includes(q) ||
          sig.name.toLowerCase().includes(q) ||
          sig.source.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [data, category, searchQuery]);

  const filteredHistory = useMemo(() => {
    const recs = historyData?.records || [];
    return recs.filter((r) => {
      if (historyFilter === 'win') return r.result === 'WIN';
      if (historyFilter === 'loss') return r.result === 'LOSS';
      if (historyFilter === 'pending') return r.result === 'PENDING';
      return true;
    });
  }, [historyData, historyFilter]);

  const selectedSignal = useMemo(() => {
    if (!selectedPairId || !data) return null;
    return data.signals.find((s) => s.id === selectedPairId) || null;
  }, [selectedPairId, data]);

  const acc = historyData?.summary || data?.accuracy;

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-8">
      {/* Header & Live Toolbar */}
      <section className="space-y-4 border-b border-[var(--border-hairline)] pb-6">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
          <div className="space-y-1.5">
            <p className="text-xs text-[var(--ink-secondary)]">
              Live market scanner · No login required · Updates every minute
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[var(--ink-primary)] tracking-tight text-balance">
              Trading Signals Board
            </h1>
            <p className="text-sm text-[var(--ink-secondary)] max-w-[66ch]">
              Strongest multi-indicator setups appear first using 8 technical factors and 5m trend confirmation.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Next Candle Countdown */}
            <div className="swiss-surface h-10 px-3.5 rounded-md inline-flex items-center gap-2 text-xs">
              <Clock className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
              <span className="text-[var(--ink-secondary)] whitespace-nowrap">Next {timeframe}</span>
              <span className="font-mono tabular-nums font-bold text-[var(--ink-primary)]">
                {data ? fmtCountdown(countdownMs) : '--:--'}
              </span>
            </div>

            {/* Timeframe Segmented Control */}
            <div className="flex items-center p-1 rounded-md bg-[var(--bg-well)] h-10">
              {(['1m', '5m'] as const).map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setTimeframe(tf)}
                  className={`px-3 h-8 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    timeframe === tf
                      ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-sm'
                      : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>

            {/* Timezone Toggle */}
            <button
              type="button"
              onClick={() => setTzMode((z) => (z === 'PKT' ? 'UTC' : 'PKT'))}
              className="swiss-btn-secondary h-10 px-3 rounded-md text-xs font-mono whitespace-nowrap shrink-0 cursor-pointer"
              title="Switch display timezone"
            >
              {tzMode}
            </button>

            {/* Sound Alert Toggle */}
            <button
              type="button"
              onClick={() => setSoundEnabled((s) => !s)}
              aria-label={soundEnabled ? 'Mute strong signal alerts' : 'Enable strong signal alerts'}
              className={`h-10 px-3 rounded-md border text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                soundEnabled
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium'
                  : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--ink-secondary)] hover:bg-[var(--bg-well)]'
              }`}
            >
              {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{soundEnabled ? 'Sound on' : 'Sound off'}</span>
            </button>

            {/* Manual Refresh */}
            <button
              type="button"
              onClick={() => loadSignals({ manual: true })}
              disabled={refreshing}
              className="swiss-btn-secondary h-10 px-3.5 rounded-md text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Honest Source & OTC Disclosure Row (clean unboxed text) */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--ink-muted)]">
          <span>
            Twelve Data:{' '}
            <strong className="font-medium text-[var(--ink-secondary)]">
              {data?.sources.twelveDataConfigured
                ? `Active (${data.sources.twelveDataActivePairs} pairs · ${data.sources.twelveDataCallsToday}/750 daily credits)`
                : 'Not configured (using live Binance & Kraken public feeds)'}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Active pairs:{' '}
            <strong className="font-mono tabular-nums font-medium text-[var(--ink-secondary)]">
              {data ? `${data.counts.livePairs}/${data.counts.total}` : '—'}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Last update:{' '}
            <strong className="font-mono tabular-nums font-medium text-[var(--ink-secondary)]">
              {data?.lastUpdatedAt ? `${fmtClock(data.lastUpdatedAt, tzMode)} ${tzMode}` : 'Warming up'}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span className="text-[var(--ink-secondary)]">
            Quotex OTC prices are broker-synthesized with no public API; signals reflect real market feeds with verified outcomes.
          </span>
        </div>
      </section>

      {error && (
        <div className="rounded-lg border border-[var(--danger-border)] bg-[var(--danger-bg)] px-4 py-3 text-xs text-[var(--danger-text)] flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => loadSignals({ manual: true })}
            className="underline font-medium whitespace-nowrap cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Top 3 Strongest Signals Spotlight */}
      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="font-display text-lg font-semibold text-[var(--ink-primary)]">
            Strongest active setups
          </h2>
          <span className="text-xs text-[var(--ink-muted)] font-mono tabular-nums">
            {data ? `${data.counts.strong} strong · ${data.counts.call} call · ${data.counts.put} put` : 'Loading'}
          </span>
        </div>

        {loading && !data ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[0, 1, 2].map((idx) => (
              <div key={idx} className="swiss-surface rounded-lg p-5 h-[164px] animate-pulse" />
            ))}
          </div>
        ) : topSpotlight.length === 0 ? (
          <div className="swiss-surface rounded-lg p-6 text-sm text-[var(--ink-secondary)]">
            No directional setups passed the 8-factor quality gate on this candle yet. Choppy or low-volume pairs are intentionally held at WAIT until confluence aligns.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {topSpotlight.map((sig, idx) => (
              <div
                key={sig.id}
                className="swiss-surface rounded-lg p-5 flex flex-col justify-between gap-4 hover:border-[var(--border-strong)] transition-colors"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs text-[var(--ink-muted)]">
                      #{idx + 1} · {sig.source} · {sig.strength}
                    </p>
                    <h3 className="font-display text-lg font-bold text-[var(--ink-primary)] tracking-tight mt-0.5">
                      {sig.symbol}
                    </h3>
                  </div>
                  <div className={`text-right shrink-0 ${directionTone(sig.direction)}`}>
                    <div className="inline-flex items-center gap-0.5 font-display text-base font-bold">
                      {sig.direction === 'CALL' ? (
                        <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <ArrowDownRight className="w-4 h-4" aria-hidden="true" />
                      )}
                      <span>{sig.direction}</span>
                    </div>
                    <p className="font-mono tabular-nums text-xs font-semibold">{sig.score}% score</p>
                  </div>
                </div>

                <div className="space-y-1">
                  <p className="text-xs text-[var(--ink-secondary)] truncate">
                    {sig.summaryTriggers.join(' · ')}
                  </p>
                  <p className="text-xs font-mono tabular-nums text-[var(--ink-muted)]">
                    Entry {fmtPrice(sig.entryPrice, sig.decimals)} · {fmtClock(sig.entryTime, tzMode)}–
                    {fmtClock(sig.expiryTime, tzMode)} {tzMode}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 pt-3 border-t border-[var(--border-hairline)]">
                  <button
                    type="button"
                    onClick={() => setSelectedPairId(sig.id)}
                    className="text-xs font-medium text-[var(--ink-primary)] hover:text-[var(--accent-text)] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>Chart & indicators</span>
                    <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopySignal(sig)}
                    className="text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] inline-flex items-center gap-1 cursor-pointer"
                  >
                    {copiedId === sig.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#0E6B47] dark:text-[#5FD1A2]" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Ranked Scanner Table */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 rounded-md bg-[var(--bg-well)] overflow-x-auto">
            {(
              [
                ['all', 'All pairs'],
                ['strong', 'Strong only'],
                ['forex', 'Forex & gold'],
                ['crypto', 'Crypto 24/7'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setCategory(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  category === key
                    ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-sm'
                    : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search
              className="w-3.5 h-3.5 text-[var(--ink-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter pair (e.g. BTC, EUR)"
              aria-label="Filter trading pairs"
              className="swiss-input w-full h-9 pl-8 pr-3 rounded-md text-xs"
            />
          </div>
        </div>

        <div className="swiss-surface rounded-lg overflow-hidden">
          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] text-xs font-medium text-[var(--ink-muted)] bg-[var(--bg-canvas)]">
                  <th className="py-2.5 px-4">Pair</th>
                  <th className="py-2.5 px-4">Signal</th>
                  <th className="py-2.5 px-4">Strength</th>
                  <th className="py-2.5 px-4 text-right">Score</th>
                  <th className="py-2.5 px-4 text-right">Entry</th>
                  <th className="py-2.5 px-4">5m bias</th>
                  <th className="py-2.5 px-4">Key trigger</th>
                  <th className="py-2.5 px-4 text-right">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)] text-sm">
                {loading && !data ? (
                  [0, 1, 2, 3, 4, 5].map((i) => (
                    <tr key={i}>
                      <td colSpan={8} className="py-3.5 px-4">
                        <div className="h-4 bg-[var(--bg-well)] rounded animate-pulse w-full" />
                      </td>
                    </tr>
                  ))
                ) : filteredSignals.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 px-4 text-center text-xs text-[var(--ink-muted)]">
                      No pairs match the current filter.
                    </td>
                  </tr>
                ) : (
                  filteredSignals.map((sig) => (
                    <tr
                      key={sig.id}
                      onClick={() => setSelectedPairId(sig.id)}
                      className="h-11 hover:bg-[var(--bg-well)] transition-colors cursor-pointer"
                    >
                      <td className="px-4 font-medium text-[var(--ink-primary)] whitespace-nowrap">
                        {sig.symbol}
                      </td>
                      <td className={`px-4 font-semibold whitespace-nowrap ${directionTone(sig.direction)}`}>
                        <span className="inline-flex items-center gap-1 text-xs">
                          {sig.direction === 'CALL' && <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />}
                          {sig.direction === 'PUT' && <ArrowDownRight className="w-3.5 h-3.5" aria-hidden="true" />}
                          {sig.direction === 'WAIT' && <Minus className="w-3.5 h-3.5" aria-hidden="true" />}
                          {sig.direction}
                        </span>
                      </td>
                      <td className="px-4 text-xs text-[var(--ink-secondary)] whitespace-nowrap">
                        {sig.hasLiveData ? sig.strength : '—'}
                      </td>
                      <td className="px-4 text-right font-mono tabular-nums font-semibold text-xs text-[var(--ink-primary)] whitespace-nowrap">
                        {sig.hasLiveData ? `${sig.score}%` : '—'}
                      </td>
                      <td className="px-4 text-right font-mono tabular-nums text-xs text-[var(--ink-primary)] whitespace-nowrap">
                        {fmtPrice(sig.entryPrice, sig.decimals)}
                      </td>
                      <td className="px-4 text-xs text-[var(--ink-secondary)] whitespace-nowrap">
                        {sig.mtfBias === 'BULLISH' ? 'Bullish' : sig.mtfBias === 'BEARISH' ? 'Bearish' : 'Neutral'}
                      </td>
                      <td className="px-4 text-xs text-[var(--ink-secondary)] max-w-[260px] truncate">
                        {sig.summaryTriggers.join(' · ')}
                      </td>
                      <td className="px-4 text-right text-xs text-[var(--ink-muted)] whitespace-nowrap">
                        {sig.source}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile Stacked List */}
          <div className="md:hidden divide-y divide-[var(--border-hairline)]">
            {loading && !data ? (
              [0, 1, 2, 3].map((i) => (
                <div key={i} className="p-4 h-20 animate-pulse bg-[var(--bg-surface)]" />
              ))
            ) : filteredSignals.length === 0 ? (
              <p className="p-6 text-center text-xs text-[var(--ink-muted)]">
                No pairs match the current filter.
              </p>
            ) : (
              filteredSignals.map((sig) => (
                <button
                  key={sig.id}
                  type="button"
                  onClick={() => setSelectedPairId(sig.id)}
                  className="w-full text-left p-4 hover:bg-[var(--bg-well)] transition-colors flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-display font-semibold text-sm text-[var(--ink-primary)]">
                        {sig.symbol}
                      </span>
                      <span className="text-xs text-[var(--ink-muted)]">{sig.source}</span>
                    </div>
                    <p className="text-xs text-[var(--ink-secondary)] truncate">
                      {sig.summaryTriggers.join(' · ')}
                    </p>
                    <p className="text-xs font-mono tabular-nums text-[var(--ink-muted)]">
                      Entry {fmtPrice(sig.entryPrice, sig.decimals)} · 5m {sig.mtfBias.toLowerCase()}
                    </p>
                  </div>
                  <div className={`text-right shrink-0 ${directionTone(sig.direction)}`}>
                    <p className="inline-flex items-center gap-0.5 text-sm font-bold">
                      {sig.direction === 'CALL' && <ArrowUpRight className="w-4 h-4" aria-hidden="true" />}
                      {sig.direction === 'PUT' && <ArrowDownRight className="w-4 h-4" aria-hidden="true" />}
                      {sig.direction === 'WAIT' && <Minus className="w-4 h-4" aria-hidden="true" />}
                      {sig.direction}
                    </p>
                    <p className="font-mono tabular-nums text-xs text-[var(--ink-primary)]">
                      {sig.hasLiveData ? `${sig.score}%` : '—'}
                    </p>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      </section>

      {/* Verified Live Outcome History */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-[var(--ink-primary)]">
              Verified live outcomes ({timeframe})
            </h2>
            <p className="text-xs text-[var(--ink-secondary)] mt-0.5">
              Every Moderate and Strong setup is logged automatically and graded on the next real candle close.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 rounded-md bg-[var(--bg-well)] self-start sm:self-auto">
            {(
              [
                ['all', 'All'],
                ['win', 'Wins'],
                ['loss', 'Losses'],
                ['pending', 'Pending'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setHistoryFilter(k)}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  historyFilter === k
                    ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-sm'
                    : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="swiss-surface rounded-lg p-4">
            <p className="text-xs text-[var(--ink-muted)]">Raw win rate</p>
            <p className="font-mono tabular-nums text-2xl font-bold text-[var(--ink-primary)] mt-1">
              {acc?.rawWinRate !== null && acc?.rawWinRate !== undefined ? `${acc.rawWinRate.toFixed(1)}%` : '—'}
            </p>
            <p className="text-xs text-[var(--ink-secondary)] mt-0.5">
              First candle only (no recovery)
            </p>
          </div>
          <div className="swiss-surface rounded-lg p-4">
            <p className="text-xs text-[var(--ink-muted)]">Settled trades</p>
            <p className="font-mono tabular-nums text-2xl font-bold text-[var(--ink-primary)] mt-1">
              {acc ? acc.settled : 0}
            </p>
            <p className="text-xs text-[var(--ink-secondary)] mt-0.5 font-mono tabular-nums">
              {acc ? `${acc.pending} pending · ${acc.doji} doji` : '—'}
            </p>
          </div>
          <div className="swiss-surface rounded-lg p-4">
            <p className="text-xs text-[var(--ink-muted)]">Wins / Losses</p>
            <p className="font-mono tabular-nums text-2xl font-bold text-[var(--ink-primary)] mt-1">
              {acc ? `${acc.wins} / ${acc.losses}` : '0 / 0'}
            </p>
            <p className="text-xs text-[var(--ink-secondary)] mt-0.5">Graded against real close</p>
          </div>
          <div className="swiss-surface rounded-lg p-4">
            <p className="text-xs text-[var(--ink-muted)]">1-step recovery</p>
            <p className="font-mono tabular-nums text-2xl font-bold text-[var(--ink-primary)] mt-1">
              {acc?.recoveryWinRate !== null && acc?.recoveryWinRate !== undefined
                ? `${acc.recoveryWinRate.toFixed(1)}%`
                : '—'}
            </p>
            <p className="text-xs text-[var(--ink-secondary)] mt-0.5 font-mono tabular-nums">
              {acc ? `${acc.galeRecovered} recovered · ${acc.galeLosses} missed` : 'Tracked separately'}
            </p>
          </div>
        </div>

        <div className="swiss-surface rounded-lg overflow-hidden">
          {filteredHistory.length === 0 ? (
            <p className="p-6 text-center text-xs text-[var(--ink-muted)]">
              No {historyFilter === 'all' ? '' : `${historyFilter} `}signals logged for {timeframe} yet. As candles close each minute, results appear here automatically.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] text-xs font-medium text-[var(--ink-muted)] bg-[var(--bg-canvas)]">
                    <th className="py-2.5 px-4">Window ({tzMode})</th>
                    <th className="py-2.5 px-4">Pair</th>
                    <th className="py-2.5 px-4">Side</th>
                    <th className="py-2.5 px-4 text-right">Score</th>
                    <th className="py-2.5 px-4 text-right">Entry</th>
                    <th className="py-2.5 px-4 text-right">Close</th>
                    <th className="py-2.5 px-4 text-right">Outcome</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)] text-xs">
                  {filteredHistory.map((h) => {
                    const outColor =
                      h.result === 'WIN'
                        ? 'text-[#0E6B47] dark:text-[#5FD1A2] font-semibold'
                        : h.result === 'LOSS'
                          ? 'text-[#B91C1C] dark:text-[#FCA5A5] font-semibold'
                          : 'text-[var(--ink-muted)]';
                    return (
                      <tr key={h.key} className="h-10 hover:bg-[var(--bg-well)] transition-colors">
                        <td className="px-4 font-mono tabular-nums text-[var(--ink-secondary)] whitespace-nowrap">
                          {fmtClock(h.entryTime, tzMode)}–{fmtClock(h.expiryTime, tzMode)}
                        </td>
                        <td className="px-4 font-medium text-[var(--ink-primary)] whitespace-nowrap">
                          {h.symbol}
                        </td>
                        <td className={`px-4 font-semibold whitespace-nowrap ${directionTone(h.direction)}`}>
                          {h.direction}
                        </td>
                        <td className="px-4 text-right font-mono tabular-nums text-[var(--ink-secondary)] whitespace-nowrap">
                          {h.score}%
                        </td>
                        <td className="px-4 text-right font-mono tabular-nums text-[var(--ink-primary)] whitespace-nowrap">
                          {fmtPrice(h.entryPrice, h.decimals)}
                        </td>
                        <td className="px-4 text-right font-mono tabular-nums text-[var(--ink-primary)] whitespace-nowrap">
                          {fmtPrice(h.closePrice, h.decimals)}
                        </td>
                        <td className={`px-4 text-right whitespace-nowrap ${outColor}`}>
                          {h.result}
                          {h.result === 'LOSS' && h.galeResult === 'WIN' ? ' (R1 WIN)' : ''}
                          {h.result === 'LOSS' && h.galeResult === 'LOSS' ? ' (R1 LOSS)' : ''}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <p className="text-xs text-[var(--ink-muted)] leading-relaxed">
          Risk notice: Live technical signals are informational analysis only and do not constitute financial advice. Short-expiry binary/OTC trades carry high risk of loss.
        </p>
      </section>

      <SignalDetailDrawer
        pairId={selectedPairId}
        timeframe={timeframe}
        tzMode={tzMode}
        fallbackSignal={selectedSignal}
        onClose={() => setSelectedPairId(null)}
        onCopy={handleCopySignal}
        copiedId={copiedId}
      />
    </div>
  );
}
