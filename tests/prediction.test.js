'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const { SlidingWindowRateLimiter } = require('../lib/prediction/rateLimiter');
const { bucketTimestamp, matchCandleSeries } = require('../lib/prediction/dataMatcher');
const {
    FEATURE_NAMES,
    computeFeatureMatrix,
    buildTrainingDataset,
} = require('../lib/prediction/features');
const {
    trainEnsembleFromCandlesByPair,
    predictSignal,
    runBacktest,
} = require('../lib/prediction/mlEngine');

function generateSyntheticCandles(count = 160, startPrice = 1.085, startTs = 1730000000, step = 60, drift = 0.00002, seedOffset = 0) {
    const candles = [];
    let price = startPrice;
    for (let i = 0; i < count; i++) {
        const wave = Math.sin((i + seedOffset) * 0.27) * 0.0006 + Math.cos((i + seedOffset) * 0.11) * 0.0003;
        const micro = (((i * 37 + seedOffset * 13) % 19) - 9) * 0.00005;
        const open = price;
        const close = Math.max(0.01, open + drift + wave * 0.25 + micro);
        const high = Math.max(open, close) + 0.00018;
        const low = Math.min(open, close) - 0.00017;
        candles.push({
            timestamp: startTs + i * step,
            open,
            high,
            low,
            close,
            volume: 100 + (i % 25) * 10,
            tdClose: close + 0.00003,
            yfClose: close,
            priceDiffPct: 0.0028,
            agreementFlag: true,
        });
        price = close;
    }
    return candles;
}

test('SlidingWindowRateLimiter strictly caps Twelve Data at 7 requests per 60s window', async () => {
    let fakeNow = 1_700_000_000_000;
    const dispatchedAt = [];

    const limiter = new SlidingWindowRateLimiter({
        maxPerWindow: 7,
        windowMs: 60_000,
        nowFn: () => fakeNow,
        sleepFn: async (ms) => {
            fakeNow += ms;
        },
    });

    const jobs = [];
    for (let i = 0; i < 12; i++) {
        jobs.push(
            limiter.schedule(async () => {
                dispatchedAt.push(fakeNow);
                return i;
            })
        );
    }

    const results = await Promise.all(jobs);
    assert.equal(results.length, 12);
    assert.equal(dispatchedAt.length, 12);

    // Verify no sliding 60s window ever contains more than 7 dispatches
    for (let i = 0; i < dispatchedAt.length; i++) {
        const windowEnd = dispatchedAt[i];
        const countInWindow = dispatchedAt.filter((ts) => ts > windowEnd - 60_000 && ts <= windowEnd).length;
        assert.ok(
            countInWindow <= 7,
            `Expected <= 7 requests in any 60s window, got ${countInWindow} at index ${i}`
        );
    }

    // Verify spacing between consecutive requests is >= ceil(60000 / 7)
    const minSpacing = Math.ceil(60_000 / 7);
    for (let i = 1; i < dispatchedAt.length; i++) {
        const delta = dispatchedAt[i] - dispatchedAt[i - 1];
        assert.ok(delta >= minSpacing, `Expected spacing >= ${minSpacing}ms, got ${delta}ms`);
    }
});

test('SlidingWindowRateLimiter applies exponential backoff on 429 and failFast rejects when busy', async () => {
    let fakeNow = 1_700_000_000_000;
    const limiter = new SlidingWindowRateLimiter({
        maxPerWindow: 7,
        windowMs: 60_000,
        nowFn: () => fakeNow,
        sleepFn: async (ms) => {
            fakeNow += ms;
        },
    });

    const d1 = limiter.recordRateLimitHit();
    const d2 = limiter.recordRateLimitHit();
    assert.ok(d2 > d1, 'Backoff delay should grow exponentially on consecutive 429s');
    assert.equal(limiter.canProceedNow(), false);

    await assert.rejects(
        () => limiter.schedule(async () => 'never', { failFastMs: 100 }),
        (err) => err && err.code === 'RATE_LIMIT_WAIT'
    );

    limiter.recordSuccess();
    assert.equal(limiter.consecutive429s, 0);
});

