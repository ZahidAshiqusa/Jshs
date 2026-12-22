'use strict';

const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('../storagePaths');
const { loadDatabaseSync, readJsonSafe, writeJsonAtomic } = require('../sqliteCompat');
const { DEFAULT_SIGNAL_SETTINGS, DEFAULT_ACTIVE_PAIR, DEFAULT_CAPTION, clampNumber, getPairConfig, normalizeInterval } = require('./config');

const DB_FILE = path.join(DATA_DIR, 'zaid_predictions.db');
const JSON_FALLBACK_FILE = path.join(DATA_DIR, 'zaid_predictions_fallback.json');
const SETTINGS_KEY = 'broadcast_settings';
const MAX_JSON_CANDLES_PER_SERIES = 600;
const MAX_JSON_LOGS = 500;
const MAX_JSON_PREDICTIONS = 1000;

let dbInstance = null;
let useJsonFallback = false;
let jsonState = null;

function ensureDir() {
    try {
        if (!fs.existsSync(DATA_DIR)) {
            fs.mkdirSync(DATA_DIR, { recursive: true });
        }
    } catch (_) {}
}

function getJsonState() {
    if (jsonState) return jsonState;
    ensureDir();
    const loaded = readJsonSafe(JSON_FALLBACK_FILE, null);
    if (loaded && typeof loaded === 'object') {
        jsonState = {
            candles_twelvedata: Array.isArray(loaded.candles_twelvedata) ? loaded.candles_twelvedata : [],
            candles_yfinance: Array.isArray(loaded.candles_yfinance) ? loaded.candles_yfinance : [],
            candles_matched: Array.isArray(loaded.candles_matched) ? loaded.candles_matched : [],
            api_request_logs: Array.isArray(loaded.api_request_logs) ? loaded.api_request_logs : [],
            prediction_history: Array.isArray(loaded.prediction_history) ? loaded.prediction_history : [],
            signal_kv_settings: loaded.signal_kv_settings && typeof loaded.signal_kv_settings === 'object' ? loaded.signal_kv_settings : {},
            seq: loaded.seq && typeof loaded.seq === 'object' ? loaded.seq : { log: 1, pred: 1 },
        };
    } else {
        jsonState = {
            candles_twelvedata: [],
            candles_yfinance: [],
            candles_matched: [],
            api_request_logs: [],
            prediction_history: [],
            signal_kv_settings: {},
            seq: { log: 1, pred: 1 },
        };
    }
    return jsonState;
}

function flushJsonState() {
    if (!jsonState) return;
    try {
        writeJsonAtomic(JSON_FALLBACK_FILE, jsonState);
    } catch (_) {}
}

function getDb() {
    if (useJsonFallback) return null;
    if (dbInstance) return dbInstance;
    if (process.env.ZAID_FORCE_JSON_DB === '1') {
        useJsonFallback = true;
        getJsonState();
        return null;
    }

    const DatabaseSync = loadDatabaseSync();
    if (!DatabaseSync) {
        useJsonFallback = true;
        getJsonState();
        return null;
    }

    try {
        ensureDir();
        const db = new DatabaseSync(DB_FILE);
        db.exec(`
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA busy_timeout = 5000;

            CREATE TABLE IF NOT EXISTS candles_twelvedata (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                symbol TEXT NOT NULL,
                interval TEXT NOT NULL,
                timestamp INTEGER NOT NULL,
                open REAL NOT NULL,
                high REAL NOT NULL,
                low REAL NOT NULL,
                close REAL NOT NULL,
                volume REAL DEFAULT 0,
                fetched_at TEXT NOT NULL,
                UNIQUE(symbol, interval, timestamp)
            );
            CREATE INDEX IF NOT EXISTS idx_td_lookup ON candles_twelvedata(symbol, interval, timestamp DESC);

            CREATE TABLE IF NOT EXISTS candles_yfinance (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                symbol TEXT NOT NULL,
                interval TEXT NOT NULL,
                timestamp INTEGER NOT NULL,
                open REAL NOT NULL,
                high REAL NOT NULL,
                low REAL NOT NULL,
                close REAL NOT NULL,
                volume REAL DEFAULT 0,
                fetched_at TEXT NOT NULL,
                UNIQUE(symbol, interval, timestamp)
            );
            CREATE INDEX IF NOT EXISTS idx_yf_lookup ON candles_yfinance(symbol, interval, timestamp DESC);

            CREATE TABLE IF NOT EXISTS candles_matched (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp INTEGER NOT NULL,
                symbol TEXT NOT NULL,
                interval TEXT NOT NULL,
                td_close REAL,
                yf_close REAL,
                price_diff REAL,
                price_diff_pct REAL,
                consensus_price REAL NOT NULL,
                agreement_flag INTEGER NOT NULL DEFAULT 0,
                reconciled_open REAL NOT NULL,
                reconciled_high REAL NOT NULL,
                reconciled_low REAL NOT NULL,
                reconciled_close REAL NOT NULL,
                reconciled_volume REAL DEFAULT 0,
                updated_at TEXT NOT NULL,
                UNIQUE(symbol, interval, timestamp)
            );
            CREATE INDEX IF NOT EXISTS idx_matched_lookup ON candles_matched(symbol, interval, timestamp DESC);

            CREATE TABLE IF NOT EXISTS api_request_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                request_id TEXT,
                provider TEXT NOT NULL,
                endpoint TEXT NOT NULL,
                symbol TEXT,
                status_code INTEGER,
                latency_ms INTEGER,
                cached_hit INTEGER NOT NULL DEFAULT 0,
                fallback_used INTEGER NOT NULL DEFAULT 0,
                error_message TEXT,
                created_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_api_logs_time ON api_request_logs(created_at DESC);

            CREATE TABLE IF NOT EXISTS prediction_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                symbol TEXT NOT NULL,
                otc_label TEXT NOT NULL,
                interval TEXT NOT NULL,
                signal TEXT NOT NULL,
                confidence REAL NOT NULL,
                entry_price REAL NOT NULL,
                exit_price REAL,
                td_yf_agreement REAL,
                price_diff_pct REAL,
                source_mode TEXT,
                model_version TEXT,
                outcome TEXT NOT NULL DEFAULT 'PENDING',
                broadcast_sent INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                settled_at TEXT
            );
            CREATE INDEX IF NOT EXISTS idx_pred_hist_time ON prediction_history(created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_pred_hist_pair ON prediction_history(symbol, interval, created_at DESC);

            CREATE TABLE IF NOT EXISTS signal_kv_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
        `);

        try {
            const cols = db.prepare(`PRAGMA table_info(prediction_history)`).all().map((c) => c.name);
            if (!cols.includes('entry_time')) db.exec(`ALTER TABLE prediction_history ADD COLUMN entry_time TEXT`);
            if (!cols.includes('exit_time')) db.exec(`ALTER TABLE prediction_history ADD COLUMN exit_time TEXT`);
            if (!cols.includes('target_exit_price')) db.exec(`ALTER TABLE prediction_history ADD COLUMN target_exit_price REAL`);
        } catch (_) {}

        dbInstance = db;
        return db;
    } catch (err) {
        console.warn(`[prediction/db] SQLite init failed (${err?.message || err}); switching to atomic JSON fallback.`);
        useJsonFallback = true;
        getJsonState();
        return null;
    }
}

