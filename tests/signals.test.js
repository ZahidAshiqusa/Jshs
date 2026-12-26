'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { SIGNAL_PAIRS, normalizePairId, normalizeTimeframe, isForexMarketOpen } = require('../lib/signals/pairs');
const { analyzeCandles, resampleTo5m } = require('../lib/signals/indicators');
const { MarketDataProvider } = require('../lib/signals/marketData');
const { SignalsEngine, gradeOutcome } = require('../lib/signals/engine');

function buildTrendingCandles({ count = 120, startPrice = 1.1, step = 0.0005, startTime = 1766700000000, wobble = 0.00015 }) {
    const out = [];
    let price = startPrice;
    for (let i = 0; i < count; i++) {
        // Gentle pullbacks every 4th bar to avoid 6+ same-color exhaustion filter
        const isPullback = i % 4 === 2;
        const delta = isPullback ? -step * 0.45 : step;
        const open = price;
        const close = price + delta;
        const high = Math.max(open, close) + wobble;
        const low = Math.min(open, close) - wobble;
        out.push({
            time: startTime + i * 60000,
            open,
            high,
            low,
            close,
            volume: 100 + (i % 10) * 8,
        });
        price = close;
    }
    return out;
}

function buildChoppyCandles({ count = 120, center = 100, startTime = 1766700000000 }) {
    const out = [];
    for (let i = 0; i < count; i++) {
        const dir = i % 2 === 0 ? 1 : -1;
        const open = center + dir * 0.01;
        const close = center - dir * 0.01;
        out.push({
            time: startTime + i * 60000,
            open,
            high: center + 0.02,
            low: center - 0.02,
            close,
            volume: 20,
        });
    }
    return out;
}

test('pairs catalog validates allowlisted symbols, timeframes, and FX market hours', () => {
    assert.ok(SIGNAL_PAIRS.length >= 15);
    assert.equal(normalizePairId('eur/usd'), 'EURUSD');
    assert.equal(normalizePairId('btc-usd'), 'BTCUSD');
    assert.equal(normalizePairId('../etc/passwd'), null);
    assert.equal(normalizeTimeframe('5m'), '5m');
    assert.equal(normalizeTimeframe('99m'), '1m');

    // Saturday UTC is closed
    assert.equal(isForexMarketOpen(new Date('2026-12-26T12:00:00Z')), false);
    // Wednesday UTC is open
    assert.equal(isForexMarketOpen(new Date('2026-12-23T12:00:00Z')), true);
});

test('8-factor indicator engine identifies uptrend CALL, downtrend PUT, and suppresses flat chop as WAIT', () => {
    const bull = analyzeCandles(buildTrendingCandles({ count: 120, startPrice: 1.08, step: 0.0006 }), '1m', 5);
    assert.equal(bull.ready, true);
    assert.equal(bull.direction, 'CALL');
    assert.ok(bull.score >= 60, `Expected strong CALL score, got ${bull.score}`);
    assert.equal(bull.factors.length, 8);
    assert.equal(bull.mtfBias, 'BULLISH');
    assert.ok(bull.overlay.candles.length === 45);

    const bear = analyzeCandles(buildTrendingCandles({ count: 120, startPrice: 1.2, step: -0.0006 }), '1m', 5);
    assert.equal(bear.ready, true);
    assert.equal(bear.direction, 'PUT');
    assert.ok(bear.score >= 60, `Expected strong PUT score, got ${bear.score}`);
    assert.equal(bear.mtfBias, 'BEARISH');

    const chop = analyzeCandles(buildChoppyCandles({ count: 120 }), '1m', 2);
    assert.equal(chop.direction, 'WAIT');
    assert.ok(chop.warnings.length > 0);

    const short = analyzeCandles(buildTrendingCandles({ count: 10 }), '1m', 5);
    assert.equal(short.ready, false);
    assert.equal(short.direction, 'WAIT');
});

test('resampleTo5m accurately merges OHLCV bars', () => {
    const base = 1766700000000 - (1766700000000 % 300000);
    const bars = [
        { time: base, open: 10, high: 12, low: 9, close: 11, volume: 1 },
        { time: base + 60000, open: 11, high: 15, low: 10, close: 13, volume: 2 },
        { time: base + 120000, open: 13, high: 14, low: 8, close: 9, volume: 3 },
    ];
    const out = resampleTo5m(bars);
    assert.equal(out.length, 1);
    assert.equal(out[0].open, 10);
    assert.equal(out[0].high, 15);
    assert.equal(out[0].low, 8);
    assert.equal(out[0].close, 9);
    assert.equal(out[0].volume, 6);
});