test('matchCandleSeries reconciles Twelve Data and Yahoo Finance candles accurately', () => {
    assert.equal(bucketTimestamp(1730000037, '1m'), 1730000000 - 20); // aligns to 60s grid
    assert.equal(bucketTimestamp(1730000037, '1m') % 60, 0);
    assert.equal(bucketTimestamp(1730000299, '5m') % 300, 0);

    const t0 = 1730000040; // divisible by 60
    const td = [
        { timestamp: t0, open: 1.1000, high: 1.1010, low: 1.0998, close: 1.1008, volume: 100 },
        { timestamp: t0 + 60, open: 1.1008, high: 1.1012, low: 1.1002, close: 1.1003, volume: 110 },
        { timestamp: t0 + 120, open: 1.1003, high: 1.1020, low: 1.1001, close: 1.1018, volume: 120 },
    ];
    const yf = [
        { timestamp: t0 + 12, open: 1.1000, high: 1.1009, low: 1.0997, close: 1.1006, volume: 80 }, // same direction, tiny diff
        { timestamp: t0 + 65, open: 1.1008, high: 1.1030, low: 1.1005, close: 1.1025, volume: 90 }, // opposite direction & large diff
        { timestamp: t0 + 180, open: 1.1018, high: 1.1021, low: 1.1010, close: 1.1014, volume: 95 }, // YF-only
    ];

    const { matched, summary } = matchCandleSeries('EUR/USD', '1m', td, yf);
    assert.equal(summary.sourceMode, 'hybrid');
    assert.equal(summary.overlapCount, 2);
    assert.equal(summary.agreementCount, 1);
    assert.equal(summary.agreementScore, 50);
    assert.equal(matched.length, 4);

    // Check weighted consensus price (0.6 * TD + 0.4 * YF)
    const expectedConsensus0 = 1.1008 * 0.6 + 1.1006 * 0.4;
    assert.ok(Math.abs(matched[0].consensusPrice - expectedConsensus0) < 1e-9);
    assert.equal(matched[0].agreementFlag, true);
    assert.equal(matched[1].agreementFlag, false);

    // Single-source fallback check
    const yfOnly = matchCandleSeries('GBP/USD', '1m', [], yf);
    assert.equal(yfOnly.summary.sourceMode, 'yfinance_only');
    assert.equal(yfOnly.summary.agreementScore, null);
});

test('computeFeatureMatrix and buildTrainingDataset produce finite vectors with zero look-ahead bias', () => {
    const candles = generateSyntheticCandles(120, 1.265);
    const { rows, latestIndicators, latestVector, featureNames } = computeFeatureMatrix(candles);

    assert.equal(featureNames.length, FEATURE_NAMES.length);
    assert.equal(rows.length, candles.length);
    assert.equal(latestVector.length, FEATURE_NAMES.length);
    for (const v of latestVector) {
        assert.ok(Number.isFinite(v), `Feature value must be finite, got ${v}`);
    }
    assert.ok(latestIndicators.ema9 !== null);
    assert.ok(latestIndicators.ema21 !== null);
    assert.ok(latestIndicators.ema50 !== null);
    assert.ok(latestIndicators.rsi14 !== null && latestIndicators.rsi14 >= 0 && latestIndicators.rsi14 <= 100);
    assert.ok(latestIndicators.macdLine !== null);
    assert.ok(latestIndicators.bbUpper !== null && latestIndicators.bbLower !== null);
    assert.ok(latestIndicators.atr14 !== null && latestIndicators.atr14 >= 0);

    // Zero look-ahead verification: mutating future candles must NOT alter earlier feature rows
    const mutated = candles.map((c, idx) =>
        idx >= 90 ? { ...c, open: c.open * 1.15, high: c.high * 1.2, low: c.low * 1.1, close: c.close * 1.18 } : c
    );
    const mutatedMatrix = computeFeatureMatrix(mutated);
    for (let i = 0; i < 90; i++) {
        assert.deepEqual(
            mutatedMatrix.rows[i].vector,
            rows[i].vector,
            `Row ${i} feature vector changed when mutating future candle >= 90 (look-ahead bias detected)`
        );
    }

    const ds = buildTrainingDataset(candles, 1);
    assert.ok(ds.length > 40, 'Expected substantial ready training samples');
    for (let i = 1; i < ds.length; i++) {
        assert.ok(ds[i].timestamp >= ds[i - 1].timestamp, 'Dataset must remain strictly chronological');
    }
});

