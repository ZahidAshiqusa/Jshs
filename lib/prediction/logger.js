'use strict';

const crypto = require('crypto');

const MAX_LOG_ENTRIES = 200;
const recentLogs = [];

function createRequestId(prefix = 'sig') {
    return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}

function writeLog(level, message, meta = {}) {
    const entry = {
        timestamp: new Date().toISOString(),
        level,
        service: 'zaid-prediction-v2',
        requestId: meta.requestId || undefined,
        message,
        ...meta,
    };

    recentLogs.push(entry);
    if (recentLogs.length > MAX_LOG_ENTRIES) {
        recentLogs.shift();
    }

    if (process.env.SIGNALS_JSON_LOGS === 'true') {
        const line = JSON.stringify(entry);
        if (level === 'error') console.error(line);
        else if (level === 'warn') console.warn(line);
        else console.log(line);
    } else if (level === 'error') {
        console.error(`[signals] ${message}`, meta.requestId ? `(${meta.requestId})` : '', meta.error || '');
    } else if (level === 'warn') {
        console.warn(`[signals] ${message}`, meta.requestId ? `(${meta.requestId})` : '');
    }

    return entry;
}

function getRecentLogs(limit = 50) {
    const n = Math.max(1, Math.min(MAX_LOG_ENTRIES, Number(limit) || 50));
    return recentLogs.slice(-n).reverse();
}

module.exports = {
    createRequestId,
    info: (msg, meta) => writeLog('info', msg, meta),
    warn: (msg, meta) => writeLog('warn', msg, meta),
    error: (msg, meta) => writeLog('error', msg, meta),
    getRecentLogs,
};
