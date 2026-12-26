'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { SIGNAL_PAIRS, getPairById, normalizeTimeframe } = require('./pairs');
const { analyzeCandles } = require('./indicators');
const { MarketDataProvider } = require('./marketData');

const MAX_HISTORY_RECORDS = 500;
const MIN_MANUAL_REFRESH_MS = 10000;

function strengthRank(strength) {
    if (strength === 'Strong') return 3;
    if (strength === 'Moderate') return 2;
    return 1;
}

function resolveDefaultDataDir() {
    if (process.env.RAILWAY_VOLUME_MOUNT_PATH) {
        return process.env.RAILWAY_VOLUME_MOUNT_PATH;
    }
    const candidate = path.join(os.tmpdir(), 'zaid_md_data');
    return candidate;
}

function getFloorBucket(ts, timeframe) {
    const step = timeframe === '5m' ? 5 * 60 * 1000 : 60 * 1000;
    return Math.floor(ts / step) * step;
}

function getNextBucket(ts, timeframe) {
    const step = timeframe === '5m' ? 5 * 60 * 1000 : 60 * 1000;
    return (Math.floor(ts / step) + 1) * step;
}

function gradeOutcome(direction, entryPrice, closePrice) {
    if (!Number.isFinite(entryPrice) || !Number.isFinite(closePrice)) return null;
    if (closePrice === entryPrice) return 'DOJI';
    if (direction === 'CALL') return closePrice > entryPrice ? 'WIN' : 'LOSS';
    if (direction === 'PUT') return closePrice < entryPrice ? 'WIN' : 'LOSS';
    return null;
}

class SignalsEngine {
    constructor(options = {}) {
        this.provider = options.provider || new MarketDataProvider();
        this.dataDir = options.dataDir || resolveDefaultDataDir();
        this.historyPath = path.join(this.dataDir, 'signals-history.json');
        this.snapshots = { '1m': [], '5m': [] };
        this.charts = { '1m': new Map(), '5m': new Map() };
        this.history = [];
        this.cycleId = 0;
        this.lastUpdatedAt = 0;
        this.nextRefreshAt = Date.now() + 60000;
        this.refreshing = false;
        this.lastError = null;
        this.timer = null;
        this.started = false;
        this._loadHistory();
    }

    setDataDir(dir) {
        if (!dir || typeof dir !== 'string') return;
        this.dataDir = dir;
        this.historyPath = path.join(dir, 'signals-history.json');
        this._loadHistory();
    }

    _ensureDataDir() {
        try {
            if (!fs.existsSync(this.dataDir)) {
                fs.mkdirSync(this.dataDir, { recursive: true });
            }
            return true;
        } catch (_) {
            return false;
        }
    }

    _loadHistory() {
        try {
            if (!fs.existsSync(this.historyPath)) return;
            const raw = JSON.parse(fs.readFileSync(this.historyPath, 'utf8'));
            if (Array.isArray(raw)) {
                this.history = raw.slice(0, MAX_HISTORY_RECORDS);
            }
        } catch (_) {
            this.history = [];
        }
    }

    _saveHistory() {
        if (!this._ensureDataDir()) return;
        try {
            const tmpPath = `${this.historyPath}.tmp`;
            fs.writeFileSync(tmpPath, JSON.stringify(this.history.slice(0, MAX_HISTORY_RECORDS)), 'utf8');
            fs.renameSync(tmpPath, this.historyPath);
        } catch (_) {
            // Non-fatal on ephemeral/read-only filesystems
        }
    }

    _sortSignals(list) {
        return list.slice().sort((a, b) => {
            const aActive = a.direction === 'CALL' || a.direction === 'PUT' ? 1 : 0;
            const bActive = b.direction === 'CALL' || b.direction === 'PUT' ? 1 : 0;
            if (aActive !== bActive) return bActive - aActive;
            const aStr = strengthRank(a.strength);
            const bStr = strengthRank(b.strength);
            if (aStr !== bStr) return bStr - aStr;
            if (a.score !== b.score) return b.score - a.score;
            if (a.mtfAligned !== b.mtfAligned) return a.mtfAligned ? -1 : 1;
            const aLive = a.hasLiveData ? 1 : 0;
            const bLive = b.hasLiveData ? 1 : 0;
            if (aLive !== bLive) return bLive - aLive;
            return a.symbol.localeCompare(b.symbol);
        });
    }