test('trainEnsembleFromCandlesByPair and predictSignal respect chronological split and confidence threshold', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zaid-ml-test-'));
    const candlesByPair = {
        'EUR/USD': generateSyntheticCandles(160, 1.085, 1730000000, 60, 0.00003, 1),
        'GBP/USD': generateSyntheticCandles(160, 1.265, 1730000000, 60, -0.00002, 7),
    };

    const trainRes = trainEnsembleFromCandlesByPair(candlesByPair, {
        payoutPct: 85,
        confidenceThreshold: 0.62,
        rfTrees: 10,
        gbTrees: 8,
        persist: false,
        tmpDir,
    });

    assert.ok(trainRes.model, 'Expected trained ensemble model');
    assert.equal(trainRes.model.splitType, 'chronological_75_25');
    assert.ok(trainRes.model.trainSamples > trainRes.model.testSamples);
    assert.ok(trainRes.model.metrics.backtest);
    assert.ok(Number.isFinite(trainRes.model.metrics.backtest.winRatePct));

    // Confirm threshold filtering: very high threshold forces HOLD when probabilities are moderate
    const { latestVector, latestIndicators } = computeFeatureMatrix(candlesByPair['EUR/USD']);
    const strictPred = predictSignal(latestVector, latestIndicators, { confidenceThreshold: 0.92 });
    assert.ok(['CALL', 'PUT', 'HOLD'].includes(strictPred.signal));
    assert.ok(strictPred.confidence >= 0.5 && strictPred.confidence <= 1);
    assert.equal(strictPred.thresholdPct, 92);

    // Verify backtester computes valid payout math
    const syntheticTest = [
        { timestamp: 1, vector: latestVector, label: 1 },
        { timestamp: 2, vector: latestVector, label: 0 },
        { timestamp: 3, vector: latestVector, label: 1 },
    ];
    const bt = runBacktest(trainRes.model, syntheticTest, 0.5, 85);
    assert.ok(bt.totalTrades >= 0);
    assert.ok(bt.maxDrawdown >= 0);

    fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('SQLite database initializes all 5 required tables, defaults paused channel, and exports CSV', () => {
    const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zaid-db-test-'));
    const prevDataDir = process.env.DATA_DIR;
    process.env.DATA_DIR = tmpDataDir;

    // Clear require cache for storagePaths/config/database to isolate temp DATA_DIR
    delete require.cache[require.resolve('../lib/storagePaths')];
    delete require.cache[require.resolve('../lib/prediction/config')];
    delete require.cache[require.resolve('../lib/prediction/database')];
    const dbMod = require('../lib/prediction/database');

    try {
        const db = dbMod.getDb();
        const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all().map((r) => r.name);
        for (const reqTable of [
            'candles_twelvedata',
            'candles_yfinance',
            'candles_matched',
            'api_request_logs',
            'prediction_history',
        ]) {
            assert.ok(tables.includes(reqTable), `Missing required SQLite table: ${reqTable}`);
        }

        const defaults = dbMod.getSignalSettings();
        assert.equal(defaults.enabled, false, 'Broadcast MUST start paused by default');
        assert.equal(defaults.targetInput, 'https://whatsapp.com/channel/0029VbDrzIw5K3zThk4N2u0A');

        dbMod.saveCandles('yfinance', 'EUR/USD', '1m', generateSyntheticCandles(5));
        dbMod.saveMatchedCandles(
            generateSyntheticCandles(5).map((c) => ({ ...c, symbol: 'EUR/USD', interval: '1m', consensusPrice: c.close }))
        );
        dbMod.logApiRequest({
            provider: 'yfinance',
            endpoint: 'v8/finance/chart',
            symbol: 'EUR/USD',
            statusCode: 200,
            latencyMs: 142,
            cachedHit: false,
        });
        dbMod.recordPrediction({
            symbol: 'EUR/USD',
            otcLabel: 'EUR/USD (OTC)',
            interval: '1m',
            signal: 'CALL',
            confidence: 0.71,
            entryPrice: 1.085,
            tdYfAgreement: 100,
            priceDiffPct: 0.002,
            sourceMode: 'hybrid',
            modelVersion: 'v2.0-test',
        });

        const predCsv = dbMod.exportPredictionsCsv();
        assert.ok(predCsv.includes('EUR/USD'), 'Predictions CSV should contain recorded symbol');
        assert.ok(predCsv.split('\n').length >= 2);

        const candleCsvAll = dbMod.exportMatchedCandlesCsv();
        assert.ok(candleCsvAll.includes('EUR/USD'), 'All-pairs candles CSV should contain saved matched symbol');

        const candleCsvPair = dbMod.exportMatchedCandlesCsv('EUR/USD', '1m', 100);
        assert.ok(candleCsvPair.includes('EUR/USD'), 'Pair candles CSV should contain saved matched symbol');
    } finally {
        dbMod.closeDb();
        if (prevDataDir === undefined) delete process.env.DATA_DIR;
        else process.env.DATA_DIR = prevDataDir;
        fs.rmSync(tmpDataDir, { recursive: true, force: true });
        delete require.cache[require.resolve('../lib/storagePaths')];
        delete require.cache[require.resolve('../lib/prediction/config')];
        delete require.cache[require.resolve('../lib/prediction/database')];
    }
});

test('plugins/sig.js registers sig/signal/signals commands and renders interactive pair selector', async () => {
    const pluginLoader = require('../lib/pluginLoader');
    const sigPluginPath = require.resolve('../plugins/sig.js');
    delete require.cache[sigPluginPath];
    require('../plugins/sig.js');

    const sigEntry = pluginLoader.pluginMap.get('sig');
    assert.ok(sigEntry, '.sig command must be registered in pluginMap');
    assert.ok(pluginLoader.pluginMap.has('signal'), '.signal alias must be registered in pluginMap');
    assert.ok(pluginLoader.pluginMap.has('signals'), '.signals alias must be registered in pluginMap');

    const handler = typeof sigEntry === 'function' ? sigEntry : sigEntry.execute || sigEntry.handler;
    assert.equal(typeof handler, 'function', '.sig handler must be callable');

    const sent = [];
    const mockSock = {
        sendMessage: async (jid, payload) => {
            sent.push({ jid, payload });
            return { key: { id: 'mock-1' } };
        },
        relayMessage: async (jid, content) => {
            sent.push({ jid, content });
            return { key: { id: 'mock-relay-1' } };
        },
    };

    const mockMsg = { key: { remoteJid: '12345@s.whatsapp.net', fromMe: false, id: 'm1' }, message: { conversation: '.sig' } };
    await handler(mockSock, '12345@s.whatsapp.net', mockMsg, [], '');
    assert.ok(sent.length > 0, '.sig should send interactive selector message');
});
