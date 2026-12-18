'use strict';
/**
 * lib/authState.js — Dual-Sync Session Storage (Railway Persistent Volume + Supabase Cloud)
 *
 * Capabilities:
 * 1. Dual-Sync Write-Through: Saves every WhatsApp session (creds + signal keys + ZAID~ token)
 *    simultaneously to Railway persistent disk (/app/data/sessions/<number>) AND Supabase Cloud.
 * 2. Dual Supabase Connection Modes:
 *    - Mode A (PostgreSQL URI): Uses SUPABASE_DB_URL or DATABASE_URL via pg.Pool (auto-creates tables).
 *    - Mode B (Supabase REST URL + Key): Uses SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY / SUPABASE_SECRET_KEY /
 *      SUPABASE_PUBLISHABLE_KEY / SUPABASE_KEY via PostgREST API.
 * 3. Startup Cloud Rehydration: Restores sessions from Supabase onto Railway disk if a container
 *    is redeployed or moved across hosts.
 * 4. Zero Auto-Logout Protection: Never automatically deletes credentials on disconnect.
 */

const path = require('path');
const fs   = require('fs');
const { Pool } = require('pg');
const { SESSIONS_DIR, DATA_DIR, CONFIG_PATH } = require('./storagePaths');

const {
    useMultiFileAuthState,
    initAuthCreds,
    BufferJSON,
} = require('baileys');

const serialize   = (v) => JSON.stringify(v, BufferJSON.replacer);
const deserialize = (s) => JSON.parse(s, BufferJSON.reviver);

// Non-secret Supabase PostgreSQL defaults (password/URI strictly read from server-side process.env or runtime config)
const DEFAULT_SUPABASE_DB_HOST = 'db.jtranedwjgveqstfmxms.supabase.co';
const DEFAULT_SUPABASE_DB_PORT = 5432;
const DEFAULT_SUPABASE_DB_NAME = 'postgres';
const DEFAULT_SUPABASE_DB_USER = 'postgres';

// =============================================================================
// SUPABASE DUAL-MODE ENGINE (Postgres Pool + PostgREST HTTP API)
// =============================================================================
let _pgPool = null;
let _pgPoolSignature = null;
let _pgTablesReady = false;
let _pgLastFailAt = 0;
let _lastSupabaseSyncAt = null;
let _lastSupabaseError = null;
let _supabaseSyncedSessions = new Set();

function readSavedCloudConfig() {
    try {
        if (fs.existsSync(CONFIG_PATH)) {
            return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
        }
    } catch (_) {}
    return {};
}

