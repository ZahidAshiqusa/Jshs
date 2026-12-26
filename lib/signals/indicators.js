'use strict';

/**
 * Pure quantitative technical indicator & 8-factor confluence engine.
 * Operates exclusively on real closed/live OHLC candle arrays:
 *   { time: unixMs, open, high, low, close, volume }
 */

function round(n, digits = 6) {
    if (!Number.isFinite(n)) return null;
    const p = 10 ** digits;
    return Math.round(n * p) / p;
}

function sma(values, period) {
    if (!Array.isArray(values) || values.length < period || period <= 0) return null;
    let sum = 0;
    for (let i = values.length - period; i < values.length; i++) sum += values[i];
    return sum / period;
}

function emaSeries(values, period) {
    const out = new Array(values.length).fill(null);
    if (!Array.isArray(values) || values.length < period || period <= 0) return out;
    let seed = 0;
    for (let i = 0; i < period; i++) seed += values[i];
    let prev = seed / period;
    out[period - 1] = prev;
    const k = 2 / (period + 1);
    for (let i = period; i < values.length; i++) {
        prev = values[i] * k + prev * (1 - k);
        out[i] = prev;
    }
    return out;
}

function rsiSeries(closes, period = 14) {
    const out = new Array(closes.length).fill(null);
    if (!Array.isArray(closes) || closes.length <= period) return out;
    let gainSum = 0;
    let lossSum = 0;
    for (let i = 1; i <= period; i++) {
        const diff = closes[i] - closes[i - 1];
        if (diff >= 0) gainSum += diff;
        else lossSum += -diff;
    }
    let avgGain = gainSum / period;
    let avgLoss = lossSum / period;
    out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

    for (let i = period + 1; i < closes.length; i++) {
        const diff = closes[i] - closes[i - 1];
        const gain = diff > 0 ? diff : 0;
        const loss = diff < 0 ? -diff : 0;
        avgGain = (avgGain * (period - 1) + gain) / period;
        avgLoss = (avgLoss * (period - 1) + loss) / period;
        out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    }
    return out;
}

function macdSeries(closes, fast = 12, slow = 26, signalPeriod = 9) {
    const emaFast = emaSeries(closes, fast);
    const emaSlow = emaSeries(closes, slow);
    const macdLine = closes.map((_, i) =>
        emaFast[i] !== null && emaSlow[i] !== null ? emaFast[i] - emaSlow[i] : null
    );
    const validStart = macdLine.findIndex((v) => v !== null);
    const signalLine = new Array(closes.length).fill(null);
    if (validStart >= 0) {
        const compact = macdLine.slice(validStart);
        const compactSig = emaSeries(compact, signalPeriod);
        for (let i = 0; i < compactSig.length; i++) {
            signalLine[validStart + i] = compactSig[i];
        }
    }
    const histogram = closes.map((_, i) =>
        macdLine[i] !== null && signalLine[i] !== null ? macdLine[i] - signalLine[i] : null
    );
    return { macdLine, signalLine, histogram };
}

function stochasticSeries(candles, kPeriod = 14, smoothK = 3, dPeriod = 3) {
    const rawK = new Array(candles.length).fill(null);
    for (let i = kPeriod - 1; i < candles.length; i++) {
        let lowest = Infinity;
        let highest = -Infinity;
        for (let j = i - kPeriod + 1; j <= i; j++) {
            if (candles[j].low < lowest) lowest = candles[j].low;
            if (candles[j].high > highest) highest = candles[j].high;
        }
        const range = highest - lowest;
        rawK[i] = range > 0 ? ((candles[i].close - lowest) / range) * 100 : 50;
    }

    const kLine = new Array(candles.length).fill(null);
    for (let i = kPeriod - 1 + smoothK - 1; i < candles.length; i++) {
        let sum = 0;
        let ok = true;
        for (let j = i - smoothK + 1; j <= i; j++) {
            if (rawK[j] === null) { ok = false; break; }
            sum += rawK[j];
        }
        if (ok) kLine[i] = sum / smoothK;
    }

    const dLine = new Array(candles.length).fill(null);
    for (let i = kPeriod - 1 + smoothK - 1 + dPeriod - 1; i < candles.length; i++) {
        let sum = 0;
        let ok = true;
        for (let j = i - dPeriod + 1; j <= i; j++) {
            if (kLine[j] === null) { ok = false; break; }
            sum += kLine[j];
        }
        if (ok) dLine[i] = sum / dPeriod;
    }
    return { kLine, dLine };
}

