'use strict';

const axios = require('axios');
const { CACHE_TTL, getTwelveDataApiKey, toTwelveDataInterval, normalizeInterval } = require('./config');
const { marketCache } = require('./cache');
const { twelveDataLimiter } = require('./rateLimiter');
const { logApiRequest, saveCandles } = require('./database');
const logger = require('./logger');

const TWELVE_DATA_BASE = 'https://api.twelvedata.com';

function parseTwelveDataTimestamp(rawDt) {
    if (!rawDt) return NaN;
    const s = String(rawDt).trim();
    // Twelve Data returns UTC datetime like "2026-12-19 10:15:00" when timezone=UTC
    const iso = s.includes('T') ? (s.endsWith('Z') ? s : `${s}Z`) : `${s.replace(' ', 'T')}Z`;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : NaN;
}

/**
 * Fetches OHLCV candles from Twelve Data REST API strictly through the 7 req/min limiter.
 * Returns { candles, source: 'twelvedata', cached, skippedReason, requestId }.
 */
async function fetchTwelveDataCandles(symbol, interval = '1m', options = {}) {
    const requestId = options.requestId || logger.createRequestId('td');
    const normInterval = normalizeInterval(interval);
    const tdInterval = toTwelveDataInterval(normInterval);
    const outputsize = Math.max(30, Math.min(300, Number(options.outputsize) || 120));
    const cacheKey = `td:${symbol}:${normInterval}:${outputsize}`;
    const ttlMs = normInterval === '5m' ? CACHE_TTL.LIVE_5M_MS : CACHE_TTL.LIVE_1M_MS;

    if (!options.forceRefresh) {
        const cached = marketCache.get(cacheKey);
        if (cached && cached.length > 0) {
            logApiRequest({
                requestId,
                provider: 'twelvedata',
                endpoint: '/time_series',
                symbol,
                statusCode: 200,
                latencyMs: 0,
                cachedHit: true,
                fallbackUsed: false,
            });
            return { candles: cached, cached: true, skippedReason: null, requestId };
        }
    }

    const apiKey = getTwelveDataApiKey();
    if (!apiKey) {
        return {
            candles: [],
            cached: false,
            skippedReason: 'TWELVE_DATA_API_KEY not configured',
            requestId,
        };
    }

    const failFastMs = options.failFastMs ?? 0;

    try {
        const result = await twelveDataLimiter.schedule(async () => {
            const startedAt = Date.now();
            const res = await axios.get(`${TWELVE_DATA_BASE}/time_series`, {
                params: {
                    symbol,
                    interval: tdInterval,
                    outputsize,
                    timezone: 'UTC',
                    format: 'JSON',
                    apikey: apiKey,
                },
                timeout: options.timeoutMs || 10000,
                validateStatus: () => true,
            });
            const latencyMs = Date.now() - startedAt;
            const statusCode = res.status;
            const payload = res.data;

            if (statusCode === 429 || payload?.code === 429) {
                const delay = twelveDataLimiter.recordRateLimitHit();
                logApiRequest({
                    requestId,
                    provider: 'twelvedata',
                    endpoint: '/time_series',
                    symbol,
                    statusCode: 429,
                    latencyMs,
                    cachedHit: false,
                    fallbackUsed: true,
                    errorMessage: `Rate limited; backoff ${delay}ms`,
                });
                logger.warn(`Twelve Data 429 for ${symbol}; backing off ${delay}ms`, { requestId });
                const err = new Error('Twelve Data HTTP 429 rate limit');
                err.code = 'HTTP_429';
                throw err;
            }

            if (statusCode >= 400 || payload?.status === 'error') {
                const msg = payload?.message || `HTTP ${statusCode}`;
                logApiRequest({
                    requestId,
                    provider: 'twelvedata',
                    endpoint: '/time_series',
                    symbol,
                    statusCode,
                    latencyMs,
                    cachedHit: false,
                    fallbackUsed: true,
                    errorMessage: msg,
                });
                logger.warn(`Twelve Data error for ${symbol}: ${msg}`, { requestId });
                throw new Error(msg);
            }

            const values = Array.isArray(payload?.values) ? payload.values : [];
            const candles = [];
            for (const v of values) {
                const ts = parseTwelveDataTimestamp(v.datetime);
                const close = Number(v.close);
                if (!Number.isFinite(ts) || !Number.isFinite(close)) continue;
                candles.push({
                    symbol,
                    interval: normInterval,
                    timestamp: ts,
                    open: Number(v.open ?? close),
                    high: Number(v.high ?? close),
                    low: Number(v.low ?? close),
                    close,
                    volume: Number(v.volume ?? 0),
                });
            }
            candles.sort((a, b) => a.timestamp - b.timestamp);

            twelveDataLimiter.recordSuccess();
            marketCache.set(cacheKey, candles, ttlMs);
            saveCandles('twelvedata', symbol, normInterval, candles);
            logApiRequest({
                requestId,
                provider: 'twelvedata',
                endpoint: '/time_series',
                symbol,
                statusCode: 200,
                latencyMs,
                cachedHit: false,
                fallbackUsed: false,
            });
            logger.info(`Fetched ${candles.length} Twelve Data candles for ${symbol} (${normInterval})`, {
                requestId,
                latencyMs,
            });

            return candles;
        }, { failFastMs });

        return { candles: result, cached: false, skippedReason: null, requestId };
    } catch (err) {
        if (err?.code === 'RATE_LIMIT_WAIT') {
            logApiRequest({
                requestId,
                provider: 'twelvedata',
                endpoint: '/time_series',
                symbol,
                statusCode: 429,
                latencyMs: 0,
                cachedHit: false,
                fallbackUsed: true,
                errorMessage: err.message,
            });
        }
        return {
            candles: marketCache.getStale(cacheKey) || [],
            cached: false,
            skippedReason: err?.message || 'Twelve Data request failed',
            requestId,
        };
    }
}

module.exports = {
    fetchTwelveDataCandles,
    parseTwelveDataTimestamp,
};