function sanitizePostgresUri(rawUri) {
    const str = String(rawUri || '').trim();
    if (!/^postgres(?:ql)?:\/\//i.test(str)) return '';
    try {
        const parsed = new URL(str);
        parsed.searchParams.delete('sslmode');
        return parsed.toString();
    } catch (_) {
        // Safely strip ?sslmode= only in query portion after authority/path
        const atIdx = str.lastIndexOf('@');
        const qIdx = atIdx >= 0 ? str.indexOf('?', atIdx) : -1;
        if (qIdx === -1) return str;
        const base = str.slice(0, qIdx);
        const cleanedQuery = str
            .slice(qIdx + 1)
            .split('&')
            .filter((part) => part && !/^sslmode=/i.test(part))
            .join('&');
        return cleanedQuery ? `${base}?${cleanedQuery}` : base;
    }
}

function getSupabaseCredentials() {
    const fileCfg = readSavedCloudConfig();

    const supabaseUrl = String(
        process.env.SUPABASE_URL ||
        fileCfg.SUPABASE_URL ||
        ''
    ).trim().replace(/\/+$/, '');

    const supabaseKey = String(
        process.env.SUPABASE_SERVICE_ROLE_KEY ||
        process.env.SUPABASE_SECRET_KEY ||
        process.env.SUPABASE_KEY ||
        process.env.SUPABASE_PUBLISHABLE_KEY ||
        process.env.SUPABASE_ANON_KEY ||
        fileCfg.SUPABASE_SERVICE_ROLE_KEY ||
        fileCfg.SUPABASE_SECRET_KEY ||
        fileCfg.SUPABASE_KEY ||
        fileCfg.SUPABASE_PUBLISHABLE_KEY ||
        ''
    ).trim();

    const rawDbUrl = String(
        process.env.SUPABASE_DB_URL ||
        process.env.DATABASE_URL ||
        fileCfg.SUPABASE_DB_URL ||
        fileCfg.DATABASE_URL ||
        ''
    ).trim();
    const supabaseDbUrl = sanitizePostgresUri(rawDbUrl);

    const dbHost = String(
        process.env.SUPABASE_DB_HOST ||
        process.env.PGHOST ||
        fileCfg.SUPABASE_DB_HOST ||
        DEFAULT_SUPABASE_DB_HOST
    ).trim() || DEFAULT_SUPABASE_DB_HOST;
    const dbPort = Number(
        process.env.SUPABASE_DB_PORT ||
        process.env.PGPORT ||
        fileCfg.SUPABASE_DB_PORT ||
        DEFAULT_SUPABASE_DB_PORT
    ) || DEFAULT_SUPABASE_DB_PORT;
    const dbName = String(
        process.env.SUPABASE_DB_NAME ||
        process.env.PGDATABASE ||
        fileCfg.SUPABASE_DB_NAME ||
        DEFAULT_SUPABASE_DB_NAME
    ).trim() || DEFAULT_SUPABASE_DB_NAME;
    const dbUser = String(
        process.env.SUPABASE_DB_USER ||
        process.env.PGUSER ||
        fileCfg.SUPABASE_DB_USER ||
        DEFAULT_SUPABASE_DB_USER
    ).trim() || DEFAULT_SUPABASE_DB_USER;
    const dbPassword = String(
        process.env.SUPABASE_DB_PASSWORD ||
        process.env.PGPASSWORD ||
        fileCfg.SUPABASE_DB_PASSWORD ||
        ''
    );

    const hasStructuredPg = Boolean(dbHost && dbPassword);
    const hasPostgresUri = Boolean(supabaseDbUrl || hasStructuredPg);
    const hasRestApi = Boolean(supabaseUrl && supabaseKey && supabaseUrl.startsWith('http'));

    return {
        supabaseUrl,
        supabaseKey,
        supabaseDbUrl,
        dbHost,
        dbPort,
        dbName,
        dbUser,
        dbPassword,
        hasStructuredPg,
        hasPostgresUri,
        hasRestApi,
        isConfigured: hasPostgresUri || hasRestApi,
        mode: hasPostgresUri && hasRestApi
            ? 'postgres+rest'
            : hasPostgresUri
            ? (hasStructuredPg ? 'postgres_params' : 'postgres_uri')
            : hasRestApi
            ? 'rest_api'
            : 'local_volume_only'
    };
}

async function getPgPool() {
    const {
        supabaseDbUrl,
        dbHost,
        dbPort,
        dbName,
        dbUser,
        dbPassword,
        hasStructuredPg,
        hasPostgresUri,
    } = getSupabaseCredentials();
    if (!hasPostgresUri) return null;

    const signature = hasStructuredPg
        ? `${dbUser}@${dbHost}:${dbPort}/${dbName}:${dbPassword.length}`
        : supabaseDbUrl;

    if (_pgPool && _pgPoolSignature === signature) {
        return _pgPool;
    }

    if (_pgLastFailAt && Date.now() - _pgLastFailAt < 15000 && _pgPoolSignature === signature) {
        return null;
    }

    if (_pgPool) {
        try { await _pgPool.end(); } catch (_) {}
        _pgPool = null;
        _pgTablesReady = false;
    }

    try {
        const poolBase = hasStructuredPg
            ? {
                host: dbHost,
                port: dbPort,
                database: dbName,
                user: dbUser,
                password: dbPassword,
            }
            : {
                connectionString: supabaseDbUrl,
            };

        const pool = new Pool({
            ...poolBase,
            ssl: { require: true, rejectUnauthorized: false },
            max: 8,
            idleTimeoutMillis: 30000,
            connectionTimeoutMillis: 8000,
            keepAlive: true,
            keepAliveInitialDelayMillis: 10000,
        });

        pool.on('error', (err) => {
            _lastSupabaseError = err.message;
        });

        // Verify connection and auto-provision tables + indexes
        await pool.query(`
            CREATE TABLE IF NOT EXISTS auth_creds (
                "sessionId" VARCHAR(64) PRIMARY KEY,
                data TEXT NOT NULL,
                "sessionToken" TEXT,
                "updatedAt" TIMESTAMPTZ DEFAULT NOW()
            );
        `);

        await pool.query(`
            CREATE TABLE IF NOT EXISTS auth_keys (
                "sessionId" VARCHAR(64) NOT NULL,
                type VARCHAR(32) NOT NULL,
                "keyId" VARCHAR(128) NOT NULL,
                data TEXT NOT NULL,
                PRIMARY KEY ("sessionId", type, "keyId")
            );
        `);

        await pool.query(`
            CREATE TABLE IF NOT EXISTS custom_call_media (
                "sessionId" VARCHAR(64) PRIMARY KEY,
                "voiceName" TEXT,
                "voiceData" TEXT,
                "videoName" TEXT,
                "videoData" TEXT,
                "videoConfig" TEXT,
                "updatedAt" TIMESTAMPTZ DEFAULT NOW()
            );
        `);

        await pool.query(`
            CREATE TABLE IF NOT EXISTS custom_menu_media (
                "sessionId" VARCHAR(64) PRIMARY KEY,
                "imageName" TEXT,
                "imageMime" TEXT,
                "imageData" TEXT,
                "videoName" TEXT,
                "videoMime" TEXT,
                "videoData" TEXT,
                "updatedAt" TIMESTAMPTZ DEFAULT NOW()
            );
        `);

        await pool.query(`
            CREATE TABLE IF NOT EXISTS bot_session_settings (
                "sessionId" VARCHAR(64) PRIMARY KEY,
                settings TEXT NOT NULL,
                "updatedAt" TIMESTAMPTZ DEFAULT NOW()
            );
        `);

        await pool.query(`CREATE INDEX IF NOT EXISTS idx_auth_keys_session_type ON auth_keys ("sessionId", type);`).catch(() => {});
        await pool.query(`ALTER TABLE auth_creds ADD COLUMN IF NOT EXISTS "sessionToken" TEXT;`).catch(() => {});
        await pool.query(`ALTER TABLE auth_creds ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMPTZ DEFAULT NOW();`).catch(() => {});

        _pgPool = pool;
        _pgPoolSignature = signature;
        _pgTablesReady = true;
        _pgLastFailAt = 0;
        _lastSupabaseError = null;
        return _pgPool;
    } catch (err) {
        _pgPoolSignature = signature;
        _pgLastFailAt = Date.now();
        _lastSupabaseError = err.message;
        console.warn('[authState] Supabase PostgreSQL connection notice:', err.message);
        return null;
    }
}

/**
 * Helper for Supabase PostgREST calls when SUPABASE_URL + SUPABASE_KEY is configured
 */
async function supabaseRestRequest(table, { method = 'GET', query = '', body = null, prefer = '', timeoutMs = 15000 } = {}) {
    const { supabaseUrl, supabaseKey, hasRestApi } = getSupabaseCredentials();
    if (!hasRestApi) return null;

    const url = `${supabaseUrl}/rest/v1/${table}${query ? `?${query}` : ''}`;
    const headers = {
        'apikey': supabaseKey,
        'Authorization': `Bearer ${supabaseKey}`,
        'Content-Type': 'application/json'
    };
    if (prefer) headers['Prefer'] = prefer;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(5000, Number(timeoutMs) || 15000));
    try {
        const res = await fetch(url, {
            method,
            headers,
            body: body !== null ? JSON.stringify(body) : undefined,
            signal: controller.signal
        });
        clearTimeout(timer);
        if (!res.ok) {
            const errText = await res.text().catch(() => '');
            throw new Error(`HTTP ${res.status}: ${errText.slice(0, 160)}`);
        }
        const text = await res.text();
        return text ? JSON.parse(text) : [];
    } catch (err) {
        clearTimeout(timer);
        _lastSupabaseError = err.message;
        return null;
    }
}