    _recordAndGrade(timeframe, signals, now) {
        const step = timeframe === '5m' ? 5 * 60 * 1000 : 60 * 1000;
        let changed = false;

        // 1. Grade any pending records using real subsequent candle closes
        for (const rec of this.history) {
            if (rec.timeframe !== timeframe) continue;
            const cached = this.provider.getCached(rec.pairId);
            if (!cached || !Array.isArray(cached.candles) || cached.candles.length === 0) continue;

            // Raw outcome on expiry candle close
            if (rec.result === 'PENDING' && now >= rec.expiryTime) {
                const targetCandle = cached.candles.find((c) => c.time >= rec.entryTime && c.time < rec.expiryTime)
                    || cached.candles.find((c) => c.time >= rec.expiryTime)
                    || null;
                if (targetCandle && now >= targetCandle.time + step) {
                    const outcome = gradeOutcome(rec.direction, rec.entryPrice, targetCandle.close);
                    if (outcome) {
                        rec.closePrice = targetCandle.close;
                        rec.result = outcome;
                        rec.settledAt = now;
                        if (outcome === 'WIN') rec.galeResult = 'NOT_NEEDED';
                        else if (outcome === 'DOJI') rec.galeResult = 'DOJI';
                        else rec.galeResult = 'PENDING';
                        changed = true;
                    }
                } else if (now >= rec.expiryTime + step * 2) {
                    // Fallback close from nearest candle after expiry
                    const nearest = cached.candles.find((c) => c.time >= rec.entryTime);
                    if (nearest) {
                        const outcome = gradeOutcome(rec.direction, rec.entryPrice, nearest.close);
                        if (outcome) {
                            rec.closePrice = nearest.close;
                            rec.result = outcome;
                            rec.settledAt = now;
                            rec.galeResult = outcome === 'LOSS' ? 'PENDING' : outcome === 'WIN' ? 'NOT_NEEDED' : 'DOJI';
                            changed = true;
                        }
                    }
                }
            }

            // Optional 1-step recovery result strictly when raw first candle closed LOSS
            if (rec.result === 'LOSS' && rec.galeResult === 'PENDING' && now >= rec.expiryTime + step) {
                const galeStart = rec.expiryTime;
                const galeEnd = rec.expiryTime + step;
                const galeCandle = cached.candles.find((c) => c.time >= galeStart && c.time < galeEnd)
                    || cached.candles.find((c) => c.time >= galeEnd)
                    || null;
                if (galeCandle && now >= galeCandle.time + step) {
                    const galeOutcome = gradeOutcome(rec.direction, rec.closePrice, galeCandle.close);
                    if (galeOutcome) {
                        rec.galeClosePrice = galeCandle.close;
                        rec.galeResult = galeOutcome;
                        changed = true;
                    }
                }
            }
        }

        // 2. Append top newly emitted Moderate/Strong directional signals (max 4 per cycle per TF)
        const existingKeys = new Set(this.history.map((h) => h.key));
        const candidates = signals.filter(
            (s) => s.hasLiveData && (s.direction === 'CALL' || s.direction === 'PUT') && s.score >= 60
        ).slice(0, 4);

        for (const sig of candidates) {
            const key = `${sig.id}_${timeframe}_${sig.entryTime}`;
            if (existingKeys.has(key)) continue;
            existingKeys.add(key);
            this.history.unshift({
                key,
                pairId: sig.id,
                symbol: sig.symbol,
                group: sig.group,
                decimals: sig.decimals,
                source: sig.source,
                timeframe,
                direction: sig.direction,
                strength: sig.strength,
                score: sig.score,
                entryPrice: sig.entryPrice,
                closePrice: null,
                entryTime: sig.entryTime,
                expiryTime: sig.expiryTime,
                result: 'PENDING',
                galeResult: 'N/A',
                galeClosePrice: null,
                summaryTriggers: sig.summaryTriggers,
                mtfBias: sig.mtfBias,
                createdAt: now,
                settledAt: null,
            });
            changed = true;
        }

        if (this.history.length > MAX_HISTORY_RECORDS) {
            this.history = this.history.slice(0, MAX_HISTORY_RECORDS);
            changed = true;
        }

        if (changed) this._saveHistory();
    }

