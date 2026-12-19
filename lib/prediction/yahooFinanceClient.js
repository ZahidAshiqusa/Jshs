'use strict';

const axios = require('axios');
const { CACHE_TTL, getPairConfig, normalizeInterval } = require('./config');
const { marketCache } = require('./cache');
const { logApiRequest, saveCandles } = require('./database');
const logger = require('./logger');

const YF_BASE = 'https://query1.finance.yahoo.com/v8/finance/chart';

/**
 * Fetches OHLCV candles from Yahoo Finance v8 chart API for Major Forex (=X) tickers.
 * Acts as bulk historical loader, training backfill, and immediate Twelve Data fallback.
 */
async function fetchYahooCandles(symbol, interval = '1m', options = {}) {
    const requestId = options.requestId || logger.createRequestId('yf');
    const normInterval = normalizeInterval(interval);
    const pair = getPairConfig(symbol);
    const yfSymbol = pair ? pair.yfSymbol : `${String(symbol).replace('/', '').toUpperCase()}=X`;
    const range = options.range || (normInterval === '5m' ? '5d' : '2d');
    const cacheKey = `yf:${symbol}:${normInterval}:${range}`;
    const ttlMs = options.historical
        ? CACHE_TTL.HISTORICAL_MS
        : (normInterval === '5m' ? CACHE_TTL.LIVE_5M_MS : CACHE_TTL.LIVE_1M_MS);

    if (!options.forceRefresh) {
        const cached = marketCache.get(cacheKey);
        if (cached && cached.length > 0) {
            logApiRequest({
                requestId,
                provider: 'yfinance',
                endpoint: '/v8/finance/chart',
                symbol,
                statusCode: 200,
                latencyMs: 0,
                cachedHit: true,
                fallbackUsed: Boolean(options.isFallback),
            });
            return { candles: cached, cached: true, error: null, requestId };
        }
    }

    const startedAt = Date.now();
    try {
        const res = await axios.get(`${YF_BASE}/${encodeURIComponent(yfSymbol)}`, {
            params: {
                interval: normInterval,
                range,
                includePrePost: 'false',
            },
            headers: {
                'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                Accept: 'application/json',
            },
            timeout: options.timeoutMs || 12000,
            validateStatus: () => true,
        });

        const latencyMs = Date.now() - startedAt;
        if (res.status >= 400 || !res.data?.chart?.result?.[0]) {
            const errMsg = res.data?.chart?.error?.description || `Yahoo Finance HTTP ${res.status}`;
            logApiRequest({
                requestId,
                provider: 'yfinance',
                endpoint: '/v8/finance/chart',
                symbol,
                statusCode: res.status,
                latencyMs,
                cachedHit: false,
                fallbackUsed: Boolean(options.isFallback),
                errorMessage: errMsg,
            });
            logger.warn(`Yahoo Finance error for ${symbol}: ${errMsg}`, { requestId });
            return {
                candles: marketCache.getStale(cacheKey) || [],
                cached: false,
                error: errMsg,
                requestId,
            };
        }

        const result = res.data.chart.result[0];
        const timestamps = Array.isArray(result.timestamp) ? result.timestamp : [];
        const quote = result.indicators?.quote?.[0] || {};
        const opens = Array.isArray(quote.open) ? quote.open : [];
        const highs = Array.isArray(quote.high) ? quote.high : [];
        const lows = Array.isArray(quote.low) ? quote.low : [];
        const closes = Array.isArray(quote.close) ? quote.close : [];
        const volumes = Array.isArray(quote.volume) ? quote.volume : [];

        const candles = [];
        for (let i = 0; i < timestamps.length; i++) {
            const ts = Number(timestamps[i]);
            const close = Number(closes[i]);
            if (!Number.isFinite(ts) || !Number.isFinite(close) || close <= 0) continue;
            const open = Number.isFinite(Number(opens[i])) && Number(opens[i]) > 0 ? Number(opens[i]) : close;
            const high = Number.isFinite(Number(highs[i])) && Number(highs[i]) > 0 ? Number(highs[i]) : Math.max(open, close);
            const low = Number.isFinite(Number(lows[i])) && Number(lows[i]) > 0 ? Number(lows[i]) : Math.min(open, close);
            candles.push({
                symbol,
                interval: normInterval,
                timestamp: Math.floor(ts),
                open,
                high,
                low,
                close,
                volume: Number.isFinite(Number(volumes[i])) ? Number(volumes[i]) : 0,
            });
        }

        candles.sort((a, b) => a.timestamp - b.timestamp);
        if (candles.length > 0) {
            marketCache.set(cacheKey, candles, ttlMs);
            saveCandles('yfinance', symbol, normInterval, candles);
        }

        logApiRequest({
            requestId,
            provider: 'yfinance',
            endpoint: '/v8/finance/chart',
            symbol,
            statusCode: 200,
            latencyMs,
            cachedHit: false,
            fallbackUsed: Boolean(options.isFallback),
        });
        logger.info(`Fetched ${candles.length} Yahoo Finance candles for ${symbol} (${normInterval})`, {
            requestId,
            latencyMs,
        });

        return { candles, cached: false, error: null, requestId };
    } catch (err) {
        const latencyMs = Date.now() - startedAt;
        const msg = err?.message || 'Yahoo Finance network error';
        logApiRequest({
            requestId,
            provider: 'yfinance',
            endpoint: '/v8/finance/chart',
            symbol,
            statusCode: 0,
            latencyMs,
            cachedHit: false,
            fallbackUsed: Boolean(options.isFallback),
            errorMessage: msg,
        });
        logger.warn(`Yahoo Finance exception for ${symbol}: ${msg}`, { requestId });
        return {
            candles: marketCache.getStale(cacheKey) || [],
            cached: false,
            error: msg,
            requestId,
        };
    }
}

module.exports = {
    fetchYahooCandles,
};