/**
 * Save credentials blob to Supabase (via Postgres Pool and/or REST API)
 */
async function syncCredsToSupabase(sessionId, credsObj, sessionToken = null) {
    if (!sessionId || !credsObj) return false;
    const serialized = typeof credsObj === 'string' ? credsObj : serialize(credsObj);
    const { isConfigured, hasPostgresUri, hasRestApi } = getSupabaseCredentials();
    if (!isConfigured) return false;

    let ok = false;

    // 1. Try PostgreSQL URI Pool
    if (hasPostgresUri) {
        try {
            const pool = await getPgPool();
            if (pool) {
                await pool.query(
                    `INSERT INTO auth_creds ("sessionId", data, "sessionToken", "updatedAt")
                     VALUES ($1, $2, COALESCE($3, (SELECT "sessionToken" FROM auth_creds WHERE "sessionId" = $1)), NOW())
                     ON CONFLICT ("sessionId") DO UPDATE
                     SET data = EXCLUDED.data,
                         "sessionToken" = COALESCE(EXCLUDED."sessionToken", auth_creds."sessionToken"),
                         "updatedAt" = NOW()`,
                    [String(sessionId), serialized, sessionToken]
                );
                ok = true;
            }
        } catch (err) {
            _lastSupabaseError = err.message;
        }
    }

    // 2. Try Supabase PostgREST API if Postgres didn't succeed (or if only REST is configured)
    if (!ok && hasRestApi) {
        const payload = {
            sessionId: String(sessionId),
            data: serialized
        };
        const res = await supabaseRestRequest('auth_creds', {
            method: 'POST',
            query: 'on_conflict=sessionId',
            body: payload,
            prefer: 'resolution=merge-duplicates,return=minimal'
        });
        if (res !== null) ok = true;
    }

    if (ok) {
        _lastSupabaseSyncAt = new Date().toISOString();
        _supabaseSyncedSessions.add(String(sessionId));
        _lastSupabaseError = null;
    }
    return ok;
}

/**
 * Fetch credentials from Supabase for a given sessionId
 */
async function getCredsFromSupabase(sessionId) {
    if (!sessionId) return null;
    const { isConfigured, hasPostgresUri, hasRestApi } = getSupabaseCredentials();
    if (!isConfigured) return null;

    if (hasPostgresUri) {
        try {
            const pool = await getPgPool();
            if (pool) {
                const { rows } = await pool.query(
                    `SELECT data, "sessionToken" FROM auth_creds WHERE "sessionId" = $1 LIMIT 1`,
                    [String(sessionId)]
                );
                if (rows && rows[0] && rows[0].data) {
                    return {
                        creds: deserialize(rows[0].data),
                        raw: rows[0].data,
                        sessionToken: rows[0].sessionToken || null
                    };
                }
            }
        } catch (err) {
            _lastSupabaseError = err.message;
        }
    }

    if (hasRestApi) {
        const rows = await supabaseRestRequest('auth_creds', {
            method: 'GET',
            query: `sessionId=eq.${encodeURIComponent(String(sessionId))}&select=data&limit=1`
        });
        if (Array.isArray(rows) && rows[0]?.data) {
            try {
                return {
                    creds: deserialize(rows[0].data),
                    raw: rows[0].data,
                    sessionToken: null
                };
            } catch (_) {}
        }
    }

    return null;
}

/**
 * Sync signal keys batch to Supabase
 * Note: To honor "never logout any session automatically", we only upsert non-null keys
 * during normal runtime so transient signal key resets cannot corrupt cloud backup.
 */
async function syncKeysToSupabase(sessionId, dataMap) {
    if (!sessionId || !dataMap) return false;
    const { isConfigured, hasPostgresUri, hasRestApi } = getSupabaseCredentials();
    if (!isConfigured) return false;

    const upserts = [];
    for (const [type, keyMap] of Object.entries(dataMap || {})) {
        for (const [keyId, value] of Object.entries(keyMap || {})) {
            if (value != null) {
                upserts.push({
                    sessionId: String(sessionId),
                    type: String(type),
                    keyId: String(keyId),
                    data: serialize(value)
                });
            }
        }
    }
    if (upserts.length === 0) return true;

    let ok = false;
    if (hasPostgresUri) {
        try {
            const pool = await getPgPool();
            if (pool) {
                const sessionIds = upserts.map((u) => u.sessionId);
                const types = upserts.map((u) => u.type);
                const keyIds = upserts.map((u) => u.keyId);
                const payloads = upserts.map((u) => u.data);
                await pool.query(
                    `INSERT INTO auth_keys ("sessionId", type, "keyId", data)
                     SELECT * FROM UNNEST($1::varchar[], $2::varchar[], $3::varchar[], $4::text[])
                     ON CONFLICT ("sessionId", type, "keyId") DO UPDATE SET data = EXCLUDED.data`,
                    [sessionIds, types, keyIds, payloads]
                );
                ok = true;
            }
        } catch (err) {
            _lastSupabaseError = err.message;
        }
    }

    if (!ok && hasRestApi) {
        const res = await supabaseRestRequest('auth_keys', {
            method: 'POST',
            query: 'on_conflict=sessionId,type,keyId',
            body: upserts,
            prefer: 'resolution=merge-duplicates,return=minimal'
        });
        if (res !== null) ok = true;
    }

    if (ok) {
        _lastSupabaseSyncAt = new Date().toISOString();
    }
    return ok;
}

/**
 * Fetch specific signal keys from Supabase when missing on local disk
 */