    _recomputeSnapshots(now = Date.now()) {
        for (const tf of ['1m', '5m']) {
            const step = tf === '5m' ? 5 * 60 * 1000 : 60 * 1000;
            const entryTime = getNextBucket(now, tf);
            const expiryTime = entryTime + step;
            const nextChartMap = new Map();
            const list = [];

            for (const pair of SIGNAL_PAIRS) {
                const cached = this.provider.getCached(pair.id);
                const candles = cached?.candles || [];
                const hasLiveData = candles.length >= 30;
                const analysis = analyzeCandles(candles, tf, pair.decimals);

                const signalObj = {
                    id: pair.id,
                    symbol: pair.symbol,
                    name: pair.name,
                    group: pair.group,
                    decimals: pair.decimals,
                    source: cached?.source || (this.provider.isTwelveDataConfigured() ? 'Waiting' : 'Key Required'),
                    hasLiveData,
                    marketClosed: Boolean(cached?.marketClosed),
                    dataError: cached?.lastError || null,
                    fetchedAt: cached?.fetchedAt || null,
                    timeframe: tf,
                    direction: hasLiveData ? analysis.direction : 'WAIT',
                    score: hasLiveData ? analysis.score : 0,
                    strength: hasLiveData ? analysis.strength : 'Weak',
                    entryPrice: analysis.entryPrice,
                    entryTime,
                    expiryTime,
                    candleTime: analysis.candleTime,
                    mtfBias: analysis.mtfBias,
                    mtfAligned: analysis.mtfAligned,
                    mtfDetail: analysis.mtfDetail,
                    support: analysis.support ?? null,
                    resistance: analysis.resistance ?? null,
                    atr: analysis.atr ?? null,
                    summaryTriggers: hasLiveData
                        ? analysis.summaryTriggers
                        : [cached?.lastError || 'Connect TWELVE_DATA_API_KEY for live FX'],
                    warnings: analysis.warnings || [],
                    factors: analysis.factors || [],
                };

                list.push(signalObj);
                nextChartMap.set(pair.id, {
                    signal: signalObj,
                    overlay: analysis.overlay || null,
                });
            }

            const sorted = this._sortSignals(list);
            this.snapshots[tf] = sorted;
            this.charts[tf] = nextChartMap;
            this._recordAndGrade(tf, sorted, now);
        }
    }

    async refreshNow({ force = false } = {}) {
        if (this.refreshing) return false;
        const now = Date.now();
        if (!force && this.lastUpdatedAt && now - this.lastUpdatedAt < MIN_MANUAL_REFRESH_MS) {
            return false;
        }
        this.refreshing = true;
        this.lastError = null;
        try {
            await this.provider.refreshAll(SIGNAL_PAIRS);
            const doneAt = Date.now();
            this._recomputeSnapshots(doneAt);
            this.cycleId += 1;
            this.lastUpdatedAt = doneAt;
            this.nextRefreshAt = getNextBucket(doneAt, '1m') + 2000;
            return true;
        } catch (err) {
            this.lastError = err?.message || 'Market refresh failed';
            return false;
        } finally {
            this.refreshing = false;
        }
    }

    _scheduleNextMinute() {
        if (!this.started) return;
        const now = Date.now();
        const nextMinuteAt = getNextBucket(now, '1m') + 2500;
        const delay = Math.max(5000, Math.min(65000, nextMinuteAt - now));
        this.nextRefreshAt = nextMinuteAt;
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(async () => {
            try {
                await this.refreshNow({ force: true });
            } catch (_) {}
            this._scheduleNextMinute();
        }, delay);
        if (typeof this.timer.unref === 'function') this.timer.unref();
    }

    start() {
        if (this.started) return;
        this.started = true;
        // Immediate warmup fetch (non-blocking) + recurring minute-boundary loop
        this.refreshNow({ force: true })
            .catch(() => {})
            .finally(() => this._scheduleNextMinute());
    }

