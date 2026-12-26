'use strict';

const { isForexMarketOpen } = require('./pairs');

const REQUEST_TIMEOUT_MS = 8000;
const BINANCE_ENDPOINTS = [
    'https://data-api.binance.vision/api/v3/klines',
    'https://api.binance.com/api/v3/klines',
];

class MarketDataProvider {
    constructor() {
        this.candleCache = new Map(); // pairId -> { candles, source, fetchedAt, marketClosed, lastError }
        this.minuteCredits = { windowStart: 0, used: 0 };
        this.dailyCredits = { dayKey: '', used: 0 };
        this.fxCursor = 0;
        this.lastRateLimitAt = 0;
        this.lastSourceSummary = {
            twelveDataCallsToday: 0,
            twelveDataCallsThisMin: 0,
            binanceActivePairs: 0,
            krakenActivePairs: 0,
            twelveDataActivePairs: 0,
        };
    }

    getTwelveDataKey() {
        return String(process.env.TWELVE_DATA_API_KEY || '').trim();
    }

    isTwelveDataConfigured() {
        return this.getTwelveDataKey().length >= 8;
    }

    _syncCreditWindows(now = Date.now()) {
        const minWindow = Math.floor(now / 60000);
        if (this.minuteCredits.windowStart !== minWindow) {
            this.minuteCredits = { windowStart: minWindow, used: 0 };
        }
        const dayKey = new Date(now).toISOString().slice(0, 10);
        if (this.dailyCredits.dayKey !== dayKey) {
            this.dailyCredits = { dayKey, used: 0 };
        }
    }

    _canSpendTwelveData(credits = 1, now = Date.now()) {
        if (!this.isTwelveDataConfigured()) return false;
        if (now - this.lastRateLimitAt < 65000) return false;
        this._syncCreditWindows(now);
        // Stay conservatively beneath free tier limits (8/min, 800/day)
        return this.minuteCredits.used + credits <= 6 && this.dailyCredits.used + credits <= 750;
    }

    _recordTwelveDataSpend(credits = 1, now = Date.now()) {
        this._syncCreditWindows(now);
        this.minuteCredits.used += credits;
        this.dailyCredits.used += credits;
    }