async function getKeysFromSupabase(sessionId, type, ids = []) {
    const result = {};
    if (!sessionId || !type || !ids || ids.length === 0) return result;
    const { isConfigured, hasPostgresUri, hasRestApi } = getSupabaseCredentials();
    if (!isConfigured) return result;

    if (hasPostgresUri) {
        try {
            const pool = await getPgPool();
            if (pool) {
                const { rows } = await pool.query(
                    `SELECT "keyId", data FROM auth_keys WHERE "sessionId" = $1 AND type = $2 AND "keyId" = ANY($3)`,
                    [String(sessionId), String(type), ids.map(String)]
                );
                for (const r of rows || []) {
                    try { result[r.keyId] = deserialize(r.data); } catch (_) {}
                }
                return result;
            }
        } catch (_) {}
    }

    if (hasRestApi) {
        const inList = ids.map(id => `"${String(id).replace(/"/g, '')}"`).join(',');
        const rows = await supabaseRestRequest('auth_keys', {
            method: 'GET',
            query: `sessionId=eq.${encodeURIComponent(String(sessionId))}&type=eq.${encodeURIComponent(String(type))}&keyId=in.(${encodeURIComponent(inList)})&select=keyId,data`
        });
        if (Array.isArray(rows)) {
            for (const r of rows) {
                try { result[r.keyId] = deserialize(r.data); } catch (_) {}
            }
        }
    }
    return result;
}

/**
 * List all sessionIds stored in Supabase auth_creds table for automatic startup rehydration
 */
async function listSupabaseSessionIds() {
    const { isConfigured, hasPostgresUri, hasRestApi } = getSupabaseCredentials();
    if (!isConfigured) return [];

    const ids = new Set();
    if (hasPostgresUri) {
        try {
            const pool = await getPgPool();
            if (pool) {
                const { rows } = await pool.query(`SELECT "sessionId" FROM auth_creds LIMIT 100`);
                for (const r of rows || []) {
                    if (r.sessionId) ids.add(String(r.sessionId).trim());
                }
            }
        } catch (err) {
            _lastSupabaseError = err.message;
        }
    }

    if (ids.size === 0 && hasRestApi) {
        const rows = await supabaseRestRequest('auth_creds', {
            method: 'GET',
            query: 'select=sessionId&limit=100'
        });
        if (Array.isArray(rows)) {
            for (const r of rows) {
                if (r.sessionId) ids.add(String(r.sessionId).trim());
            }
        }
    }

    for (const id of ids) _supabaseSyncedSessions.add(id);
    return Array.from(ids);
}

/**
 * Pull a session from Supabase and write its creds.json onto the Railway persistent disk
 */
async function pullSupabaseSessionToLocal(sessionId, sessionDir) {
    const cleanId = String(sessionId || '').trim();
    if (!cleanId) return false;
    const targetDir = sessionDir || path.join(SESSIONS_DIR, cleanId);
    fs.mkdirSync(targetDir, { recursive: true });

    const remote = await getCredsFromSupabase(cleanId);
    if (!remote || !remote.raw) return false;

    const credsPath = path.join(targetDir, 'creds.json');
    fs.writeFileSync(credsPath, remote.raw, 'utf8');

    if (remote.sessionToken) {
        try {
            fs.writeFileSync(path.join(targetDir, 'session_id.txt'), remote.sessionToken, 'utf8');
        } catch (_) {}
    }

    console.log(`[authState] ☁️ Restored session +${cleanId} from Supabase to Railway Volume (${targetDir})`);
    return true;
}

/**
 * Push an existing local session folder (creds.json + session_id.txt) to Supabase
 */
async function syncLocalSessionToSupabase(sessionId, sessionDir, explicitToken = null) {
    const cleanId = String(sessionId || '').trim();
    if (!cleanId) return false;
    const targetDir = sessionDir || path.join(SESSIONS_DIR, cleanId);
    const credsPath = path.join(targetDir, 'creds.json');
    if (!fs.existsSync(credsPath)) return false;

    try {
        const rawCreds = fs.readFileSync(credsPath, 'utf8');
        let token = explicitToken;
        if (!token) {
            const tokenPath = path.join(targetDir, 'session_id.txt');
            if (fs.existsSync(tokenPath)) {
                token = fs.readFileSync(tokenPath, 'utf8').trim();
            }
        }
        return await syncCredsToSupabase(cleanId, rawCreds, token);
    } catch (err) {
        _lastSupabaseError = err.message;
        return false;
    }
}

/**
 * Delete a session from Supabase — ONLY called when user manually clicks Delete/Revoke/Clear
 */
async function deleteSessionFromSupabase(sessionId) {
    if (!sessionId) return false;
    const cleanId = String(sessionId).trim();
    _supabaseSyncedSessions.delete(cleanId);

    const { isConfigured, hasPostgresUri, hasRestApi } = getSupabaseCredentials();
    if (!isConfigured) return false;

    if (hasPostgresUri) {
        try {
            const pool = await getPgPool();
            if (pool) {
                await pool.query(`DELETE FROM auth_keys WHERE "sessionId" = $1`, [cleanId]);
                await pool.query(`DELETE FROM auth_creds WHERE "sessionId" = $1`, [cleanId]);
            }
        } catch (_) {}
    }

    if (hasRestApi) {
        await supabaseRestRequest('auth_keys', {
            method: 'DELETE',
            query: `sessionId=eq.${encodeURIComponent(cleanId)}`
        });
        await supabaseRestRequest('auth_creds', {
            method: 'DELETE',
            query: `sessionId=eq.${encodeURIComponent(cleanId)}`
        });
    }
    return true;
}

/**
 * Clear all sessions from Supabase — ONLY called when user manually clicks Clear All Sessions
 */
async function clearAllSupabaseSessions() {
    const ids = await listSupabaseSessionIds();
    for (const id of ids) {
        await deleteSessionFromSupabase(id);
    }
    _supabaseSyncedSessions.clear();
    return ids.length;
}

/**
 * Save Supabase credentials at runtime (from Dashboard UI) and test connection
 */
