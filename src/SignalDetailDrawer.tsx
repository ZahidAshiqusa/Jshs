import React, { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  X,
  ArrowUpRight,
  ArrowDownRight,
  Minus,
  Copy,
  Check,
  AlertTriangle,
  Layers,
} from 'lucide-react';

export interface SignalFactor {
  key: string;
  label: string;
  reading: string;
  vote: 'CALL' | 'PUT' | 'NEUTRAL';
  weight: number;
  reason: string;
}

export interface SignalItem {
  id: string;
  symbol: string;
  name: string;
  group: 'forex' | 'crypto' | 'commodity';
  decimals: number;
  source: string;
  hasLiveData: boolean;
  marketClosed: boolean;
  dataError: string | null;
  fetchedAt: number | null;
  timeframe: '1m' | '5m';
  direction: 'CALL' | 'PUT' | 'WAIT';
  score: number;
  strength: 'Strong' | 'Moderate' | 'Weak';
  entryPrice: number | null;
  entryTime: number;
  expiryTime: number;
  candleTime: number | null;
  mtfBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  mtfAligned: boolean;
  mtfDetail: string;
  support: number | null;
  resistance: number | null;
  atr: number | null;
  summaryTriggers: string[];
  warnings: string[];
  factors: SignalFactor[];
}

export interface CandleBar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ChartOverlay {
  candles: CandleBar[];
  ema9: (number | null)[];
  ema21: (number | null)[];
  bbUpper: (number | null)[];
  bbMiddle: (number | null)[];
  bbLower: (number | null)[];
}

interface ChartResponse {
  ok: boolean;
  timeframe: '1m' | '5m';
  pair: { id: string; symbol: string; name: string; group: string; decimals: number };
  signal: SignalItem | null;
  overlay: ChartOverlay | null;
}

interface Props {
  pairId: string | null;
  timeframe: '1m' | '5m';
  tzMode: 'PKT' | 'UTC';
  fallbackSignal: SignalItem | null;
  onClose: () => void;
  onCopy: (sig: SignalItem) => void;
  copiedId: string | null;
}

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

function buildPolyline(
  values: (number | null)[],
  xFor: (i: number) => number,
  yFor: (v: number) => number
): string {
  const pts: string[] = [];
  values.forEach((v, i) => {
    if (v !== null && Number.isFinite(v)) {
      pts.push(`${xFor(i).toFixed(1)},${yFor(v).toFixed(1)}`);
    }
  });
  return pts.join(' ');
}