    stop() {
        this.started = false;
        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = null;
        }
    }

    getSignalsSnapshot(options = {}) {
        const tf = normalizeTimeframe(options.timeframe);
        const now = Date.now();
        const list = this.snapshots[tf] || [];
        const activeSignals = list.filter((s) => s.direction === 'CALL' || s.direction === 'PUT');
        const strongCount = activeSignals.filter((s) => s.strength === 'Strong').length;
        const summary = this._computeHistorySummary(tf);
        const step = tf === '5m' ? 5 * 60 * 1000 : 60 * 1000;
        const currentEntryTime = getFloorBucket(now, tf);

        return {
            ok: true,
            timeframe: tf,
            cycleId: this.cycleId,
            serverTime: now,
            lastUpdatedAt: this.lastUpdatedAt || null,
            nextRefreshAt: this.nextRefreshAt,
            nextCandleAt: getNextBucket(now, tf),
            candleDurationMs: step,
            currentBucketStart: currentEntryTime,
            refreshing: this.refreshing,
            error: this.lastError,
            counts: {
                total: list.length,
                livePairs: list.filter((s) => s.hasLiveData).length,
                active: activeSignals.length,
                strong: strongCount,
                call: activeSignals.filter((s) => s.direction === 'CALL').length,
                put: activeSignals.filter((s) => s.direction === 'PUT').length,
                wait: list.length - activeSignals.length,
            },
            accuracy: summary,
            sources: this.provider.getMeta(),
            signals: list.map((s) => ({
                ...s,
                // Keep snapshot lightweight; detailed factor list is returned in chart endpoint too
            })),
        };
    }

    getChartData(rawPair, rawTimeframe = '1m') {
        const pair = getPairById(rawPair);
        if (!pair) return null;
        const tf = normalizeTimeframe(rawTimeframe);
        const entry = this.charts[tf]?.get(pair.id) || null;
        if (!entry) {
            return {
                ok: true,
                timeframe: tf,
                pair: { id: pair.id, symbol: pair.symbol, name: pair.name, group: pair.group, decimals: pair.decimals },
                signal: null,
                overlay: null,
            };
        }
        return {
            ok: true,
            timeframe: tf,
            pair: { id: pair.id, symbol: pair.symbol, name: pair.name, group: pair.group, decimals: pair.decimals },
            signal: entry.signal,
            overlay: entry.overlay,
        };
    }

    _computeHistorySummary(timeframe = null) {
        const pool = timeframe
            ? this.history.filter((h) => h.timeframe === timeframe)
            : this.history;
        let wins = 0;
        let losses = 0;
        let doji = 0;
        let pending = 0;
        let galeRecovered = 0;
        let galeLosses = 0;
        let galePending = 0;
        for (const h of pool) {
            if (h.result === 'WIN') wins++;
            else if (h.result === 'LOSS') {
                losses++;
                if (h.galeResult === 'WIN') galeRecovered++;
                else if (h.galeResult === 'LOSS') galeLosses++;
                else if (h.galeResult === 'PENDING') galePending++;
            } else if (h.result === 'DOJI') doji++;
            else pending++;
        }
        const settled = wins + losses;
        const rawWinRate = settled > 0 ? Math.round((wins / settled) * 1000) / 10 : null;
        const recoveryDenom = wins + galeRecovered + galeLosses;
        const recoveryWinRate = recoveryDenom > 0
            ? Math.round(((wins + galeRecovered) / recoveryDenom) * 1000) / 10
            : null;
        return {
            total: pool.length,
            settled,
            pending,
            wins,
            losses,
            doji,
            rawWinRate,
            galeRecovered,
            galeLosses,
            galePending,
            recoveryWinRate,
        };
    }

    getHistory({ timeframe = null, result = 'all', group = 'all', limit = 100 } = {}) {
        const tf = timeframe ? normalizeTimeframe(timeframe) : null;
        const resFilter = String(result || 'all').toLowerCase();
        const grpFilter = String(group || 'all').toLowerCase();
        const max = Math.max(1, Math.min(250, Number(limit) || 100));

        const filtered = this.history.filter((h) => {
            if (tf && h.timeframe !== tf) return false;
            if (resFilter === 'win' && h.result !== 'WIN') return false;
            if (resFilter === 'loss' && h.result !== 'LOSS') return false;
            if (resFilter === 'pending' && h.result !== 'PENDING') return false;
            if (resFilter === 'doji' && h.result !== 'DOJI') return false;
            if (grpFilter === 'forex' && h.group !== 'forex' && h.group !== 'commodity') return false;
            if (grpFilter === 'crypto' && h.group !== 'crypto') return false;
            return true;
        }).slice(0, max);

        return {
            ok: true,
            timeframe: tf || 'all',
            summary: this._computeHistorySummary(tf),
            records: filtered,
        };
    }

    getStatus() {
        return {
            cycleId: this.cycleId,
            lastUpdatedAt: this.lastUpdatedAt || null,
            nextRefreshAt: this.nextRefreshAt,
            refreshing: this.refreshing,
            sources: this.provider.getMeta(),
            historyCount: this.history.length,
        };
    }
}

const signalsEngine = new SignalsEngine();

module.exports = {
    SignalsEngine,
    signalsEngine,
    gradeOutcome,
    getNextBucket,
    getFloorBucket,
};