function bollingerSeries(closes, period = 20, mult = 2) {
    const upper = new Array(closes.length).fill(null);
    const middle = new Array(closes.length).fill(null);
    const lower = new Array(closes.length).fill(null);
    for (let i = period - 1; i < closes.length; i++) {
        let sum = 0;
        for (let j = i - period + 1; j <= i; j++) sum += closes[j];
        const mean = sum / period;
        let varSum = 0;
        for (let j = i - period + 1; j <= i; j++) {
            const d = closes[j] - mean;
            varSum += d * d;
        }
        const std = Math.sqrt(varSum / period);
        middle[i] = mean;
        upper[i] = mean + mult * std;
        lower[i] = mean - mult * std;
    }
    return { upper, middle, lower };
}

function atrSeries(candles, period = 14) {
    const tr = new Array(candles.length).fill(null);
    for (let i = 1; i < candles.length; i++) {
        const c = candles[i];
        const prevClose = candles[i - 1].close;
        tr[i] = Math.max(
            c.high - c.low,
            Math.abs(c.high - prevClose),
            Math.abs(c.low - prevClose)
        );
    }
    const atr = new Array(candles.length).fill(null);
    if (candles.length <= period) return atr;
    let sum = 0;
    for (let i = 1; i <= period; i++) sum += tr[i];
    let prev = sum / period;
    atr[period] = prev;
    for (let i = period + 1; i < candles.length; i++) {
        prev = (prev * (period - 1) + tr[i]) / period;
        atr[i] = prev;
    }
    return atr;
}

function adxValue(candles, period = 14) {
    if (candles.length < period * 2 + 2) return null;
    const plusDM = [];
    const minusDM = [];
    const tr = [];
    for (let i = 1; i < candles.length; i++) {
        const curr = candles[i];
        const prev = candles[i - 1];
        const up = curr.high - prev.high;
        const down = prev.low - curr.low;
        plusDM.push(up > down && up > 0 ? up : 0);
        minusDM.push(down > up && down > 0 ? down : 0);
        tr.push(Math.max(curr.high - curr.low, Math.abs(curr.high - prev.close), Math.abs(curr.low - prev.close)));
    }
    let trSmooth = 0;
    let pSmooth = 0;
    let mSmooth = 0;
    for (let i = 0; i < period; i++) {
        trSmooth += tr[i];
        pSmooth += plusDM[i];
        mSmooth += minusDM[i];
    }
    const dxList = [];
    for (let i = period; i < tr.length; i++) {
        trSmooth = trSmooth - trSmooth / period + tr[i];
        pSmooth = pSmooth - pSmooth / period + plusDM[i];
        mSmooth = mSmooth - mSmooth / period + minusDM[i];
        const pDI = trSmooth > 0 ? (pSmooth / trSmooth) * 100 : 0;
        const mDI = trSmooth > 0 ? (mSmooth / trSmooth) * 100 : 0;
        const denom = pDI + mDI;
        dxList.push(denom > 0 ? (Math.abs(pDI - mDI) / denom) * 100 : 0);
    }
    if (dxList.length < period) return null;
    let adx = dxList.slice(0, period).reduce((a, b) => a + b, 0) / period;
    for (let i = period; i < dxList.length; i++) {
        adx = (adx * (period - 1) + dxList[i]) / period;
    }
    const lastPlusDI = trSmooth > 0 ? (pSmooth / trSmooth) * 100 : 0;
    const lastMinusDI = trSmooth > 0 ? (mSmooth / trSmooth) * 100 : 0;
    return { adx, plusDI: lastPlusDI, minusDI: lastMinusDI };
}