test('gradeOutcome scores CALL, PUT, and DOJI accurately', () => {
    assert.equal(gradeOutcome('CALL', 1.1, 1.101), 'WIN');
    assert.equal(gradeOutcome('CALL', 1.1, 1.099), 'LOSS');
    assert.equal(gradeOutcome('CALL', 1.1, 1.1), 'DOJI');
    assert.equal(gradeOutcome('PUT', 1.1, 1.099), 'WIN');
    assert.equal(gradeOutcome('PUT', 1.1, 1.101), 'LOSS');
});

test('MarketDataProvider enforces Twelve Data credit limits and never leaks API key', () => {
    const prevKey = process.env.TWELVE_DATA_API_KEY;
    process.env.TWELVE_DATA_API_KEY = 'secret_test_key_123456';
    try {
        const provider = new MarketDataProvider();
        assert.equal(provider.isTwelveDataConfigured(), true);
        for (let i = 0; i < 6; i++) {
            assert.equal(provider._canSpendTwelveData(1), true);
            provider._recordTwelveDataSpend(1);
        }
        assert.equal(provider._canSpendTwelveData(1), false);
        const meta = provider.getMeta();
        assert.equal(meta.twelveDataConfigured, true);
        assert.equal(JSON.stringify(meta).includes('secret_test_key'), false);
    } finally {
        if (prevKey === undefined) delete process.env.TWELVE_DATA_API_KEY;
        else process.env.TWELVE_DATA_API_KEY = prevKey;
    }
});

test('SignalsEngine sorts strongest active setups first, persists history, and grades real outcomes', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zaid-signals-test-'));
    try {
        const now = Date.now();
        const alignedStart = Math.floor(now / 60000) * 60000 - 120 * 60000;
        const mockProvider = {
            cache: new Map([
                ['BTCUSD', { candles: buildTrendingCandles({ count: 120, startPrice: 90000, step: 45, startTime: alignedStart, wobble: 12 }), source: 'Binance Live', fetchedAt: now, marketClosed: false, lastError: null }],
                ['ETHUSD', { candles: buildChoppyCandles({ count: 120, center: 3200, startTime: alignedStart }), source: 'Binance Live', fetchedAt: now, marketClosed: false, lastError: null }],
                ['SOLUSD', { candles: buildTrendingCandles({ count: 120, startPrice: 210, step: -0.25, startTime: alignedStart, wobble: 0.06 }), source: 'Binance Live', fetchedAt: now, marketClosed: false, lastError: null }],
            ]),
            async refreshAll() {},
            getCached(id) { return this.cache.get(id) || null; },
            isTwelveDataConfigured() { return false; },
            getMeta() { return { twelveDataConfigured: false, forexMarketOpen: false, binanceActivePairs: 3, krakenActivePairs: 0, twelveDataActivePairs: 0, twelveDataCallsToday: 0, twelveDataCallsThisMin: 0 }; },
        };

        const engine = new SignalsEngine({ provider: mockProvider, dataDir: tmpDir });
        await engine.refreshNow({ force: true });

        const snap = engine.getSignalsSnapshot({ timeframe: '1m' });
        assert.equal(snap.ok, true);
        assert.ok(snap.counts.active >= 2);
        // Strongest active setups strictly precede WAIT
        assert.ok(snap.signals[0].direction === 'CALL' || snap.signals[0].direction === 'PUT');
        const ethIdx = snap.signals.findIndex((s) => s.id === 'ETHUSD');
        assert.equal(snap.signals[ethIdx].direction, 'WAIT');
        assert.ok(ethIdx > 1);

        // History file persisted on disk
        assert.ok(fs.existsSync(path.join(tmpDir, 'signals-history.json')));
        const hist = engine.getHistory({ timeframe: '1m' });
        assert.ok(hist.records.length >= 2);

        // Simulate next candle close for BTCUSD CALL -> WIN
        const btcRec = hist.records.find((r) => r.pairId === 'BTCUSD');
        assert.ok(btcRec);
        const btcEntry = mockProvider.cache.get('BTCUSD');
        btcEntry.candles.push({
            time: btcRec.entryTime,
            open: btcRec.entryPrice,
            high: btcRec.entryPrice + 50,
            low: btcRec.entryPrice - 5,
            close: btcRec.entryPrice + 40,
            volume: 120,
        });
        engine._recordAndGrade('1m', snap.signals, btcRec.expiryTime + 1000);
        const updatedHist = engine.getHistory({ timeframe: '1m' });
        const gradedBtc = updatedHist.records.find((r) => r.key === btcRec.key);
        assert.equal(gradedBtc.result, 'WIN');
        assert.equal(updatedHist.summary.wins >= 1, true);

        const chart = engine.getChartData('BTC/USD', '1m');
        assert.equal(chart.ok, true);
        assert.equal(chart.pair.id, 'BTCUSD');
        assert.ok(chart.overlay.candles.length === 45);
        assert.equal(engine.getChartData('INVALIDPAIR', '1m'), null);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});