async function configureSupabaseSync({
    supabaseUrl,
    supabaseKey,
    supabaseDbUrl,
    supabaseDbHost,
    supabaseDbPort,
    supabaseDbName,
    supabaseDbUser,
    supabaseDbPassword,
} = {}) {
    let current = readSavedCloudConfig();

    if (supabaseUrl !== undefined) {
        const cleanUrl = String(supabaseUrl || '').trim().replace(/\/+$/, '');
        current.SUPABASE_URL = cleanUrl;
        process.env.SUPABASE_URL = cleanUrl;
    }
    if (supabaseKey !== undefined) {
        const cleanKey = String(supabaseKey || '').trim();
        process.env.SUPABASE_KEY = cleanKey;
        process.env.SUPABASE_SECRET_KEY = cleanKey;
    }
    if (supabaseDbUrl !== undefined) {
        process.env.SUPABASE_DB_URL = String(supabaseDbUrl || '').trim();
    }
    if (supabaseDbHost !== undefined) {
        const cleanHost = String(supabaseDbHost || '').trim();
        current.SUPABASE_DB_HOST = cleanHost;
        process.env.SUPABASE_DB_HOST = cleanHost;
    }
    if (supabaseDbPort !== undefined) {
        const cleanPort = String(Number(supabaseDbPort) || 5432);
        current.SUPABASE_DB_PORT = cleanPort;
        process.env.SUPABASE_DB_PORT = cleanPort;
    }
    if (supabaseDbName !== undefined) {
        const cleanName = String(supabaseDbName || 'postgres').trim() || 'postgres';
        current.SUPABASE_DB_NAME = cleanName;
        process.env.SUPABASE_DB_NAME = cleanName;
    }
    if (supabaseDbUser !== undefined) {
        const cleanUser = String(supabaseDbUser || 'postgres').trim() || 'postgres';
        current.SUPABASE_DB_USER = cleanUser;
        process.env.SUPABASE_DB_USER = cleanUser;
    }
    if (supabaseDbPassword !== undefined) {
        process.env.SUPABASE_DB_PASSWORD = String(supabaseDbPassword || '');
    }

    try {
        fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
        fs.writeFileSync(CONFIG_PATH, JSON.stringify(current, null, 2), 'utf8');
    } catch (_) {}

    // Reset pool to force fresh connection test
    _pgLastFailAt = 0;
    if (_pgPool) {
        try { await _pgPool.end(); } catch (_) {}
        _pgPool = null;
        _pgPoolSignature = null;
        _pgTablesReady = false;
    }

    const creds = getSupabaseCredentials();
    if (creds.hasPostgresUri) {
        await getPgPool();
    }
    try {
        const simDb = require('./simDatabase');
        if (simDb && typeof simDb.reconfigureSupabaseDatabase === 'function') {
            await simDb.reconfigureSupabaseDatabase().catch(() => null);
        }
    } catch (_) {}
    const cloudSessions = await listSupabaseSessionIds();
    return getSupabaseSyncDiagnostics(cloudSessions);
}

function getSupabaseSyncDiagnostics(knownCloudIds = null) {
    const creds = getSupabaseCredentials();
    return {
        configured: creds.isConfigured,
        mode: creds.mode,
        hasPostgresUri: creds.hasPostgresUri,
        hasStructuredPg: creds.hasStructuredPg,
        dbHost: creds.dbHost || '',
        dbPort: creds.dbPort || 5432,
        dbName: creds.dbName || 'postgres',
        hasRestApi: creds.hasRestApi,
        supabaseUrl: creds.supabaseUrl || '',
        hasSupabaseKey: Boolean(creds.supabaseKey),
        hasSupabaseDbUrl: Boolean(creds.supabaseDbUrl),
        pgTablesReady: _pgTablesReady,
        syncedSessionsCount: Array.isArray(knownCloudIds) ? knownCloudIds.length : _supabaseSyncedSessions.size,
        syncedSessionIds: Array.isArray(knownCloudIds) ? knownCloudIds : Array.from(_supabaseSyncedSessions),
        lastSyncAt: _lastSupabaseSyncAt,
        lastError: _lastSupabaseError,
        autoLogoutDisabled: true,
        railwayVolumePath: SESSIONS_DIR
    };
}

// =============================================================================
// DUAL-SYNC AUTH STATE (Local Railway Volume + Supabase Cloud Mirror)
// =============================================================================
async function useDualSyncAuthState(sessionDir, sessionId = 'main', options = {}) {
    const targetDir = sessionDir || path.join(SESSIONS_DIR, String(sessionId));
    fs.mkdirSync(targetDir, { recursive: true });

    const credsFile = path.join(targetDir, 'creds.json');

    // 1. If local creds.json is missing on Railway Volume, attempt to restore from Supabase Cloud first
    if (!options?.skipCloudPull && !fs.existsSync(credsFile)) {
        try {
            await pullSupabaseSessionToLocal(sessionId, targetDir);
        } catch (e) {
            console.warn(`[authState] Supabase restore check for ${sessionId}:`, e.message);
        }
    }

    // 2. Initialize fast local multi-file auth state on Railway Volume
    const fileAuth = await useMultiFileAuthState(targetDir);

    // 3. Mirror existing registered credentials to Supabase in the background
    if (fileAuth.state?.creds?.registered) {
        syncLocalSessionToSupabase(sessionId, targetDir).catch(() => {});
    }

    // 4. Wrap keys.get and keys.set for dual-sync with Supabase
    const origKeysGet = fileAuth.state.keys.get.bind(fileAuth.state.keys);
    const origKeysSet = fileAuth.state.keys.set.bind(fileAuth.state.keys);

    const dualKeys = {
        get: async (type, ids) => {
            const localResult = await origKeysGet(type, ids);
            if (!ids || !ids.length) return localResult;

            const missingIds = ids.filter(id => localResult[id] === undefined);
            if (missingIds.length > 0 && getSupabaseCredentials().isConfigured) {
                try {
                    const remoteKeys = await getKeysFromSupabase(sessionId, type, missingIds);
                    const recoveredToSave = {};
                    for (const [kId, val] of Object.entries(remoteKeys)) {
                        if (val !== undefined) {
                            localResult[kId] = val;
                            recoveredToSave[kId] = val;
                        }
                    }
                    if (Object.keys(recoveredToSave).length > 0) {
                        await origKeysSet({ [type]: recoveredToSave });
                    }
                } catch (_) {}
            }
            return localResult;
        },
        set: async (data) => {
            // Write immediately to Railway persistent disk
            await origKeysSet(data);
            // Mirror non-null keys to Supabase asynchronously
            if (getSupabaseCredentials().isConfigured) {
                syncKeysToSupabase(sessionId, data).catch(() => {});
            }
        }
    };

    const saveCreds = async () => {
        // 1. Save to Railway persistent volume
        await fileAuth.saveCreds();
        // 2. Mirror to Supabase Cloud
        if (getSupabaseCredentials().isConfigured) {
            syncCredsToSupabase(sessionId, fileAuth.state.creds).catch(() => {});
        }
    };

    return {
        state: {
            creds: fileAuth.state.creds,
            keys: dualKeys
        },
        saveCreds
    };
}

