'use strict';

const { normalizeInterval } = require('./config');
const { fetchTwelveDataCandles } = require('./twelveDataClient');
const { fetchYahooCandles } = require('./yahooFinanceClient');
const { getCandles, saveMatchedCandles, getMatchedCandles } = require('./database');
const logger = require('./logger');

const DEFAULT_PRICE_TOLERANCE_PCT = 0.08; // 0.08% spread tolerance for Forex cross-source match

function bucketTimestamp(ts, interval) {
    const step = normalizeInterval(interval) === '5m' ? 300 : 60;
    return Math.floor(ts / step) * step;
}

/**
 * Pure cross-source candle reconciliation function (unit-testable with zero I/O).
 * Aligns Twelve Data and Yahoo Finance candles on interval-bucketed UTC timestamps,
 * computes price delta, consensus OHLC, direction agreement flag, and overall consensus score.
 */
function matchCandleSeries(symbol, interval, tdCandles = [], yfCandles = [], opts = {}) {
    const normInterval = normalizeInterval(interval);
    const tolerancePct = Number(opts.tolerancePct ?? DEFAULT_PRICE_TOLERANCE_PCT);

    const tdMap = new Map();
    for (const c of tdCandles) {
        if (!c || !Number.isFinite(c.timestamp) || !Number.isFinite(c.close)) continue;
        tdMap.set(bucketTimestamp(c.timestamp, normInterval), c);
    }

    const yfMap = new Map();
    for (const c of yfCandles) {
        if (!c || !Number.isFinite(c.timestamp) || !Number.isFinite(c.close)) continue;
        yfMap.set(bucketTimestamp(c.timestamp, normInterval), c);
    }

    const allTimestamps = Array.from(new Set([...tdMap.keys(), ...yfMap.keys()])).sort((a, b) => a - b);

    const matched = [];
    let overlapCount = 0;
    let agreementCount = 0;
    let totalAbsDiffPct = 0;

    for (const ts of allTimestamps) {
        const td = tdMap.get(ts) || null;
        const yf = yfMap.get(ts) || null;

        if (td && yf) {
            const tdClose = Number(td.close);
            const yfClose = Number(yf.close);
            const priceDiff = tdClose - yfClose;
            const avgClose = (tdClose + yfClose) / 2;
            const priceDiffPct = avgClose > 0 ? (Math.abs(priceDiff) / avgClose) * 100 : 0;

            const tdDir = td.close >= td.open ? 1 : -1;
            const yfDir = yf.close >= yf.open ? 1 : -1;
            const dirAgree = tdDir === yfDir;
            const withinTolerance = priceDiffPct <= tolerancePct;
            const agreementFlag = withinTolerance && (dirAgree || priceDiffPct <= tolerancePct * 0.25);

            overlapCount++;
            if (agreementFlag) agreementCount++;
            totalAbsDiffPct += priceDiffPct;

            // Weighted reconciliation slightly favoring cleaner Twelve Data live feed
            const wTd = 0.6;
            const wYf = 0.4;
            matched.push({
                timestamp: ts,
                symbol,
                interval: normInterval,
                tdClose,
                yfClose,
                priceDiff,
                priceDiffPct,
                consensusPrice: tdClose * wTd + yfClose * wYf,
                agreementFlag,
                open: td.open * wTd + yf.open * wYf,
                high: td.high * wTd + yf.high * wYf,
                low: td.low * wTd + yf.low * wYf,
                close: tdClose * wTd + yfClose * wYf,
                volume: Math.max(Number(td.volume || 0), Number(yf.volume || 0)),
            });
        } else if (td) {
            matched.push({
                timestamp: ts,
                symbol,
                interval: normInterval,
                tdClose: Number(td.close),
                yfClose: null,
                priceDiff: null,
                priceDiffPct: null,
                consensusPrice: Number(td.close),
                agreementFlag: false,
                open: Number(td.open),
                high: Number(td.high),
                low: Number(td.low),
                close: Number(td.close),
                volume: Number(td.volume || 0),
            });
        } else if (yf) {
            matched.push({
                timestamp: ts,
                symbol,
                interval: normInterval,
                tdClose: null,
                yfClose: Number(yf.close),
                priceDiff: null,
                priceDiffPct: null,
                consensusPrice: Number(yf.close),
                agreementFlag: false,
                open: Number(yf.open),
                high: Number(yf.high),
                low: Number(yf.low),
                close: Number(yf.close),
                volume: Number(yf.volume || 0),
            });
        }
    }

    const avgDiffPct = overlapCount > 0 ? totalAbsDiffPct / overlapCount : null;
    const agreementScore = overlapCount > 0
        ? Math.round((agreementCount / overlapCount) * 1000) / 10
        : null;

    let sourceMode = 'empty';
    if (overlapCount > 0) sourceMode = 'hybrid';
    else if (tdMap.size > 0) sourceMode = 'twelvedata_only';
    else if (yfMap.size > 0) sourceMode = 'yfinance_only';

    return {
        matched,
        summary: {
            symbol,
            interval: normInterval,
            sourceMode,
            tdCount: tdMap.size,
            yfCount: yfMap.size,
            overlapCount,
            agreementCount,
            agreementScore,
            avgDiffPct: avgDiffPct !== null ? Math.round(avgDiffPct * 10000) / 10000 : null,
        },
    };
}