function getStorageMode() {
    getDb();
    return useJsonFallback ? 'json_fallback' : 'sqlite';
}

function saveCandles(provider, symbol, interval, candles) {
    if (!Array.isArray(candles) || candles.length === 0) return 0;
    const table = provider === 'twelvedata' ? 'candles_twelvedata' : 'candles_yfinance';
    const db = getDb();
    const nowIso = new Date().toISOString();

    if (!db) {
        const st = getJsonState();
        const byKey = new Map(st[table].map((r) => [`${r.symbol}|${r.interval}|${r.timestamp}`, r]));
        let count = 0;
        for (const c of candles) {
            if (!c || !Number.isFinite(c.timestamp) || !Number.isFinite(c.close)) continue;
            const ts = Math.floor(c.timestamp);
            byKey.set(`${symbol}|${interval}|${ts}`, {
                symbol,
                interval,
                timestamp: ts,
                open: Number(c.open ?? c.close),
                high: Number(c.high ?? c.close),
                low: Number(c.low ?? c.close),
                close: Number(c.close),
                volume: Number(c.volume ?? 0),
                fetched_at: nowIso,
            });
            count++;
        }
        const seriesBuckets = new Map();
        for (const row of byKey.values()) {
            const sk = `${row.symbol}|${row.interval}`;
            if (!seriesBuckets.has(sk)) seriesBuckets.set(sk, []);
            seriesBuckets.get(sk).push(row);
        }
        const pruned = [];
        for (const list of seriesBuckets.values()) {
            list.sort((a, b) => a.timestamp - b.timestamp);
            pruned.push(...list.slice(-MAX_JSON_CANDLES_PER_SERIES));
        }
        st[table] = pruned;
        flushJsonState();
        return count;
    }

    const stmt = db.prepare(`
        INSERT INTO ${table} (symbol, interval, timestamp, open, high, low, close, volume, fetched_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(symbol, interval, timestamp) DO UPDATE SET
            open = excluded.open,
            high = excluded.high,
            low = excluded.low,
            close = excluded.close,
            volume = excluded.volume,
            fetched_at = excluded.fetched_at
    `);
    let count = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
        for (const c of candles) {
            if (!c || !Number.isFinite(c.timestamp) || !Number.isFinite(c.close)) continue;
            stmt.run(
                symbol,
                interval,
                Math.floor(c.timestamp),
                Number(c.open ?? c.close),
                Number(c.high ?? c.close),
                Number(c.low ?? c.close),
                Number(c.close),
                Number(c.volume ?? 0),
                nowIso
            );
            count++;
        }
        db.exec('COMMIT');
    } catch (err) {
        try { db.exec('ROLLBACK'); } catch (_) {}
        throw err;
    }
    return count;
}