// =============================================================================
// LEGACY / OPTIONAL BACKENDS (Sequelize / MongoDB / Redis)
// =============================================================================
async function useFileAuthState(sessionDir) {
    fs.mkdirSync(sessionDir, { recursive: true });
    return useMultiFileAuthState(sessionDir);
}

async function useSupabaseAuthState(sessionId = 'main') {
    const sessionDir = path.join(SESSIONS_DIR, String(sessionId));
    return useDualSyncAuthState(sessionDir, sessionId);
}

async function getAuthState(sessionDir = './session', sessionId = 'main', options = {}) {
    const targetDir = sessionDir || path.join(SESSIONS_DIR, String(sessionId));
    return useDualSyncAuthState(targetDir, sessionId, options);
}

async function syncCustomCallMediaWithDiagnostics(sessionNumber, mediaPayload) {
    const cleanId = String(sessionNumber || 'main').replace(/\D/g, '') || 'main';
    const { isConfigured, hasPostgresUri, hasRestApi } = getSupabaseCredentials();
    if (!isConfigured) {
        return {
            ok: false,
            configured: false,
            backend: null,
            error: 'Supabase is not configured in environment.',
        };
    }

    let ok = false;
    let backend = null;
    let lastError = null;

    if (hasPostgresUri) {
        try {
            const pool = await getPgPool();
            if (pool) {
                await pool.query(
                    `CREATE TABLE IF NOT EXISTS custom_call_media (
                        "sessionId" VARCHAR(64) PRIMARY KEY,
                        "voiceName" TEXT,
                        "voiceData" TEXT,
                        "videoName" TEXT,
                        "videoData" TEXT,
                        "videoConfig" TEXT,
                        "updatedAt" TIMESTAMPTZ DEFAULT NOW()
                    );`
                );
                await pool.query(
                    `INSERT INTO custom_call_media ("sessionId", "voiceName", "voiceData", "videoName", "videoData", "videoConfig", "updatedAt")
                     VALUES ($1, $2, $3, $4, $5, $6, NOW())
                     ON CONFLICT ("sessionId") DO UPDATE
                     SET "voiceName" = COALESCE(EXCLUDED."voiceName", custom_call_media."voiceName"),
                         "voiceData" = COALESCE(EXCLUDED."voiceData", custom_call_media."voiceData"),
                         "videoName" = COALESCE(EXCLUDED."videoName", custom_call_media."videoName"),
                         "videoData" = COALESCE(EXCLUDED."videoData", custom_call_media."videoData"),
                         "videoConfig" = COALESCE(EXCLUDED."videoConfig", custom_call_media."videoConfig"),
                         "updatedAt" = NOW()`,
                    [
                        cleanId,
                        mediaPayload.voiceName || null,
                        mediaPayload.voiceData || null,
                        mediaPayload.videoName || null,
                        mediaPayload.videoData || null,
                        mediaPayload.videoConfig ? JSON.stringify(mediaPayload.videoConfig) : null,
                    ]
                );
                ok = true;
                backend = 'postgresql';
            } else {
                lastError = _lastSupabaseError || 'PostgreSQL connection unavailable.';
            }
        } catch (err) {
            lastError = err.message;
            _lastSupabaseError = err.message;
        }
    }

    if (!ok && hasRestApi) {
        const res = await supabaseRestRequest('custom_call_media', {
            method: 'POST',
            query: 'on_conflict=sessionId',
            timeoutMs: 45000,
            body: {
                sessionId: cleanId,
                voiceName: mediaPayload.voiceName || null,
                voiceData: mediaPayload.voiceData || null,
                videoName: mediaPayload.videoName || null,
                videoData: mediaPayload.videoData || null,
                videoConfig: mediaPayload.videoConfig ? JSON.stringify(mediaPayload.videoConfig) : null,
                updatedAt: new Date().toISOString(),
            },
            prefer: 'resolution=merge-duplicates,return=minimal',
        });
        if (res !== null) {
            ok = true;
            backend = 'rest';
            lastError = null;
        } else {
            lastError = _lastSupabaseError || lastError || 'Supabase REST upsert failed.';
        }
    }

    return {
        ok,
        configured: true,
        backend,
        error: ok ? null : lastError,
    };
}

async function syncCustomCallMediaToSupabase(sessionNumber, mediaPayload) {
    const diag = await syncCustomCallMediaWithDiagnostics(sessionNumber, mediaPayload);
    return diag.ok;
}

async function getCustomCallMediaFromSupabase(sessionNumber) {
    const cleanId = String(sessionNumber || 'main').replace(/\D/g, '') || 'main';
    const { isConfigured, hasPostgresUri, hasRestApi } = getSupabaseCredentials();
    if (!isConfigured) return null;

    if (hasPostgresUri) {
        try {
            const pool = await getPgPool();
            if (pool) {
                const { rows } = await pool.query(
                    `SELECT "sessionId", "voiceName", "voiceData", "videoName", "videoData", "videoConfig", "updatedAt" FROM custom_call_media WHERE "sessionId" = $1 LIMIT 1`,
                    [cleanId]
                );
                if (rows && rows[0]) {
                    return rows[0];
                }
            }
        } catch (_) {}
    }

    if (hasRestApi) {
        const rows = await supabaseRestRequest('custom_call_media', {
            method: 'GET',
            query: `sessionId=eq.${encodeURIComponent(cleanId)}&select=sessionId,voiceName,voiceData,videoName,videoData,videoConfig,updatedAt&limit=1`,
        });
        if (Array.isArray(rows) && rows[0]) {
            return rows[0];
        }
    }

    return null;
}