    async _fetchJson(url) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
        try {
            const res = await fetch(url, {
                signal: controller.signal,
                headers: { Accept: 'application/json', 'User-Agent': 'ZAID-MD-Signals/1.0' },
            });
            if (res.status === 429) {
                const err = new Error('RATE_LIMITED');
                err.status = 429;
                throw err;
            }
            if (!res.ok) {
                const err = new Error(`HTTP_${res.status}`);
                err.status = res.status;
                throw err;
            }
            return await res.json();
        } finally {
            clearTimeout(timer);
        }
    }

    async fetchBinance1m(binanceSymbol, limit = 120) {
        let lastErr = null;
        for (const base of BINANCE_ENDPOINTS) {
            try {
                const url = `${base}?symbol=${encodeURIComponent(binanceSymbol)}&interval=1m&limit=${limit}`;
                const raw = await this._fetchJson(url);
                if (!Array.isArray(raw) || raw.length === 0) throw new Error('EMPTY_KLINES');
                return raw.map((row) => ({
                    time: Number(row[0]),
                    open: Number(row[1]),
                    high: Number(row[2]),
                    low: Number(row[3]),
                    close: Number(row[4]),
                    volume: Number(row[5]) || 0,
                })).filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close));
            } catch (err) {
                lastErr = err;
            }
        }
        throw lastErr || new Error('BINANCE_UNAVAILABLE');
    }

    async fetchKraken1m(krakenPair, limit = 120) {
        const url = `https://api.kraken.com/0/public/OHLC?pair=${encodeURIComponent(krakenPair)}&interval=1`;
        const data = await this._fetchJson(url);
        if (data?.error && data.error.length > 0) {
            throw new Error(data.error[0]);
        }
        const resultKey = Object.keys(data?.result || {}).find((k) => k !== 'last');
        const rows = resultKey ? data.result[resultKey] : null;
        if (!Array.isArray(rows) || rows.length === 0) throw new Error('EMPTY_KRAKEN');
        return rows.slice(-limit).map((row) => ({
            time: Number(row[0]) * 1000,
            open: Number(row[1]),
            high: Number(row[2]),
            low: Number(row[3]),
            close: Number(row[4]),
            volume: Number(row[6]) || 0,
        })).filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close));
    }

    async fetchTwelveData1m(twelveSymbol, outputsize = 120) {
        const key = this.getTwelveDataKey();
        const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(twelveSymbol)}&interval=1min&outputsize=${outputsize}&timezone=UTC&apikey=${encodeURIComponent(key)}`;
        this._recordTwelveDataSpend(1);
        const data = await this._fetchJson(url);
        if (data?.code === 429) {
            this.lastRateLimitAt = Date.now();
            throw new Error('TWELVE_DATA_429');
        }
        if (data?.status === 'error' || !Array.isArray(data?.values) || data.values.length === 0) {
            throw new Error(data?.message || 'TWELVE_DATA_EMPTY');
        }
        return data.values
            .slice()
            .reverse()
            .map((v) => {
                const ts = Date.parse(`${String(v.datetime).replace(' ', 'T')}Z`);
                return {
                    time: ts,
                    open: Number(v.open),
                    high: Number(v.high),
                    low: Number(v.low),
                    close: Number(v.close),
                    volume: Number(v.volume) || 0,
                };
            })
            .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close));
    }

    /**
     * Refreshes all pairs using credit-safe rotation for Twelve Data FX/Gold
     * and zero-key public 24/7 candles for Crypto/Gold backup.
     */
    async refreshAll(pairs) {
        const now = Date.now();
        const fxOpen = isForexMarketOpen(new Date(now));
        const hasTD = this.isTwelveDataConfigured();

        // 1. Refresh all crypto / Binance-backed pairs concurrently (zero Twelve Data credit cost)
        const cryptoJobs = pairs
            .filter((p) => p.binanceSymbol)
            .map(async (pair) => {
                try {
                    const candles = await this.fetchBinance1m(pair.binanceSymbol, 120);
                    this.candleCache.set(pair.id, {
                        candles,
                        source: 'Binance Live',
                        fetchedAt: now,
                        marketClosed: false,
                        lastError: null,
                    });
                } catch (err) {
                    if (pair.krakenPair) {
                        try {
                            const candles = await this.fetchKraken1m(pair.krakenPair, 120);
                            this.candleCache.set(pair.id, {
                                candles,
                                source: 'Kraken Live',
                                fetchedAt: now,
                                marketClosed: false,
                                lastError: null,
                            });
                            return;
                        } catch (_) {}
                    }
                    const existing = this.candleCache.get(pair.id);
                    if (existing) {
                        this.candleCache.set(pair.id, { ...existing, lastError: err.message });
                    }
                }
            });

        await Promise.allSettled(cryptoJobs);

        // 2. Refresh FX/Gold via Twelve Data (round-robin inside free-tier credit guard)
        const fxPairs = pairs.filter((p) => p.group === 'forex' || p.group === 'commodity');
        if (hasTD && fxOpen && fxPairs.length > 0) {
            const batchSize = Math.min(5, fxPairs.length);
            const selected = [];
            for (let i = 0; i < batchSize; i++) {
                selected.push(fxPairs[(this.fxCursor + i) % fxPairs.length]);
            }
            this.fxCursor = (this.fxCursor + batchSize) % fxPairs.length;

            for (const pair of selected) {
                if (!this._canSpendTwelveData(1)) break;
                try {
                    const candles = await this.fetchTwelveData1m(pair.twelveSymbol, 120);
                    this.candleCache.set(pair.id, {
                        candles,
                        source: 'Twelve Data',
                        fetchedAt: Date.now(),
                        marketClosed: false,
                        lastError: null,
                    });
                } catch (err) {
                    if (err.message === 'TWELVE_DATA_429' || err.status === 429) {
                        this.lastRateLimitAt = Date.now();
                        break;
                    }
                    const existing = this.candleCache.get(pair.id);
                    if (existing) {
                        this.candleCache.set(pair.id, { ...existing, lastError: err.message });
                    }
                }
            }
        } else if (!hasTD || !fxOpen) {
            // Public Kraken fallback for major FX pairs that Kraken lists (works 24/7 for live liquidity)
            const krakenFx = fxPairs.filter((p) => p.group === 'forex' && p.krakenPair);
            const fxJobs = krakenFx.map(async (pair) => {
                // Skip overwriting if Binance/Kraken already populated recently within 45s
                const cur = this.candleCache.get(pair.id);
                if (cur && cur.candles?.length && Date.now() - cur.fetchedAt < 45000) return;
                try {
                    const candles = await this.fetchKraken1m(pair.krakenPair, 120);
                    this.candleCache.set(pair.id, {
                        candles,
                        source: 'Kraken Live',
                        fetchedAt: Date.now(),
                        marketClosed: !fxOpen,
                        lastError: null,
                    });
                } catch (err) {
                    if (!cur) {
                        this.candleCache.set(pair.id, {
                            candles: [],
                            source: hasTD ? 'Market Closed' : 'Key Required',
                            fetchedAt: Date.now(),
                            marketClosed: !fxOpen,
                            lastError: hasTD ? 'Weekend FX market closed' : 'Set TWELVE_DATA_API_KEY for live FX',
                        });
                    }
                }
            });
            await Promise.allSettled(fxJobs);
        }

        // Summarize active source distribution
        let binanceActivePairs = 0;
        let krakenActivePairs = 0;
        let twelveDataActivePairs = 0;
        for (const entry of this.candleCache.values()) {
            if (!entry.candles?.length) continue;
            if (entry.source === 'Binance Live') binanceActivePairs++;
            else if (entry.source === 'Kraken Live') krakenActivePairs++;
            else if (entry.source === 'Twelve Data') twelveDataActivePairs++;
        }
        this._syncCreditWindows();
        this.lastSourceSummary = {
            twelveDataCallsToday: this.dailyCredits.used,
            twelveDataCallsThisMin: this.minuteCredits.used,
            binanceActivePairs,
            krakenActivePairs,
            twelveDataActivePairs,
        };
    }

    getCached(pairId) {
        return this.candleCache.get(pairId) || null;
    }

    getMeta() {
        this._syncCreditWindows();
        return {
            twelveDataConfigured: this.isTwelveDataConfigured(),
            forexMarketOpen: isForexMarketOpen(),
            rateLimitedUntil: this.lastRateLimitAt ? this.lastRateLimitAt + 65000 : null,
            ...this.lastSourceSummary,
        };
    }
}

module.exports = { MarketDataProvider };
