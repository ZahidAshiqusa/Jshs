'use strict';

const crypto = require('crypto');
const http = require('http');
const https = require('https');

const cronState = {
    startedAt: new Date().toISOString(),
    totalRuns: 0,
    lastRunAt: null,
    lastSource: null,
    lastRevivedCount: 0,
    lastActiveSessionsCount: 0,
    lastSelfPingAt: null,
    lastSelfPingStatus: null,
    lastSelfPingUrl: null,
    lastError: null,
    isRunning: false,
    timer: null,
};

let detectedPublicBaseUrl = '';

function setCronPublicBaseUrl(url) {
    if (!url || typeof url !== 'string') return;
    const trimmed = url.trim().replace(/\/+$/, '');
    if (
        /^https?:\/\/[^/\s]+/i.test(trimmed) &&
        !trimmed.includes('127.0.0.1') &&
        !trimmed.includes('localhost')
    ) {
        detectedPublicBaseUrl = trimmed;
    }
}

function getCronIntervalMinutes() {
    const raw = Number(process.env.CRON_INTERVAL_MINUTES);
    if (Number.isFinite(raw) && raw >= 1 && raw <= 60) {
        return Math.floor(raw);
    }
    const msRaw = Number(process.env.KEEP_ALIVE_INTERVAL_MS);
    if (Number.isFinite(msRaw) && msRaw >= 60000 && msRaw <= 3600000) {
        return Math.max(1, Math.round(msRaw / 60000));
    }
    return 4;
}

function isCronEnabled() {
    return String(process.env.CRON_ENABLED || 'true').trim().toLowerCase() !== 'false';
}

function constantTimeCompare(a, b) {
    const hashA = crypto.createHash('sha256').update(String(a || '')).digest();
    const hashB = crypto.createHash('sha256').update(String(b || '')).digest();
    return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Verify optional CRON_SECRET if configured in server environment.
 * Accepts ?secret=..., x-cron-secret header, or Authorization: Bearer ...
 */
function verifyCronRequest(req) {
    const expectedSecret = String(process.env.CRON_SECRET || '').trim();
    if (!expectedSecret) {
        return { authorized: true, secretConfigured: false };
    }

    const authHeader = String(req.headers?.authorization || '');
    const bearer = authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : '';
    const headerSecret = String(req.headers?.['x-cron-secret'] || '').trim();
    const querySecret = typeof req.query?.secret === 'string' ? req.query.secret.trim() : '';

    const candidate = bearer || headerSecret || querySecret;
    if (!candidate) {
        return { authorized: false, secretConfigured: true };
    }

    return {
        authorized: constantTimeCompare(candidate, expectedSecret),
        secretConfigured: true,
    };
}

function isPrivateOrMetadataHost(hostname) {
    const h = String(hostname || '').toLowerCase();
    if (!h) return true;
    if (h === '169.254.169.254' || h === 'metadata.google.internal' || h.endsWith('.internal')) {
        return true;
    }
    if (
        h === 'localhost' ||
        h === '127.0.0.1' ||
        h === '::1' ||
        h.startsWith('10.') ||
        h.startsWith('192.168.') ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(h)
    ) {
        return true;
    }
    return false;
}

function resolveSelfPingTarget(localPort = 3000) {
    const explicitCronUrl = String(process.env.CRON_URL || process.env.SELF_PING_URL || '').trim();
    const appUrl = String(
        process.env.APP_URL ||
        (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : '') ||
        detectedPublicBaseUrl ||
        ''
    ).trim().replace(/\/+$/, '');

    const rawCandidate = explicitCronUrl || (appUrl && !appUrl.includes('MY_APP_URL') ? `${appUrl}/health` : '');

    if (rawCandidate) {
        try {
            const parsed = new URL(rawCandidate);
            if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && !isPrivateOrMetadataHost(parsed.hostname)) {
                return { url: parsed.toString(), isPublic: true };
            }
        } catch (_) {
            // Fall through to local loopback check
        }
    }

    const safePort = Number(localPort) || 3000;
    return {
        url: `http://127.0.0.1:${safePort}/health`,
        isPublic: false,
    };
}

function performHttpKeepAlivePing(target) {
    return new Promise((resolve) => {
        if (!target || !target.url) {
            return resolve({ ok: false, status: 'skipped' });
        }

        let parsed;
        try {
            parsed = new URL(target.url);
        } catch (_) {
            return resolve({ ok: false, status: 'invalid_url' });
        }

        const transport = parsed.protocol === 'https:' ? https : http;
        const headers = { 'User-Agent': 'ZaidMD-CronKeepAlive/1.0' };

        // Only attach CRON_SECRET when targeting /cron on the app's own public host
        const cronSecret = String(process.env.CRON_SECRET || '').trim();
        if (cronSecret && parsed.pathname.includes('cron') && target.isPublic) {
            headers['x-cron-secret'] = cronSecret;
        }

        const req = transport.request(
            parsed,
            { method: 'GET', timeout: 8000, headers },
            (res) => {
                res.resume();
                resolve({
                    ok: res.statusCode >= 200 && res.statusCode < 400,
                    status: `HTTP ${res.statusCode}`,
                });
            }
        );

        req.on('timeout', () => {
            req.destroy();
            resolve({ ok: false, status: 'timeout' });
        });

        req.on('error', (err) => {
            resolve({ ok: false, status: err?.code || 'error' });
        });

        req.end();
    });
}