export default function SignalDetailDrawer({
  pairId,
  timeframe,
  tzMode,
  fallbackSignal,
  onClose,
  onCopy,
  copiedId,
}: Props) {
  const [chartData, setChartData] = useState<ChartResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showEma, setShowEma] = useState(true);
  const [showBb, setShowBb] = useState(false);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  useEffect(() => {
    if (!pairId) return;
    let active = true;
    setLoading(true);
    setError(null);
    setHoverIndex(null);

    fetch(`/api/signals/chart/${encodeURIComponent(pairId)}?timeframe=${timeframe}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as ChartResponse;
      })
      .then((json) => {
        if (active) setChartData(json);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load chart.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [pairId, timeframe]);

  useEffect(() => {
    if (!pairId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pairId, onClose]);

  const sig = chartData?.signal || fallbackSignal;
  const overlay = chartData?.overlay || null;
  const decimals = sig?.decimals ?? 5;

  const chartGeom = useMemo(() => {
    const candles = overlay?.candles || [];
    if (!candles.length) return null;
    const width = 640;
    const height = 240;
    const padLeft = 10;
    const padRight = 68;
    const padTop = 14;
    const padBottom = 26;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    let minP = Infinity;
    let maxP = -Infinity;
    candles.forEach((c, idx) => {
      if (c.low < minP) minP = c.low;
      if (c.high > maxP) maxP = c.high;
      if (showBb) {
        const u = overlay?.bbUpper?.[idx];
        const l = overlay?.bbLower?.[idx];
        if (typeof u === 'number' && u > maxP) maxP = u;
        if (typeof l === 'number' && l < minP) minP = l;
      }
      if (showEma) {
        const e9 = overlay?.ema9?.[idx];
        const e21 = overlay?.ema21?.[idx];
        if (typeof e9 === 'number') {
          if (e9 > maxP) maxP = e9;
          if (e9 < minP) minP = e9;
        }
        if (typeof e21 === 'number') {
          if (e21 > maxP) maxP = e21;
          if (e21 < minP) minP = e21;
        }
      }
    });

    if (!Number.isFinite(minP) || !Number.isFinite(maxP)) return null;
    const range = Math.max(maxP - minP, minP * 0.0002 || 0.0001);
    const lo = minP - range * 0.08;
    const hi = maxP + range * 0.08;
    const totalSpan = hi - lo;

    const stepX = plotW / Math.max(candles.length, 1);
    const candleW = Math.max(3, Math.min(10, stepX * 0.66));
    const xFor = (i: number) => padLeft + stepX * i + stepX / 2;
    const yFor = (p: number) => padTop + ((hi - p) / totalSpan) * plotH;

    const ticks = [hi, lo + totalSpan * 0.66, lo + totalSpan * 0.33, lo];

    return { width, height, padLeft, padRight, padTop, padBottom, plotW, plotH, candleW, xFor, yFor, ticks, candles };
  }, [overlay, showBb, showEma]);

  const activeCandle = useMemo(() => {
    if (!chartGeom) return null;
    const idx = hoverIndex !== null ? hoverIndex : chartGeom.candles.length - 1;
    return chartGeom.candles[idx] || null;
  }, [chartGeom, hoverIndex]);

  const directionColor =
    sig?.direction === 'CALL'
      ? 'text-[#0E6B47] dark:text-[#5FD1A2]'
      : sig?.direction === 'PUT'
        ? 'text-[#B91C1C] dark:text-[#FCA5A5]'
        : 'text-[#B45309] dark:text-[#FCD34D]';

  return (
    <AnimatePresence>
      {pairId && (
        <div
          className="fixed inset-0 z-50 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label={sig ? `${sig.symbol} analysis` : 'Signal details'}
        >
          <motion.button
            type="button"
            aria-label="Close detail panel"
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 bg-black/45 cursor-pointer"
          />

          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 w-full max-w-[680px] h-full overflow-y-auto bg-[var(--bg-surface)] border-l border-[var(--border-hairline)] flex flex-col"
          >
            {/* Sticky Drawer Header */}
            <div className="sticky top-0 z-20 bg-[var(--bg-surface)] border-b border-[var(--border-hairline)] px-5 sm:px-6 py-4 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className="font-display text-xl font-bold text-[var(--ink-primary)] tracking-tight">
                    {sig?.symbol || pairId}
                  </h2>
                  {sig && (
                    <span className={`inline-flex items-center gap-1 text-sm font-semibold ${directionColor}`}>
                      {sig.direction === 'CALL' && <ArrowUpRight className="w-4 h-4" aria-hidden="true" />}
                      {sig.direction === 'PUT' && <ArrowDownRight className="w-4 h-4" aria-hidden="true" />}
                      {sig.direction === 'WAIT' && <Minus className="w-4 h-4" aria-hidden="true" />}
                      {sig.direction}
                    </span>
                  )}
                </div>
                <p className="text-xs text-[var(--ink-secondary)] mt-0.5 truncate">
                  {sig?.name || 'Market Pair'} · {timeframe} · {sig?.source || 'Live Feed'}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {sig && sig.direction !== 'WAIT' && (
                  <button
                    type="button"
                    onClick={() => onCopy(sig)}
                    className="swiss-btn-secondary h-9 px-3 rounded-md text-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    {copiedId === sig.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedId === sig.id ? 'Copied' : 'Copy'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close drawer"
                  className="h-9 w-9 rounded-md border border-[var(--border-hairline)] hover:bg-[var(--bg-well)] text-[var(--ink-primary)] inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-5 sm:p-6 space-y-6 flex-1">
              {/* Summary Metrics Strip */}
              {sig && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-5 border-b border-[var(--border-hairline)]">
                  <div>
                    <p className="text-xs text-[var(--ink-muted)]">Confluence</p>
                    <p className="font-mono tabular-nums text-lg font-bold text-[var(--ink-primary)] mt-0.5">
                      {sig.hasLiveData ? `${sig.score}%` : '—'}
                    </p>
                    <p className="text-xs text-[var(--ink-secondary)]">{sig.hasLiveData ? sig.strength : 'Waiting'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-[var(--ink-muted)]">Entry price</p>
                    <p className="font-mono tabular-nums text-lg font-semibold text-[var(--ink-primary)] mt-0.5">
                      {fmtPrice(sig.entryPrice, decimals)}
                    </p>
                    <p className="text-xs font-mono tabular-nums text-[var(--ink-secondary)]">
                      {fmtClock(sig.entryTime, tzMode)}–{fmtClock(sig.expiryTime, tzMode)} {tzMode}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-[var(--ink-muted)]">5m trend bias</p>
                    <p className="text-sm font-semibold text-[var(--ink-primary)] mt-1">
                      {sig.mtfBias === 'BULLISH' ? 'Bullish' : sig.mtfBias === 'BEARISH' ? 'Bearish' : 'Neutral'}
                    </p>
                    <p className="text-xs text-[var(--ink-secondary)]">
                      {sig.mtfAligned ? 'Aligned with setup' : 'Unconfirmed'}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-[var(--ink-muted)]">Swing range</p>
                    <p className="font-mono tabular-nums text-xs text-[var(--ink-primary)] mt-1">
                      R {fmtPrice(sig.resistance, decimals)}
                    </p>
                    <p className="font-mono tabular-nums text-xs text-[var(--ink-secondary)] mt-0.5">
                      S {fmtPrice(sig.support, decimals)}
                    </p>
                  </div>
                </div>
              )}

              {/* Candlestick Chart Section */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-2 text-xs text-[var(--ink-secondary)]">
                    <Layers className="w-3.5 h-3.5 text-[var(--ink-muted)]" aria-hidden="true" />
                    <span className="font-medium text-[var(--ink-primary)]">Live {timeframe} candles</span>
                    {activeCandle && (
                      <span className="font-mono tabular-nums">
                        O {fmtPrice(activeCandle.open, decimals)} · H {fmtPrice(activeCandle.high, decimals)} · L{' '}
                        {fmtPrice(activeCandle.low, decimals)} · C {fmtPrice(activeCandle.close, decimals)}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 p-0.5 rounded-md bg-[var(--bg-well)]">
                    <button
                      type="button"
                      onClick={() => setShowEma((v) => !v)}
                      className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                        showEma
                          ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-sm'
                          : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      EMA 9/21
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowBb((v) => !v)}
                      className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                        showBb
                          ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-sm'
                          : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      Bollinger
                    </button>
                  </div>
                </div>

                <div className="border border-[var(--border-hairline)] rounded-lg bg-[var(--bg-canvas)] p-2 sm:p-3 overflow-x-auto">
                  {loading && !chartGeom ? (
                    <div className="h-[220px] flex items-center justify-center text-xs text-[var(--ink-muted)]">
                      Loading live OHLC candles...
                    </div>
                  ) : error && !chartGeom ? (
                    <div className="h-[220px] flex items-center justify-center text-xs text-[var(--danger-text)]">
                      {error}
                    </div>
                  ) : !chartGeom ? (
                    <div className="h-[220px] flex items-center justify-center text-xs text-[var(--ink-muted)] px-4 text-center">
                      {sig?.marketClosed
                        ? 'Market is closed right now. Live candles resume automatically on open.'
                        : 'Live candles are unavailable for this pair right now.'}
                    </div>
                  ) : (
                    <svg
                      viewBox={`0 0 ${chartGeom.width} ${chartGeom.height}`}
                      className="w-full h-auto block select-none"
                      onMouseLeave={() => setHoverIndex(null)}
                    >
                      {/* Horizontal grid & right axis */}
                      {chartGeom.ticks.map((tick, idx) => {
                        const y = chartGeom.yFor(tick);
                        return (
                          <g key={idx}>
                            <line
                              x1={chartGeom.padLeft}
                              y1={y}
                              x2={chartGeom.width - chartGeom.padRight}
                              y2={y}
                              stroke="var(--border-hairline)"
                              strokeDasharray="3 3"
                            />
                            <text
                              x={chartGeom.width - chartGeom.padRight + 6}
                              y={y + 3}
                              fill="var(--ink-muted)"
                              fontSize="10"
                              fontFamily="JetBrains Mono, monospace"
                            >
                              {tick.toFixed(decimals)}
                            </text>
                          </g>
                        );
                      })}

                      {/* Bollinger Bands */}
                      {showBb && overlay && (
                        <>
                          <polyline
                            fill="none"
                            stroke="#64748B"
                            strokeWidth="1"
                            strokeDasharray="3 2"
                            points={buildPolyline(overlay.bbUpper, chartGeom.xFor, chartGeom.yFor)}
                          />
                          <polyline
                            fill="none"
                            stroke="#94A3B8"
                            strokeWidth="1"
                            opacity="0.7"
                            points={buildPolyline(overlay.bbMiddle, chartGeom.xFor, chartGeom.yFor)}
                          />
                          <polyline
                            fill="none"
                            stroke="#64748B"
                            strokeWidth="1"
                            strokeDasharray="3 2"
                            points={buildPolyline(overlay.bbLower, chartGeom.xFor, chartGeom.yFor)}
                          />
                        </>
                      )}

                      {/* Candles */}
                      {chartGeom.candles.map((c, idx) => {
                        const x = chartGeom.xFor(idx);
                        const up = c.close >= c.open;
                        const fill = up ? '#0E6B47' : '#B91C1C';
                        const yHigh = chartGeom.yFor(c.high);
                        const yLow = chartGeom.yFor(c.low);
                        const yOpen = chartGeom.yFor(c.open);
                        const yClose = chartGeom.yFor(c.close);
                        const bodyTop = Math.min(yOpen, yClose);
                        const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
                        return (
                          <g
                            key={c.time}
                            onMouseEnter={() => setHoverIndex(idx)}
                            className="cursor-crosshair"
                          >
                            {hoverIndex === idx && (
                              <line
                                x1={x}
                                y1={chartGeom.padTop}
                                x2={x}
                                y2={chartGeom.height - chartGeom.padBottom}
                                stroke="var(--border-strong)"
                                strokeWidth="1"
                              />
                            )}
                            <rect
                              x={x - chartGeom.candleW * 0.8}
                              y={chartGeom.padTop}
                              width={chartGeom.candleW * 1.6}
                              height={chartGeom.plotH}
                              fill="transparent"
                            />
                            <line x1={x} y1={yHigh} x2={x} y2={yLow} stroke={fill} strokeWidth="1.2" />
                            <rect
                              x={x - chartGeom.candleW / 2}
                              y={bodyTop}
                              width={chartGeom.candleW}
                              height={bodyH}
                              fill={fill}
                              rx="0.7"
                            />
                          </g>
                        );
                      })}

                      {/* EMA Lines */}
                      {showEma && overlay && (
                        <>
                          <polyline
                            fill="none"
                            stroke="#2563EB"
                            strokeWidth="1.5"
                            points={buildPolyline(overlay.ema9, chartGeom.xFor, chartGeom.yFor)}
                          />
                          <polyline
                            fill="none"
                            stroke="#D97706"
                            strokeWidth="1.5"
                            points={buildPolyline(overlay.ema21, chartGeom.xFor, chartGeom.yFor)}
                          />
                        </>
                      )}

                      {/* Time axis labels (start, mid, end) */}
                      {[0, Math.floor(chartGeom.candles.length / 2), chartGeom.candles.length - 1]
                        .filter((v, i, a) => a.indexOf(v) === i && chartGeom.candles[v])
                        .map((idx) => (
                          <text
                            key={idx}
                            x={chartGeom.xFor(idx)}
                            y={chartGeom.height - 8}
                            textAnchor={idx === 0 ? 'start' : idx === chartGeom.candles.length - 1 ? 'end' : 'middle'}
                            fill="var(--ink-muted)"
                            fontSize="10"
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {fmtClock(chartGeom.candles[idx].time, tzMode)}
                          </text>
                        ))}
                    </svg>
                  )}
                </div>

                {showEma && (
                  <div className="flex items-center gap-4 text-xs text-[var(--ink-secondary)]">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-0.5 bg-[#2563EB] inline-block" aria-hidden="true" />
                      EMA 9
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-0.5 bg-[#D97706] inline-block" aria-hidden="true" />
                      EMA 21
                    </span>
                    {showBb && (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-3 h-0.5 border-t border-dashed border-[#64748B] inline-block" aria-hidden="true" />
                        Bollinger (20, 2)
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Warnings / Caution Flags */}
              {sig && sig.warnings.length > 0 && (
                <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-well)] px-4 py-3 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#B45309] dark:text-[#FCD34D]">
                    <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Filter cautions</span>
                  </div>
                  <ul className="text-xs text-[var(--ink-secondary)] space-y-0.5">
                    {sig.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* 8-Factor Confluence Breakdown Table */}
              <div className="space-y-3">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="font-display text-sm font-semibold text-[var(--ink-primary)]">
                    8-factor confluence breakdown
                  </h3>
                  <span className="text-xs text-[var(--ink-muted)]">
                    {sig?.mtfDetail || 'Higher timeframe context'}
                  </span>
                </div>

                {!sig?.factors?.length ? (
                  <p className="text-xs text-[var(--ink-muted)] border border-[var(--border-hairline)] rounded-lg p-4">
                    Waiting for at least 30 closed live candles to compute indicator votes.
                  </p>
                ) : (
                  <div className="border-t border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)]">
                    {sig.factors.map((f) => {
                      const voteTone =
                        f.vote === 'CALL'
                          ? 'text-[#0E6B47] dark:text-[#5FD1A2]'
                          : f.vote === 'PUT'
                            ? 'text-[#B91C1C] dark:text-[#FCA5A5]'
                            : 'text-[var(--ink-muted)]';
                      return (
                        <div key={f.key} className="py-3 flex items-start justify-between gap-4">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-sm">
                              <span className="font-medium text-[var(--ink-primary)]">{f.label}</span>
                              <span className="text-xs text-[var(--ink-muted)] font-mono tabular-nums">
                                w{f.weight}
                              </span>
                            </div>
                            <p className="text-xs text-[var(--ink-secondary)] mt-0.5">{f.reason}</p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className={`text-xs font-semibold ${voteTone}`}>{f.vote}</p>
                            <p className="text-xs font-mono tabular-nums text-[var(--ink-secondary)] mt-0.5">
                              {f.reading}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