/**
 * Fetches both Yahoo Finance and (when budget/key allow) Twelve Data candles,
 * fuses and stores all three tables (`candles_twelvedata`, `candles_yfinance`, `candles_matched`),
 * and returns the reconciled series + reconciliation metadata.
 */
async function syncAndMatchPair(symbol, interval = '1m', options = {}) {
    const requestId = options.requestId || logger.createRequestId('match');
    const normInterval = normalizeInterval(interval);
    const shouldFetchTwelveData = options.useTwelveData !== false;

    const yfPromise = fetchYahooCandles(symbol, normInterval, {
        requestId,
        forceRefresh: options.forceRefresh,
        range: options.yfRange,
        isFallback: !shouldFetchTwelveData,
    });

    const tdPromise = shouldFetchTwelveData
        ? fetchTwelveDataCandles(symbol, normInterval, {
            requestId,
            forceRefresh: options.forceRefresh,
            failFastMs: options.tdFailFastMs ?? 12000,
        })
        : Promise.resolve({ candles: [], cached: false, skippedReason: 'skipped_by_scheduler', requestId });

    const [yfRes, tdRes] = await Promise.all([yfPromise, tdPromise]);

    // Merge fresh fetches with stored DB history for continuous matching & deeper indicators
    const storedTd = tdRes.candles.length > 0 ? tdRes.candles : getCandles('twelvedata', symbol, normInterval, 240);
    const storedYf = yfRes.candles.length > 0 ? yfRes.candles : getCandles('yfinance', symbol, normInterval, 300);

    const { matched, summary } = matchCandleSeries(symbol, normInterval, storedTd, storedYf);

    if (matched.length > 0) {
        saveMatchedCandles(matched.slice(-300));
    }

    // If neither live fetch returned data, load persisted matched candles from SQLite
    const finalSeries = matched.length > 0
        ? matched.slice(-300)
        : getMatchedCandles(symbol, normInterval, 300).map((r) => ({
            timestamp: r.timestamp,
            symbol: r.symbol,
            interval: r.interval,
            tdClose: r.td_close,
            yfClose: r.yf_close,
            priceDiff: r.price_diff,
            priceDiffPct: r.price_diff_pct,
            consensusPrice: r.consensus_price,
            agreementFlag: Boolean(r.agreement_flag),
            open: r.reconciled_open,
            high: r.reconciled_high,
            low: r.reconciled_low,
            close: r.reconciled_close,
            volume: r.reconciled_volume,
        }));

    return {
        symbol,
        interval: normInterval,
        candles: finalSeries,
        summary: {
            ...summary,
            tdSkippedReason: tdRes.skippedReason || null,
            tdCached: Boolean(tdRes.cached),
            yfCached: Boolean(yfRes.cached),
            yfError: yfRes.error || null,
            fallbackActive: summary.sourceMode !== 'hybrid',
            requestId,
        },
    };
}

module.exports = {
    bucketTimestamp,
    matchCandleSeries,
    syncAndMatchPair,
};