async function runCronMaintenance({
    source = 'manual',
    sessionManager = null,
    channelReactService = null,
    loadConfig = null,
    localPort = 3000,
    shouldSelfPing = false,
} = {}) {
    if (cronState.isRunning) {
        return {
            ok: true,
            skipped: true,
            reason: 'maintenance_already_in_progress',
            ...getCronStatusSummary(),
        };
    }

    cronState.isRunning = true;
    let revivedCount = 0;

    try {
        // 1. Rehydrate any registered WhatsApp sessions that are disconnected
        if (sessionManager && typeof sessionManager.rehydrateSessions === 'function') {
            revivedCount = await sessionManager.rehydrateSessions().catch(() => 0);
        }

        // 2. Refresh ALWAYSONLINE presence & check channel sync on active sockets
        const activeNumbers = sessionManager && typeof sessionManager.getActiveSessions === 'function'
            ? sessionManager.getActiveSessions()
            : [];

        for (const num of activeNumbers) {
            try {
                const sock = sessionManager.getActiveSocket(num);
                if (!sock || !sock.user?.id) continue;

                if (typeof loadConfig === 'function') {
                    const cfg = loadConfig(num);
                    if (cfg?.ALWAYSONLINE === 'true' && typeof sock.sendPresenceUpdate === 'function') {
                        await sock.sendPresenceUpdate('available').catch(() => {});
                    }
                }
            } catch (_) {}
        }

        // 3. Optional HTTP self-ping during internal cron runs
        if (shouldSelfPing) {
            const target = resolveSelfPingTarget(localPort);
            const pingResult = await performHttpKeepAlivePing(target);
            cronState.lastSelfPingAt = new Date().toISOString();
            cronState.lastSelfPingStatus = pingResult.status;
            cronState.lastSelfPingUrl = target.isPublic ? target.url : 'local:/health';
        }

        cronState.totalRuns += 1;
        cronState.lastRunAt = new Date().toISOString();
        cronState.lastSource = source;
        cronState.lastRevivedCount = Number(revivedCount) || 0;
        cronState.lastActiveSessionsCount = activeNumbers.length;
        cronState.lastError = null;

        return {
            ok: true,
            source,
            revivedCount: cronState.lastRevivedCount,
            activeSessionsCount: cronState.lastActiveSessionsCount,
            uptimeSeconds: Math.floor(process.uptime()),
            timestamp: cronState.lastRunAt,
            totalRuns: cronState.totalRuns,
        };
    } catch (err) {
        cronState.lastError = err?.message || 'Cron maintenance error';
        return {
            ok: false,
            source,
            error: cronState.lastError,
        };
    } finally {
        cronState.isRunning = false;
    }
}

function startCronScheduler({ sessionManager, channelReactService, loadConfig, localPort = 3000 }) {
    if (cronState.timer) {
        clearInterval(cronState.timer);
        cronState.timer = null;
    }

    if (!isCronEnabled()) {
        console.log('[cron] Internal cron keep-alive disabled (CRON_ENABLED=false). External /cron endpoint remains active.');
        return null;
    }

    const intervalMinutes = getCronIntervalMinutes();
    const intervalMs = intervalMinutes * 60 * 1000;

    cronState.timer = setInterval(() => {
        runCronMaintenance({
            source: 'internal_cron',
            sessionManager,
            channelReactService,
            loadConfig,
            localPort,
            shouldSelfPing: true,
        }).catch(() => {});
    }, intervalMs);

    if (typeof cronState.timer.unref === 'function') {
        cronState.timer.unref();
    }

    console.log(`[cron] ⏰ Keep-Alive Cron active (every ${intervalMinutes}m, endpoint: /cron)`);
    return cronState.timer;
}

function getCronStatusSummary() {
    const publicTarget = resolveSelfPingTarget();
    const endpointPath = '/cron';
    const base = detectedPublicBaseUrl ||
        (process.env.APP_URL && !String(process.env.APP_URL).includes('MY_APP_URL')
            ? String(process.env.APP_URL).trim().replace(/\/+$/, '')
            : process.env.RAILWAY_PUBLIC_DOMAIN
                ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`
                : '');

    return {
        cronEnabled: isCronEnabled(),
        intervalMinutes: getCronIntervalMinutes(),
        cronSecretConfigured: Boolean(String(process.env.CRON_SECRET || '').trim()),
        cronEndpointUrl: base ? `${base}${endpointPath}` : endpointPath,
        selfPingConfigured: Boolean(publicTarget.isPublic),
        startedAt: cronState.startedAt,
        totalRuns: cronState.totalRuns,
        lastRunAt: cronState.lastRunAt,
        lastSource: cronState.lastSource,
        lastRevivedCount: cronState.lastRevivedCount,
        lastActiveSessionsCount: cronState.lastActiveSessionsCount,
        lastSelfPingAt: cronState.lastSelfPingAt,
        lastSelfPingStatus: cronState.lastSelfPingStatus,
        lastError: cronState.lastError,
        uptimeSeconds: Math.floor(process.uptime()),
    };
}

module.exports = {
    setCronPublicBaseUrl,
    getCronIntervalMinutes,
    isCronEnabled,
    verifyCronRequest,
    runCronMaintenance,
    startCronScheduler,
    getCronStatusSummary,
};