function detectSwingLevels(candles, lookback = 50) {
    const slice = candles.slice(-Math.min(candles.length, lookback));
    const supports = [];
    const resistances = [];
    for (let i = 2; i < slice.length - 2; i++) {
        const c = slice[i];
        const isHigh = c.high >= slice[i - 1].high && c.high >= slice[i - 2].high && c.high >= slice[i + 1].high && c.high >= slice[i + 2].high;
        const isLow = c.low <= slice[i - 1].low && c.low <= slice[i - 2].low && c.low <= slice[i + 1].low && c.low <= slice[i + 2].low;
        if (isHigh) resistances.push(c.high);
        if (isLow) supports.push(c.low);
    }
    const last = slice[slice.length - 1].close;
    const nearSupport = supports.filter((s) => s <= last * 1.002).sort((a, b) => b - a)[0] ?? Math.min(...slice.map((c) => c.low));
    const nearResistance = resistances.filter((r) => r >= last * 0.998).sort((a, b) => a - b)[0] ?? Math.max(...slice.map((c) => c.high));
    return { nearSupport, nearResistance };
}

function detectCandlePattern(candles) {
    if (candles.length < 3) return { name: 'None', vote: 'NEUTRAL', reason: 'Insufficient candles' };
    const curr = candles[candles.length - 1];
    const prev = candles[candles.length - 2];

    const body = Math.abs(curr.close - curr.open);
    const range = curr.high - curr.low;
    const upperWick = curr.high - Math.max(curr.open, curr.close);
    const lowerWick = Math.min(curr.open, curr.close) - curr.low;
    const prevBody = Math.abs(prev.close - prev.open);
    const isBull = curr.close > curr.open;
    const isBear = curr.close < curr.open;
    const prevBull = prev.close > prev.open;
    const prevBear = prev.close < prev.open;

    if (range <= 0 || body / range < 0.09) {
        return { name: 'Doji Indecision', vote: 'NEUTRAL', reason: 'Thin body signals market hesitation' };
    }
    // Bullish engulfing
    if (isBull && prevBear && curr.close >= prev.open && curr.open <= prev.close && body > prevBody * 1.05) {
        return { name: 'Bullish Engulfing', vote: 'CALL', reason: 'Buyers fully engulfed prior bearish candle' };
    }
    // Bearish engulfing
    if (isBear && prevBull && curr.open >= prev.close && curr.close <= prev.open && body > prevBody * 1.05) {
        return { name: 'Bearish Engulfing', vote: 'PUT', reason: 'Sellers fully engulfed prior bullish candle' };
    }
    // Hammer / Bullish pin bar
    if (lowerWick >= body * 2.1 && upperWick <= body * 0.85) {
        return { name: 'Bullish Pin Bar', vote: 'CALL', reason: 'Strong lower-wick rejection of lower prices' };
    }
    // Shooting Star / Bearish pin bar
    if (upperWick >= body * 2.1 && lowerWick <= body * 0.85) {
        return { name: 'Bearish Pin Bar', vote: 'PUT', reason: 'Strong upper-wick rejection of higher prices' };
    }
    // Three-bar momentum continuation
    const prev2 = candles[candles.length - 3];
    if (isBull && prevBull && prev2.close > prev2.open && body > prevBody * 0.85) {
        return { name: 'Bullish Momentum', vote: 'CALL', reason: 'Three rising closes showing active demand' };
    }
    if (isBear && prevBear && prev2.close < prev2.open && body > prevBody * 0.85) {
        return { name: 'Bearish Momentum', vote: 'PUT', reason: 'Three falling closes showing active supply' };
    }
    if (isBull && body / range > 0.65) {
        return { name: 'Strong Bull Body', vote: 'CALL', reason: 'Decisive buyer-controlled candle body' };
    }
    if (isBear && body / range > 0.65) {
        return { name: 'Strong Bear Body', vote: 'PUT', reason: 'Decisive seller-controlled candle body' };
    }
    return { name: 'Mixed Bar', vote: 'NEUTRAL', reason: 'No dominant candlestick trigger' };
}