async function clearCustomCallMediaFromSupabase(sessionNumber, kind = 'all') {
    const cleanId = String(sessionNumber || 'main').replace(/\D/g, '') || 'main';
    const target = String(kind || 'all').toLowerCase();
    const { isConfigured, hasPostgresUri, hasRestApi } = getSupabaseCredentials();
    if (!isConfigured) return false;

    let ok = false;
    if (hasPostgresUri) {
        try {
            const pool = await getPgPool();
            if (pool) {
                if (target === 'voice') {
                    await pool.query(
                        `UPDATE custom_call_media
                         SET "voiceName" = NULL, "voiceData" = NULL, "updatedAt" = NOW()
                         WHERE "sessionId" = $1`,
                        [cleanId]
                    );
                } else if (target === 'video') {
                    await pool.query(
                        `UPDATE custom_call_media
                         SET "videoName" = NULL, "videoData" = NULL, "videoConfig" = NULL, "updatedAt" = NOW()
                         WHERE "sessionId" = $1`,
                        [cleanId]
                    );
                } else {
                    await pool.query(`DELETE FROM custom_call_media WHERE "sessionId" = $1`, [cleanId]);
                }
                ok = true;
            }
        } catch (err) {
            _lastSupabaseError = err.message;
        }
    }

    if (!ok && hasRestApi) {
        if (target === 'voice') {
            const res = await supabaseRestRequest('custom_call_media', {
                method: 'PATCH',
                query: `sessionId=eq.${encodeURIComponent(cleanId)}`,
                body: { voiceName: null, voiceData: null },
            });
            if (res !== null) ok = true;
        } else if (target === 'video') {
            const res = await supabaseRestRequest('custom_call_media', {
                method: 'PATCH',
                query: `sessionId=eq.${encodeURIComponent(cleanId)}`,
                body: { videoName: null, videoData: null, videoConfig: null },
            });
            if (res !== null) ok = true;
        } else {
            const res = await supabaseRestRequest('custom_call_media', {
                method: 'DELETE',
                query: `sessionId=eq.${encodeURIComponent(cleanId)}`,
            });
            if (res !== null) ok = true;
        }
    }

    return ok;
}

async function syncSessionSettingsToSupabase(sessionNumber, settingsObj) {
    const cleanId = String(sessionNumber || 'main').replace(/\D/g, '') || 'main';
    if (!settingsObj || typeof settingsObj !== 'object') return false;
    const { isConfigured, hasPostgresUri, hasRestApi } = getSupabaseCredentials();
    if (!isConfigured) return false;

    const serialized = JSON.stringify(settingsObj);
    let ok = false;

    if (hasPostgresUri) {
        try {
            const pool = await getPgPool();
            if (pool) {
                await pool.query(
                    `INSERT INTO bot_session_settings ("sessionId", settings, "updatedAt")
                     VALUES ($1, $2, NOW())
                     ON CONFLICT ("sessionId") DO UPDATE
                     SET settings = EXCLUDED.settings, "updatedAt" = NOW()`,
                    [cleanId, serialized]
                );
                ok = true;
            }
        } catch (err) {
            _lastSupabaseError = err.message;
        }
    }

    if (!ok && hasRestApi) {
        const res = await supabaseRestRequest('bot_session_settings', {
            method: 'POST',
            query: 'on_conflict=sessionId',
            body: { sessionId: cleanId, settings: serialized },
            prefer: 'resolution=merge-duplicates,return=minimal',
        });
        if (res !== null) ok = true;
    }

    return ok;
}

async function getSessionSettingsFromSupabase(sessionNumber) {
    const cleanId = String(sessionNumber || 'main').replace(/\D/g, '') || 'main';
    const { isConfigured, hasPostgresUri, hasRestApi } = getSupabaseCredentials();
    if (!isConfigured) return null;

    if (hasPostgresUri) {
        try {
            const pool = await getPgPool();
            if (pool) {
                const { rows } = await pool.query(
                    `SELECT settings FROM bot_session_settings WHERE "sessionId" = $1 LIMIT 1`,
                    [cleanId]
                );
                if (rows && rows[0]?.settings) {
                    return JSON.parse(rows[0].settings);
                }
            }
        } catch (_) {}
    }

    if (hasRestApi) {
        const rows = await supabaseRestRequest('bot_session_settings', {
            method: 'GET',
            query: `sessionId=eq.${encodeURIComponent(cleanId)}&select=settings&limit=1`,
        });
        if (Array.isArray(rows) && rows[0]?.settings) {
            try {
                return JSON.parse(rows[0].settings);
            } catch (_) {}
        }
    }

    return null;
}