function getCandles(provider, symbol, interval, limit = 300) {
    const table = provider === 'twelvedata' ? 'candles_twelvedata' : 'candles_yfinance';
    const db = getDb();
    const safeLimit = Math.max(10, Math.min(2000, Number(limit) || 300));
    if (!db) {
        const st = getJsonState();
        return st[table]
            .filter((r) => r.symbol === symbol && r.interval === interval)
            .sort((a, b) => a.timestamp - b.timestamp)
            .slice(-safeLimit);
    }
    const rows = db.prepare(`
        SELECT symbol, interval, timestamp, open, high, low, close, volume, fetched_at
        FROM ${table}
        WHERE symbol = ? AND interval = ?
        ORDER BY timestamp DESC
        LIMIT ?
    `).all(symbol, interval, safeLimit);
    return rows.reverse();
}

function saveMatchedCandles(matchedRows) {
    if (!Array.isArray(matchedRows) || matchedRows.length === 0) return 0;
    const db = getDb();
    const nowIso = new Date().toISOString();

    if (!db) {
        const st = getJsonState();
        const byKey = new Map(st.candles_matched.map((r) => [`${r.symbol}|${r.interval}|${r.timestamp}`, r]));
        let count = 0;
        for (const m of matchedRows) {
            if (!m || !Number.isFinite(m.timestamp) || !Number.isFinite(m.consensusPrice)) continue;
            const ts = Math.floor(m.timestamp);
            byKey.set(`${m.symbol}|${m.interval}|${ts}`, {
                timestamp: ts,
                symbol: m.symbol,
                interval: m.interval,
                td_close: m.tdClose ?? null,
                yf_close: m.yfClose ?? null,
                price_diff: m.priceDiff ?? null,
                price_diff_pct: m.priceDiffPct ?? null,
                consensus_price: Number(m.consensusPrice),
                agreement_flag: m.agreementFlag ? 1 : 0,
                reconciled_open: Number(m.open),
                reconciled_high: Number(m.high),
                reconciled_low: Number(m.low),
                reconciled_close: Number(m.close),
                reconciled_volume: Number(m.volume ?? 0),
                updated_at: nowIso,
            });
            count++;
        }
        const seriesBuckets = new Map();
        for (const row of byKey.values()) {
            const sk = `${row.symbol}|${row.interval}`;
            if (!seriesBuckets.has(sk)) seriesBuckets.set(sk, []);
            seriesBuckets.get(sk).push(row);
        }
        const pruned = [];
        for (const list of seriesBuckets.values()) {
            list.sort((a, b) => a.timestamp - b.timestamp);
            pruned.push(...list.slice(-MAX_JSON_CANDLES_PER_SERIES));
        }
        st.candles_matched = pruned;
        flushJsonState();
        return count;
    }

    const stmt = db.prepare(`
        INSERT INTO candles_matched (
            timestamp, symbol, interval, td_close, yf_close,
            price_diff, price_diff_pct, consensus_price, agreement_flag,
            reconciled_open, reconciled_high, reconciled_low, reconciled_close, reconciled_volume, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(symbol, interval, timestamp) DO UPDATE SET
            td_close = excluded.td_close,
            yf_close = excluded.yf_close,
            price_diff = excluded.price_diff,
            price_diff_pct = excluded.price_diff_pct,
            consensus_price = excluded.consensus_price,
            agreement_flag = excluded.agreement_flag,
            reconciled_open = excluded.reconciled_open,
            reconciled_high = excluded.reconciled_high,
            reconciled_low = excluded.reconciled_low,
            reconciled_close = excluded.reconciled_close,
            reconciled_volume = excluded.reconciled_volume,
            updated_at = excluded.updated_at
    `);
    let count = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
        for (const m of matchedRows) {
            if (!m || !Number.isFinite(m.timestamp) || !Number.isFinite(m.consensusPrice)) continue;
            stmt.run(
                Math.floor(m.timestamp),
                m.symbol,
                m.interval,
                m.tdClose ?? null,
                m.yfClose ?? null,
                m.priceDiff ?? null,
                m.priceDiffPct ?? null,
                Number(m.consensusPrice),
                m.agreementFlag ? 1 : 0,
                Number(m.open),
                Number(m.high),
                Number(m.low),
                Number(m.close),
                Number(m.volume ?? 0),
                nowIso
            );
            count++;
        }
        db.exec('COMMIT');
    } catch (err) {
        try { db.exec('ROLLBACK'); } catch (_) {}
        throw err;
    }
    return count;
}

function getMatchedCandles(symbol, interval, limit = 300) {
    const db = getDb();
    const safeLimit = Math.max(10, Math.min(2000, Number(limit) || 300));
    if (!db) {
        const st = getJsonState();
        return st.candles_matched
            .filter((r) => r.symbol === symbol && r.interval === interval)
            .sort((a, b) => a.timestamp - b.timestamp)
            .slice(-safeLimit);
    }
    const rows = db.prepare(`
        SELECT timestamp, symbol, interval, td_close, yf_close,
               price_diff, price_diff_pct, consensus_price, agreement_flag,
               reconciled_open, reconciled_high, reconciled_low, reconciled_close, reconciled_volume, updated_at
        FROM candles_matched
        WHERE symbol = ? AND interval = ?
        ORDER BY timestamp DESC
        LIMIT ?
    `).all(symbol, interval, safeLimit);
    return rows.reverse();
}