function resampleTo5m(candles1m) {
    if (!Array.isArray(candles1m) || candles1m.length === 0) return [];
    const bucketMs = 5 * 60 * 1000;
    const buckets = new Map();
    for (const c of candles1m) {
        const key = Math.floor(c.time / bucketMs) * bucketMs;
        if (!buckets.has(key)) {
            buckets.set(key, {
                time: key,
                open: c.open,
                high: c.high,
                low: c.low,
                close: c.close,
                volume: Number(c.volume) || 0,
            });
        } else {
            const b = buckets.get(key);
            if (c.high > b.high) b.high = c.high;
            if (c.low < b.low) b.low = c.low;
            b.close = c.close;
            b.volume += Number(c.volume) || 0;
        }
    }
    return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

function computeHigherTimeframeBias(candles5m) {
    if (!Array.isArray(candles5m) || candles5m.length < 18) {
        return { bias: 'NEUTRAL', detail: 'Warming up 5m candles' };
    }
    const closes = candles5m.map((c) => c.close);
    const e9 = emaSeries(closes, 9);
    const e21 = emaSeries(closes, 21);
    const rsi = rsiSeries(closes, Math.min(14, Math.max(6, closes.length - 2)));
    const i = closes.length - 1;
    const fast = e9[i];
    const slow = e21[i] ?? e9[i - 1];
    const r = rsi[i];
    if (fast !== null && slow !== null) {
        const relGap = Math.abs(fast - slow) / Math.max(Math.abs(closes[i]), 1e-8);
        if (relGap >= 0.00002) {
            if (fast > slow && (r === null || r >= 48)) {
                return { bias: 'BULLISH', detail: `5m EMA9 above EMA21${r !== null ? ` · RSI ${r.toFixed(1)}` : ''}` };
            }
            if (fast < slow && (r === null || r <= 52)) {
                return { bias: 'BEARISH', detail: `5m EMA9 below EMA21${r !== null ? ` · RSI ${r.toFixed(1)}` : ''}` };
            }
        }
    }
    return { bias: 'NEUTRAL', detail: `5m trend consolidating${r !== null ? ` · RSI ${r.toFixed(1)}` : ''}` };
}

function countConsecutiveSameColor(candles) {
    if (candles.length < 2) return 0;
    const lastDir = candles[candles.length - 1].close >= candles[candles.length - 1].open ? 1 : -1;
    let count = 0;
    for (let i = candles.length - 1; i >= 0; i--) {
        const d = candles[i].close >= candles[i].open ? 1 : -1;
        if (d === lastDir) count++;
        else break;
    }
    return count * lastDir;
}

/**
 * Core 8-Factor Confluence Analysis.
 * Returns normalized direction (CALL / PUT / WAIT), confidence score (0-100),
 * strength tier, trigger summary, factor votes, and chart overlay arrays.
 */
function analyzeCandles(rawCandles1m, timeframe = '1m', decimals = 5) {
    const candles1m = Array.isArray(rawCandles1m)
        ? rawCandles1m.filter((c) => c && Number.isFinite(c.close) && Number.isFinite(c.open) && Number.isFinite(c.high) && Number.isFinite(c.low))
        : [];
    const candles = timeframe === '5m' ? resampleTo5m(candles1m) : candles1m;
    const candles5m = timeframe === '5m' ? candles : resampleTo5m(candles1m);

    if (candles.length < 30) {
        return {
            ready: false,
            direction: 'WAIT',
            score: 0,
            strength: 'Weak',
            entryPrice: candles.length ? candles[candles.length - 1].close : null,
            candleTime: candles.length ? candles[candles.length - 1].time : null,
            mtfBias: 'NEUTRAL',
            mtfAligned: false,
            mtfDetail: 'Insufficient candles to compute 8-factor confluence',
            summaryTriggers: ['Collecting live candles'],
            warnings: ['Need at least 30 closed candles before emitting a signal'],
            factors: [],
            overlay: null,
        };
    }

    const closes = candles.map((c) => c.close);
    const i = closes.length - 1;
    const price = closes[i];

    const e9 = emaSeries(closes, 9);
    const e21 = emaSeries(closes, 21);
    const e50 = emaSeries(closes, Math.min(50, Math.max(25, Math.floor(closes.length * 0.7))));
    const rsi = rsiSeries(closes, 14);
    const macd = macdSeries(closes, 12, 26, 9);
    const stoch = stochasticSeries(candles, 14, 3, 3);
    const bb = bollingerSeries(closes, 20, 2);
    const atr = atrSeries(candles, 14);
    const adxObj = adxValue(candles, 14);
    const levels = detectSwingLevels(candles, 50);
    const pattern = detectCandlePattern(candles);
    const mtf = computeHigherTimeframeBias(candles5m);
    const consec = countConsecutiveSameColor(candles);

    const factors = [];

    // 1. EMA Trend Alignment (weight 18)
    let trendVote = 'NEUTRAL';
    let trendReading = 'Mixed';
    let trendReason = 'Short and medium EMAs are intertwined';
    const ema9 = e9[i];
    const ema21 = e21[i];
    const ema50 = e50[i];
    const ema9Prev = e9[i - 1];
    if (ema9 !== null && ema21 !== null) {
        const relEmaGap = Math.abs(ema9 - ema21) / Math.max(Math.abs(price), 1e-8);
        const slopeUp = ema9Prev !== null && ema9 > ema9Prev;
        const slopeDown = ema9Prev !== null && ema9 < ema9Prev;
        if (relEmaGap < 0.00002) {
            trendVote = 'NEUTRAL';
            trendReading = 'Flat';
            trendReason = 'EMA 9 and EMA 21 are essentially overlapping';
        } else if (ema9 > ema21 && (ema50 === null || price >= ema50) && slopeUp) {
            trendVote = 'CALL';
            trendReading = 'Bullish stack';
            trendReason = 'EMA 9 above EMA 21 with upward slope';
        } else if (ema9 < ema21 && (ema50 === null || price <= ema50) && slopeDown) {
            trendVote = 'PUT';
            trendReading = 'Bearish stack';
            trendReason = 'EMA 9 below EMA 21 with downward slope';
        } else if (ema9 > ema21) {
            trendVote = 'CALL';
            trendReading = 'Mild up';
            trendReason = 'EMA 9 holds above EMA 21';
        } else if (ema9 < ema21) {
            trendVote = 'PUT';
            trendReading = 'Mild down';
            trendReason = 'EMA 9 holds below EMA 21';
        }
    }
    factors.push({ key: 'ema', label: 'EMA 9 / 21 / 50 Trend', reading: trendReading, vote: trendVote, weight: 18, reason: trendReason });

    // 2. RSI(14) Momentum & Pullback (weight 15)
    const r = rsi[i];
    const rPrev = rsi[i - 1];
    const strongUpTrend = trendVote === 'CALL' && adxObj !== null && adxObj.adx >= 25 && adxObj.plusDI > adxObj.minusDI;
    const strongDownTrend = trendVote === 'PUT' && adxObj !== null && adxObj.adx >= 25 && adxObj.minusDI > adxObj.plusDI;
    let rsiVote = 'NEUTRAL';
    let rsiReason = 'RSI is flat in neutral zone';
    if (r !== null && rPrev !== null) {
        if (r <= 31 && r >= rPrev && !strongDownTrend) {
            rsiVote = 'CALL';
            rsiReason = 'Oversold bounce turning upward';
        } else if (r >= 69 && r <= rPrev && !strongUpTrend) {
            rsiVote = 'PUT';
            rsiReason = 'Overbought pullback turning downward';
        } else if (r >= 52 && r <= 72 && r > rPrev) {
            rsiVote = 'CALL';
            rsiReason = 'Healthy bullish momentum rising';
        } else if (r <= 48 && r >= 28 && r < rPrev) {
            rsiVote = 'PUT';
            rsiReason = 'Healthy bearish momentum falling';
        } else if (r > 78 && strongUpTrend && candles[i].close >= candles[i].open) {
            rsiVote = 'CALL';
            rsiReason = 'Strong uptrend momentum holding elevated RSI';
        } else if (r < 22 && strongDownTrend && candles[i].close <= candles[i].open) {
            rsiVote = 'PUT';
            rsiReason = 'Strong downtrend momentum holding low RSI';
        } else if (r > 78 && candles[i].close < candles[i].open) {
            rsiVote = 'PUT';
            rsiReason = 'Overbought reversal confirmed by bearish candle';
        } else if (r < 22 && candles[i].close > candles[i].open) {
            rsiVote = 'CALL';
            rsiReason = 'Oversold reversal confirmed by bullish candle';
        }
    }
    factors.push({
        key: 'rsi',
        label: 'RSI (14)',
        reading: r !== null ? r.toFixed(1) : '—',
        vote: rsiVote,
        weight: 15,
        reason: rsiReason,
    });

    // 3. MACD(12,26,9) Crossover & Histogram (weight 15)
    const hist = macd.histogram[i];
    const histPrev = macd.histogram[i - 1];
    const macdVal = macd.macdLine[i];
    const sigVal = macd.signalLine[i];
    const macdDeadband = Math.max(1e-8, Math.abs(price) * 0.00001);
    let macdVote = 'NEUTRAL';
    let macdReading = 'Flat';
    let macdReason = 'Histogram shows weak conviction';
    if (hist !== null && histPrev !== null && macdVal !== null && sigVal !== null) {
        if (hist > macdDeadband && histPrev <= macdDeadband) {
            macdVote = 'CALL';
            macdReading = 'Bull cross';
            macdReason = 'Fresh MACD bullish crossover above signal';
        } else if (hist < -macdDeadband && histPrev >= -macdDeadband) {
            macdVote = 'PUT';
            macdReading = 'Bear cross';
            macdReason = 'Fresh MACD bearish crossover below signal';
        } else if (hist > macdDeadband && hist >= histPrev) {
            macdVote = 'CALL';
            macdReading = 'Expanding +';
            macdReason = 'Positive MACD histogram expanding';
        } else if (hist < -macdDeadband && hist <= histPrev) {
            macdVote = 'PUT';
            macdReading = 'Expanding -';
            macdReason = 'Negative MACD histogram expanding';
        } else if (macdVal > macdDeadband && strongUpTrend) {
            macdVote = 'CALL';
            macdReading = 'Bullish > 0';
            macdReason = 'MACD line holding firmly positive in uptrend';
        } else if (macdVal < -macdDeadband && strongDownTrend) {
            macdVote = 'PUT';
            macdReading = 'Bearish < 0';
            macdReason = 'MACD line holding firmly negative in downtrend';
        } else if (Math.abs(hist) > macdDeadband) {
            macdReading = hist >= 0 ? 'Fading +' : 'Fading -';
        }
    }
    factors.push({ key: 'macd', label: 'MACD (12, 26, 9)', reading: macdReading, vote: macdVote, weight: 15, reason: macdReason });

    // 4. Stochastic(14,3,3) Oscillator (weight 10)
    const sk = stoch.kLine[i];
    const sd = stoch.dLine[i];
    const skPrev = stoch.kLine[i - 1];
    const sdPrev = stoch.dLine[i - 1];
    let stVote = 'NEUTRAL';
    let stReason = 'No active %K/%D trigger';
    if (sk !== null && sd !== null && skPrev !== null && sdPrev !== null) {
        if (sk > sd && skPrev <= sdPrev && sk < 80) {
            stVote = 'CALL';
            stReason = 'Bullish %K/%D crossover';
        } else if (sk < sd && skPrev >= sdPrev && sk > 20) {
            stVote = 'PUT';
            stReason = 'Bearish %K/%D crossover';
        } else if (sk < 22 && sk > skPrev && !strongDownTrend) {
            stVote = 'CALL';
            stReason = 'Exiting oversold region';
        } else if (sk > 78 && sk < skPrev && !strongUpTrend) {
            stVote = 'PUT';
            stReason = 'Exiting overbought region';
        } else if (sk >= 75 && strongUpTrend && candles[i].close >= candles[i].open) {
            stVote = 'CALL';
            stReason = 'Embedded bullish momentum in active uptrend';
        } else if (sk <= 25 && strongDownTrend && candles[i].close <= candles[i].open) {
            stVote = 'PUT';
            stReason = 'Embedded bearish momentum in active downtrend';
        }
    }
    factors.push({
        key: 'stoch',
        label: 'Stochastic (14, 3, 3)',
        reading: sk !== null && sd !== null ? `${sk.toFixed(0)} / ${sd.toFixed(0)}` : '—',
        vote: stVote,
        weight: 10,
        reason: stReason,
    });

    // 5. Bollinger Bands (20, 2) + ATR Volatility (weight 12)
    const bbU = bb.upper[i];
    const bbM = bb.middle[i];
    const bbL = bb.lower[i];
    const curAtr = atr[i];
    const avgAtr = sma(atr.slice(Math.max(0, i - 20), i + 1).filter((v) => v !== null), 10);
    let bbVote = 'NEUTRAL';
    let bbReading = 'Mid-band';
    let bbReason = 'Price hovering near middle Bollinger band';
    const pctB = bbU !== null && bbL !== null && bbU > bbL ? (price - bbL) / (bbU - bbL) : 0.5;
    if (bbU !== null && bbL !== null && bbM !== null) {
        if (pctB <= 0.14 && price >= candles[i].open) {
            bbVote = 'CALL';
            bbReading = 'Lower bounce';
            bbReason = 'Rejection rebound off lower Bollinger band';
        } else if (pctB >= 0.86 && price <= candles[i].open) {
            bbVote = 'PUT';
            bbReading = 'Upper bounce';
            bbReason = 'Rejection pullback off upper Bollinger band';
        } else if (pctB > 0.55 && pctB < 0.88 && trendVote === 'CALL') {
            bbVote = 'CALL';
            bbReading = 'Upper lane';
            bbReason = 'Price riding bullish upper half of band';
        } else if (pctB < 0.45 && pctB > 0.12 && trendVote === 'PUT') {
            bbVote = 'PUT';
            bbReading = 'Lower lane';
            bbReason = 'Price riding bearish lower half of band';
        }
    }
    factors.push({ key: 'bb', label: 'Bollinger (20, 2)', reading: bbReading, vote: bbVote, weight: 12, reason: bbReason });

    // 6. ADX(14) Directional Strength (weight 10)
    let adxVote = 'NEUTRAL';
    let adxReading = adxObj ? `${adxObj.adx.toFixed(1)}` : '—';
    let adxReason = 'Weak or ranging trend strength';
    const lowTrend = adxObj !== null && adxObj.adx < 17;
    if (adxObj) {
        if (adxObj.adx >= 20 && adxObj.plusDI > adxObj.minusDI + 2) {
            adxVote = 'CALL';
            adxReason = `Active uptrend (+DI ${adxObj.plusDI.toFixed(0)} vs -DI ${adxObj.minusDI.toFixed(0)})`;
        } else if (adxObj.adx >= 20 && adxObj.minusDI > adxObj.plusDI + 2) {
            adxVote = 'PUT';
            adxReason = `Active downtrend (-DI ${adxObj.minusDI.toFixed(0)} vs +DI ${adxObj.plusDI.toFixed(0)})`;
        }
    }
    factors.push({ key: 'adx', label: 'ADX (14) Trend Gate', reading: adxReading, vote: adxVote, weight: 10, reason: adxReason });

    // 7. Swing Support / Resistance Reaction (weight 10)
    const span = Math.max(levels.nearResistance - levels.nearSupport, price * 0.0005);
    const distSup = Math.abs(price - levels.nearSupport) / span;
    const distRes = Math.abs(levels.nearResistance - price) / span;
    let srVote = 'NEUTRAL';
    let srReading = 'Mid-range';
    let srReason = 'Price between nearest swing levels';
    if (distSup <= 0.18 && candles[i].close >= candles[i].open) {
        srVote = 'CALL';
        srReading = 'Support hold';
        srReason = `Defended swing support at ${levels.nearSupport.toFixed(decimals)}`;
    } else if (distRes <= 0.18 && candles[i].close <= candles[i].open) {
        srVote = 'PUT';
        srReading = 'Resist reject';
        srReason = `Rejected swing resistance at ${levels.nearResistance.toFixed(decimals)}`;
    }
    factors.push({ key: 'sr', label: 'Support / Resistance', reading: srReading, vote: srVote, weight: 10, reason: srReason });

    // 8. Price Action Candle Pattern (weight 10)
    factors.push({
        key: 'pattern',
        label: 'Candle Pattern',
        reading: pattern.name,
        vote: pattern.vote,
        weight: 10,
        reason: pattern.reason,
    });

    // Weighted confluence tally
    let callWeight = 0;
    let putWeight = 0;
    let totalWeight = 0;
    for (const f of factors) {
        totalWeight += f.weight;
        if (f.vote === 'CALL') callWeight += f.weight;
        else if (f.vote === 'PUT') putWeight += f.weight;
    }

    const dominantDir = callWeight > putWeight ? 'CALL' : putWeight > callWeight ? 'PUT' : 'WAIT';
    const dominantW = Math.max(callWeight, putWeight);
    const opposingW = Math.min(callWeight, putWeight);

    // Base score combines conviction share and conflict penalty
    let rawScore = totalWeight > 0 ? ((dominantW - opposingW * 0.45) / totalWeight) * 100 : 0;

    // Higher-timeframe (5m) confirmation bonus or conflict penalty
    let mtfAligned = false;
    if (dominantDir === 'CALL' && mtf.bias === 'BULLISH') {
        rawScore += 10;
        mtfAligned = true;
    } else if (dominantDir === 'PUT' && mtf.bias === 'BEARISH') {
        rawScore += 10;
        mtfAligned = true;
    } else if (
        (dominantDir === 'CALL' && mtf.bias === 'BEARISH') ||
        (dominantDir === 'PUT' && mtf.bias === 'BULLISH')
    ) {
        rawScore -= 14;
    }

    // Quality & safety guardrails (suppress noisy/exhausted setups)
    const warnings = [];
    if (lowTrend) {
        rawScore -= 8;
        warnings.push('Low ADX (< 17) suggests choppy sideways range');
    }
    if (pattern.name === 'Doji Indecision') {
        rawScore -= 10;
        warnings.push('Latest candle is a Doji (indecision filter active)');
    }
    if (curAtr !== null && avgAtr !== null && avgAtr > 0 && curAtr < avgAtr * 0.45) {
        rawScore -= 12;
        warnings.push('Compressed volatility below normal session range');
    }
    if (curAtr !== null && avgAtr !== null && avgAtr > 0 && curAtr > avgAtr * 2.6) {
        rawScore -= 10;
        warnings.push('Abnormal volatility spike — caution on next candle');
    }
    if (Math.abs(consec) >= 6 && ((consec > 0 && dominantDir === 'CALL') || (consec < 0 && dominantDir === 'PUT'))) {
        rawScore -= 12;
        warnings.push(`${Math.abs(consec)} consecutive same-side bars raise pullback risk`);
    }

    const score = Math.max(0, Math.min(96, Math.round(rawScore)));
    const voteMargin = dominantW - opposingW;
    const minScoreForSignal = adxObj !== null && adxObj.adx < 12 ? 60 : 48;

    let direction = 'WAIT';
    if (dominantDir !== 'WAIT' && score >= minScoreForSignal && voteMargin >= 18) {
        direction = dominantDir;
    }

    let strength = 'Weak';
    if (direction !== 'WAIT' && score >= 74 && mtfAligned && warnings.length === 0) {
        strength = 'Strong';
    } else if (direction !== 'WAIT' && score >= 60) {
        strength = 'Moderate';
    }

    const triggerLabels = factors
        .filter((f) => f.vote === (direction === 'WAIT' ? dominantDir : direction))
        .sort((a, b) => b.weight - a.weight)
        .slice(0, 3)
        .map((f) => {
            if (f.key === 'ema') return f.reading;
            if (f.key === 'rsi') return `RSI ${f.reading}`;
            if (f.key === 'macd') return `MACD ${f.reading}`;
            if (f.key === 'pattern') return f.reading;
            return f.reading;
        });

    const chartSliceCount = 45;
    const startIdx = Math.max(0, candles.length - chartSliceCount);
    const chartCandles = candles.slice(startIdx).map((c) => ({
        time: c.time,
        open: round(c.open, decimals),
        high: round(c.high, decimals),
        low: round(c.low, decimals),
        close: round(c.close, decimals),
        volume: round(c.volume || 0, 2),
    }));

    return {
        ready: true,
        direction,
        score,
        strength,
        entryPrice: round(price, decimals),
        candleTime: candles[i].time,
        mtfBias: mtf.bias,
        mtfAligned,
        mtfDetail: mtf.detail,
        support: round(levels.nearSupport, decimals),
        resistance: round(levels.nearResistance, decimals),
        atr: curAtr !== null ? round(curAtr, decimals + 1) : null,
        summaryTriggers: triggerLabels.length ? triggerLabels : ['No dominant confluence'],
        warnings,
        factors,
        overlay: {
            candles: chartCandles,
            ema9: e9.slice(startIdx).map((v) => round(v, decimals)),
            ema21: e21.slice(startIdx).map((v) => round(v, decimals)),
            bbUpper: bb.upper.slice(startIdx).map((v) => round(v, decimals)),
            bbMiddle: bb.middle.slice(startIdx).map((v) => round(v, decimals)),
            bbLower: bb.lower.slice(startIdx).map((v) => round(v, decimals)),
        },
    };
}

module.exports = {
    sma,
    emaSeries,
    rsiSeries,
    macdSeries,
    stochasticSeries,
    bollingerSeries,
    atrSeries,
    adxValue,
    detectSwingLevels,
    detectCandlePattern,
    resampleTo5m,
    analyzeCandles,
};