async function syncCustomMenuMediaWithDiagnostics(sessionNumber, mediaPayload) {
    const cleanId = String(sessionNumber || 'main').replace(/\D/g, '') || 'main';
    const { isConfigured, hasPostgresUri, hasRestApi, mode } = getSupabaseCredentials();
    if (!isConfigured || !mediaPayload || typeof mediaPayload !== 'object') {
        return {
            ok: false,
            configured: Boolean(isConfigured),
            backend: mode || 'none',
            error: isConfigured ? 'Empty menu media payload.' : 'Supabase credentials not configured.',
        };
    }

    let ok = false;
    let backend = 'none';
    let lastError = null;

    if (hasPostgresUri) {
        try {
            const pool = await getPgPool();
            if (pool) {
                await pool.query(
                    `INSERT INTO custom_menu_media ("sessionId", "imageName", "imageMime", "imageData", "videoName", "videoMime", "videoData", "updatedAt")
                     VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
                     ON CONFLICT ("sessionId") DO UPDATE
                     SET "imageName" = COALESCE(EXCLUDED."imageName", custom_menu_media."imageName"),
                         "imageMime" = COALESCE(EXCLUDED."imageMime", custom_menu_media."imageMime"),
                         "imageData" = COALESCE(EXCLUDED."imageData", custom_menu_media."imageData"),
                         "videoName" = COALESCE(EXCLUDED."videoName", custom_menu_media."videoName"),
                         "videoMime" = COALESCE(EXCLUDED."videoMime", custom_menu_media."videoMime"),
                         "videoData" = COALESCE(EXCLUDED."videoData", custom_menu_media."videoData"),
                         "updatedAt" = NOW()`,
                    [
                        cleanId,
                        mediaPayload.imageName || null,
                        mediaPayload.imageMime || null,
                        mediaPayload.imageData || null,
                        mediaPayload.videoName || null,
                        mediaPayload.videoMime || null,
                        mediaPayload.videoData || null,
                    ]
                );
                ok = true;
                backend = 'postgres';
            } else {
                lastError = _lastSupabaseError || 'PostgreSQL connection unavailable.';
            }
        } catch (err) {
            lastError = err.message;
            _lastSupabaseError = err.message;
        }
    }

    if (!ok && hasRestApi) {
        const body = {
            sessionId: cleanId,
            updatedAt: new Date().toISOString(),
        };
        if (mediaPayload.imageData) {
            body.imageName = mediaPayload.imageName || null;
            body.imageMime = mediaPayload.imageMime || null;
            body.imageData = mediaPayload.imageData;
        }
        if (mediaPayload.videoData) {
            body.videoName = mediaPayload.videoName || null;
            body.videoMime = mediaPayload.videoMime || null;
            body.videoData = mediaPayload.videoData;
        }
        const res = await supabaseRestRequest('custom_menu_media', {
            method: 'POST',
            query: 'on_conflict=sessionId',
            timeoutMs: 45000,
            body,
            prefer: 'resolution=merge-duplicates,return=minimal',
        });
        if (res !== null) {
            ok = true;
            backend = 'rest';
            lastError = null;
        } else {
            lastError = _lastSupabaseError || lastError || 'Supabase REST upsert failed.';
        }
    }

    return {
        ok,
        configured: true,
        backend,
        error: ok ? null : lastError,
    };
}

async function getCustomMenuMediaFromSupabase(sessionNumber) {
    const cleanId = String(sessionNumber || 'main').replace(/\D/g, '') || 'main';
    const { isConfigured, hasPostgresUri, hasRestApi } = getSupabaseCredentials();
    if (!isConfigured) return null;

    if (hasPostgresUri) {
        try {
            const pool = await getPgPool();
            if (pool) {
                const { rows } = await pool.query(
                    `SELECT "sessionId", "imageName", "imageMime", "imageData", "videoName", "videoMime", "videoData", "updatedAt"
                     FROM custom_menu_media WHERE "sessionId" = $1 LIMIT 1`,
                    [cleanId]
                );
                if (rows && rows[0]) {
                    return rows[0];
                }
            }
        } catch (_) {}
    }

    if (hasRestApi) {
        const rows = await supabaseRestRequest('custom_menu_media', {
            method: 'GET',
            query: `sessionId=eq.${encodeURIComponent(cleanId)}&select=sessionId,imageName,imageMime,imageData,videoName,videoMime,videoData,updatedAt&limit=1`,
        });
        if (Array.isArray(rows) && rows[0]) {
            return rows[0];
        }
    }

    return null;
}

async function clearCustomMenuMediaFromSupabase(sessionNumber, kind = 'all') {
    const cleanId = String(sessionNumber || 'main').replace(/\D/g, '') || 'main';
    const target = String(kind || 'all').toLowerCase();
    const { isConfigured, hasPostgresUri, hasRestApi } = getSupabaseCredentials();
    if (!isConfigured) return false;

    let ok = false;
    if (hasPostgresUri) {
        try {
            const pool = await getPgPool();
            if (pool) {
                if (target === 'image') {
                    await pool.query(
                        `UPDATE custom_menu_media
                         SET "imageName" = NULL, "imageMime" = NULL, "imageData" = NULL, "updatedAt" = NOW()
                         WHERE "sessionId" = $1`,
                        [cleanId]
                    );
                } else if (target === 'video') {
                    await pool.query(
                        `UPDATE custom_menu_media
                         SET "videoName" = NULL, "videoMime" = NULL, "videoData" = NULL, "updatedAt" = NOW()
                         WHERE "sessionId" = $1`,
                        [cleanId]
                    );
                } else {
                    await pool.query(`DELETE FROM custom_menu_media WHERE "sessionId" = $1`, [cleanId]);
                }
                ok = true;
            }
        } catch (err) {
            _lastSupabaseError = err.message;
        }
    }

    if (!ok && hasRestApi) {
        if (target === 'image') {
            const res = await supabaseRestRequest('custom_menu_media', {
                method: 'PATCH',
                query: `sessionId=eq.${encodeURIComponent(cleanId)}`,
                body: { imageName: null, imageMime: null, imageData: null },
            });
            if (res !== null) ok = true;
        } else if (target === 'video') {
            const res = await supabaseRestRequest('custom_menu_media', {
                method: 'PATCH',
                query: `sessionId=eq.${encodeURIComponent(cleanId)}`,
                body: { videoName: null, videoMime: null, videoData: null },
            });
            if (res !== null) ok = true;
        } else {
            const res = await supabaseRestRequest('custom_menu_media', {
                method: 'DELETE',
                query: `sessionId=eq.${encodeURIComponent(cleanId)}`,
            });
            if (res !== null) ok = true;
        }
    }

    return ok;
}

module.exports = {
    getAuthState,
    useDualSyncAuthState,
    useFileAuthState,
    useSupabaseAuthState,
    getSupabaseCredentials,
    getSupabaseSyncDiagnostics,
    configureSupabaseSync,
    listSupabaseSessionIds,
    pullSupabaseSessionToLocal,
    syncLocalSessionToSupabase,
    syncCredsToSupabase,
    deleteSessionFromSupabase,
    clearAllSupabaseSessions,
    syncCustomCallMediaToSupabase,
    syncCustomCallMediaWithDiagnostics,
    getCustomCallMediaFromSupabase,
    clearCustomCallMediaFromSupabase,
    syncCustomMenuMediaWithDiagnostics,
    getCustomMenuMediaFromSupabase,
    clearCustomMenuMediaFromSupabase,
    syncSessionSettingsToSupabase,
    getSessionSettingsFromSupabase,
};