function getAllMatchedCandles(interval = '1m', limitPerPair = 600) {
    const db = getDb();
    const maxRows = Math.max(500, limitPerPair * 10);
    if (!db) {
        const st = getJsonState();
        return st.candles_matched
            .filter((r) => r.interval === interval)
            .sort((a, b) => (a.symbol === b.symbol ? a.timestamp - b.timestamp : a.symbol.localeCompare(b.symbol)))
            .slice(0, maxRows);
    }
    return db.prepare(`
        SELECT timestamp, symbol, interval, td_close, yf_close,
               price_diff, price_diff_pct, consensus_price, agreement_flag,
               reconciled_open, reconciled_high, reconciled_low, reconciled_close, reconciled_volume
        FROM candles_matched
        WHERE interval = ?
        ORDER BY symbol ASC, timestamp ASC
        LIMIT ?
    `).all(interval, maxRows);
}

function logApiRequest({ requestId, provider, endpoint, symbol, statusCode, latencyMs, cachedHit, fallbackUsed, errorMessage }) {
    try {
        const db = getDb();
        const createdAt = new Date().toISOString();
        if (!db) {
            const st = getJsonState();
            const id = st.seq.log++;
            st.api_request_logs.push({
                id,
                request_id: requestId || null,
                provider: String(provider || 'unknown'),
                endpoint: String(endpoint || ''),
                symbol: symbol || null,
                status_code: Number.isFinite(statusCode) ? statusCode : null,
                latency_ms: Number.isFinite(latencyMs) ? Math.round(latencyMs) : null,
                cached_hit: cachedHit ? 1 : 0,
                fallback_used: fallbackUsed ? 1 : 0,
                error_message: errorMessage ? String(errorMessage).slice(0, 300) : null,
                created_at: createdAt,
            });
            if (st.api_request_logs.length > MAX_JSON_LOGS) {
                st.api_request_logs = st.api_request_logs.slice(-MAX_JSON_LOGS);
            }
            flushJsonState();
            return;
        }
        db.prepare(`
            INSERT INTO api_request_logs (
                request_id, provider, endpoint, symbol, status_code, latency_ms, cached_hit, fallback_used, error_message, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
            requestId || null,
            String(provider || 'unknown'),
            String(endpoint || ''),
            symbol || null,
            Number.isFinite(statusCode) ? statusCode : null,
            Number.isFinite(latencyMs) ? Math.round(latencyMs) : null,
            cachedHit ? 1 : 0,
            fallbackUsed ? 1 : 0,
            errorMessage ? String(errorMessage).slice(0, 300) : null,
            createdAt
        );
    } catch (_) {}
}

function getApiRequestSummary() {
    const db = getDb();
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const minuteAgoIso = new Date(Date.now() - 60 * 1000).toISOString();

    if (!db) {
        const st = getJsonState();
        const logs = st.api_request_logs;
        const tdUsedLastMinuteDb = logs.filter((r) => r.provider === 'twelvedata' && !r.cached_hit && r.created_at >= minuteAgoIso).length;
        const todayLogs = logs.filter((r) => String(r.created_at || '').startsWith(todayPrefix));
        const tdUsedTodayDb = todayLogs.filter((r) => r.provider === 'twelvedata' && !r.cached_hit).length;
        const cacheHits = todayLogs.filter((r) => r.cached_hit === 1).length;
        const fallbacks = todayLogs.filter((r) => r.fallback_used === 1).length;
        const totalReqs = todayLogs.length;
        return {
            tdUsedLastMinuteDb,
            tdUsedTodayDb,
            totalRequestsToday: totalReqs,
            cacheHitsToday: cacheHits,
            cacheHitRatioPct: totalReqs > 0 ? Math.round((cacheHits / totalReqs) * 1000) / 10 : 0,
            fallbacksToday: fallbacks,
            recentLogs: logs.slice(-25).reverse(),
        };
    }

    const todayLike = `${todayPrefix}%`;
    const tdMinRow = db.prepare(`
        SELECT COUNT(*) as c FROM api_request_logs
        WHERE provider = 'twelvedata' AND cached_hit = 0 AND created_at >= ?
    `).get(minuteAgoIso);

    const tdDayRow = db.prepare(`
        SELECT COUNT(*) as c FROM api_request_logs
        WHERE provider = 'twelvedata' AND cached_hit = 0 AND created_at LIKE ?
    `).get(todayLike);

    const totals = db.prepare(`
        SELECT COUNT(*) as total,
               SUM(CASE WHEN cached_hit = 1 THEN 1 ELSE 0 END) as cache_hits,
               SUM(CASE WHEN fallback_used = 1 THEN 1 ELSE 0 END) as fallbacks
        FROM api_request_logs
        WHERE created_at LIKE ?
    `).get(todayLike);

    const recent = db.prepare(`
        SELECT id, request_id, provider, endpoint, symbol, status_code, latency_ms, cached_hit, fallback_used, error_message, created_at
        FROM api_request_logs
        ORDER BY id DESC
        LIMIT 25
    `).all();

    const totalReqs = Number(totals?.total || 0);
    const cacheHits = Number(totals?.cache_hits || 0);

    return {
        tdUsedLastMinuteDb: Number(tdMinRow?.c || 0),
        tdUsedTodayDb: Number(tdDayRow?.c || 0),
        totalRequestsToday: totalReqs,
        cacheHitsToday: cacheHits,
        cacheHitRatioPct: totalReqs > 0 ? Math.round((cacheHits / totalReqs) * 1000) / 10 : 0,
        fallbacksToday: Number(totals?.fallbacks || 0),
        recentLogs: recent,
    };
}

function recordPrediction(pred) {
    const db = getDb();
    const createdAt = pred.createdAt || new Date().toISOString();
    if (!db) {
        const st = getJsonState();
        const id = st.seq.pred++;
        st.prediction_history.push({
            id,
            symbol: pred.symbol,
            otc_label: pred.otcLabel || `${pred.symbol} OTC`,
            interval: pred.interval || '1m',
            signal: pred.signal,
            confidence: Number(pred.confidence),
            entry_price: Number(pred.entryPrice),
            target_exit_price: Number.isFinite(Number(pred.targetExitPrice)) ? Number(pred.targetExitPrice) : null,
            exit_price: null,
            entry_time: pred.entryTime || createdAt,
            exit_time: pred.exitTime || null,
            td_yf_agreement: pred.agreementScore ?? null,
            price_diff_pct: pred.priceDiffPct ?? null,
            source_mode: pred.sourceMode || 'hybrid',
            model_version: pred.modelVersion || 'v2.1-confluence',
            outcome: 'PENDING',
            broadcast_sent: pred.broadcastSent ? 1 : 0,
            created_at: createdAt,
            settled_at: null,
        });
        if (st.prediction_history.length > MAX_JSON_PREDICTIONS) {
            st.prediction_history = st.prediction_history.slice(-MAX_JSON_PREDICTIONS);
        }
        flushJsonState();
        return id;
    }

    const res = db.prepare(`
        INSERT INTO prediction_history (
            symbol, otc_label, interval, signal, confidence, entry_price, target_exit_price,
            entry_time, exit_time, td_yf_agreement, price_diff_pct, source_mode, model_version, outcome, broadcast_sent, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)
    `).run(
        pred.symbol,
        pred.otcLabel || `${pred.symbol} OTC`,
        pred.interval || '1m',
        pred.signal,
        Number(pred.confidence),
        Number(pred.entryPrice),
        Number.isFinite(Number(pred.targetExitPrice)) ? Number(pred.targetExitPrice) : null,
        pred.entryTime || createdAt,
        pred.exitTime || null,
        pred.agreementScore ?? null,
        pred.priceDiffPct ?? null,
        pred.sourceMode || 'hybrid',
        pred.modelVersion || 'v2.1-confluence',
        pred.broadcastSent ? 1 : 0,
        createdAt
    );
    return Number(res.lastInsertRowid);
}

function markPredictionBroadcasted(id) {
    if (!id) return;
    const db = getDb();
    if (!db) {
        const st = getJsonState();
        const row = st.prediction_history.find((p) => Number(p.id) === Number(id));
        if (row) {
            row.broadcast_sent = 1;
            flushJsonState();
        }
        return;
    }
    db.prepare(`UPDATE prediction_history SET broadcast_sent = 1 WHERE id = ?`).run(id);
}

function settlePendingPredictions() {
    const db = getDb();
    const nowSec = Math.floor(Date.now() / 1000);
    let settled = 0;

    if (!db) {
        const st = getJsonState();
        const pending = st.prediction_history
            .filter((p) => p.outcome === 'PENDING' && (p.signal === 'CALL' || p.signal === 'PUT'))
            .slice(0, 120);
        for (const p of pending) {
            const entryMs = new Date(p.entry_time || p.created_at).getTime();
            const expirySec = p.interval === '5m' ? 300 : 60;
            const targetSec = p.exit_time
                ? Math.floor(new Date(p.exit_time).getTime() / 1000)
                : Math.floor(entryMs / 1000) + expirySec;
            if (!Number.isFinite(targetSec) || nowSec < targetSec) continue;
            const maxToleranceSec = expirySec * 3;
            const targetCandle = st.candles_matched
                .filter((c) => c.symbol === p.symbol && c.interval === p.interval && c.timestamp >= targetSec && c.timestamp <= targetSec + maxToleranceSec)
                .sort((a, b) => a.timestamp - b.timestamp)[0];
            if (!targetCandle || !Number.isFinite(targetCandle.reconciled_close)) {
                if (nowSec > targetSec + Math.max(1800, expirySec * 12)) {
                    p.exit_price = null;
                    p.outcome = 'DRAW';
                    p.settled_at = new Date().toISOString();
                    settled++;
                }
                continue;
            }
            const exitPrice = Number(targetCandle.reconciled_close);
            const entryPrice = Number(p.entry_price);
            let outcome = 'DRAW';
            if (exitPrice > entryPrice) outcome = p.signal === 'CALL' ? 'WIN' : 'LOSS';
            else if (exitPrice < entryPrice) outcome = p.signal === 'PUT' ? 'WIN' : 'LOSS';
            p.exit_price = exitPrice;
            p.outcome = outcome;
            p.settled_at = new Date().toISOString();
            settled++;
        }
        if (settled > 0) flushJsonState();
        return settled;
    }

    const pending = db.prepare(`
        SELECT id, symbol, interval, signal, entry_price, entry_time, exit_time, created_at
        FROM prediction_history
        WHERE outcome = 'PENDING' AND signal IN ('CALL', 'PUT')
        ORDER BY id ASC
        LIMIT 120
    `).all();

    if (pending.length === 0) return 0;

    const updateStmt = db.prepare(`
        UPDATE prediction_history
        SET exit_price = ?, outcome = ?, settled_at = ?
        WHERE id = ?
    `);

    for (const p of pending) {
        const entryMs = new Date(p.entry_time || p.created_at).getTime();
        const expirySec = p.interval === '5m' ? 300 : 60;
        const targetSec = p.exit_time
            ? Math.floor(new Date(p.exit_time).getTime() / 1000)
            : Math.floor(entryMs / 1000) + expirySec;

        if (!Number.isFinite(targetSec) || nowSec < targetSec) continue;

        const maxToleranceSec = expirySec * 3;
        const targetCandle = db.prepare(`
            SELECT reconciled_close, timestamp
            FROM candles_matched
            WHERE symbol = ? AND interval = ? AND timestamp >= ? AND timestamp <= ?
            ORDER BY timestamp ASC
            LIMIT 1
        `).get(p.symbol, p.interval, targetSec, targetSec + maxToleranceSec);

        if (!targetCandle || !Number.isFinite(targetCandle.reconciled_close)) {
            if (nowSec > targetSec + Math.max(1800, expirySec * 12)) {
                updateStmt.run(null, 'DRAW', new Date().toISOString(), p.id);
                settled++;
            }
            continue;
        }

        const exitPrice = Number(targetCandle.reconciled_close);
        const entryPrice = Number(p.entry_price);
        let outcome = 'DRAW';
        if (exitPrice > entryPrice) outcome = p.signal === 'CALL' ? 'WIN' : 'LOSS';
        else if (exitPrice < entryPrice) outcome = p.signal === 'PUT' ? 'WIN' : 'LOSS';

        updateStmt.run(exitPrice, outcome, new Date().toISOString(), p.id);
        settled++;
    }

    return settled;
}

function getPredictionHistory({ symbol, limit = 60, signal } = {}) {
    const db = getDb();
    const safeLimit = Math.max(1, Math.min(500, Number(limit) || 60));
    const normSig = signal && ['CALL', 'PUT', 'HOLD'].includes(String(signal).toUpperCase())
        ? String(signal).toUpperCase()
        : null;

    if (!db) {
        const st = getJsonState();
        return st.prediction_history
            .filter((p) => (!symbol || p.symbol === symbol) && (!normSig || p.signal === normSig))
            .slice(-safeLimit)
            .reverse();
    }

    const clauses = [];
    const params = [];
    if (symbol) {
        clauses.push('symbol = ?');
        params.push(symbol);
    }
    if (normSig) {
        clauses.push('signal = ?');
        params.push(normSig);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    params.push(safeLimit);
    return db.prepare(`
        SELECT id, symbol, otc_label, interval, signal, confidence, entry_price, target_exit_price, exit_price,
               entry_time, exit_time, td_yf_agreement, price_diff_pct, source_mode, model_version, outcome, broadcast_sent, created_at, settled_at
        FROM prediction_history
        ${where}
        ORDER BY id DESC
        LIMIT ?
    `).all(...params);
}

function computePerformanceStats(payoutPct = 85) {
    const db = getDb();
    const payout = clampNumber(Number(payoutPct) || 85, 50, 99) / 100;
    let settled;
    let pendingTrades = 0;

    if (!db) {
        const st = getJsonState();
        settled = st.prediction_history
            .filter((p) => ['WIN', 'LOSS', 'DRAW'].includes(p.outcome) && (p.signal === 'CALL' || p.signal === 'PUT'));
        pendingTrades = st.prediction_history
            .filter((p) => p.outcome === 'PENDING' && (p.signal === 'CALL' || p.signal === 'PUT')).length;
    } else {
        settled = db.prepare(`
            SELECT outcome FROM prediction_history
            WHERE outcome IN ('WIN', 'LOSS', 'DRAW') AND signal IN ('CALL', 'PUT')
            ORDER BY id ASC
        `).all();
        const pendingRow = db.prepare(`SELECT COUNT(*) as c FROM prediction_history WHERE outcome = 'PENDING' AND signal IN ('CALL', 'PUT')`).get();
        pendingTrades = Number(pendingRow?.c || 0);
    }

    let wins = 0;
    let losses = 0;
    let draws = 0;
    let equity = 0;
    let peak = 0;
    let maxDrawdown = 0;

    for (const row of settled) {
        if (row.outcome === 'WIN') {
            wins++;
            equity += payout;
        } else if (row.outcome === 'LOSS') {
            losses++;
            equity -= 1;
        } else {
            draws++;
        }
        if (equity > peak) peak = equity;
        const dd = peak - equity;
        if (dd > maxDrawdown) maxDrawdown = dd;
    }

    const totalDecided = wins + losses;

    return {
        totalTrades: settled.length,
        decidedTrades: totalDecided,
        pendingTrades,
        wins,
        losses,
        draws,
        winRatePct: totalDecided > 0 ? Math.round((wins / totalDecided) * 1000) / 10 : 0,
        payoutPct: Math.round(payout * 100),
        netUnits: Math.round(equity * 100) / 100,
        maxDrawdown: Math.round(maxDrawdown * 100) / 100,
    };
}

function getStorageStats() {
    const db = getDb();
    if (!db) {
        const st = getJsonState();
        let sizeBytes = 0;
        try {
            if (fs.existsSync(JSON_FALLBACK_FILE)) sizeBytes = fs.statSync(JSON_FALLBACK_FILE).size;
        } catch (_) {}
        return {
            dbFile: JSON_FALLBACK_FILE,
            storageMode: 'json_fallback',
            sizeBytes,
            tables: {
                candles_twelvedata: st.candles_twelvedata.length,
                candles_yfinance: st.candles_yfinance.length,
                candles_matched: st.candles_matched.length,
                api_request_logs: st.api_request_logs.length,
                prediction_history: st.prediction_history.length,
            },
        };
    }

    const tdCandles = Number(db.prepare('SELECT COUNT(*) as c FROM candles_twelvedata').get()?.c || 0);
    const yfCandles = Number(db.prepare('SELECT COUNT(*) as c FROM candles_yfinance').get()?.c || 0);
    const matchedCandles = Number(db.prepare('SELECT COUNT(*) as c FROM candles_matched').get()?.c || 0);
    const apiLogs = Number(db.prepare('SELECT COUNT(*) as c FROM api_request_logs').get()?.c || 0);
    const predictions = Number(db.prepare('SELECT COUNT(*) as c FROM prediction_history').get()?.c || 0);
    let sizeBytes = 0;
    try {
        if (fs.existsSync(DB_FILE)) sizeBytes = fs.statSync(DB_FILE).size;
    } catch (_) {}
    return {
        dbFile: DB_FILE,
        storageMode: 'sqlite',
        sizeBytes,
        tables: {
            candles_twelvedata: tdCandles,
            candles_yfinance: yfCandles,
            candles_matched: matchedCandles,
            api_request_logs: apiLogs,
            prediction_history: predictions,
        },
    };
}

function normalizeLoadedSettings(parsed) {
    const pairCfg = getPairConfig(parsed.activePair || DEFAULT_SIGNAL_SETTINGS.activePair);
    const merged = {
        ...DEFAULT_SIGNAL_SETTINGS,
        ...parsed,
        activePair: pairCfg ? pairCfg.symbol : DEFAULT_ACTIVE_PAIR,
        caption: String(parsed.caption ?? DEFAULT_SIGNAL_SETTINGS.caption ?? DEFAULT_CAPTION).trim() || DEFAULT_CAPTION,
        enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_SIGNAL_SETTINGS.enabled,
        interval: normalizeInterval(parsed.interval || DEFAULT_SIGNAL_SETTINGS.interval),
        confidenceThreshold: clampNumber(Number(parsed.confidenceThreshold ?? DEFAULT_SIGNAL_SETTINGS.confidenceThreshold), 0.52, 0.92),
        payoutPct: clampNumber(Number(parsed.payoutPct ?? DEFAULT_SIGNAL_SETTINGS.payoutPct), 50, 99),
        cooldownMinutes: clampNumber(Math.round(Number(parsed.cooldownMinutes ?? DEFAULT_SIGNAL_SETTINGS.cooldownMinutes)), 1, 60),
        maxSignalsPerMinute: clampNumber(Math.round(Number(parsed.maxSignalsPerMinute ?? DEFAULT_SIGNAL_SETTINGS.maxSignalsPerMinute)), 1, 8),
    };
    delete merged.telegramEnabled;
    return merged;
}

function getSignalSettings() {
    const db = getDb();
    if (!db) {
        const st = getJsonState();
        const raw = st.signal_kv_settings[SETTINGS_KEY];
        if (!raw) return { ...DEFAULT_SIGNAL_SETTINGS };
        try {
            return normalizeLoadedSettings(typeof raw === 'string' ? JSON.parse(raw) : raw);
        } catch (_) {
            return { ...DEFAULT_SIGNAL_SETTINGS };
        }
    }
    const row = db.prepare('SELECT value FROM signal_kv_settings WHERE key = ?').get(SETTINGS_KEY);
    if (!row) return { ...DEFAULT_SIGNAL_SETTINGS };
    try {
        return normalizeLoadedSettings(JSON.parse(row.value));
    } catch (_) {
        return { ...DEFAULT_SIGNAL_SETTINGS };
    }
}

function saveSignalSettings(patch = {}) {
    const current = getSignalSettings();
    const next = {
        ...current,
        ...patch,
    };
    const pairCfg = getPairConfig(next.activePair || DEFAULT_ACTIVE_PAIR);
    next.activePair = pairCfg ? pairCfg.symbol : DEFAULT_ACTIVE_PAIR;
    next.caption = String(next.caption ?? DEFAULT_CAPTION).trim().slice(0, 120) || DEFAULT_CAPTION;
    next.enabled = Boolean(next.enabled);
    next.interval = normalizeInterval(next.interval);
    next.confidenceThreshold = clampNumber(Number(next.confidenceThreshold), 0.52, 0.92);
    next.payoutPct = clampNumber(Number(next.payoutPct), 50, 99);
    next.cooldownMinutes = clampNumber(Math.round(Number(next.cooldownMinutes)), 1, 60);
    next.maxSignalsPerMinute = clampNumber(Math.round(Number(next.maxSignalsPerMinute)), 1, 8);
    next.targetInput = String(next.targetInput || DEFAULT_SIGNAL_SETTINGS.targetInput).trim();
    next.resolvedJid = String(next.resolvedJid || '').trim();
    next.targetName = String(next.targetName || '').trim();
    next.targetType = next.resolvedJid.endsWith('@g.us') || next.targetInput.endsWith('@g.us') ? 'group' : 'channel';
    delete next.telegramEnabled;

    const db = getDb();
    if (!db) {
        const st = getJsonState();
        st.signal_kv_settings[SETTINGS_KEY] = next;
        flushJsonState();
        return next;
    }
    db.prepare(`
        INSERT INTO signal_kv_settings (key, value, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(SETTINGS_KEY, JSON.stringify(next), new Date().toISOString());

    return next;
}

function csvEscape(val) {
    if (val === null || val === undefined) return '';
    const s = String(val);
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
}

function exportPredictionsCsv(limit = 500) {
    const rows = getPredictionHistory({ limit });
    const headers = ['id', 'symbol', 'otc_label', 'interval', 'signal', 'confidence', 'entry_price', 'target_exit_price', 'exit_price', 'entry_time', 'exit_time', 'td_yf_agreement', 'price_diff_pct', 'source_mode', 'model_version', 'outcome', 'broadcast_sent', 'created_at', 'settled_at'];
    const lines = [headers.join(',')];
    for (const r of rows) {
        lines.push(headers.map((h) => csvEscape(r[h])).join(','));
    }
    return lines.join('\n');
}

function exportMatchedCandlesCsv(symbol, interval = '1m', limit = 500) {
    const normInterval = normalizeInterval(interval);
    const rows = symbol
        ? getMatchedCandles(symbol, normInterval, limit)
        : getAllMatchedCandles(normInterval, Math.max(50, Math.min(2000, Number(limit) || 500)));
    const headers = ['timestamp', 'symbol', 'interval', 'td_close', 'yf_close', 'price_diff', 'price_diff_pct', 'consensus_price', 'agreement_flag', 'reconciled_open', 'reconciled_high', 'reconciled_low', 'reconciled_close', 'reconciled_volume', 'updated_at'];
    const lines = [headers.join(',')];
    for (const r of rows) {
        lines.push(headers.map((h) => csvEscape(r[h])).join(','));
    }
    return lines.join('\n');
}

function pruneOldLogs(maxDays = 14) {
    try {
        const db = getDb();
        const cutoffIso = new Date(Date.now() - maxDays * 24 * 60 * 60 * 1000).toISOString();
        if (!db) {
            const st = getJsonState();
            const before = st.api_request_logs.length;
            st.api_request_logs = st.api_request_logs.filter((r) => r.created_at >= cutoffIso);
            if (st.api_request_logs.length !== before) flushJsonState();
            return;
        }
        db.prepare('DELETE FROM api_request_logs WHERE created_at < ?').run(cutoffIso);
    } catch (_) {}
}

function closeDb() {
    if (dbInstance) {
        try {
            dbInstance.close();
        } catch (_) {}
        dbInstance = null;
    }
    if (useJsonFallback && jsonState) {
        flushJsonState();
    }
}

module.exports = {
    DB_FILE,
    JSON_FALLBACK_FILE,
    getDb,
    getStorageMode,
    saveCandles,
    getCandles,
    saveMatchedCandles,
    getMatchedCandles,
    getAllMatchedCandles,
    logApiRequest,
    getApiRequestSummary,
    recordPrediction,
    markPredictionBroadcasted,
    settlePendingPredictions,
    getPredictionHistory,
    computePerformanceStats,
    getStorageStats,
    getSignalSettings,
    saveSignalSettings,
    exportPredictionsCsv,
    exportMatchedCandlesCsv,
    pruneOldLogs,
    closeDb,
};
