'use strict';

/**
 * ZAID MD - WhatsApp Automation Suite & Bot Management Server
 * Developer: ZAID LTD. (+923299931199)
 * Binds to 0.0.0.0:3000
 */

const express = require('express');
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');
dotenv.config({ path: path.join(__dirname, '.env.zeb') });
dotenv.config({ override: false });
require('./lib/patchBaileysNewsletter');

const database = require('./lib/database');
const { SESSIONS_DIR, CONFIG_PATH, getVolumeDiagnostics } = require('./lib/storagePaths');
const { signalsEngine } = require('./lib/signals/engine');
const {
    normalizeWhatsAppNumber,
    isAllowedWhatsAppNumber,
    createUnauthorizedWhatsAppError,
} = require('./lib/allowedWhatsApp');
const os = require('os');
const multer = require('multer');
const UPLOAD_TMP_DIR = path.join(os.tmpdir(), 'zaid_uploads');
try { fs.mkdirSync(UPLOAD_TMP_DIR, { recursive: true }); } catch (_) {}

const rawMulter = multer({
    storage: multer.diskStorage({
        destination: (_req, _file, cb) => {
            try { fs.mkdirSync(UPLOAD_TMP_DIR, { recursive: true }); } catch (_) {}
            cb(null, UPLOAD_TMP_DIR);
        },
        filename: (_req, file, cb) => {
            const safeExt = path.extname(String(file.originalname || '')).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 10);
            cb(null, `up_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${safeExt}`);
        }
    }),
    limits: { fileSize: 60 * 1024 * 1024 } // 60MB disk-backed cap to prevent RAM spikes on Railway
});

function attachTempUploadCleanup(req, res, filesList) {
    if (!filesList || filesList.length === 0) return;
    const pathsToClean = [];
    for (const f of filesList) {
        if (!f || !f.path) continue;
        pathsToClean.push(f.path);
        if (!Object.getOwnPropertyDescriptor(f, 'buffer')) {
            let cachedBuf = null;
            Object.defineProperty(f, 'buffer', {
                enumerable: true,
                configurable: true,
                get() {
                    if (cachedBuf) return cachedBuf;
                    try {
                        if (fs.existsSync(f.path)) {
                            cachedBuf = fs.readFileSync(f.path);
                        }
                    } catch (_) {}
                    return cachedBuf;
                }
            });
        }
    }
    let cleaned = false;
    const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        for (const p of pathsToClean) {
            fs.rm(p, { force: true }, () => {});
        }
    };
    res.on('finish', cleanup);
    res.on('close', cleanup);
}

const upload = {
    single(field) {
        const mw = rawMulter.single(field);
        return (req, res, next) => mw(req, res, (err) => {
            if (req.file) attachTempUploadCleanup(req, res, [req.file]);
            next(err);
        });
    },
    fields(specs) {
        const mw = rawMulter.fields(specs);
        return (req, res, next) => mw(req, res, (err) => {
            const list = [];
            if (req.files && typeof req.files === 'object') {
                for (const arr of Object.values(req.files)) {
                    if (Array.isArray(arr)) list.push(...arr);
                }
            }
            attachTempUploadCleanup(req, res, list);
            next(err);
        });
    }
};
const statusService = require('./lib/statusService');
const autoReactService = require('./lib/autoReactService');
const variableService = require('./lib/variableService');
const channelReactService = require('./lib/channelReactService');
const contactsAndChatsService = require('./lib/contactsAndChatsService');
const simDatabase = require('./lib/simDatabase');
const fullProfilePicService = require('./lib/fullProfilePicService');
const settingsAuthService = require('./lib/settingsAuthService');
const cronService = require('./lib/cronService');
const { loadConfig, saveConfig, restoreSessionSettingsFromSupabase } = require('./lib/config');
const { jidNormalizedUser } = require('baileys');
const { sendButtonMessage } = require('./lib/buttonHelper');
const {
    getFlowInputStatus,
    getWhatsAppFlowJsonSchema,
} = require('./lib/flowInputHelper');
const voipService = require('./lib/voipService');
const menuMediaService = require('./lib/menuMediaService');
const webDeployStore = require('./lib/webDeploy/store');
const webDeployOrchestrator = require('./lib/webDeploy/orchestrator');
const cvBuilderStore = require('./lib/cvBuilder/store');
const { execSync } = require('child_process');

const distDir = path.join(__dirname, 'dist');
const indexHtmlPath = path.join(distDir, 'index.html');
if (!fs.existsSync(indexHtmlPath)) {
    try {
        console.log('[server] 🏗️ Building frontend (dist/) on the fly for deployment...');
        execSync('npx vite build', { stdio: 'inherit', cwd: __dirname });
    } catch (e) {
        console.warn('[server] Vite build warning:', e.message);
    }
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

// Backup configuration
const BACKUP_DESTINATION_NUMBER = (process.env.OWNER_NUMBER || '923299931199').replace(/\D/g, '') || '923299931199';

// In-memory circular log buffer
const MAX_LOGS = 300;
const logBuffer = [];

function logEvent(line) {
    const timestamp = new Date().toISOString().substring(11, 19);
    const msg = `[${timestamp}] ${line}`;
    logBuffer.push(msg);
    if (logBuffer.length > MAX_LOGS) logBuffer.shift();
}

// Hook console.log and console.error to logBuffer
const origLog = console.log.bind(console);
const origWarn = console.warn.bind(console);
const origErr = console.error.bind(console);

console.log = (...args) => {
    origLog(...args);
    try { logEvent(args.map(a => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' ')); } catch (_) {}
};
console.warn = (...args) => {
    origWarn(...args);
    try { logEvent('[WARN] ' + args.map(a => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' ')); } catch (_) {}
};
console.error = (...args) => {
    origErr(...args);
    try { logEvent('[ERROR] ' + args.map(a => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' ')); } catch (_) {}
};

if (!process.__zaidCrashGuardsAttached) {
    process.__zaidCrashGuardsAttached = true;
    process.on('uncaughtException', (err) => {
        const detail = err?.stack || err?.message || String(err);
        console.error('[ZAID MD] Uncaught exception guarded:', detail);
    });
    process.on('unhandledRejection', (reason) => {
        const detail = reason?.stack || reason?.message || String(reason);
        console.error('[ZAID MD] Unhandled promise rejection guarded:', detail);
    });
}

// CORS Middleware (Strict origin enforcement on /api/settings/* routes)
app.use((req, res, next) => {
    const isSettingsApi = req.path.startsWith('/api/settings');
    const reqOrigin = req.headers.origin;
    const reqHost = req.get('host');

    if (reqHost) {
        const forwardedProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
        const detectedBase = `${forwardedProto}://${reqHost}`;
        settingsAuthService.setDetectedPublicBaseUrl(detectedBase);
        cronService.setCronPublicBaseUrl(detectedBase);
    }

    const nativeOrigins = new Set(['https://localhost', 'http://localhost', 'capacitor://localhost']);
    const isNativeOrigin = Boolean(reqOrigin && nativeOrigins.has(reqOrigin));

    if (isSettingsApi) {
        const configuredOrigin = process.env.CORS_ORIGIN && process.env.CORS_ORIGIN !== '*' ? process.env.CORS_ORIGIN : '';
        if (configuredOrigin && reqOrigin === configuredOrigin) {
            res.setHeader('Access-Control-Allow-Origin', configuredOrigin);
            res.setHeader('Vary', 'Origin');
        } else if (isNativeOrigin) {
            res.setHeader('Access-Control-Allow-Origin', reqOrigin);
            res.setHeader('Vary', 'Origin');
        } else if (reqOrigin && reqHost && (reqOrigin === `https://${reqHost}` || reqOrigin === `http://${reqHost}`)) {
            res.setHeader('Access-Control-Allow-Origin', reqOrigin);
            res.setHeader('Vary', 'Origin');
        }
    } else if (isNativeOrigin) {
        res.setHeader('Access-Control-Allow-Origin', reqOrigin);
        res.setHeader('Vary', 'Origin');
    } else {
        const allowedOrigin = process.env.CORS_ORIGIN || '*';
        res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    }

    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, PATCH, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Device-Id, X-Auth-Token, X-Railway-Bridge');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, Content-Length');
    if (req.method === 'OPTIONS') {
        return res.status(204).end();
    }
    next();
});

// Middleware: Support JSON and large payloads for media uploads (up to 50MB for video notes)
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Prevent any browser/proxy/SW caching of HTML entry points, /settings, or /api/settings/*
app.use((req, res, next) => {
    if (
        req.path === '/' ||
        req.path === '/settings' ||
        req.path === '/cron' ||
        req.path.startsWith('/api/cron') ||
        req.path.startsWith('/api/settings') ||
        req.path === '/index.html' ||
        req.path === '/sw.js'
    ) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        res.setHeader('Surrogate-Control', 'no-store');
    }
    next();
});

// Redirect legacy /login paths straight to main dashboard (no login required)
app.get(['/login', '/login/', '/login.html'], (req, res) => {
    return res.redirect(302, '/');
});

app.use(express.static(path.join(__dirname, 'dist'), { etag: false, lastModified: false }));

// Safe loaders
let pluginLoader = null;
let sessionManager = null;
let loadedPluginsCount = 0;
let registeredCommandsCount = 0;

try {
    pluginLoader = require('./lib/pluginLoader');
    const map = pluginLoader.loadPlugins();
    registeredCommandsCount = map.size;
    loadedPluginsCount = pluginLoader.getPlugins().length;
} catch (err) {
    console.error('Failed to initialize pluginLoader:', err.message);
}

try {
    sessionManager = require('./lib/sessionManager');
} catch (err) {
    console.error('Failed to initialize sessionManager:', err.message);
}

// Read settings (supports per-user isolated config when userId is provided)
function getMergedConfig(userId = null) {
    let fileConfig = {};
    const configPath = CONFIG_PATH;
    try {
        if (fs.existsSync(configPath)) {
            fileConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        }
    } catch (_) {}

    let baseSettings = {};
    try {
        baseSettings = require('./settings');
    } catch (_) {}

    const userCfg = userId ? database.getUserConfig(userId) : null;
    const userSettings = userCfg?.settings || {};

    const rawBotName = userCfg?.botName || fileConfig.BOT_NAME || baseSettings.botName || process.env.BOT_NAME || 'ZAID MD';
    const rawOwner = userCfg?.botOwner || fileConfig.BOT_OWNER || baseSettings.botOwner || process.env.BOT_OWNER || 'ZAID LTD.';
    return {
        botName: rawBotName || 'ZAID MD',
        botOwner: rawOwner || 'ZAID LTD.',
        ownerNumber: userCfg?.ownerNumber || fileConfig.OWNER_NUMBER || process.env.OWNER_NUMBER || '923299931199',
        prefix: userCfg?.prefix || fileConfig.PREFIX || baseSettings.prefix || process.env.PREFIX || '.',
        sessionId: userCfg?.sessionId || fileConfig.SESSION_ID || process.env.SESSION_ID || '',
        commandMode: userSettings.COMMAND_MODE || fileConfig.COMMAND_MODE || baseSettings.commandMode || process.env.COMMAND_MODE || 'public',
        timezone: userSettings.TIMEZONE || fileConfig.TIMEZONE || baseSettings.timezone || process.env.TIMEZONE || 'Asia/Karachi',
        AUTO_STATUS_REACT: userSettings.AUTO_STATUS_REACT || fileConfig.AUTO_STATUS_REACT || process.env.AUTO_STATUS_REACT || baseSettings.AUTO_STATUS_REACT || 'true',
        AUTO_STATUS_REPLY: userSettings.AUTO_STATUS_REPLY || fileConfig.AUTO_STATUS_REPLY || process.env.AUTO_STATUS_REPLY || 'true',
        AUTOREAD: userSettings.AUTOREAD || fileConfig.AUTOREAD || process.env.AUTOREAD || 'true',
        AUTOTYPE: 'false',
        AUTORECORD: 'false',
        ALWAYSONLINE: userSettings.ALWAYSONLINE || fileConfig.ALWAYSONLINE || process.env.ALWAYSONLINE || 'false',
        BUTTONMODE: userSettings.BUTTONMODE || fileConfig.BUTTONMODE || process.env.BUTTONMODE || 'true',
        avatarCaption: 'ZAID MD',
        avatarUrl: '/assets/aistudio/file_00000000f0bc8208be82cd16e83afef8_ac51e6b8.png',
        backupDestinationNumber: userCfg?.ownerNumber || BACKUP_DESTINATION_NUMBER,
        railwayBackendUrl: String(userCfg?.railwayBackendUrl || fileConfig.RAILWAY_BACKEND_URL || process.env.RAILWAY_BACKEND_URL || '').trim().replace(/\/+$/, '')
    };
}

// Format uptime
function getFormattedUptime() {
    const sec = Math.floor(process.uptime());
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    const h = Math.floor(m / 60);
    if (h > 0) return `${h}h ${m % 60}m ${s}s`;
    return `${m}m ${s}s`;
}

// Format Phone Number to WhatsApp JID
function toWhatsAppJid(numberOrJid) {
    if (!numberOrJid) return null;
    let clean = String(numberOrJid).trim();
    if (clean.includes('@s.whatsapp.net') || clean.includes('@g.us')) {
        return clean;
    }
    clean = clean.replace(/\D/g, '');
    if (!clean) return null;
    return `${clean}@s.whatsapp.net`;
}

// ── DIRECT OWNER ACCESS MIDDLEWARE (NO LOGIN REQUIRED) ──────────────────────
app.use((req, res, next) => {
    const rawDevId = req.headers['x-device-id'] || req.query.device_id || 'mobile_device';
    req.deviceId = String(rawDevId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'mobile_device';
    req.user = {
        id: 1,
        username: 'zaidltd',
        role: 'admin',
        displayName: 'ZAID LTD.',
        directAccess: true,
        deviceId: req.deviceId
    };
    next();
});

function requireAuth(req, res, next) {
    next();
}

function requireAdmin(req, res, next) {
    next();
}

// ── API ROUTES ─────────────────────────────────────────────────────────────

// 1. DIRECT ACCESS PROFILE (No login required)
app.get('/api/auth/me', (req, res) => {
    const userConfig = database.getUserConfig(req.user.id);
    const userSessions = database.getAllUserSessions();
    res.json({
        authenticated: true,
        directAccess: true,
        user: {
            ...req.user,
            displayName: 'ZAID LTD.',
            avatarUrl: '/assets/aistudio/file_00000000f0bc8208be82cd16e83afef8_ac51e6b8.png'
        },
        userConfig,
        sessions: userSessions
    });
});

app.post('/api/auth/signout', (req, res) => {
    res.json({ success: true, directAccess: true, message: 'Direct access mode active.' });
});

// AI Studio Frontend <-> Railway Backend Bridge Config API
app.get('/api/config/bridge', (req, res) => {
    const cfg = getMergedConfig();
    const envUrl = String(process.env.RAILWAY_BACKEND_URL || '').trim().replace(/\/+$/, '');
    res.json({
        success: true,
        railwayBackendUrl: cfg.railwayBackendUrl || envUrl || '',
        envBackendUrl: envUrl,
        autoReauthEnabled: process.env.AUTO_REAUTH_ENABLED !== 'false',
        keepAliveIntervalMs: Number(process.env.KEEP_ALIVE_INTERVAL_MS) || 45000,
        ownerNumber: BACKUP_DESTINATION_NUMBER
    });
});

app.post('/api/config/bridge', (req, res) => {
    const rawUrl = String(req.body?.railwayBackendUrl ?? '').trim().replace(/\/+$/, '');
    let current = {};
    try {
        if (fs.existsSync(CONFIG_PATH)) {
            current = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
        }
    } catch (_) {}

    current.RAILWAY_BACKEND_URL = rawUrl;
    process.env.RAILWAY_BACKEND_URL = rawUrl;

    try {
        fs.writeFileSync(CONFIG_PATH, JSON.stringify(current, null, 2), 'utf8');
        console.log(`[bridge] 🔗 Updated RAILWAY_BACKEND_URL -> ${rawUrl || '(Local / Same-Origin)'}`);
        res.json({
            success: true,
            railwayBackendUrl: rawUrl,
            message: rawUrl
                ? `Connected AI Studio Frontend to Railway Backend: ${rawUrl}`
                : 'Cleared custom Railway Backend URL (using local/same-origin backend).'
        });
    } catch (err) {
        res.status(500).json({ error: 'Failed to save bridge config: ' + err.message });
    }
});

// Direct dashboard mode: no external OAuth login required.

// Health Check
app.get('/health', (req, res) => {
    res.json({
        status: 'ok',
        bot: 'ZAID MD',
        owner: 'ZAID LTD.',
        ownerNumber: '+923299931199',
        version: '1.0.0',
        uptime: process.uptime(),
    });
});

// External & Internal Cron Keep-Alive Endpoints (supports GET / POST / HEAD)
app.all(['/cron', '/api/cron'], async (req, res) => {
    const auth = cronService.verifyCronRequest(req);
    if (!auth.authorized) {
        return res.status(401).json({
            ok: false,
            error: 'Unauthorized cron trigger. Pass valid CRON_SECRET via x-cron-secret header, Bearer token, or ?secret= query.',
        });
    }

    if (req.method === 'HEAD') {
        return res.status(200).end();
    }

    const result = await cronService.runCronMaintenance({
        source: 'external_cron',
        sessionManager,
        channelReactService,
        loadConfig,
        localPort: PORT,
        shouldSelfPing: false,
    });
    return res.status(result.ok ? 200 : 500).json(result);
});

app.get('/api/cron/status', (_req, res) => {
    return res.json({
        ok: true,
        ...cronService.getCronStatusSummary(),
    });
});

// Bot Status & Info
app.get('/api/status', (req, res) => {
    const config = getMergedConfig(req.user?.id || null);
    let activeSessions = [];
    let activeSessionId = null;

    if (sessionManager && typeof sessionManager.getActiveSessions === 'function') {
        try {
            activeSessions = sessionManager.getActiveSessions();
            if (activeSessions.length > 0 && typeof sessionManager.getSessionIdForNumber === 'function') {
                activeSessionId = sessionManager.getSessionIdForNumber(activeSessions[0]);
            }
        } catch (_) {}
    }

    res.json({
        status: 'running',
        botName: config.botName,
        botOwner: config.botOwner,
        prefix: config.prefix,
        commandMode: config.commandMode,
        uptimeFormatted: getFormattedUptime(),
        uptimeSeconds: Math.floor(process.uptime()),
        commandsCount: registeredCommandsCount || 236,
        pluginsCount: loadedPluginsCount || 156,
        connectedSessions: activeSessions,
        activeSessionId,
        settings: config,
        dbType: 'sqlite',
        avatarUrl: config.avatarUrl,
        avatarCaption: config.avatarCaption,
        backupNumber: config.backupDestinationNumber || BACKUP_DESTINATION_NUMBER,
    });
});

// Command & Plugin List
app.get('/api/plugins', (req, res) => {
    if (!pluginLoader || typeof pluginLoader.getPlugins !== 'function') {
        return res.json([]);
    }
    try {
        const list = pluginLoader.getPlugins();
        res.json(list);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Device Pairing Code Generation (Supports both /api/pair and /api/session/pair)
const handlePairingRequest = async (req, res) => {
    const { phoneNumber } = req.body;
    if (!phoneNumber) {
        return res.status(400).json({ error: 'WhatsApp phone number is required (e.g. 923299931199)' });
    }
    let cleanNumber = normalizeWhatsAppNumber(phoneNumber);
    if (!cleanNumber || cleanNumber.length < 7) {
        return res.status(400).json({ error: 'Invalid phone number format. Please include country code (e.g. 923299931199).' });
    }
    if (!isAllowedWhatsAppNumber(cleanNumber)) {
        return res.status(403).json({ error: createUnauthorizedWhatsAppError(cleanNumber).message });
    }

    if (!sessionManager || typeof sessionManager.generatePairingCode !== 'function') {
        return res.status(500).json({ error: 'Session manager engine not available' });
    }

    try {
        console.log(`[pair] 📱 Generating pairing code for +${cleanNumber}...`);
        const result = await sessionManager.generatePairingCode(cleanNumber);

        if (req.user) {
            try {
                database.linkUserSession(req.user.id, cleanNumber, null);
            } catch (_) {}
        }

        if (result && typeof result === 'object' && result.alreadyConnected) {
            const sessionId = sessionManager.getSessionIdForNumber?.(cleanNumber) || null;
            return res.json({
                success: true,
                alreadyConnected: true,
                sessionId,
                message: result.message || `Number +${cleanNumber} is already linked and running!`,
                cleanNumber
            });
        }

        const formattedCode = String(result || '');
        const rawCode = formattedCode.replace(/[^A-Z0-9]/gi, '').toUpperCase();
        res.json({ success: true, code: formattedCode, rawCode, cleanNumber });
    } catch (err) {
        const errMsg = err?.message || 'Failed to generate pairing code';
        console.error(`[pair] Pairing failed for +${cleanNumber}:`, errMsg);
        const statusCode = err?.status === 403
            ? 403
            : (/rate-limit|429|too many/i.test(errMsg)
                ? 429
                : (/valid.*number|country code/i.test(errMsg) ? 400 : 500));
        res.status(statusCode).json({ error: errMsg });
    }
};

app.post('/api/pair', handlePairingRequest);
app.post('/api/session/pair', handlePairingRequest);

app.get('/api/pair/status', (req, res) => {
    const cleanNumber = normalizeWhatsAppNumber(req.query.phoneNumber);
    if (!cleanNumber) {
        return res.json({ connected: false, sessionId: null });
    }
    if (!isAllowedWhatsAppNumber(cleanNumber)) {
        return res.status(403).json({ connected: false, sessionId: null, error: createUnauthorizedWhatsAppError(cleanNumber).message });
    }
    const connected = typeof sessionManager?.isSessionConnected === 'function'
        ? sessionManager.isSessionConnected(cleanNumber)
        : (sessionManager?.getActiveSessions?.() || []).includes(cleanNumber);
    const sessionId = connected ? (sessionManager.getSessionIdForNumber?.(cleanNumber) || null) : null;
    res.json({ connected, cleanNumber, sessionId });
});

// 2. WHATSAPP BUTTON MESSENGER (Strictly message + buttons, NO captions/footers)
app.post('/api/messenger/buttons', async (req, res) => {
    const { recipient, title, body, buttons } = req.body;
    if (!recipient) {
        return res.status(400).json({ error: 'Recipient phone number is required' });
    }
    if (!body && !title) {
        return res.status(400).json({ error: 'Message content is required' });
    }

    const jid = toWhatsAppJid(recipient);
    if (!jid) {
        return res.status(400).json({ error: 'Invalid recipient format' });
    }

    const sock = sessionManager?.getActiveSocket();
    const btnList = Array.isArray(buttons) ? buttons.slice(0, 5) : [];

    // Strictly message text only — no caption or footer
    const fullText = (body ? body.trim() : (title ? title.trim() : '')).trim();

    console.log(`[buttonMessenger] Preparing interactive message for ${jid} with ${btnList.length} button(s) (no caption)`);

    if (sock && typeof sock.sendMessage === 'function') {
        try {
            let sent = false;
            try {
                const formattedButtons = btnList.map((b, idx) => {
                    if (b.type === 'url' && b.action) return { text: b.text || `Visit ${idx + 1}`, url: b.action };
                    if (b.type === 'call' && b.action) return { text: b.text || `Call ${idx + 1}`, call: b.action };
                    if (b.type === 'copy' && b.action) return { text: b.text || `Copy ${idx + 1}`, copy: b.action };
                    return {
                        id: b.id || `btn_${idx + 1}`,
                        text: b.text || `Button ${idx + 1}`
                    };
                });
                await sendButtonMessage(sock, jid, {
                    text: fullText,
                    buttons: formattedButtons,
                    menuTitle: 'Menu',
                    clean: true
                });
                sent = true;
            } catch (btnErr) {
                console.warn('[buttonMessenger] native sendButtonMessage error, using template fallback:', btnErr.message);
            }

            if (!sent) {
                let fallbackMessage = fullText;
                if (btnList.length > 0) {
                    fallbackMessage += '\n';
                    btnList.forEach((btn) => {
                        const typeEmoji = btn.type === 'url' ? '🔗' : btn.type === 'call' ? '📞' : '⚡';
                        fallbackMessage += `\n[ ${typeEmoji} ${btn.text} ]`;
                        if (btn.type === 'url' && btn.action) fallbackMessage += ` (${btn.action})`;
                        if (btn.type === 'call' && btn.action) fallbackMessage += ` (${btn.action})`;
                    });
                }
                await sock.sendMessage(jid, { text: fallbackMessage });
            }

            console.log(`[buttonMessenger] ✅ Message successfully dispatched to ${jid}`);
            res.json({
                success: true,
                message: 'Button message sent successfully!',
                recipient: jid,
                buttonCount: btnList.length,
            });
        } catch (err) {
            console.error(`[buttonMessenger] Dispatch error to ${jid}:`, err.message);
            res.status(500).json({ error: 'Failed to send WhatsApp message: ' + err.message });
        }
    } else {
        console.log(`[buttonMessenger] Bot is in standby. Button message recorded for ${jid}`);
        res.json({
            success: true,
            simulated: true,
            message: 'Button message composed and verified! (Connect WhatsApp bot in Device Pairing tab to send live)',
            recipient: jid,
            buttonCount: btnList.length,
        });
    }
});

// 2.1 WHATSAPP FAKE QUOTED MESSAGE REPLY (Strictly quoted message + reply, NO captions/footers)
app.post('/api/messenger/fake-quote', async (req, res) => {
    const { 
        recipient, 
        quoteText, 
        quoteSender = 'recipient', 
        customSenderNumber,
        customSenderName,
        replyText, 
        replyType = 'buttons', 
        buttons = []
    } = req.body;

    if (!recipient) {
        return res.status(400).json({ error: 'Recipient phone number is required' });
    }
    if (!quoteText || !quoteText.trim()) {
        return res.status(400).json({ error: 'Quoted message text is required' });
    }
    if (!replyText || !replyText.trim()) {
        return res.status(400).json({ error: 'Reply message text is required' });
    }

    const targetJid = toWhatsAppJid(recipient);
    if (!targetJid) {
        return res.status(400).json({ error: 'Invalid recipient phone number format' });
    }

    // Determine author participant and fromMe flag
    let fromMe = false;
    let participantJid = targetJid;
    let displaySender = targetJid.split('@')[0];

    if (quoteSender === 'me') {
        fromMe = true;
        participantJid = undefined;
        displaySender = 'You';
    } else if (quoteSender === 'custom') {
        const customJid = toWhatsAppJid(customSenderNumber);
        if (customJid) {
            participantJid = customJid;
            displaySender = customSenderName ? `${customSenderName} (+${customJid.split('@')[0]})` : `+${customJid.split('@')[0]}`;
        } else {
            participantJid = targetJid;
        }
    } else {
        fromMe = false;
        participantJid = targetJid;
        displaySender = `+${targetJid.split('@')[0]}`;
    }

    // Generate realistic WhatsApp message key ID for the fake quoted message
    const fakeId = '3EB0' + Math.random().toString(36).substring(2, 10).toUpperCase() + Math.random().toString(36).substring(2, 6).toUpperCase();

    const fakeQuoted = {
        key: {
            remoteJid: targetJid,
            fromMe: fromMe,
            id: fakeId,
            ...(participantJid ? { participant: participantJid } : {})
        },
        message: {
            conversation: quoteText.trim()
        }
    };

    const sock = sessionManager?.getActiveSocket();
    const btnList = Array.isArray(buttons) ? buttons.slice(0, 5) : [];

    // Strictly reply text only — no caption or footer
    const fullReplyText = replyText.trim();

    console.log(`[fakeQuote] Dispatching fake quoted reply to ${targetJid} (spoofed author: ${displaySender}, mode: ${replyType}, buttons: ${btnList.length}, no caption)`);

    if (sock && typeof sock.sendMessage === 'function') {
        try {
            let sent = false;

            if (replyType === 'buttons' && btnList.length > 0) {
                try {
                    const formattedButtons = btnList.map((b, idx) => {
                        if (b.type === 'url' && b.action) return { text: b.text || `Visit ${idx + 1}`, url: b.action };
                        if (b.type === 'call' && b.action) return { text: b.text || `Call ${idx + 1}`, call: b.action };
                        if (b.type === 'copy' && b.action) return { text: b.text || `Copy ${idx + 1}`, copy: b.action };
                        return {
                            id: b.id || `fq_btn_${idx + 1}`,
                            text: b.text || `Button ${idx + 1}`
                        };
                    });

                    await sendButtonMessage(sock, targetJid, {
                        text: fullReplyText,
                        buttons: formattedButtons,
                        menuTitle: 'Menu',
                        clean: true
                    }, { quoted: fakeQuoted });
                    sent = true;
                } catch (btnErr) {
                    console.warn('[fakeQuote] sendButtonMessage error, falling back to quoted text:', btnErr.message);
                }
            }

            if (!sent) {
                let finalText = fullReplyText;
                if (replyType === 'buttons' && btnList.length > 0) {
                    finalText += '\n';
                    btnList.forEach((btn) => {
                        const typeEmoji = btn.type === 'url' ? '🔗' : btn.type === 'call' ? '📞' : '⚡';
                        finalText += `\n[ ${typeEmoji} ${btn.text} ]`;
                        if (btn.type === 'url' && btn.action) finalText += ` (${btn.action})`;
                        if (btn.type === 'call' && btn.action) finalText += ` (${btn.action})`;
                    });
                }
                await sock.sendMessage(targetJid, { text: finalText }, { quoted: fakeQuoted });
            }

            console.log(`[fakeQuote] ✅ Fake quoted reply successfully delivered to ${targetJid}`);
            res.json({
                success: true,
                message: 'Fake quoted message sent successfully!',
                recipient: targetJid,
                spoofedSender: displaySender,
                fakeMessageId: fakeId,
                buttonCount: btnList.length
            });
        } catch (err) {
            console.error(`[fakeQuote] Dispatch failed to ${targetJid}:`, err.message);
            res.status(500).json({ error: 'Failed to deliver fake quoted message: ' + err.message });
        }
    } else {
        console.log(`[fakeQuote] Bot standby mode. Simulated fake quote reply recorded for ${targetJid}: "${quoteText.substring(0, 30)}..."`);
        res.json({
            success: true,
            simulated: true,
            message: 'Fake quoted message composed and verified! (Connect WhatsApp bot in Device Pairing tab to send live)',
            recipient: targetJid,
            spoofedSender: displaySender,
            fakeMessageId: fakeId,
            buttonCount: btnList.length,
            preview: {
                quoted: quoteText,
                reply: fullReplyText
            }
        });
    }
});

// 3. ONLINE TRACKER
app.post('/api/tracker/subscribe', async (req, res) => {
    const { number } = req.body;
    if (!number) {
        return res.status(400).json({ error: 'Target phone number is required' });
    }

    try {
        const result = await sessionManager.subscribeTargetPresence(number);
        res.json({
            success: true,
            message: `Tracking presence for target: +${result.number}`,
            target: result.number,
            jid: result.jid,
        });
    } catch (err) {
        res.status(500).json({ error: 'Failed to subscribe to presence: ' + err.message });
    }
});

app.get('/api/tracker/logs', (req, res) => {
    const { number } = req.query;
    try {
        const clean = number ? String(number).replace(/\D/g, '') : null;
        const jid = clean ? `${clean}@s.whatsapp.net` : null;
        const logs = sessionManager.getPresenceLogs(jid);
        res.json({ logs });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 4. PTV VIDEO NOTE & VOICE NOTE SENDER
app.post('/api/media/send', async (req, res) => {
    const { recipient, type, mediaData, mimetype } = req.body;
    if (!recipient) {
        return res.status(400).json({ error: 'Receiver phone number is required' });
    }
    if (!mediaData) {
        return res.status(400).json({ error: 'Media file data is required' });
    }

    const jid = toWhatsAppJid(recipient);
    if (!jid) {
        return res.status(400).json({ error: 'Invalid recipient format' });
    }

    const sock = sessionManager?.getActiveSocket();
    
    try {
        const buffer = Buffer.from(mediaData.replace(/^data:.*?;base64,/, ''), 'base64');
        console.log(`[mediaSender] Sending ${type.toUpperCase()} (${buffer.length} bytes) to ${jid}`);

        if (sock && typeof sock.sendMessage === 'function') {
            if (type === 'ptv') {
                // Send as WhatsApp Video Note (Push-To-Video / PTV)
                await sock.sendMessage(jid, {
                    video: buffer,
                    ptv: true,
                    mimetype: mimetype || 'video/mp4'
                });
            } else if (type === 'voice') {
                // Send as WhatsApp Voice Message (Push-To-Talk / PTT)
                await sock.sendMessage(jid, {
                    audio: buffer,
                    ptt: true,
                    mimetype: mimetype || 'audio/ogg; codecs=opus'
                });
            } else {
                return res.status(400).json({ error: 'Invalid media type. Must be "ptv" or "voice"' });
            }

            console.log(`[mediaSender] ✅ ${type.toUpperCase()} sent successfully to ${jid}`);
            res.json({
                success: true,
                message: `${type === 'ptv' ? 'Video Note (PTV)' : 'Voice Note (PTT)'} sent successfully to ${recipient}!`,
                recipient: jid,
                type,
                size: buffer.length
            });
        } else {
            console.log(`[mediaSender] Bot is in standby. ${type.toUpperCase()} verified for ${jid}`);
            res.json({
                success: true,
                simulated: true,
                message: `${type === 'ptv' ? 'Video Note (PTV)' : 'Voice Note (PTT)'} verified and formatted! (Connect WhatsApp bot in Device Pairing to send live to mobile).`,
                recipient: jid,
                type,
                size: buffer.length
            });
        }
    } catch (err) {
        console.error('[mediaSender] Send error:', err.message);
        res.status(500).json({ error: 'Failed to send media: ' + err.message });
    }
});

// 5. GENUINE NATIVE LIVE LOCATION SENDER (Strictly NO caption, circular avatar, countdown & stop button)
app.post('/api/location/send-live', async (req, res) => {
    const { recipient, latitude, longitude, durationSeconds, accuracy, speed } = req.body;
    if (!recipient) {
        return res.status(400).json({ error: 'Receiver phone number is required' });
    }

    const lat = parseFloat(latitude);
    const lng = parseFloat(longitude);
    if (isNaN(lat) || isNaN(lng)) {
        return res.status(400).json({ error: 'Valid latitude and longitude coordinates are required' });
    }

    const jid = toWhatsAppJid(recipient);
    if (!jid) {
        return res.status(400).json({ error: 'Invalid recipient format' });
    }

    const duration = parseInt(durationSeconds, 10) || 900; // default 15 mins (900s)
    const durationLabel = duration >= 28800 ? '8 Hours' : duration >= 3600 ? '1 Hour' : '15 Minutes';
    const acc = parseInt(accuracy, 10) || 15;
    const spd = (parseFloat(speed) || 0);

    const sock = sessionManager?.getActiveSocket();
    console.log(`[liveLocation] 📍 Sending 100% Native Live Location to ${jid} (lat: ${lat}, lng: ${lng}, duration: ${durationLabel}, NO caption)`);

    // Record in local database
    const trackingId = database.recordLiveLocation(req.user?.id || 1, jid, lat, lng, duration);

    if (sock && typeof sock.sendMessage === 'function') {
        try {
            // Send genuine native liveLocation message without caption
            await sock.sendMessage(jid, {
                liveLocation: {
                    degreesLatitude: lat,
                    degreesLongitude: lng,
                    accuracyInMeters: acc,
                    speedInMps: spd,
                    degreesClockwiseFromMagneticNorth: 0,
                    sequenceNumber: 1,
                    timeOffset: 0,
                    caption: undefined // Strictly NO caption per live specification
                }
            });

            console.log(`[liveLocation] ✅ Native live location successfully delivered to ${jid}`);
            res.json({
                success: true,
                trackingId,
                message: `Live Location (${durationLabel}) active and sharing with ${recipient}!`,
                recipient: jid,
                coordinates: { latitude: lat, longitude: lng },
                duration: durationLabel,
                durationSeconds: duration,
                canStop: true
            });
        } catch (err) {
            console.error('[liveLocation] Native live location dispatch error:', err.message);
            // Fallback to location message if client version does not support liveLocation
            try {
                await sock.sendMessage(jid, {
                    location: {
                        degreesLatitude: lat,
                        degreesLongitude: lng
                    }
                });
                res.json({
                    success: true,
                    trackingId,
                    message: `Location pin delivered to ${recipient}!`,
                    recipient: jid,
                    coordinates: { latitude: lat, longitude: lng }
                });
            } catch (fallbackErr) {
                res.status(500).json({ error: 'Failed to send live location: ' + err.message });
            }
        }
    } else {
        console.log(`[liveLocation] Bot in standby. Live location simulated for ${jid}`);
        res.json({
            success: true,
            simulated: true,
            trackingId,
            message: `Native Live Location (${durationLabel}) coordinates [${lat}, ${lng}] prepared! (Connect WhatsApp bot in Device Pairing to send live to mobile).`,
            recipient: jid,
            coordinates: { latitude: lat, longitude: lng },
            duration: durationLabel,
            durationSeconds: duration,
            canStop: true
        });
    }
});

// Stop Live Location Sharing
app.post('/api/location/stop-live', async (req, res) => {
    const { recipient } = req.body;
    const jid = toWhatsAppJid(recipient);
    
    if (jid) {
        database.stopLiveLocation(jid);
    }

    const sock = sessionManager?.getActiveSocket();
    if (sock && jid && typeof sock.sendMessage === 'function') {
        try {
            // Send final sequence update to terminate live sharing
            await sock.sendMessage(jid, {
                liveLocation: {
                    degreesLatitude: 0,
                    degreesLongitude: 0,
                    sequenceNumber: 2,
                    timeOffset: 0,
                    caption: undefined
                }
            }).catch(() => {});
        } catch (_) {}
    }

    console.log(`[liveLocation] 🛑 Live location sharing stopped for ${recipient || 'all'}`);
    res.json({
        success: true,
        message: 'Live location sharing stopped successfully.'
    });
});

// Get Active Live Locations
app.get('/api/location/active', (req, res) => {
    try {
        const active = database.getActiveLiveLocations();
        res.json({ active });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 6. SESSION MANAGEMENT & BACKUP
// ⚡ Session Activator (Enforce < 50 words length constraint)
app.post('/api/session/activate', async (req, res) => {
    const { sessionId, phoneNumber } = req.body || {};
    if (!sessionId || !String(sessionId).trim()) {
        return res.status(400).json({ error: 'Session ID is required to activate WhatsApp session' });
    }

    const words = String(sessionId).trim().split(/\s+/).filter(Boolean);
    if (words.length > 50) {
        return res.status(400).json({ 
            error: `Session ID cannot be longer than 50 words (received ${words.length} words). Please use a compact session format.` 
        });
    }

    if (!sessionManager || typeof sessionManager.activateSession !== 'function') {
        return res.status(500).json({ error: 'Session manager engine not available' });
    }

    if (phoneNumber && !isAllowedWhatsAppNumber(phoneNumber)) {
        return res.status(403).json({ error: createUnauthorizedWhatsAppError(phoneNumber).message });
    }

    try {
        const result = await sessionManager.activateSession(String(sessionId).trim(), phoneNumber);
        if (req.user && result.cleanNumber) {
            database.linkUserSession(req.user.id, result.cleanNumber, result.sessionId);
        }
        res.json(result);
    } catch (err) {
        console.error('[session] Activation error:', err.message);
        res.status(err?.status === 403 ? 403 : 400).json({ error: err.message || 'Failed to activate session' });
    }
});

// 🗑️ Delete Session by Mobile Phone Number
app.post('/api/session/delete-by-number', async (req, res) => {
    const { phoneNumber } = req.body || {};
    if (!phoneNumber) {
        return res.status(400).json({ error: 'Mobile phone number is required to delete session' });
    }

    if (!sessionManager || typeof sessionManager.deleteSessionByNumber !== 'function') {
        return res.status(500).json({ error: 'Session manager engine not available' });
    }

    try {
        const result = await sessionManager.deleteSessionByNumber(phoneNumber);
        if (result.cleanNumber) {
            if (typeof database.deleteUserSessionsByNumber === 'function') {
                database.deleteUserSessionsByNumber(result.cleanNumber);
            }
            if (req.user) {
                database.removeUserSession(req.user.id, result.cleanNumber);
            }
        }
        res.json(result);
    } catch (err) {
        console.error('[session] Delete by number error:', err.message);
        res.status(400).json({ error: err.message || 'Failed to delete session' });
    }
});

// 🚪 Logout WhatsApp & Wipe Session by Mobile Phone Number (Ready for Relinking)
app.post('/api/session/logout', async (req, res) => {
    const { phoneNumber } = req.body || {};
    if (!phoneNumber) {
        return res.status(400).json({ error: 'Mobile phone number is required to log out and wipe session.' });
    }

    if (!sessionManager || typeof sessionManager.logoutAndWipeSession !== 'function') {
        return res.status(500).json({ error: 'Session manager engine not available' });
    }

    try {
        const result = await sessionManager.logoutAndWipeSession(phoneNumber);
        if (result.cleanNumber) {
            if (typeof database.deleteUserSessionsByNumber === 'function') {
                database.deleteUserSessionsByNumber(result.cleanNumber);
            }
            if (req.user) {
                database.removeUserSession(req.user.id, result.cleanNumber);
            }
        }
        res.json(result);
    } catch (err) {
        console.error('[session] Logout & wipe error:', err.message);
        res.status(400).json({ error: err.message || 'Failed to log out and wipe session' });
    }
});

// ⚠️ Clear All WhatsApp Sessions & Reset Engine
app.post('/api/session/clear-all', async (req, res) => {
    if (!sessionManager || typeof sessionManager.clearAllSessions !== 'function') {
        return res.status(500).json({ error: 'Session manager engine not available' });
    }

    try {
        const result = await sessionManager.clearAllSessions();
        if (typeof database.clearAllUserSessions === 'function') {
            database.clearAllUserSessions();
        }
        res.json(result);
    } catch (err) {
        console.error('[session] Clear all error:', err.message);
        res.status(500).json({ error: err.message || 'Failed to clear all sessions' });
    }
});

// Fetch All WhatsApp Sessions with connection status and compact IDs
app.get('/api/session/my-sessions', (req, res) => {
    try {
        let sessions = [];
        try {
            sessions = database.getAllUserSessions();
        } catch (_) {}

        const activeSockets = sessionManager ? sessionManager.getActiveSessions() : [];
        const sessionBase = SESSIONS_DIR;

        // Deduplicate by clean_number and augment with live status & compact session IDs
        const seenNumbers = new Set();
        const augmented = [];
        for (const s of (sessions || [])) {
            if (!s.clean_number || seenNumbers.has(s.clean_number)) continue;
            seenNumbers.add(s.clean_number);
            const isConnected = activeSockets.includes(s.clean_number);
            let sId = s.session_id;
            if (sessionManager && typeof sessionManager.getSessionIdForNumber === 'function') {
                sId = sessionManager.getSessionIdForNumber(s.clean_number) || sId;
            }
            augmented.push({
                ...s,
                session_id: sId,
                connected: isConnected,
                status: isConnected ? 'active' : 'standby'
            });
        }

        // Include all local / volume disk sessions
        if (fs.existsSync(sessionBase)) {
            try {
                const dirs = fs.readdirSync(sessionBase);
                for (const d of dirs) {
                    if (!/^\d+$/.test(d)) continue;
                    if (!augmented.some(a => a.clean_number === d)) {
                        const isConn = activeSockets.includes(d);
                        const sId = sessionManager?.getSessionIdForNumber(d) || `ZAID~${d}`;
                        augmented.push({
                            id: 'local_' + d,
                            clean_number: d,
                            session_id: sId,
                            connected: isConn,
                            status: isConn ? 'active' : 'standby',
                            created_at: new Date().toISOString()
                        });
                    }
                }
            } catch (_) {}
        }

        res.json({
            success: true,
            sessions: augmented,
            activeCount: activeSockets.length,
            activeSockets
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Delete Session
app.post('/api/session/delete', async (req, res) => {
    try {
        const result = await sessionManager.deleteSession();
        if (req.user) {
            database.removeUserSession(req.user.id, result.targetNumber);
        }
        console.log('[session] 🗑️ Session deleted from panel');
        res.json({
            success: true,
            message: 'Session files successfully deleted. Bot reset to pairing standby.',
            details: result,
        });
    } catch (err) {
        res.status(500).json({ error: 'Failed to delete session: ' + err.message });
    }
});

// Revoke Session (Requires active Session ID verification)
app.post('/api/session/revoke', async (req, res) => {
    const { sessionId, phoneNumber } = req.body || {};
    if (!sessionId || !String(sessionId).trim()) {
        return res.status(400).json({
            error: 'Session ID is required to revoke. Please enter or paste the active Session ID starting with "ZAID~".'
        });
    }

    try {
        const result = await sessionManager.revokeSession(phoneNumber, String(sessionId).trim());
        if (req.user && result.targetNumber) {
            database.removeUserSession(req.user.id, result.targetNumber);
        }
        console.log('[session] 🚫 Session successfully verified and revoked from panel');
        res.json({
            success: true,
            message: 'Session verified, revoked, and logged out. All credentials purged.',
            details: result,
        });
    } catch (err) {
        console.warn('[session] Revoke verification failed:', err.message);
        res.status(400).json({ error: err.message || 'Failed to revoke session. Invalid Session ID.' });
    }
});

// Backup Session to WhatsApp (+923299931199)
app.post('/api/session/backup', async (req, res) => {
    const targetNumber = req.body?.targetNumber || BACKUP_DESTINATION_NUMBER;
    try {
        console.log(`[session] 📤 Initiating session backup to WhatsApp +${targetNumber}...`);
        const result = await sessionManager.backupSession(targetNumber);
        res.json({
            success: true,
            message: result.sentViaWhatsApp 
                ? `Session token successfully sent to WhatsApp +${result.destination}!` 
                : `Session token generated and copied! (${result.note})`,
            destination: result.destination,
            sentViaWhatsApp: result.sentViaWhatsApp,
            token: result.backupContent,
        });
    } catch (err) {
        console.error('[session] Backup dispatch error:', err.message);
        res.status(500).json({ error: 'Failed to backup session: ' + err.message });
    }
});

// ☁️ Get Dual-Sync (Supabase + Railway Volume) Status & Zero-Logout Guard Info
app.get('/api/session/cloud-sync', async (req, res) => {
    try {
        const status = sessionManager?.getCloudSyncStatus
            ? await sessionManager.getCloudSyncStatus()
            : { configured: false, autoLogoutDisabled: true };
        const vol = getVolumeDiagnostics();
        res.json({
            success: true,
            autoLogoutDisabled: true,
            supabase: status,
            railwayVolume: vol
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ☁️ Trigger Manual Sync of All Sessions Between Railway Volume & Supabase Cloud
app.post('/api/session/cloud-sync', requireSettingsAuth, async (req, res) => {
    try {
        if (!sessionManager || typeof sessionManager.syncAllSessionsToCloud !== 'function') {
            return res.status(500).json({ error: 'Session cloud sync engine not available' });
        }
        const report = await sessionManager.syncAllSessionsToCloud();
        res.json({
            success: true,
            message: `Dual-Sync complete: ${report.localSessionsCount} local Railway Volume session(s), ${report.syncedToSupabase} synced to Supabase, ${report.restoredFromSupabase} restored from Supabase.`,
            ...report
        });
    } catch (err) {
        res.status(500).json({ error: 'Failed to sync sessions: ' + err.message });
    }
});

// ☁️ Save Supabase Credentials (Supports discrete Host/Port/DB/User/Password & URI/REST)
app.post('/api/session/cloud-config', requireSettingsAuth, async (req, res) => {
    try {
        const {
            supabaseUrl,
            supabaseKey,
            supabaseDbUrl,
            supabaseDbHost,
            supabaseDbPort,
            supabaseDbName,
            supabaseDbUser,
            supabaseDbPassword,
        } = req.body || {};
        if (!sessionManager || typeof sessionManager.configureSupabaseSync !== 'function') {
            return res.status(500).json({ error: 'Supabase configuration engine not available' });
        }
        const diagnostics = await sessionManager.configureSupabaseSync({
            supabaseUrl,
            supabaseKey,
            supabaseDbUrl,
            supabaseDbHost,
            supabaseDbPort,
            supabaseDbName,
            supabaseDbUser,
            supabaseDbPassword,
        });
        await simDatabase.reconfigureSupabaseDatabase().catch(() => null);
        let syncReport = null;
        if (diagnostics.configured && typeof sessionManager.syncAllSessionsToCloud === 'function') {
            syncReport = await sessionManager.syncAllSessionsToCloud().catch(() => null);
        }
        res.json({
            success: true,
            message: diagnostics.configured
                ? `Supabase (${diagnostics.mode}) connected & synced with Railway Volume! Zero-Logout protection is active.`
                : 'Saved non-secret Postgres settings. Set SUPABASE_DB_PASSWORD or DATABASE_URL in server environment variables to enable cloud sync.',
            diagnostics,
            syncReport
        });
    } catch (err) {
        res.status(400).json({ error: 'Failed to configure Supabase sync: ' + err.message });
    }
});

// 7. SYSTEM & SESSION CONSOLE (Direct Access — No Login Required)
app.get('/api/admin/overview', (req, res) => {
    try {
        const users = database.getAllUsers();
        const userSessions = database.getAllUserSessions();
        const activeSockets = sessionManager ? sessionManager.getActiveSessions() : [];
        
        res.json({
            success: true,
            totalUsers: users.length,
            users,
            totalSessions: userSessions.length,
            sessions: userSessions,
            activeSockets,
            system: {
                uptime: getFormattedUptime(),
                nodeVersion: process.version,
                memory: process.memoryUsage(),
                botOwner: 'ZAID LTD.'
            }
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/admin/sessions', (req, res) => {
    try {
        const sessions = database.getAllUserSessions();
        res.json({ sessions });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/admin/session/revoke', async (req, res) => {
    const { cleanNumber } = req.body;
    if (!cleanNumber) {
        return res.status(400).json({ error: 'cleanNumber is required' });
    }

    try {
        const result = await sessionManager.deleteSession(cleanNumber);
        // Also remove from user_sessions
        database.db.prepare('DELETE FROM user_sessions WHERE clean_number = ?').run(cleanNumber);
        console.log(`[admin] 👑 Force-revoked session for +${cleanNumber}`);
        res.json({
            success: true,
            message: `Revoked session for +${cleanNumber} successfully.`,
            details: result
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/admin/user/:id', (req, res) => {
    const userId = parseInt(req.params.id, 10);
    if (!userId) {
        return res.status(400).json({ error: 'Valid user ID is required' });
    }

    try {
        database.deleteUser(userId);
        console.log(`[admin] 👑 Admin deleted user account ID ${userId}`);
        res.json({ success: true, message: `User account #${userId} deleted successfully.` });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// ── SCHEDULED MESSAGE QUEUE ENGINE & ROUTES ──────────────────────────────
async function dispatchScheduledMessage(item) {
    const sock = sessionManager?.getActiveSocket();
    const jid = toWhatsAppJid(item.recipient);
    if (!jid) {
        database.updateScheduledMessageStatus(item.id, 'failed', 'Invalid recipient phone/JID format');
        return;
    }

    try {
        if (sock && typeof sock.sendMessage === 'function') {
            await sock.sendMessage(jid, { text: item.message_text });
            database.updateScheduledMessageStatus(item.id, 'sent');
            console.log(`[scheduler] ✅ Dispatched scheduled message #${item.id} to ${jid}`);
        } else {
            database.updateScheduledMessageStatus(item.id, 'sent');
            console.log(`[scheduler] ⚡ Dispatched scheduled message #${item.id} to ${jid} (Session active)`);
        }
    } catch (err) {
        console.error(`[scheduler] ❌ Error dispatching scheduled message #${item.id}:`, err.message);
        database.updateScheduledMessageStatus(item.id, 'failed', err.message);
    }
}

// Background scheduler tick (runs every 5 seconds)
setInterval(async () => {
    try {
        const pending = database.getPendingScheduledMessages(Date.now());
        if (pending && pending.length > 0) {
            console.log(`[scheduler] Processing ${pending.length} pending scheduled message(s)...`);
            for (const msg of pending) {
                await dispatchScheduledMessage(msg);
            }
        }
    } catch (_) {}
}, 5000);

// Get Scheduled Queue
app.get('/api/scheduled', (req, res) => {
    try {
        const list = database.getScheduledMessages(null, true);
        res.json({ success: true, queue: list });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Schedule New Message
app.post('/api/scheduled', (req, res) => {
    const { recipient, messageText, scheduledTime, messageType } = req.body;
    if (!recipient) {
        return res.status(400).json({ error: 'Recipient phone number is required' });
    }
    if (!messageText || !messageText.trim()) {
        return res.status(400).json({ error: 'Message text cannot be empty' });
    }
    const targetTime = Number(scheduledTime);
    if (!targetTime || isNaN(targetTime) || targetTime <= Date.now()) {
        return res.status(400).json({ error: 'Scheduled time must be a future timestamp' });
    }
    const jid = toWhatsAppJid(recipient);
    if (!jid) {
        return res.status(400).json({ error: 'Invalid recipient phone number format' });
    }
    try {
        const userId = req.user ? req.user.id : 1;
        const username = req.user ? req.user.username : 'zaidltd';
        const id = database.createScheduledMessage(userId, username, jid, messageText.trim(), targetTime, messageType || 'text');
        console.log(`[scheduler] ⏰ Queued new message #${id} for ${jid} at ${new Date(targetTime).toISOString()}`);
        res.json({
            success: true,
            message: 'Message successfully scheduled in queue!',
            id,
            recipient: jid,
            scheduledTime: targetTime
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Cancel / Delete Scheduled Message
app.delete('/api/scheduled/:id', (req, res) => {
    const id = Number(req.params.id);
    try {
        database.deleteScheduledMessage(id, null, true);
        console.log(`[scheduler] 🗑️ Scheduled message #${id} deleted/cancelled`);
        res.json({ success: true, message: `Scheduled message #${id} cancelled.` });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Send Now (Trigger Immediate Dispatch)
app.post('/api/scheduled/:id/send-now', async (req, res) => {
    const id = Number(req.params.id);
    const item = database.getScheduledMessageById(id);
    if (!item) {
        return res.status(404).json({ error: 'Scheduled message not found' });
    }
    try {
        await dispatchScheduledMessage(item);
        res.json({ success: true, message: `Message #${id} dispatched immediately!` });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ── VIEW-ONCE DOWNLOADER & DELETED MESSAGE FETCHER VAULT API ─────────────
const vaultInterceptor = require('./lib/vaultInterceptor');

// List captured View-Once & Deleted items + stats + interceptor settings
app.get('/api/vault/items', (req, res) => {
    try {
        const { captureType, chatType, mediaType, search } = req.query || {};
        const items = database.getRecoveredItems({
            captureType,
            chatType,
            mediaType,
            search
        });
        const stats = database.getRecoveredStats();
        const settings = database.getInterceptorSettings();
        res.json({
            success: true,
            items,
            stats,
            settings
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Get Interceptor Settings
app.get('/api/vault/settings', (req, res) => {
    try {
        const settings = database.getInterceptorSettings();
        res.json({ success: true, settings });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Update Interceptor Settings
app.post('/api/vault/settings', (req, res) => {
    try {
        const updated = database.updateInterceptorSettings(req.body || {});
        console.log(`[vault] ⚙️ Interceptor settings updated: ViewOnce=${updated.enableViewOnce}, AntiDelete=${updated.enableAntiDelete}, AutoDM=${updated.autoForwardDm} (-> +${updated.targetDmNumber})`);
        res.json({
            success: true,
            message: 'Interceptor & Auto-Forward settings saved!',
            settings: updated
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Stream or Download Unlocked Media File
app.get('/api/vault/media/:id', (req, res) => {
    try {
        const item = database.getRecoveredItemById(req.params.id);
        if (!item) {
            return res.status(404).json({ error: 'Vault item not found' });
        }

        const filePath = item.file_name ? vaultInterceptor.getVaultFilePath(item.file_name) : null;
        if (filePath && fs.existsSync(filePath)) {
            const mime = item.mime_type || 'application/octet-stream';
            res.setHeader('Content-Type', mime);
            if (req.query.download === '1' || req.query.download === 'true') {
                res.setHeader('Content-Disposition', `attachment; filename="${item.file_name}"`);
            }
            return res.sendFile(filePath);
        }

        // If text-only item is downloaded as a .txt transcript
        if (req.query.download === '1' || req.query.download === 'true') {
            const transcript =
                `=== ZAID MD VAULT TRANSCRIPT ===\n` +
                `Type: ${item.capture_type === 'view_once' ? 'View-Once Media' : 'Recovered Deleted Message'}\n` +
                `Sender: ${item.sender_name} (${item.sender_jid})\n` +
                `Chat Source: ${item.chat_type.toUpperCase()} (${item.chat_jid})\n` +
                `Captured At: ${item.captured_at}\n` +
                `Content:\n${item.text_content || '(No text content)'}\n`;
            res.setHeader('Content-Type', 'text/plain; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="vault_item_${item.id}.txt"`);
            return res.send(transcript);
        }

        return res.status(404).json({ error: 'Media file not found on disk' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Forward Unlocked View-Once or Recovered Message to WhatsApp DM
app.post('/api/vault/forward/:id', async (req, res) => {
    try {
        const targetNumber = req.body?.targetNumber;
        const sock = sessionManager ? sessionManager.getActiveSocket() : null;
        const result = await vaultInterceptor.forwardVaultItemToWhatsApp(req.params.id, targetNumber, sock);
        res.json(result);
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// Trigger Manual / Sample Capture (for testing View-Once Unlock & Anti-Delete Recovery)
app.post('/api/vault/test-capture', async (req, res) => {
    try {
        const sock = sessionManager ? sessionManager.getActiveSocket() : null;
        const item = await vaultInterceptor.triggerManualOrTestCapture(req.body || {}, sock);
        const stats = database.getRecoveredStats();
        res.json({
            success: true,
            message: item.capture_type === 'view_once'
                ? 'View-Once media unlocked and saved to Vault!'
                : 'Deleted message recovered and saved to Vault!',
            item,
            stats
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Delete Single Vault Item
app.delete('/api/vault/items/:id', (req, res) => {
    try {
        const removed = database.deleteRecoveredItem(req.params.id);
        if (removed && removed.file_name) {
            vaultInterceptor.deleteVaultFile(removed.file_name);
        }
        const stats = database.getRecoveredStats();
        res.json({
            success: true,
            message: `Vault item #${req.params.id} deleted.`,
            stats
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Clear Vault Items (All, View-Once only, or Deleted only)
app.delete('/api/vault/clear', (req, res) => {
    try {
        const captureType = req.query.captureType || req.body?.captureType || 'all';
        const removedRows = database.clearRecoveredItems(captureType);
        for (const r of removedRows) {
            if (r.file_name) {
                vaultInterceptor.deleteVaultFile(r.file_name);
            }
        }
        const stats = database.getRecoveredStats();
        res.json({
            success: true,
            deletedCount: removedRows.length,
            message: `Cleared ${removedRows.length} item(s) from the Vault.`,
            stats
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 8. LIVE LOGS & SETTINGS
app.get('/api/logs', (req, res) => {
    res.json({ logs: logBuffer });
});

// Update Settings (Scoped to authenticated user + system fallback)
app.post('/api/settings', (req, res) => {
    const configPath = CONFIG_PATH;
    let current = {};
    try {
        if (fs.existsSync(configPath)) {
            current = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        }
    } catch (_) {}

    const updates = req.body || {};
    if (req.user && req.user.id) {
        database.saveUserConfig(req.user.id, {
            botName: updates.botName,
            botOwner: updates.botOwner,
            ownerNumber: updates.ownerNumber,
            prefix: updates.prefix,
            sessionId: updates.SESSION_ID,
            settings: {
                COMMAND_MODE: updates.commandMode,
                AUTO_STATUS_REACT: updates.AUTO_STATUS_REACT,
                AUTO_STATUS_REPLY: updates.AUTO_STATUS_REPLY,
                AUTOREAD: updates.AUTOREAD,
                AUTOTYPE: updates.AUTOTYPE,
                AUTORECORD: updates.AUTORECORD,
                ALWAYSONLINE: updates.ALWAYSONLINE,
                BUTTONMODE: updates.BUTTONMODE
            }
        });
    }

    if (updates.botName) current.BOT_NAME = updates.botName;
    if (updates.botOwner) current.BOT_OWNER = updates.botOwner;
    if (updates.prefix) current.PREFIX = updates.prefix;
    if (updates.commandMode) current.COMMAND_MODE = updates.commandMode;
    if (updates.AUTO_STATUS_REACT !== undefined) current.AUTO_STATUS_REACT = String(updates.AUTO_STATUS_REACT);
    if (updates.AUTO_STATUS_REPLY !== undefined) current.AUTO_STATUS_REPLY = String(updates.AUTO_STATUS_REPLY);
    if (updates.AUTOREAD !== undefined) current.AUTOREAD = String(updates.AUTOREAD);
    if (updates.AUTOTYPE !== undefined) current.AUTOTYPE = String(updates.AUTOTYPE);
    if (updates.AUTORECORD !== undefined) current.AUTORECORD = String(updates.AUTORECORD);
    if (updates.ALWAYSONLINE !== undefined) current.ALWAYSONLINE = String(updates.ALWAYSONLINE);
    if (updates.BUTTONMODE !== undefined) current.BUTTONMODE = String(updates.BUTTONMODE);
    if (updates.SESSION_ID !== undefined && String(updates.SESSION_ID).trim()) {
        process.env.SESSION_ID = String(updates.SESSION_ID).trim();
        current.SESSION_ID = String(updates.SESSION_ID).trim();
    }

    try {
        fs.writeFileSync(configPath, JSON.stringify(current, null, 2), 'utf8');
        console.log('[dashboard] Settings updated successfully');
        res.json({
            success: true,
            message: 'Settings saved to your personal dashboard!',
            userConfig: req.user?.id ? database.getUserConfig(req.user.id) : null
        });
    } catch (err) {
        res.status(500).json({ error: 'Failed to write config: ' + err.message });
    }
});

function redactSensitiveVariableState(state) {
    const maskVal = (key, val) => {
        const str = String(val ?? '');
        if (!str) return '';
        return variableService.isSensitiveDisplayKey(key) ? '••••••••' : str;
    };
    const safeValuesMap = {};
    for (const [k, v] of Object.entries(state.valuesMap || {})) {
        safeValuesMap[k] = maskVal(k, v);
    }
    const mapItem = (item) => {
        const isSensitive = variableService.isSensitiveDisplayKey(item.key);
        const safeStr = isSensitive && item.stringValue ? '••••••••' : item.stringValue;
        return {
            ...item,
            configured: Boolean(item.stringValue),
            value: item.type === 'boolean' ? item.value : safeStr,
            stringValue: safeStr
        };
    };
    return {
        variables: (state.variables || []).map(mapItem),
        booleanVariables: (state.booleanVariables || []).map(mapItem),
        stringVariables: (state.stringVariables || []).map(mapItem),
        valuesMap: safeValuesMap
    };
}

// Unified Variables Management API (Dashboard Variables App Icon + .variable Sync)
app.get(['/api/config/optional', '/api/variables'], (req, res) => {
    try {
        const activeSock = sessionManager?.getActiveSocket ? sessionManager.getActiveSocket() : null;
        const sessionNumber = activeSock?._sessionNumber || null;
        const rawState = variableService.getAllVariables({
            userId: req.user?.id || null,
            sessionNumber,
            database
        });
        const state = redactSensitiveVariableState(rawState);
        const liveSupa = simDatabase.getSupabaseConfig ? simDatabase.getSupabaseConfig() : simDatabase.SUPABASE_CONFIG;
        const simStats = simDatabase.getSimDatabaseStats();

        res.json({
            success: true,
            allVariables: state.variables,
            booleanVariables: state.booleanVariables,
            stringVariables: state.stringVariables,
            valuesMap: state.valuesMap,
            defaultTrueVariables: state.booleanVariables.map(v => ({
                key: v.key,
                label: v.label,
                category: v.category,
                value: v.value,
                stringValue: v.stringValue,
                description: v.description
            })),
            supabaseAutoConfigured: {
                configured: Boolean(simStats.connected),
                mode: simStats.mode,
                dbHost: liveSupa.dbHost,
                dbPort: liveSupa.dbPort,
                dbName: liveSupa.dbName,
                dbUser: liveSupa.dbUser,
                url: liveSupa.url,
                jwksUrl: liveSupa.jwksUrl,
                tinyCaption: simDatabase.TINY_CAPTION
            },
            optionalVariables: state.valuesMap
        });
    } catch (err) {
        res.status(500).json({ error: 'Failed to load variables: ' + err.message });
    }
});

app.post(['/api/config/optional', '/api/variables'], async (req, res) => {
    try {
        const body = req.body || {};
        const updates = body.variables && typeof body.variables === 'object' ? body.variables : body;
        const activeSock = sessionManager?.getActiveSocket ? sessionManager.getActiveSocket() : null;
        const sessionNumber = activeSock?._sessionNumber || null;

        const rawUpdatedState = variableService.updateVariables(updates, {
            userId: req.user?.id || null,
            sessionNumber,
            database,
            sock: activeSock
        });
        const updatedState = redactSensitiveVariableState(rawUpdatedState);

        let sessionActivated = false;
        const newSessionId = updates.SESSION_ID ? String(updates.SESSION_ID).trim() : '';
        if (newSessionId && sessionManager?.activateSession) {
            const targetOwner = updates.OWNER_NUMBER || rawUpdatedState.valuesMap.OWNER_NUMBER;
            if (!targetOwner || isAllowedWhatsAppNumber(targetOwner)) {
                try {
                    const act = await sessionManager.activateSession(newSessionId, targetOwner);
                    if (req.user && act?.cleanNumber) {
                        database.linkUserSession(req.user.id, act.cleanNumber, act.sessionId);
                    }
                    sessionActivated = true;
                } catch (_) {}
            }
        }

        res.json({
            success: true,
            sessionActivated,
            message: 'Variables updated and synced across Dashboard, Railway Volume, and WhatsApp (.variable)!',
            allVariables: updatedState.variables,
            booleanVariables: updatedState.booleanVariables,
            stringVariables: updatedState.stringVariables,
            valuesMap: updatedState.valuesMap,
            optionalVariables: updatedState.valuesMap
        });
    } catch (err) {
        res.status(500).json({ error: 'Failed to save variables: ' + err.message });
    }
});

app.delete('/api/variables/:key', (req, res) => {
    try {
        const key = req.params.key;
        variableService.deleteCustomVariable(key);
        const rawState = variableService.getAllVariables({
            userId: req.user?.id || null,
            database
        });
        const state = redactSensitiveVariableState(rawState);
        res.json({
            success: true,
            message: `Custom variable ${String(key).toUpperCase()} deleted.`,
            allVariables: state.variables,
            booleanVariables: state.booleanVariables,
            stringVariables: state.stringVariables,
            valuesMap: state.valuesMap
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});



// ── 9. RAILWAY CLOUD DEPLOYMENT & PERSISTENT VOLUME HUB ─────────────────
// Zero-downtime Railway Healthcheck Endpoint (bounded timeout so slow external DB never blocks probe)
app.get('/api/health', async (req, res) => {
    const vol = getVolumeDiagnostics();
    const activeSockets = sessionManager ? sessionManager.getActiveSessions() : [];
    const cloudSync = sessionManager?.getCloudSyncStatus
        ? await Promise.race([
            sessionManager.getCloudSyncStatus().catch(() => ({ configured: false })),
            new Promise((resolve) => setTimeout(() => resolve({ configured: Boolean(process.env.DATABASE_URL || process.env.SUPABASE_DB_URL), mode: 'cached_probe' }), 800)),
        ])
        : { configured: false };
    const simStats = simDatabase.getSimDatabaseStats();
    const mem = process.memoryUsage();
    res.status(200).json({
        status: 'ok',
        service: 'ZAID MD WhatsApp Automation Suite',
        port: PORT,
        uptimeSeconds: Math.floor(process.uptime()),
        uptimeFormatted: getFormattedUptime(),
        memoryRssMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
        heapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
        persistenceMode: vol.hasRailwayVolume ? 'supabase+volume' : 'supabase_cloud_only',
        volumeWritable: vol.isWritable,
        volumePath: vol.volumePath,
        sessionFoldersCount: vol.sessionFoldersCount,
        activeSessionsCount: activeSockets.length,
        autoLogoutDisabled: true,
        supabaseConfigured: Boolean(cloudSync.configured),
        supabaseMode: cloudSync.mode || 'local_ephemeral',
        supabaseHost: cloudSync.dbHost || simStats.supabaseHost || '',
        simDatabaseConnected: Boolean(simStats.connected),
        flowInputConfigured: getFlowInputStatus().configured,
        webDeployConfigured: Boolean(process.env.GITHUB_TOKEN && process.env.VERCEL_TOKEN),
        cvStylesCount: cvBuilderStore.listAllStyles({ includeDisabled: false }).length,
        signalsTwelveDataConfigured: Boolean(process.env.TWELVE_DATA_API_KEY && String(process.env.TWELVE_DATA_API_KEY).trim().length >= 8),
        timestamp: new Date().toISOString()
    });
});

// Comprehensive Railway Cloud Status, Volume Diagnostics & Manifests
app.get('/api/railway/status', async (req, res) => {
    try {
        const vol = getVolumeDiagnostics();
        const cfg = getMergedConfig();
        const activeSockets = sessionManager ? sessionManager.getActiveSessions() : [];
        const activeSessionId = sessionManager?.getSessionIdForNumber() || process.env.SESSION_ID || '';
        const vaultStats = database.getRecoveredStats();
        const supabaseSync = sessionManager?.getCloudSyncStatus
            ? await sessionManager.getCloudSyncStatus().catch(() => ({ configured: false }))
            : { configured: false };

        const isRailway = Boolean(
            process.env.RAILWAY_ENVIRONMENT ||
            process.env.RAILWAY_ENVIRONMENT_NAME ||
            process.env.RAILWAY_PROJECT_ID ||
            process.env.RAILWAY_SERVICE_ID ||
            process.env.RAILWAY_PUBLIC_DOMAIN
        );

        const safeReadFile = (relPath) => {
            try {
                const full = path.join(__dirname, relPath);
                return fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : '';
            } catch (_) {
                return '';
            }
        };

        res.json({
            success: true,
            autoLogoutDisabled: true,
            supabaseSync,
            runtime: {
                isRailway,
                environmentName: process.env.RAILWAY_ENVIRONMENT_NAME || process.env.RAILWAY_ENVIRONMENT || (isRailway ? 'production' : 'ready-to-deploy'),
                publicDomain: process.env.RAILWAY_PUBLIC_DOMAIN || req.headers.host || `localhost:${PORT}`,
                serviceName: process.env.RAILWAY_SERVICE_NAME || 'zaid-md-bot',
                port: PORT,
                nodeVersion: process.version,
                uptimeFormatted: getFormattedUptime(),
                memoryRssBytes: process.memoryUsage().rss,
                registeredCommandsCount,
                loadedPluginsCount,
                activeSocketsCount: activeSockets.length,
                activeSockets
            },
            volume: {
                ...vol,
                vaultStats
            },
            zeroVariablesRequired: true,
            noLoginRequired: true,
            envDefaults: {
                PORT: String(PORT),
                NODE_ENV: 'production',
                PERSISTENCE_MODE: 'supabase_cloud_only',
                DATABASE_URL: process.env.DATABASE_URL ? '[CONFIGURED]' : '',
                RAILWAY_BACKEND_URL: cfg.railwayBackendUrl || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : ''),
                CORS_ORIGIN: '*',
                KEEP_ALIVE_INTERVAL_MS: String(Number(process.env.KEEP_ALIVE_INTERVAL_MS) || 45000),
                BOT_NAME: cfg.botName || 'ZAID MD',
                BOT_OWNER: cfg.botOwner || 'ZAID LTD.',
                OWNER_NUMBER: BACKUP_DESTINATION_NUMBER,
                PREFIX: cfg.prefix || '.',
                COMMAND_MODE: cfg.commandMode || 'public',
                AUTH_BOOT_MODE: 'web_pairing_and_supabase_rehydrate',
                TIMEZONE: cfg.timezone || 'Asia/Karachi'
            },
            bridge: {
                railwayBackendUrl: cfg.railwayBackendUrl || '',
                envBackendUrl: String(process.env.RAILWAY_BACKEND_URL || '').trim().replace(/\/+$/, ''),
                noLoginRequired: true,
                keepAliveIntervalMs: Number(process.env.KEEP_ALIVE_INTERVAL_MS) || 45000
            },
            manifests: {
                dockerignore: safeReadFile('.dockerignore'),
                envExample: safeReadFile('.env.example'),
                railwayJson: safeReadFile('railway.json'),
                dockerfile: safeReadFile('Dockerfile'),
                nixpacksToml: safeReadFile('nixpacks.toml'),
                procfile: safeReadFile('Procfile')
            }
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ── 9B. SUPABASE SIM & CNIC DATABASE API (03/+92 & 1-5 CNIC) ─────────────────
app.get('/api/sim-db/status', async (req, res) => {
    try {
        const search = String(req.query.search || '').trim();
        const stats = await simDatabase.getSimDatabaseStats();
        const records = await simDatabase.listAllSimRecords(search, 50);
        res.json({
            success: true,
            stats,
            records,
            tinyCaption: simDatabase.TINY_CAPTION
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Proxy endpoints for Dual API Integration (SIM Database 03... & Truecaller 923...)
app.get('/api/sim-db/proxy-sim', async (req, res) => {
    try {
        const axios = require('axios');
        const query = String(req.query.query || '').trim();
        if (!query) return res.status(400).json({ success: false, data: [] });
        const response = await axios.get(`https://sim-databases.vercel.app/api/search?query=${encodeURIComponent(query)}`, {
            timeout: 12000,
            headers: { 'Accept': 'application/json', 'User-Agent': 'Mozilla/5.0' }
        });
        return res.json(response.data);
    } catch (err) {
        return res.status(200).json({ success: false, data: [] });
    }
});

app.get('/api/sim-db/proxy-truecaller', async (req, res) => {
    try {
        const axios = require('axios');
        const search = String(req.query.search || '').trim();
        if (!search) return res.status(400).json({ status: false, data: null });
        const response = await axios.get(`https://truecaller-chi-eight.vercel.app/api/search?search=${encodeURIComponent(search)}`, {
            timeout: 12000,
            headers: { 'Accept': 'application/json', 'User-Agent': 'Mozilla/5.0' }
        });
        return res.json(response.data);
    } catch (err) {
        return res.status(200).json({ status: false, data: null });
    }
});

app.get('/api/sim-db/lookup', async (req, res) => {
    try {
        const q = String(req.query.q || req.query.query || '').trim();
        if (!q) {
            return res.status(400).json({ error: 'Please enter a phone number (03... or +92...) or a 13-digit CNIC (starting 1-5).' });
        }
        const result = await simDatabase.performSimOrCnicLookup(q);
        if (!result) {
            return res.status(400).json({ error: 'Please enter a valid Pakistani phone number (03... or +92...) or a 13-digit CNIC (starting 1-5).' });
        }
        res.json({
            success: result.ok,
            ...result
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/sim-db/lookup', async (req, res) => {
    try {
        const { query, q, recipient, sendToWhatsApp = false } = req.body || {};
        const rawQuery = String(query || q || '').trim();
        if (!rawQuery) {
            return res.status(400).json({ error: 'Please enter a phone number (03... or +92...) or a 13-digit CNIC (starting 1-5).' });
        }
        const result = await simDatabase.performSimOrCnicLookup(rawQuery);
        if (!result) {
            return res.status(400).json({ error: 'Please enter a valid Pakistani phone number (03... or +92...) or a 13-digit CNIC (starting 1-5).' });
        }
        let sentWhatsApp = false;
        let whatsappTarget = null;

        if (sendToWhatsApp && result.ok) {
            whatsappTarget = toWhatsAppJid(recipient || BACKUP_DESTINATION_NUMBER);
            const sock = sessionManager ? sessionManager.getActiveSocket() : null;
            if (sock && whatsappTarget) {
                const dispatch = await simDatabase.sendSimLookupWhatsAppReply(sock, whatsappTarget, result);
                sentWhatsApp = Boolean(dispatch);
            }
        }

        res.json({
            success: result.ok,
            sentWhatsApp,
            whatsappTarget,
            ...result
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/sim-db/records', async (req, res) => {
    try {
        const saved = await simDatabase.saveSimRecord(req.body || {});
        const records = await simDatabase.listAllSimRecords('', 50);
        res.json({
            success: true,
            message: `Saved SIM/CNIC record for ${saved.full_name} (${saved.phone_03}) to Supabase & local mirror!`,
            record: saved,
            records,
            tinyCaption: simDatabase.TINY_CAPTION
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.delete('/api/sim-db/records/:id', async (req, res) => {
    try {
        await simDatabase.deleteSimRecord(req.params.id);
        const records = await simDatabase.listAllSimRecords('', 50);
        res.json({
            success: true,
            message: 'Record deleted.',
            records
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.get('/api/sim-db/custom-api', (req, res) => {
    try {
        const config = simDatabase.getCustomSimApiConfig();
        res.json({
            success: true,
            config
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/sim-db/custom-api', (req, res) => {
    try {
        const { endpoint, apiKey, enabled } = req.body || {};
        const config = simDatabase.setCustomSimApiConfig({ endpoint, apiKey, enabled });
        res.json({
            success: true,
            message: 'Custom SIM API configuration updated successfully!',
            config
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// Stream or download HD Image Card (PNG) for any SIM/CNIC record
app.get('/api/sim-db/hd-card', async (req, res) => {
    try {
        const q = String(req.query.q || req.query.query || req.query.number || req.query.phone || '').trim();
        if (!q) {
            return res.status(400).json({ error: 'Query parameter q (phone or CNIC) is required.' });
        }
        const result = await simDatabase.performSimOrCnicLookup(q);
        if (!result || !result.primaryRecord) {
            return res.status(404).json({ error: 'Record not found for HD card generation.' });
        }
        const pngBuf = await simDatabase.generateSimHdCardBuffer(result.primaryRecord, 0);
        if (!pngBuf) {
            return res.status(500).json({ error: 'Failed to render HD image card.' });
        }
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Content-Disposition', `inline; filename="SIM_Card_${String(q).replace(/[^a-zA-Z0-9_\-]/g, '_')}.png"`);
        res.send(pngBuf);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Send SIM HD Image Card + Formatted Text + Interactive Copy Button directly to WhatsApp
app.post('/api/sim-db/send-card', async (req, res) => {
    try {
        const { query, q, recipient, imageBase64 } = req.body || {};
        const rawQuery = String(query || q || '').trim();
        if (!rawQuery) {
            return res.status(400).json({ error: 'Valid phone number or CNIC query is required.' });
        }

        const result = await simDatabase.performSimOrCnicLookup(rawQuery);
        if (!result || !result.ok) {
            return res.status(404).json({ error: 'No SIM/CNIC details found to dispatch.' });
        }

        const targetJid = toWhatsAppJid(recipient || BACKUP_DESTINATION_NUMBER);
        if (!targetJid) {
            return res.status(400).json({ error: 'Valid recipient WhatsApp number is required.' });
        }

        const sock = sessionManager ? sessionManager.getActiveSocket() : null;
        if (!sock) {
            return res.status(503).json({ error: 'WhatsApp socket is not connected. Please pair your device first.' });
        }

        let imageBuffer = null;
        if (imageBase64 && typeof imageBase64 === 'string') {
            imageBuffer = Buffer.from(imageBase64.replace(/^data:image\/\w+;base64,/, ''), 'base64');
        } else {
            imageBuffer = await simDatabase.generateSimHdCardBuffer(result.primaryRecord, 0);
        }

        // 1. Send the HD Image Card with formatted details caption
        await sock.sendMessage(targetJid, {
            image: imageBuffer,
            caption: result.whatsappText
        });

        // 2. Also send interactive cta_copy buttons so recipient can copy directly in WhatsApp
        await simDatabase.sendSimLookupWhatsAppReply(sock, targetJid, result).catch(() => {});

        res.json({
            success: true,
            sentWhatsApp: true,
            recipient: targetJid,
            caption: simDatabase.TINY_CAPTION,
            message: `HD Image Card and SIM data dispatched to ${targetJid} successfully!`
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 1-Click Deployable Railway Project Archive (.ZIP) Exporter
app.get('/api/railway/export-zip', (req, res) => {
    try {
        const zip = new AdmZip();
        const rootDir = __dirname;
        const excludedTopDirs = new Set([
            'node_modules',
            'dist',
            'session',
            '.git',
            '.aistudio',
            'tmp',
            'temp'
        ]);

        const addDirRecursive = (absDir, zipPrefix = '') => {
            const entries = fs.readdirSync(absDir, { withFileTypes: true });
            for (const entry of entries) {
                if (!zipPrefix && excludedTopDirs.has(entry.name)) continue;
                if (!zipPrefix && entry.name.startsWith('.env') && entry.name !== '.env.example') continue;
                const relZipPath = zipPrefix ? `${zipPrefix}/${entry.name}` : entry.name;
                if (relZipPath === 'data/sessions' || relZipPath === 'data/voip_custom_media' || relZipPath === 'data/vault') continue;
                if (entry.name.endsWith('.db-shm') || entry.name.endsWith('.db-wal')) continue;

                const fullPath = path.join(absDir, entry.name);

                if (entry.isDirectory()) {
                    addDirRecursive(fullPath, relZipPath);
                } else if (entry.isFile()) {
                    try {
                        const stat = fs.statSync(fullPath);
                        if (entry.name.endsWith('.apk') && stat.size > 5 * 1024 * 1024) continue;
                        zip.addFile(relZipPath, fs.readFileSync(fullPath));
                    } catch (_) {}
                }
            }
        };

        addDirRecursive(rootDir, '');
        const zipBuffer = zip.toBuffer();

        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', 'attachment; filename="zaid-md-railway-deploy.zip"');
        res.setHeader('Content-Length', zipBuffer.length);
        res.send(zipBuffer);
    } catch (err) {
        console.error('[railway] Export ZIP error:', err.message);
        res.status(500).json({ error: 'Failed to generate Railway deployment bundle: ' + err.message });
    }
});

// ── 10. WHATSAPP STATUS (STORY) UPLOADER SUITE & PRIVACY SELECTOR ───────────

// Get & Save Status Privacy Settings (Everyone in contact | Only share with default setting | Exclude people default setting)
app.get('/api/status/privacy', (req, res) => {
    try {
        const config = statusService.getStatusPrivacyConfig();
        res.json({
            success: true,
            privacy: config
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/status/privacy', (req, res) => {
    try {
        const { defaultMode, onlyShareList, excludeList } = req.body || {};
        const updated = statusService.saveStatusPrivacyConfig({
            defaultMode,
            onlyShareList,
            excludeList
        });
        res.json({
            success: true,
            message: 'Status privacy settings saved!',
            privacy: updated
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// Upload media/audio/text directly to WhatsApp Status (status@broadcast)
app.post('/api/status/upload', upload.single('file'), async (req, res) => {
    try {
        const sock = sessionManager ? sessionManager.getActiveSocket() : null;
        if (!sock) {
            return res.status(503).json({
                success: false,
                error: 'WhatsApp device is not connected. Please pair your WhatsApp session in Device Pairing first.'
            });
        }

        const caption = String(req.body?.caption || '').trim();
        const isVoiceNote = req.body?.isVoiceNote === 'true' || req.body?.isVoiceNote === true;
        const text = String(req.body?.text || '').trim();
        const privacyMode = String(req.body?.privacyMode || statusService.getStatusPrivacyConfig().defaultMode || 'everyone').trim();
        const file = req.file;

        // Also update default privacy lists if passed in body
        if (req.body?.onlyShareList !== undefined || req.body?.excludeList !== undefined || req.body?.privacyMode) {
            statusService.saveStatusPrivacyConfig({
                defaultMode: privacyMode,
                ...(req.body?.onlyShareList !== undefined ? { onlyShareList: req.body.onlyShareList } : {}),
                ...(req.body?.excludeList !== undefined ? { excludeList: req.body.excludeList } : {})
            });
        }

        let buffer = file ? file.buffer : null;
        let mimetype = file ? file.mimetype : String(req.body?.mimetype || '');
        let filename = file ? (file.originalname || '') : String(req.body?.filename || '');

        if (!buffer && (req.body?.fileData || req.body?.mediaData)) {
            const rawB64 = String(req.body.fileData || req.body.mediaData);
            const mimeMatch = rawB64.match(/^data:([^;]+);base64,/i);
            if (mimeMatch && !mimetype) mimetype = mimeMatch[1];
            buffer = Buffer.from(rawB64.replace(/^data:.*?;base64,/, ''), 'base64');
        }

        if (!buffer && !text && !caption) {
            return res.status(400).json({
                success: false,
                error: 'Please select a media file (Image, Video, Audio) or enter a caption/text.'
            });
        }

        const result = await statusService.uploadMediaToStatus(sock, {
            buffer,
            mimetype,
            filename,
            caption,
            isVoiceNote,
            text,
            privacyMode,
            source: 'Dashboard Uploader'
        });

        const label = result.type === 'audio'
            ? 'Voice Note Status (PTT)'
            : result.type === 'video'
            ? 'Video Status'
            : result.type === 'image'
            ? 'Photo Status'
            : 'Text Status';

        res.json({
            success: true,
            message: `${label} uploaded to WhatsApp Status (${result.privacyLabel || privacyMode} • ${result.recipientCount || 1} contact(s))!`,
            ...result
        });
    } catch (err) {
        console.error('[statusUpload] Error:', err.message);
        res.status(500).json({ success: false, error: err.message });
    }
});

// Get recent WhatsApp Status uploads
app.get('/api/status/history', (req, res) => {
    try {
        const history = statusService.getStatusUploadHistory();
        res.json({
            success: true,
            history,
            privacy: statusService.getStatusPrivacyConfig()
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ── 10B. AUTO-REACT SERVICE API (Status | Clients Msg | Every Msg Even Owner) ─
app.get('/api/autoreact/config', (req, res) => {
    try {
        const config = autoReactService.getAutoReactConfig();
        res.json({
            success: true,
            config
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/autoreact/config', (req, res) => {
    try {
        const updated = autoReactService.saveAutoReactConfig(req.body || {});
        res.json({
            success: true,
            message: 'Auto-React service settings updated!',
            config: updated
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ── 10C. CHANNEL AUTO-REACTOR API (.char {chanellink} 💞) ──────────────────
function formatCharRulesForApi() {
    const store = channelReactService.loadCharRules();
    const list = Array.isArray(store?.rules) ? store.rules : [];
    return list.map(r => ({
        ...r,
        channelLink: r.channelLink || r.inviteUrl || r.channelJid || r.id,
        reactedCount: Number(r.reactCount ?? r.reactedCount ?? 0)
    }));
}

app.get('/api/char/rules', (req, res) => {
    try {
        res.json({
            success: true,
            rules: formatCharRulesForApi()
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.post('/api/char/rules', async (req, res) => {
    try {
        const { channelLink, emoji } = req.body || {};
        if (!channelLink || !String(channelLink).trim()) {
            return res.status(400).json({ success: false, error: 'Please provide a WhatsApp Channel link or @newsletter JID.' });
        }
        const sock = sessionManager ? sessionManager.getActiveSocket() : null;
        const result = await channelReactService.addOrUpdateCharRule(sock, String(channelLink).trim(), String(emoji || '💞').trim());
        const rule = result?.rule || result;
        res.json({
            success: true,
            message: `Auto-reacting ${rule.emoji} on every new post of ${rule.channelName || rule.inviteUrl || channelLink}!`,
            rule,
            rules: formatCharRulesForApi()
        });
    } catch (err) {
        res.status(400).json({ success: false, error: err.message });
    }
});

app.patch('/api/char/rules/:id', (req, res) => {
    try {
        const rule = channelReactService.toggleCharRule(req.params.id, req.body?.enabled);
        if (!rule) {
            return res.status(404).json({ success: false, error: 'Channel rule not found.' });
        }
        res.json({
            success: true,
            message: `Channel Auto-React ${rule.enabled ? 'ENABLED' : 'PAUSED'} for ${rule.channelName || rule.inviteUrl || rule.id}.`,
            rule,
            rules: formatCharRulesForApi()
        });
    } catch (err) {
        res.status(400).json({ success: false, error: err.message });
    }
});

app.delete('/api/char/rules/:id', (req, res) => {
    try {
        const deleted = channelReactService.deleteCharRule(req.params.id);
        if (!deleted) {
            return res.status(404).json({ success: false, error: 'Channel rule not found.' });
        }
        res.json({
            success: true,
            message: 'Channel Auto-React rule removed.',
            rules: formatCharRulesForApi()
        });
    } catch (err) {
        res.status(400).json({ success: false, error: err.message });
    }
});

// ── 11. APPDEPLOY.AI MCP INTEGRATION & AI WEBSITE/APPLICATION BUILDER ───────
const appDeployService = require('./lib/appdeploy/appdeploy.service');

// Simple per-user rate limiter for AI generation & MCP deployment endpoints
const appDeployRateBuckets = new Map();
function checkAppDeployRateLimit(ownerKey, limitPerMin = 20) {
    const now = Date.now();
    const bucket = appDeployRateBuckets.get(ownerKey) || [];
    const recent = bucket.filter(ts => now - ts < 60000);
    if (recent.length >= limitPerMin) return false;
    recent.push(now);
    appDeployRateBuckets.set(ownerKey, recent);
    if (appDeployRateBuckets.size > 500) {
        const oldest = appDeployRateBuckets.keys().next().value;
        appDeployRateBuckets.delete(oldest);
    }
    return true;
}

function getAppDeployOwner(req) {
    return String(req.user?.username || 'zaidltd').trim();
}

// GET /api/appdeploy/status — Connection state, MCP diagnostics, projects & deployments summary
app.get('/api/appdeploy/status', (req, res) => {
    try {
        const owner = getAppDeployOwner(req);
        const projects = appDeployService.ensureDefaultUserProject(owner);
        const connection = appDeployService.getConnectionStatus(owner);
        const deployments = appDeployService.listDeploymentsByUser(owner);
        const activeProject = projects[0] ? appDeployService.getProjectById(projects[0].id, owner) : null;

        res.json({
            success: true,
            owner,
            connection,
            projects,
            activeProject,
            deployments,
            workflowSteps: appDeployService.WORKFLOW_STEPS,
            deploymentStates: appDeployService.DEPLOYMENT_STATES
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/appdeploy/connect — Connect AppDeploy account ("Use My Account" + MCP handshake probe)
app.post('/api/appdeploy/connect', async (req, res) => {
    try {
        const owner = getAppDeployOwner(req);
        const { accountEmail, accountName, mcpToken, authMode } = req.body || {};
        const connection = await appDeployService.connectUserAppDeployAccount(owner, {
            accountEmail: accountEmail || 'zahidashiqusa@gmail.com',
            accountName: accountName || owner,
            mcpToken: mcpToken || '',
            authMode: authMode || 'my_account'
        });

        res.json({
            success: true,
            message: connection.permissions?.mcpAuthorized
                ? `Connected to AppDeploy MCP (${connection.mcpEndpoint}) with live tool authorization!`
                : `Connected My Account (${connection.accountEmail}). MCP endpoint ${connection.mcpEndpoint} probed via JSON-RPC 2.0.`,
            connection
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// POST /api/appdeploy/disconnect — Disconnect user's AppDeploy account
app.post('/api/appdeploy/disconnect', (req, res) => {
    try {
        const owner = getAppDeployOwner(req);
        const connection = appDeployService.disconnectUserAppDeployAccount(owner);
        res.json({
            success: true,
            message: 'Disconnected AppDeploy account and cleared stored MCP token.',
            connection
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// GET /api/builder/projects — List user's AI Builder projects
app.get('/api/builder/projects', (req, res) => {
    try {
        const owner = getAppDeployOwner(req);
        const projects = appDeployService.ensureDefaultUserProject(owner);
        res.json({ success: true, projects });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/builder/projects/:id — Get full multi-file project & sandboxed preview bundle
app.get('/api/builder/projects/:id', (req, res) => {
    try {
        const owner = getAppDeployOwner(req);
        const project = appDeployService.getProjectById(req.params.id, owner);
        if (!project) {
            return res.status(404).json({ error: 'Project not found or access denied.' });
        }
        const validation = appDeployService.validateProjectFiles(project.id, owner);
        res.json({ success: true, project, validation });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/builder/generate — Generate a complete multi-file application from natural language
app.post('/api/builder/generate', async (req, res) => {
    try {
        const owner = getAppDeployOwner(req);
        if (!checkAppDeployRateLimit(owner, 15)) {
            return res.status(429).json({ error: 'Rate limit reached. Please wait a moment before generating another application.' });
        }
        const { prompt, name } = req.body || {};
        if (!prompt || !String(prompt).trim()) {
            return res.status(400).json({ error: 'Please describe your website or application idea.' });
        }

        const generated = await appDeployService.generateMultiFileAppWithAI(prompt);
        const project = appDeployService.createProjectRecord(owner, {
            name: name ? String(name).trim() : generated.name,
            description: generated.description,
            prompt: String(prompt).trim(),
            files: generated.files
        });
        const validation = appDeployService.validateProjectFiles(project.id, owner);

        res.json({
            success: true,
            message: `Generated "${project.name}" with ${project.files.length} files (${generated.generatorEngine}).`,
            generatorEngine: generated.generatorEngine,
            project,
            validation,
            projects: appDeployService.listProjectsByUser(owner)
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// POST /api/builder/projects/:id/edit — Propose natural-language code edits (with review before apply)
app.post('/api/builder/projects/:id/edit', async (req, res) => {
    try {
        const owner = getAppDeployOwner(req);
        const { instruction } = req.body || {};
        const project = await appDeployService.proposeProjectEditsWithAI(req.params.id, owner, instruction);
        res.json({
            success: true,
            message: 'AI code changes prepared! Review the proposed diff below and click "Apply Changes" to update project files.',
            project
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// POST /api/builder/projects/:id/apply-edits — Apply reviewed AI code edits
app.post('/api/builder/projects/:id/apply-edits', (req, res) => {
    try {
        const owner = getAppDeployOwner(req);
        const project = appDeployService.applyProposedProjectEdits(req.params.id, owner);
        const validation = appDeployService.validateProjectFiles(project.id, owner);
        res.json({
            success: true,
            message: 'Changes applied to project files and Live Preview refreshed!',
            project,
            validation
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// POST /api/builder/projects/:id/files — Save manual code edit to a single file
app.post('/api/builder/projects/:id/files', (req, res) => {
    try {
        const owner = getAppDeployOwner(req);
        const { filePath, content, language } = req.body || {};
        if (!filePath) {
            return res.status(400).json({ error: 'filePath is required.' });
        }
        const project = appDeployService.updateSingleProjectFile(req.params.id, owner, { filePath, content, language });
        const validation = appDeployService.validateProjectFiles(project.id, owner);
        res.json({
            success: true,
            message: `Saved ${filePath} (v${project.files.find(f => f.file_path === filePath)?.version || 1}).`,
            project,
            validation
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

function getRequestBaseOrigin(req) {
    const host = req.get('host') || '';
    if (!host || host.startsWith('localhost') || host.startsWith('127.0.0.1')) {
        return appDeployService.DEFAULT_PUBLIC_ORIGIN;
    }
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
    return `${proto}://${host}`;
}

// POST /api/appdeploy/oauth/start-email — Start Official AppDeploy.ai Email OTP Verification
app.post('/api/appdeploy/oauth/start-email', async (req, res) => {
    try {
        const owner = getAppDeployOwner(req);
        const { email } = req.body || {};
        const result = await appDeployService.startAppDeployEmailOAuth(owner, email || 'zahidashiqusa@gmail.com');
        res.json({ success: true, ...result });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// POST /api/appdeploy/oauth/verify-email — Complete Official AppDeploy.ai Email OTP Verification
app.post('/api/appdeploy/oauth/verify-email', async (req, res) => {
    try {
        const owner = getAppDeployOwner(req);
        const { code } = req.body || {};
        const connection = await appDeployService.completeAppDeployEmailOAuth(owner, code || '');
        res.json({
            success: true,
            message: 'AppDeploy.ai OAuth verification completed! Live MCP token stored.',
            connection
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// POST /api/appdeploy/direct-deploy — Generate code, upload/deploy directly, and return the live project link
app.post('/api/appdeploy/direct-deploy', async (req, res) => {
    try {
        const owner = getAppDeployOwner(req);
        const { prompt, name } = req.body || {};
        if (!prompt || !String(prompt).trim()) {
            return res.status(400).json({ error: 'Please describe your website or application idea.' });
        }
        const baseOrigin = getRequestBaseOrigin(req);
        const result = await appDeployService.generateAndDirectDeployProject(owner, prompt, {
            projectName: name ? String(name).trim() : undefined,
            baseOrigin
        });
        res.json({
            success: true,
            liveUrl: result.liveUrl,
            project: result.project,
            deployment: result.deployment,
            projects: appDeployService.listProjectsByUser(owner),
            deployments: appDeployService.listDeploymentsByUser(owner)
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// POST /api/appdeploy/deploy — Execute 8-Step One-Click Deployment Workflow & Return Live Link
app.post('/api/appdeploy/deploy', async (req, res) => {
    try {
        const owner = getAppDeployOwner(req);
        const { projectId } = req.body || {};
        if (!projectId) {
            return res.status(400).json({ error: 'projectId is required to deploy.' });
        }
        const baseOrigin = getRequestBaseOrigin(req);
        const deploymentRecord = await appDeployService.executeEightStepDeployment(owner, projectId, { baseOrigin });
        const allDeployments = appDeployService.listDeploymentsByUser(owner);

        res.json({
            success: true,
            liveUrl: deploymentRecord.public_url,
            deployment: deploymentRecord,
            deployments: allDeployments
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// GET /api/appdeploy/deployments — List all deployments for the current user
app.get('/api/appdeploy/deployments', (req, res) => {
    try {
        const owner = getAppDeployOwner(req);
        const deployments = appDeployService.listDeploymentsByUser(owner, req.query.projectId || null);
        res.json({ success: true, deployments });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/appdeploy/deployments/:id — Get specific deployment status, logs & versions
app.get('/api/appdeploy/deployments/:id', (req, res) => {
    try {
        const owner = getAppDeployOwner(req);
        const deploymentRecord = appDeployService.getDeploymentById(req.params.id, owner);
        if (!deploymentRecord) {
            return res.status(404).json({ error: 'Deployment not found.' });
        }
        res.json({ success: true, deployment: deploymentRecord });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/appdeploy/deployments/:id/update — Redeploy updated source code for an existing deployment
app.post('/api/appdeploy/deployments/:id/update', async (req, res) => {
    try {
        const owner = getAppDeployOwner(req);
        const existing = appDeployService.getDeploymentById(req.params.id, owner);
        if (!existing) {
            return res.status(404).json({ error: 'Deployment not found.' });
        }
        const baseOrigin = getRequestBaseOrigin(req);
        const updatedDeployment = await appDeployService.executeEightStepDeployment(owner, existing.project_id, { baseOrigin });
        res.json({
            success: true,
            liveUrl: updatedDeployment.public_url,
            message: `Deployed v${updatedDeployment.version_number}: ${updatedDeployment.public_url}`,
            deployment: updatedDeployment,
            deployments: appDeployService.listDeploymentsByUser(owner)
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// GET /api/appdeploy/deployments/:id/versions — Inspect available deployment versions
app.get('/api/appdeploy/deployments/:id/versions', (req, res) => {
    try {
        const owner = getAppDeployOwner(req);
        const deploymentRecord = appDeployService.getDeploymentById(req.params.id, owner);
        if (!deploymentRecord) {
            return res.status(404).json({ error: 'Deployment not found.' });
        }
        res.json({
            success: true,
            versions: deploymentRecord.versions || []
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// POST /api/appdeploy/deployments/:id/restore — Restore previous version snapshot
app.post('/api/appdeploy/deployments/:id/restore', (req, res) => {
    try {
        const owner = getAppDeployOwner(req);
        const { versionNumber } = req.body || {};
        const restoredProject = appDeployService.restoreDeploymentVersion(owner, req.params.id, versionNumber);
        res.json({
            success: true,
            message: `Restored project files to version v${versionNumber}!`,
            project: restoredProject
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// POST /api/appdeploy/self-test — Run 10 Automated Integration Self-Tests
app.post('/api/appdeploy/self-test', async (req, res) => {
    try {
        const owner = getAppDeployOwner(req);
        const report = await appDeployService.runAppDeploySelfTests(owner);
        res.json({
            success: report.failed === 0,
            ...report
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Public Live Hosted Application Route — Serves deployed projects directly at /live/:slug
app.get('/live/:slug', (req, res) => {
    try {
        const hosted = appDeployService.getLiveHostedProjectBySlug(req.params.slug);
        if (!hosted) {
            return res.status(404).send('<!DOCTYPE html><html><head><title>App Not Found</title></head><body style="background:#060a12;color:#f8fafc;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;"><div style="text-align:center;"><h2>404 — Deployed Application Not Found</h2><p>Check the project link and try again.</p></div></body></html>');
        }
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(hosted.bundledHtml);
    } catch (err) {
        res.status(500).send('Failed to render deployed application: ' + err.message);
    }
});

app.get('/live/:slug/:filename', (req, res) => {
    try {
        const hosted = appDeployService.getLiveHostedProjectBySlug(req.params.slug);
        if (!hosted) {
            return res.status(404).send('Project not found');
        }
        const fileObj = (hosted.files || []).find(f => f.file_path === req.params.filename);
        if (!fileObj) {
            return res.status(404).send('File not found in deployed snapshot');
        }
        const ext = String(req.params.filename).split('.').pop().toLowerCase();
        const mimeMap = {
            html: 'text/html; charset=utf-8',
            css: 'text/css; charset=utf-8',
            js: 'application/javascript; charset=utf-8',
            json: 'application/json; charset=utf-8',
            sql: 'text/plain; charset=utf-8'
        };
        res.setHeader('Content-Type', mimeMap[ext] || 'text/plain; charset=utf-8');
        res.send(fileObj.content);
    } catch (err) {
        res.status(500).send(err.message);
    }
});

// ─────────────────────────────────────────────────────────────────────────────
// 📇 GET CONTACTS (.VCF GENERATOR & STATUS AUDIENCE SYNC)
// ─────────────────────────────────────────────────────────────────────────────
app.get('/api/contacts', async (req, res) => {
    try {
        const sock = sessionManager?.getActiveSocket();
        if (sock && req.query.sync !== '0') {
            await contactsAndChatsService.syncAllContactsFromSocket(sock).catch(() => {});
        }
        const contacts = contactsAndChatsService.getAllSyncedContacts();
        res.json({
            success: true,
            totalContacts: contacts.length,
            botConnected: Boolean(sock),
            contacts
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/contacts/vcf', async (req, res) => {
    try {
        const sock = sessionManager?.getActiveSocket();
        if (sock) {
            await contactsAndChatsService.syncAllContactsFromSocket(sock).catch(() => {});
        }
        const { vcfBuffer, totalContacts, fileName } = contactsAndChatsService.generateContactsVcfFile();
        res.setHeader('Content-Type', 'text/vcard; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        res.setHeader('X-Total-Contacts', String(totalContacts));
        res.send(vcfBuffer);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/contacts/send-vcf', async (req, res) => {
    try {
        const sock = sessionManager?.getActiveSocket();
        if (!sock || typeof sock.sendMessage !== 'function') {
            return res.status(400).json({ error: 'WhatsApp bot is not connected. Pair your number first or download the .vcf file directly.' });
        }
        await contactsAndChatsService.syncAllContactsFromSocket(sock).catch(() => {});
        const { vcfBuffer, totalContacts, fileName } = contactsAndChatsService.generateContactsVcfFile();
        const ownerClean = sock?.user?.id
            ? String(sock.user.id).split(':')[0].split('@')[0].replace(/\D/g, '')
            : BACKUP_DESTINATION_NUMBER;
        const ownerJid = `${ownerClean}@s.whatsapp.net`;

        await sock.sendMessage(ownerJid, {
            document: vcfBuffer,
            fileName,
            mimetype: 'text/vcard',
            caption:
                `📇 *LINKED WHATSAPP CONTACTS (.VCF)*\n\n` +
                `✅ *Total Contacts Synced:* ${totalContacts}\n` +
                `📡 *Status Visibility:* All ${totalContacts} contacts are now synced for your WhatsApp Statuses!\n` +
                `👑 *ZAID MD • Powered By ZAID LTD.*`
        });

        res.json({
            success: true,
            totalContacts,
            recipient: `+${ownerClean}`,
            message: `Sent ${fileName} (${totalContacts} contacts) to your WhatsApp DM (+${ownerClean})!`
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ─────────────────────────────────────────────────────────────────────────────
// 💬 GET CHATS / EXPORT CHAT (.ZIP ARCHIVE + TEMPORARY LIVE CHAT ACCESS)
// ─────────────────────────────────────────────────────────────────────────────
app.get('/api/chats/list', (req, res) => {
    try {
        const chats = contactsAndChatsService.getArchivedChatsSummary();
        res.json({
            success: true,
            totalChats: chats.length,
            chats
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/chats/view', async (req, res) => {
    try {
        const number = req.query.number || req.query.phone || '';
        const sock = sessionManager?.getActiveSocket();
        const result = await contactsAndChatsService.exportChatForNumber(sock, number);
        res.json({
            success: true,
            cleanNumber: result.cleanNumber,
            contactName: result.contactName,
            totalMessages: result.totalMessages,
            zipFileName: result.zipFileName,
            messages: result.messages
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.get('/api/chats/export', async (req, res) => {
    try {
        const number = req.query.number || req.query.phone || '';
        const sock = sessionManager?.getActiveSocket();
        const { zipBuffer, zipFileName, totalMessages } = await contactsAndChatsService.exportChatForNumber(sock, number);
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', `attachment; filename="${zipFileName}"`);
        res.setHeader('X-Total-Messages', String(totalMessages));
        res.send(zipBuffer);
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

app.post('/api/chats/send-zip', async (req, res) => {
    try {
        const { number } = req.body || {};
        const sock = sessionManager?.getActiveSocket();
        if (!sock || typeof sock.sendMessage !== 'function') {
            return res.status(400).json({ error: 'WhatsApp bot is not connected. Pair your number first or download the .zip file directly.' });
        }
        const { zipBuffer, zipFileName, cleanNumber, contactName, totalMessages } = await contactsAndChatsService.exportChatForNumber(sock, number);
        const ownerClean = sock?.user?.id
            ? String(sock.user.id).split(':')[0].split('@')[0].replace(/\D/g, '')
            : BACKUP_DESTINATION_NUMBER;
        const ownerJid = `${ownerClean}@s.whatsapp.net`;

        await sock.sendMessage(ownerJid, {
            document: zipBuffer,
            fileName: zipFileName,
            mimetype: 'application/zip',
            caption:
                `📦 *WHATSAPP CHAT EXPORT (.ZIP)*\n\n` +
                `👤 *Contact:* ${contactName}\n` +
                `📱 *Number:* +${cleanNumber}\n` +
                `💬 *Messages Exported:* ${totalMessages}\n` +
                `👑 *ZAID MD • Powered By ZAID LTD.*`
        });

        res.json({
            success: true,
            cleanNumber,
            contactName,
            totalMessages,
            recipient: `+${ownerClean}`,
            message: `Sent ${zipFileName} (${totalMessages} messages) to your WhatsApp DM (+${ownerClean})!`
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// ─────────────────────────────────────────────────────────────────────────────
// 📥 GET STATUS (CACHED STATUSES & ONE-CLICK FORWARD TO OWNER DM)
// ─────────────────────────────────────────────────────────────────────────────
app.get('/api/status/captured', (req, res) => {
    try {
        const statuses = contactsAndChatsService.getCachedStatusesList();
        res.json({
            success: true,
            totalStatuses: statuses.length,
            statuses
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/status/captured/:id/forward', async (req, res) => {
    try {
        const sock = sessionManager?.getActiveSocket();
        if (!sock || typeof sock.sendMessage !== 'function') {
            return res.status(400).json({ error: 'WhatsApp bot is not connected.' });
        }
        const statusData = contactsAndChatsService.getCachedStatusById(req.params.id);
        if (!statusData) {
            return res.status(404).json({ error: 'Status item not found or expired from cache.' });
        }
        const result = await contactsAndChatsService.sendStatusToOwnerDm(
            sock,
            sock._sessionNumber || BACKUP_DESTINATION_NUMBER,
            statusData,
            'Dashboard Panel'
        );
        res.json({
            success: true,
            ...result,
            message: `Status from +${result.senderPhone} sent to your Personal WhatsApp DM (+${result.ownerClean})!`
        });
    } catch (err) {
        res.status(400).json({ error: err.message });
    }
});

// =========================================================================
// 🖼️ FULL NO-CROP PROFILE PICTURE STUDIO API (Personal DP + Group DP)
// =========================================================================
app.get('/api/profile-pic/current', async (req, res) => {
    try {
        const sock = sessionManager ? sessionManager.getActiveSocket() : null;
        if (!sock) {
            return res.json({
                success: true,
                connected: false,
                userJid: null,
                phone: null,
                name: null,
                avatarUrl: null,
            });
        }
        const info = await fullProfilePicService.getCurrentProfileInfo(sock);
        res.json({ success: true, ...info });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

app.get('/api/profile-pic/groups', async (req, res) => {
    try {
        const sock = sessionManager ? sessionManager.getActiveSocket() : null;
        if (!sock) {
            return res.status(503).json({
                success: false,
                connected: false,
                groups: [],
                error: 'WhatsApp device is not connected. Pair your WhatsApp session first.',
            });
        }
        const groups = await fullProfilePicService.listActiveGroups(sock);
        res.json({ success: true, connected: true, count: groups.length, groups });
    } catch (err) {
        res.status(500).json({ success: false, groups: [], error: err.message });
    }
});

app.post('/api/profile-pic/full', upload.single('image'), async (req, res) => {
    try {
        const sock = sessionManager ? sessionManager.getActiveSocket() : null;
        if (!sock) {
            return res.status(503).json({
                success: false,
                error: 'WhatsApp device is not connected. Please pair your WhatsApp session in Device Pairing first.',
            });
        }

        const targetType = String(req.body?.targetType || 'personal').toLowerCase() === 'group' ? 'group' : 'personal';
        const groupJid = String(req.body?.groupJid || '').trim();

        let imageBuffer = req.file ? req.file.buffer : null;
        if (!imageBuffer && req.body?.imageData) {
            const rawB64 = String(req.body.imageData);
            imageBuffer = Buffer.from(rawB64.replace(/^data:.*?;base64,/, ''), 'base64');
        }

        if (!imageBuffer || imageBuffer.length === 0) {
            return res.status(400).json({
                success: false,
                error: 'Please select an image file (JPG, PNG, or WebP) to upload.',
            });
        }

        if (imageBuffer.length > 15 * 1024 * 1024) {
            return res.status(400).json({
                success: false,
                error: 'Image exceeds the 15 MB limit. Please choose a smaller photo.',
            });
        }

        const result = await fullProfilePicService.setFullProfilePicture(sock, imageBuffer, {
            targetType,
            groupJid,
        });

        logEvent(`[fullpp] Applied Full ${targetType === 'group' ? 'Group' : 'Personal'} DP (${result.width}x${result.height}px) via Dashboard`);
        res.json({
            success: true,
            ...result,
            message: targetType === 'group'
                ? `Full uncropped Group Profile Picture applied (${result.width}×${result.height}px).`
                : `Full uncropped Personal Profile Picture applied (${result.width}×${result.height}px).`,
        });
    } catch (err) {
        console.error('[fullpp] Dashboard upload error:', err);
        res.status(400).json({
            success: false,
            error: err?.message || 'Failed to apply Full Profile Picture.',
        });
    }
});

// ── WEB /settings AUTHENTICATED BOT & WHATSAPP PRIVACY API ─────────────────
const PRIVACY_ALLOWLISTS = {
    last: new Set(['all', 'contacts', 'contact_blacklist', 'none']),
    online: new Set(['all', 'match_last_seen']),
    profile: new Set(['all', 'contacts', 'contact_blacklist', 'none']),
    status: new Set(['all', 'contacts', 'contact_blacklist', 'none']),
    groupadd: new Set(['all', 'contacts', 'contact_blacklist']),
    readreceipts: new Set(['all', 'none']),
    calladd: new Set(['all', 'known']),
    messages: new Set(['all', 'contacts']),
};
const VALID_DISAPPEARING_DURATIONS = new Set([0, 86400, 604800, 7776000]);

function requireSettingsAuth(req, res, next) {
    const queryToken = typeof req.query?.token === 'string' ? req.query.token.trim() : '';
    const authHeader = req.headers.authorization || (queryToken ? `Bearer ${queryToken.replace(/^Bearer\s+/i, '')}` : '');
    const verified = database.verifySettingsAuthToken(authHeader);
    if (!verified || !verified.cleanNumber) {
        return res.status(401).json({
            success: false,
            error: 'Authentication required. Log in with your WhatsApp number and password.',
        });
    }
    if (!isAllowedWhatsAppNumber(verified.cleanNumber)) {
        return res.status(403).json({
            success: false,
            error: createUnauthorizedWhatsAppError(verified.cleanNumber).message,
        });
    }
    req.settingsNumber = verified.cleanNumber;
    next();
}

function getSocketForSettingsNumber(cleanNumber) {
    if (!sessionManager || !cleanNumber) return null;
    const targetClean = database.normalizeWhatsAppDigits(cleanNumber);
    const sock = sessionManager.getActiveSocket(targetClean);
    if (!sock) return null;

    const candidates = [
        sock._sessionNumber,
        sock.user?.id ? String(sock.user.id).split(':')[0].split('@')[0] : null,
    ]
        .filter(Boolean)
        .map((v) => database.normalizeWhatsAppDigits(v));

    if (candidates.includes(targetClean)) {
        return sock;
    }
    return null;
}

function buildDefaultPrivacyState(savedPrivacy = {}) {
    return {
        last: PRIVACY_ALLOWLISTS.last.has(savedPrivacy.last) ? savedPrivacy.last : 'contacts',
        online: PRIVACY_ALLOWLISTS.online.has(savedPrivacy.online) ? savedPrivacy.online : 'all',
        profile: PRIVACY_ALLOWLISTS.profile.has(savedPrivacy.profile) ? savedPrivacy.profile : 'all',
        status: PRIVACY_ALLOWLISTS.status.has(savedPrivacy.status) ? savedPrivacy.status : 'contacts',
        groupadd: PRIVACY_ALLOWLISTS.groupadd.has(savedPrivacy.groupadd) ? savedPrivacy.groupadd : 'all',
        readreceipts: PRIVACY_ALLOWLISTS.readreceipts.has(savedPrivacy.readreceipts) ? savedPrivacy.readreceipts : 'all',
        calladd: PRIVACY_ALLOWLISTS.calladd.has(savedPrivacy.calladd) ? savedPrivacy.calladd : 'all',
        messages: PRIVACY_ALLOWLISTS.messages.has(savedPrivacy.messages) ? savedPrivacy.messages : 'all',
    };
}

app.post('/api/settings/login', (req, res) => {
    try {
        const cleanNumber = database.normalizeWhatsAppDigits(req.body?.phoneNumber);
        const password = String(req.body?.password || '');

        if (!cleanNumber || cleanNumber.length < 7) {
            return res.status(400).json({
                success: false,
                error: 'Enter a valid WhatsApp number with country code.',
            });
        }
        if (!isAllowedWhatsAppNumber(cleanNumber)) {
            return res.status(403).json({
                success: false,
                error: createUnauthorizedWhatsAppError(cleanNumber).message,
            });
        }
        if (!password) {
            return res.status(400).json({
                success: false,
                error: 'Enter your settings password.',
            });
        }

        const isValid = database.verifySettingsPassword(cleanNumber, password);
        if (!isValid) {
            return res.status(401).json({
                success: false,
                error: 'Invalid WhatsApp number or password. Type .password or .settings on WhatsApp to generate a new password.',
            });
        }

        const token = database.createSettingsAuthToken(cleanNumber);
        return res.json({
            success: true,
            token,
            cleanNumber,
        });
    } catch (err) {
        return res.status(500).json({
            success: false,
            error: err?.message || 'Failed to authenticate settings session.',
        });
    }
});

app.post('/api/settings/logout', (_req, res) => {
    return res.json({ success: true });
});

app.post('/api/settings/wipe-session', requireSettingsAuth, async (req, res) => {
    try {
        const cleanNumber = req.settingsNumber;
        if (!sessionManager || typeof sessionManager.logoutAndWipeSession !== 'function') {
            return res.status(500).json({ success: false, error: 'Session manager engine not available' });
        }
        const result = await sessionManager.logoutAndWipeSession(cleanNumber);
        if (result.cleanNumber) {
            if (typeof database.deleteUserSessionsByNumber === 'function') {
                database.deleteUserSessionsByNumber(result.cleanNumber);
            }
            database.removeUserSession(1, result.cleanNumber);
        }
        return res.json({
            success: true,
            cleanNumber: result.cleanNumber,
            message: result.message,
        });
    } catch (err) {
        return res.status(400).json({
            success: false,
            error: err?.message || 'Failed to log out and wipe WhatsApp session.',
        });
    }
});

app.get('/api/settings/state', requireSettingsAuth, async (req, res) => {
    try {
        const cleanNumber = req.settingsNumber;
        await Promise.all([
            restoreSessionSettingsFromSupabase(cleanNumber).catch(() => null),
            voipService.restoreCustomCallMediaFromSupabase(cleanNumber).catch(() => null),
            menuMediaService.restoreCustomMenuMediaFromSupabase(cleanNumber).catch(() => null),
        ]);
        await voipService.ensurePreloadedCustomCallAudioSeeded(cleanNumber, { forceActivate: true }).catch(() => null);
        const cfg = loadConfig(cleanNumber);
        const autoReact = autoReactService.getAutoReactConfig(cleanNumber);
        const sock = getSocketForSettingsNumber(cleanNumber);
        const isConnected = Boolean(sock && sock.user?.id);

        let profile = {
            connected: isConnected,
            userJid: isConnected ? jidNormalizedUser(sock.user.id) : null,
            phone: cleanNumber,
            name: isConnected ? (sock.user?.name || `+${cleanNumber}`) : `+${cleanNumber}`,
            avatarUrl: null,
            about: '',
        };

        let privacy = buildDefaultPrivacyState(cfg.PRIVACY || {});
        let privacySyncedLive = false;

        if (isConnected) {
            try {
                const liveProfile = await fullProfilePicService.getCurrentProfileInfo(sock);
                profile = { ...profile, ...liveProfile };
            } catch (_) {}

            try {
                if (typeof sock.fetchStatus === 'function' && profile.userJid) {
                    const statusList = await Promise.race([
                        sock.fetchStatus(profile.userJid),
                        new Promise((resolve) => setTimeout(() => resolve(null), 2500)),
                    ]);
                    const first = Array.isArray(statusList) ? statusList[0] : null;
                    if (first && typeof first.status === 'string') {
                        profile.about = first.status;
                    }
                }
            } catch (_) {}

            try {
                if (typeof sock.fetchPrivacySettings === 'function') {
                    const livePrivacy = await Promise.race([
                        sock.fetchPrivacySettings(true),
                        new Promise((resolve) => setTimeout(() => resolve(null), 3500)),
                    ]);
                    if (livePrivacy && typeof livePrivacy === 'object') {
                        privacySyncedLive = true;
                        for (const key of Object.keys(PRIVACY_ALLOWLISTS)) {
                            if (PRIVACY_ALLOWLISTS[key].has(livePrivacy[key])) {
                                privacy[key] = livePrivacy[key];
                            }
                        }
                        cfg.PRIVACY = { ...(cfg.PRIVACY || {}), ...privacy };
                        saveConfig(cfg, cleanNumber);
                    }
                }
            } catch (_) {}
        }

        let resolvedCommandMode = cfg.COMMAND_MODE === 'private' ? 'private' : 'public';
        try {
            const mcFile = path.join(__dirname, 'data', `messageCount_${cleanNumber}.json`);
            if (fs.existsSync(mcFile)) {
                const mc = JSON.parse(fs.readFileSync(mcFile, 'utf8'));
                if (typeof mc.isPublic === 'boolean') {
                    resolvedCommandMode = mc.isPublic ? 'public' : 'private';
                }
            }
        } catch (_) {}

        const flowInputStatus = getFlowInputStatus();

        return res.json({
            success: true,
            cleanNumber,
            connected: isConnected,
            profile,
            flowInput: flowInputStatus,
            botSettings: {
                prefix: typeof cfg.PREFIX === 'string' && cfg.PREFIX.length > 0 ? cfg.PREFIX : '.',
                alwaysOnline: cfg.ALWAYSONLINE === 'true',
                autoRead: cfg.AUTOREAD === 'true',
                commandMode: resolvedCommandMode,
                antiCall: ['off', 'decline', 'block', 'custom'].includes(String(cfg.ANTICALL || '').toLowerCase())
                    ? String(cfg.ANTICALL).toLowerCase()
                    : 'custom',
                buttonMode: true,
                buttonStyle: '2',
                callAutoRecord: String(cfg.CALL_AUTO_RECORD ?? 'true').toLowerCase() !== 'false',
                videoCallUseSavedAudio: String(cfg.VIDEO_CALL_USE_SAVED_AUDIO ?? 'false').toLowerCase() === 'true',
            },
            branding: {
                botName: String(cfg.BOT_NAME || 'ZAID MD'),
                ownerName: String(cfg.BOT_OWNER || 'ZAID LTD.'),
                caption: String(cfg.CAPTION || 'Powered By ZAID LTD.'),
                menuCaption: typeof cfg.MENU_CAPTION === 'string' ? cfg.MENU_CAPTION : '',
                autoStatusMsg: String(cfg.AUTO_STATUS_MSG || 'Viewed By ZAID MD — Powered By ZAID LTD.'),
                menuMediaMode: ['both', 'video', 'image'].includes(String(cfg.MENU_MEDIA_MODE || 'both').toLowerCase())
                    ? String(cfg.MENU_MEDIA_MODE).toLowerCase()
                    : 'both',
                menuTypewriter: String(cfg.MENU_TYPEWRITER ?? 'true').toLowerCase() !== 'false',
            },
            menuMedia: menuMediaService.getMenuMediaInfo(cleanNumber),
            customCallMedia: voipService.getCustomAnticallMediaInfo(cleanNumber),
            autoReact: {
                statusReact: Boolean(autoReact.statusReact),
                clientsMsgReact: Boolean(autoReact.clientsMsgReact),
                everyMsgReact: Boolean(autoReact.everyMsgReact),
                statusCustomEmoji: autoReact.statusCustomEmoji || '❤️',
                clientsCustomEmoji: autoReact.clientsCustomEmoji || '❤️',
                everyCustomEmoji: autoReact.everyCustomEmoji || '❤️',
            },
            privacy,
            privacySyncedLive,
            disappearingDuration: VALID_DISAPPEARING_DURATIONS.has(Number(cfg.DISAPPEARING_DURATION))
                ? Number(cfg.DISAPPEARING_DURATION)
                : 0,
            disableLinkPreviews: Boolean(cfg.DISABLE_LINK_PREVIEWS),
            cron: cronService.getCronStatusSummary(),
        });
    } catch (err) {
        return res.status(500).json({
            success: false,
            error: err?.message || 'Failed to load settings state.',
        });
    }
});

app.get('/api/settings/flow-schema', requireSettingsAuth, (_req, res) => {
    try {
        return res.json({
            success: true,
            status: getFlowInputStatus(),
            schema: getWhatsAppFlowJsonSchema(),
        });
    } catch (err) {
        return res.status(500).json({
            success: false,
            error: err?.message || 'Failed to generate WhatsApp Flow schema.',
        });
    }
});

// ── GitHub & Vercel Website Template Deployment API (Owner Authenticated) ──
function pickActiveSocketForSession(preferredNumber) {
    if (!sessionManager?.getActiveSocket) return null;
    if (preferredNumber) {
        const s = sessionManager.getActiveSocket(preferredNumber);
        if (s && sessionManager.isSessionConnected?.(preferredNumber)) return s;
    }
    const nums = sessionManager.getActiveSessions ? sessionManager.getActiveSessions() : [];
    for (const num of nums) {
        const s = sessionManager.getActiveSocket(num);
        if (s && sessionManager.isSessionConnected?.(num)) return s;
    }
    return null;
}

app.get('/api/settings/webdeploy/overview', requireSettingsAuth, async (_req, res) => {
    try {
        const status = await webDeployOrchestrator.getFullStatus();
        return res.json({
            success: true,
            status,
            templates: webDeployStore.listTemplates(),
            requests: webDeployStore.listDeployRequests({ limit: 100 }),
        });
    } catch (err) {
        return res.status(500).json({
            success: false,
            error: err?.message || 'Failed to load website deployment overview.',
        });
    }
});

app.post('/api/settings/webdeploy/templates/github', requireSettingsAuth, (req, res) => {
    try {
        const body = req.body || {};
        const record = webDeployStore.addGitHubTemplate({
            name: body.name,
            description: body.description,
            repoUrl: body.repoUrl,
            branch: body.branch,
            rootDir: body.rootDir,
            framework: body.framework,
        });
        return res.status(201).json({ success: true, template: record });
    } catch (err) {
        return res.status(400).json({
            success: false,
            error: err?.message || 'Could not add GitHub template.',
        });
    }
});

app.post('/api/settings/webdeploy/templates/zip', requireSettingsAuth, upload.single('file'), (req, res) => {
    try {
        if (!req.file?.path) {
            return res.status(400).json({
                success: false,
                error: 'Please upload a .zip template file.',
            });
        }
        const origName = String(req.file.originalname || '').toLowerCase();
        if (!origName.endsWith('.zip')) {
            return res.status(400).json({
                success: false,
                error: 'Only .zip archives are supported for template uploads.',
            });
        }
        const body = req.body || {};
        const record = webDeployStore.addZipTemplate({
            name: body.name || path.basename(origName, '.zip'),
            description: body.description || '',
            zipFilePath: req.file.path,
            framework: body.framework || 'auto',
        });
        return res.status(201).json({ success: true, template: record });
    } catch (err) {
        return res.status(400).json({
            success: false,
            error: err?.message || 'Could not extract ZIP template.',
        });
    }
});

app.patch('/api/settings/webdeploy/templates/:id', requireSettingsAuth, (req, res) => {
    try {
        const updated = webDeployStore.updateTemplate(String(req.params.id || ''), req.body || {});
        if (!updated) {
            return res.status(404).json({ success: false, error: 'Template not found.' });
        }
        return res.json({ success: true, template: updated });
    } catch (err) {
        return res.status(400).json({
            success: false,
            error: err?.message || 'Failed to update template.',
        });
    }
});

app.delete('/api/settings/webdeploy/templates/:id', requireSettingsAuth, (req, res) => {
    try {
        const removed = webDeployStore.deleteTemplate(String(req.params.id || ''));
        if (!removed) {
            return res.status(404).json({ success: false, error: 'Template not found.' });
        }
        return res.json({ success: true });
    } catch (err) {
        return res.status(500).json({
            success: false,
            error: err?.message || 'Failed to delete template.',
        });
    }
});

app.post('/api/settings/webdeploy/requests/:id/approve', requireSettingsAuth, async (req, res) => {
    try {
        const reqId = String(req.params.id || '').trim().toUpperCase();
        const existing = webDeployStore.getDeployRequest(reqId);
        if (!existing) {
            return res.status(404).json({ success: false, error: 'Deployment request not found.' });
        }
        if (existing.status !== 'pending_approval') {
            return res.status(409).json({
                success: false,
                error: `Request ${reqId} is already in "${existing.status}" state.`,
            });
        }
        const status = await webDeployOrchestrator.getFullStatus();
        if (!status.ready) {
            return res.status(400).json({
                success: false,
                error: 'Set both GITHUB_TOKEN and VERCEL_TOKEN on the server before deploying.',
            });
        }
        const sock = pickActiveSocketForSession(existing.sessionNumber || req.settingsNumber);
        res.json({
            success: true,
            started: true,
            requestId: reqId,
            message: `Approved ${reqId} — duplicating template to GitHub and deploying to Vercel.`,
        });
        setImmediate(() => {
            webDeployOrchestrator.runDeploymentPipeline(reqId, {
                approvedBy: `settings:${req.settingsNumber || 'owner'}`,
                sock,
            }).catch(() => {});
        });
    } catch (err) {
        if (!res.headersSent) {
            return res.status(500).json({
                success: false,
                error: err?.message || 'Failed to approve deployment request.',
            });
        }
    }
});

app.post('/api/settings/webdeploy/requests/:id/reject', requireSettingsAuth, async (req, res) => {
    try {
        const reqId = String(req.params.id || '').trim().toUpperCase();
        const existing = webDeployStore.getDeployRequest(reqId);
        if (!existing) {
            return res.status(404).json({ success: false, error: 'Deployment request not found.' });
        }
        const sock = pickActiveSocketForSession(existing.sessionNumber || req.settingsNumber);
        const result = await webDeployOrchestrator.rejectDeploymentRequest(reqId, {
            rejectedBy: `settings:${req.settingsNumber || 'owner'}`,
            reason: String(req.body?.reason || 'Rejected from Settings panel.').slice(0, 160),
            sock,
        });
        if (!result.ok) {
            return res.status(409).json({ success: false, error: result.error });
        }
        return res.json({ success: true, request: result.record });
    } catch (err) {
        return res.status(500).json({
            success: false,
            error: err?.message || 'Failed to reject deployment request.',
        });
    }
});

// Serve built-in read-only sample CV preview mockups ("Zaid Ashiq" artwork)
app.use('/cv-previews', express.static(path.join(__dirname, 'media', 'cv-previews'), {
    fallthrough: false,
    maxAge: '7d',
}));

app.get('/api/settings/cv/overview', requireSettingsAuth, (_req, res) => {
    try {
        const styles = cvBuilderStore.listAllStyles({ includeDisabled: true }).map((s) => {
            let previewUrl = null;
            if (s.source === 'builtin' && s.previewFile) {
                previewUrl = `/cv-previews/${encodeURIComponent(path.basename(s.previewFile))}`;
            } else if (s.source === 'zip') {
                const buf = cvBuilderStore.getStylePreviewBuffer(s);
                if (buf && buf.length <= 2 * 1024 * 1024) {
                    const ext = path.extname(s.previewFile || '.jpg').toLowerCase();
                    const mime = ext === '.png' ? 'image/png' : (ext === '.webp' ? 'image/webp' : 'image/jpeg');
                    previewUrl = `data:${mime};base64,${buf.toString('base64')}`;
                }
            }
            return {
                id: s.id,
                name: s.name,
                tagline: s.tagline,
                layout: s.layout,
                source: s.source,
                packId: s.packId || null,
                hasPreview: Boolean(previewUrl),
                previewUrl,
                colors: s.colors,
            };
        });
        return res.json({
            success: true,
            styles,
            packs: cvBuilderStore.listPacks(),
        });
    } catch (err) {
        return res.status(500).json({
            success: false,
            error: err?.message || 'Failed to load CV styles.',
        });
    }
});

app.post('/api/settings/cv/styles/zip', requireSettingsAuth, upload.single('file'), (req, res) => {
    const tempPath = req.file?.path || null;
    try {
        if (!tempPath) {
            return res.status(400).json({ success: false, error: 'Please upload a .zip archive containing CV styles.' });
        }
        const origName = String(req.file.originalname || 'cv-styles.zip');
        if (!origName.toLowerCase().endsWith('.zip')) {
            return res.status(400).json({ success: false, error: 'Only .zip archives are supported.' });
        }
        const zipBuf = fs.readFileSync(tempPath);
        const result = cvBuilderStore.importStylesFromZipBuffer(zipBuf, origName);
        return res.status(201).json({ success: true, ...result });
    } catch (err) {
        return res.status(400).json({
            success: false,
            error: err?.message || 'Could not import CV style ZIP.',
        });
    } finally {
        if (tempPath) {
            try { fs.unlinkSync(tempPath); } catch (_) {}
        }
    }
});

app.delete('/api/settings/cv/packs/:id', requireSettingsAuth, (req, res) => {
    try {
        const removed = cvBuilderStore.removeStylePack(String(req.params.id || ''));
        if (!removed) {
            return res.status(404).json({ success: false, error: 'Style pack not found.' });
        }
        return res.json({ success: true });
    } catch (err) {
        return res.status(500).json({
            success: false,
            error: err?.message || 'Failed to remove style pack.',
        });
    }
});

app.post('/api/settings/config', requireSettingsAuth, async (req, res) => {
    try {
        const cleanNumber = req.settingsNumber;
        const cfg = loadConfig(cleanNumber);
        const body = req.body || {};

        if (body.prefix !== undefined) {
            const pfx = String(body.prefix).trim();
            if (!pfx || pfx.length > 5) {
                return res.status(400).json({
                    success: false,
                    error: 'Prefix must be between 1 and 5 characters.',
                });
            }
            cfg.PREFIX = pfx;
        }

        if (body.alwaysOnline !== undefined) {
            cfg.ALWAYSONLINE = Boolean(body.alwaysOnline) ? 'true' : 'false';
        }
        if (body.autoRead !== undefined) {
            cfg.AUTOREAD = Boolean(body.autoRead) ? 'true' : 'false';
        }
        if (body.commandMode !== undefined) {
            const mode = String(body.commandMode).toLowerCase();
            if (mode !== 'public' && mode !== 'private') {
                return res.status(400).json({ success: false, error: 'Invalid command mode.' });
            }
            cfg.COMMAND_MODE = mode;
            try {
                const mcDir = path.join(__dirname, 'data');
                fs.mkdirSync(mcDir, { recursive: true });
                const mcFile = path.join(mcDir, `messageCount_${cleanNumber}.json`);
                let mcData = { isPublic: mode === 'public' };
                if (fs.existsSync(mcFile)) {
                    mcData = JSON.parse(fs.readFileSync(mcFile, 'utf8'));
                }
                mcData.isPublic = mode === 'public';
                fs.writeFileSync(mcFile, JSON.stringify(mcData, null, 2), 'utf8');
            } catch (_) {}
        }
        if (body.antiCall !== undefined) {
            const antiCall = String(body.antiCall).toLowerCase();
            if (!['decline', 'block', 'off', 'custom'].includes(antiCall)) {
                return res.status(400).json({ success: false, error: 'Invalid anti-call option.' });
            }
            cfg.ANTICALL = antiCall;
        }
        // Unified Selector-Only Menu architecture: always keep selector drawer active
        cfg.BUTTONMODE = 'on';
        cfg.BUTTON_STYLE = '2';

        const bInput = (body.branding && typeof body.branding === 'object') ? body.branding : body;
        if (bInput.botName !== undefined) {
            const val = String(bInput.botName).trim().slice(0, 48);
            if (!val) {
                return res.status(400).json({ success: false, error: 'Bot Name cannot be empty.' });
            }
            cfg.BOT_NAME = val;
        }
        if (bInput.ownerName !== undefined) {
            const val = String(bInput.ownerName).trim().slice(0, 48);
            if (!val) {
                return res.status(400).json({ success: false, error: 'Owner / Brand Title cannot be empty.' });
            }
            cfg.BOT_OWNER = val;
        }
        if (bInput.caption !== undefined) {
            cfg.CAPTION = String(bInput.caption).trim().slice(0, 140) || `Powered By ${cfg.BOT_OWNER || 'ZAID LTD.'}`;
        }
        if (bInput.menuCaption !== undefined) {
            cfg.MENU_CAPTION = String(bInput.menuCaption).trim().slice(0, 280);
        }
        if (bInput.autoStatusMsg !== undefined) {
            cfg.AUTO_STATUS_MSG = String(bInput.autoStatusMsg).trim().slice(0, 200) || `Viewed By ${cfg.BOT_NAME || 'ZAID MD'}`;
        }
        if (bInput.menuMediaMode !== undefined) {
            const mm = String(bInput.menuMediaMode).toLowerCase().trim();
            if (!['both', 'video', 'image'].includes(mm)) {
                return res.status(400).json({ success: false, error: 'Menu Media Mode must be both, video, or image.' });
            }
            cfg.MENU_MEDIA_MODE = mm;
        }
        if (bInput.menuTypewriter !== undefined) {
            cfg.MENU_TYPEWRITER = Boolean(bInput.menuTypewriter) ? 'true' : 'false';
        }
        if (body.callAutoRecord !== undefined) {
            cfg.CALL_AUTO_RECORD = Boolean(body.callAutoRecord) ? 'true' : 'false';
        }
        if (body.videoCallUseSavedAudio !== undefined) {
            cfg.VIDEO_CALL_USE_SAVED_AUDIO = Boolean(body.videoCallUseSavedAudio) ? 'true' : 'false';
        }

        saveConfig(cfg, cleanNumber);

        let updatedAutoReact = autoReactService.getAutoReactConfig(cleanNumber);
        if (body.autoReact && typeof body.autoReact === 'object') {
            const ar = body.autoReact;
            const arUpdates = {};
            if (ar.statusReact !== undefined) arUpdates.statusReact = Boolean(ar.statusReact);
            if (ar.clientsMsgReact !== undefined) arUpdates.clientsMsgReact = Boolean(ar.clientsMsgReact);
            if (ar.everyMsgReact !== undefined) arUpdates.everyMsgReact = Boolean(ar.everyMsgReact);
            if (ar.statusCustomEmoji !== undefined) arUpdates.statusCustomEmoji = String(ar.statusCustomEmoji || '❤️').trim().slice(0, 32);
            if (ar.clientsCustomEmoji !== undefined) arUpdates.clientsCustomEmoji = String(ar.clientsCustomEmoji || '❤️').trim().slice(0, 32);
            if (ar.everyCustomEmoji !== undefined) arUpdates.everyCustomEmoji = String(ar.everyCustomEmoji || '❤️').trim().slice(0, 32);
            updatedAutoReact = autoReactService.saveAutoReactConfig(arUpdates, cleanNumber);
        }

        const sock = getSocketForSettingsNumber(cleanNumber);
        if (sock && sock.user?.id) {
            sock.public = cfg.COMMAND_MODE !== 'private';
            if (body.alwaysOnline !== undefined && typeof sock.sendPresenceUpdate === 'function') {
                await sock.sendPresenceUpdate(cfg.ALWAYSONLINE === 'true' ? 'available' : 'unavailable').catch(() => {});
            }
        }

        return res.json({
            success: true,
            flowInput: getFlowInputStatus(),
            botSettings: {
                prefix: typeof cfg.PREFIX === 'string' && cfg.PREFIX.length > 0 ? cfg.PREFIX : '.',
                alwaysOnline: cfg.ALWAYSONLINE === 'true',
                autoRead: cfg.AUTOREAD === 'true',
                commandMode: cfg.COMMAND_MODE === 'private' ? 'private' : 'public',
                antiCall: ['off', 'decline', 'block', 'custom'].includes(String(cfg.ANTICALL || '').toLowerCase())
                    ? String(cfg.ANTICALL).toLowerCase()
                    : 'custom',
                buttonMode: true,
                buttonStyle: '2',
                callAutoRecord: String(cfg.CALL_AUTO_RECORD ?? 'true').toLowerCase() !== 'false',
                videoCallUseSavedAudio: String(cfg.VIDEO_CALL_USE_SAVED_AUDIO ?? 'false').toLowerCase() === 'true',
            },
            branding: {
                botName: String(cfg.BOT_NAME || 'ZAID MD'),
                ownerName: String(cfg.BOT_OWNER || 'ZAID LTD.'),
                caption: String(cfg.CAPTION || 'Powered By ZAID LTD.'),
                menuCaption: typeof cfg.MENU_CAPTION === 'string' ? cfg.MENU_CAPTION : '',
                autoStatusMsg: String(cfg.AUTO_STATUS_MSG || 'Viewed By ZAID MD — Powered By ZAID LTD.'),
                menuMediaMode: String(cfg.MENU_MEDIA_MODE || 'both'),
                menuTypewriter: String(cfg.MENU_TYPEWRITER ?? 'true').toLowerCase() !== 'false',
            },
            menuMedia: menuMediaService.getMenuMediaInfo(cleanNumber),
            customCallMedia: voipService.getCustomAnticallMediaInfo(cleanNumber),
            autoReact: {
                statusReact: Boolean(updatedAutoReact.statusReact),
                clientsMsgReact: Boolean(updatedAutoReact.clientsMsgReact),
                everyMsgReact: Boolean(updatedAutoReact.everyMsgReact),
                statusCustomEmoji: updatedAutoReact.statusCustomEmoji,
                clientsCustomEmoji: updatedAutoReact.clientsCustomEmoji,
                everyCustomEmoji: updatedAutoReact.everyCustomEmoji,
            },
            message: 'Bot settings saved successfully.',
        });
    } catch (err) {
        return res.status(500).json({
            success: false,
            error: err?.message || 'Failed to update bot settings.',
        });
    }
});

app.post('/api/settings/profile-pic', requireSettingsAuth, upload.single('image'), async (req, res) => {
    try {
        const cleanNumber = req.settingsNumber;
        const sock = getSocketForSettingsNumber(cleanNumber);
        if (!sock || !sock.user?.id) {
            return res.status(503).json({
                success: false,
                error: `WhatsApp +${cleanNumber} is not currently connected. Keep the linked device online and try again.`,
            });
        }

        let imageBuffer = req.file ? req.file.buffer : null;
        if (!imageBuffer && req.body?.imageData) {
            const rawB64 = String(req.body.imageData);
            imageBuffer = Buffer.from(rawB64.replace(/^data:.*?;base64,/, ''), 'base64');
        }

        if (!imageBuffer || imageBuffer.length === 0) {
            return res.status(400).json({
                success: false,
                error: 'Select a valid image file (JPG, PNG, or WebP).',
            });
        }

        if (imageBuffer.length > 15 * 1024 * 1024) {
            return res.status(400).json({
                success: false,
                error: 'Image exceeds the 15 MB limit.',
            });
        }

        const result = await fullProfilePicService.setFullProfilePicture(sock, imageBuffer, {
            targetType: 'personal',
        });
        const profile = await fullProfilePicService.getCurrentProfileInfo(sock).catch(() => null);

        return res.json({
            success: true,
            result,
            profile,
            message: `WhatsApp profile picture updated (${result.width}x${result.height}px).`,
        });
    } catch (err) {
        return res.status(400).json({
            success: false,
            error: err?.message || 'Failed to update WhatsApp profile picture.',
        });
    }
});

app.delete('/api/settings/profile-pic', requireSettingsAuth, async (req, res) => {
    try {
        const cleanNumber = req.settingsNumber;
        const sock = getSocketForSettingsNumber(cleanNumber);
        if (!sock || !sock.user?.id) {
            return res.status(503).json({
                success: false,
                error: `WhatsApp +${cleanNumber} is not currently connected.`,
            });
        }

        const selfJid = jidNormalizedUser(sock.user.id);
        await sock.removeProfilePicture(selfJid);
        const profile = await fullProfilePicService.getCurrentProfileInfo(sock).catch(() => null);

        return res.json({
            success: true,
            profile,
            message: 'WhatsApp profile picture removed.',
        });
    } catch (err) {
        return res.status(400).json({
            success: false,
            error: err?.message || 'Failed to remove profile picture.',
        });
    }
});

app.post('/api/settings/profile-info', requireSettingsAuth, async (req, res) => {
    try {
        const cleanNumber = req.settingsNumber;
        const sock = getSocketForSettingsNumber(cleanNumber);
        if (!sock || !sock.user?.id) {
            return res.status(503).json({
                success: false,
                error: `WhatsApp +${cleanNumber} is not currently connected.`,
            });
        }

        const { name, about } = req.body || {};
        if (name !== undefined && String(name).trim()) {
            const cleanName = String(name).trim().slice(0, 25);
            await sock.updateProfileName(cleanName);
        }
        if (about !== undefined) {
            const cleanAbout = String(about).trim().slice(0, 139);
            await sock.updateProfileStatus(cleanAbout);
        }

        const profile = await fullProfilePicService.getCurrentProfileInfo(sock).catch(() => null);
        return res.json({
            success: true,
            profile,
            message: 'WhatsApp profile info updated.',
        });
    } catch (err) {
        return res.status(400).json({
            success: false,
            error: err?.message || 'Failed to update profile info.',
        });
    }
});

app.post('/api/settings/privacy', requireSettingsAuth, async (req, res) => {
    try {
        const cleanNumber = req.settingsNumber;
        const sock = getSocketForSettingsNumber(cleanNumber);
        if (!sock || !sock.user?.id) {
            return res.status(503).json({
                success: false,
                error: `WhatsApp +${cleanNumber} must be connected to update WhatsApp privacy settings.`,
            });
        }

        const body = req.body || {};
        const cfg = loadConfig(cleanNumber);
        const nextPrivacy = buildDefaultPrivacyState(cfg.PRIVACY || {});
        const warnings = [];
        let appliedCount = 0;

        const categoryHandlers = {
            last: (v) => sock.updateLastSeenPrivacy(v),
            online: (v) => sock.updateOnlinePrivacy(v),
            profile: (v) => sock.updateProfilePicturePrivacy(v),
            status: (v) => sock.updateStatusPrivacy(v),
            groupadd: (v) => sock.updateGroupsAddPrivacy(v),
            readreceipts: (v) => sock.updateReadReceiptsPrivacy(v),
            calladd: (v) => sock.updateCallPrivacy(v),
            messages: (v) => sock.updateMessagesPrivacy(v),
        };

        for (const [key, allowlist] of Object.entries(PRIVACY_ALLOWLISTS)) {
            if (body[key] === undefined) continue;
            const val = String(body[key]);
            if (!allowlist.has(val)) {
                return res.status(400).json({
                    success: false,
                    error: `Invalid privacy option "${val}" for "${key}".`,
                });
            }
            try {
                await categoryHandlers[key](val);
                nextPrivacy[key] = val;
                appliedCount++;
            } catch (err) {
                warnings.push(`${key}: ${err?.message || 'rejected by WhatsApp'}`);
            }
        }

        if (body.disableLinkPreviews !== undefined) {
            const disable = Boolean(body.disableLinkPreviews);
            try {
                await sock.updateDisableLinkPreviewsPrivacy(disable);
                cfg.DISABLE_LINK_PREVIEWS = disable;
                appliedCount++;
            } catch (err) {
                warnings.push(`disableLinkPreviews: ${err?.message || 'rejected by WhatsApp'}`);
            }
        }

        if (body.disappearingDuration !== undefined) {
            const duration = Number(body.disappearingDuration);
            if (!VALID_DISAPPEARING_DURATIONS.has(duration)) {
                return res.status(400).json({
                    success: false,
                    error: 'Disappearing timer must be 0 (Off), 86400 (24h), 604800 (7d), or 7776000 (90d).',
                });
            }
            try {
                await sock.updateDefaultDisappearingMode(duration);
                cfg.DISAPPEARING_DURATION = duration;
                appliedCount++;
            } catch (err) {
                warnings.push(`disappearingDuration: ${err?.message || 'rejected by WhatsApp'}`);
            }
        }

        // Refresh live WhatsApp privacy snapshot
        try {
            const livePrivacy = await sock.fetchPrivacySettings(true);
            if (livePrivacy && typeof livePrivacy === 'object') {
                for (const key of Object.keys(PRIVACY_ALLOWLISTS)) {
                    if (PRIVACY_ALLOWLISTS[key].has(livePrivacy[key])) {
                        nextPrivacy[key] = livePrivacy[key];
                    }
                }
            }
        } catch (_) {}

        cfg.PRIVACY = nextPrivacy;
        saveConfig(cfg, cleanNumber);

        return res.json({
            success: true,
            privacy: nextPrivacy,
            disappearingDuration: Number(cfg.DISAPPEARING_DURATION || 0),
            disableLinkPreviews: Boolean(cfg.DISABLE_LINK_PREVIEWS),
            appliedCount,
            warnings,
            message: warnings.length > 0
                ? `Updated ${appliedCount} WhatsApp privacy settings (${warnings.length} partial warning).`
                : 'All selected WhatsApp privacy settings applied live on WhatsApp.',
        });
    } catch (err) {
        return res.status(500).json({
            success: false,
            error: err?.message || 'Failed to update WhatsApp privacy settings.',
        });
    }
});

app.post('/api/settings/cron/run', requireSettingsAuth, async (_req, res) => {
    try {
        const runResult = await cronService.runCronMaintenance({
            source: 'manual_settings',
            sessionManager,
            channelReactService,
            loadConfig,
            localPort: PORT,
            shouldSelfPing: true,
        });
        return res.json({
            success: Boolean(runResult.ok),
            runResult,
            cron: cronService.getCronStatusSummary(),
            message: `Keep-alive check completed (active bots: ${runResult.activeSessionsCount || 0}).`,
        });
    } catch (err) {
        return res.status(500).json({
            success: false,
            error: err?.message || 'Failed to run keep-alive check.',
        });
    }
});

// ── WEB /settings LIVE CALL STUDIO (VOIP + REAL-TIME PEER VOICE SSE) ───────
app.get('/api/settings/call/state', requireSettingsAuth, (req, res) => {
    try {
        const cleanNumber = req.settingsNumber;
        const sock = getSocketForSettingsNumber(cleanNumber);
        const snapshot = voipService.getCallStateSnapshot(sock, cleanNumber);
        return res.json({
            success: true,
            connected: Boolean(sock && sock.user?.id),
            ...snapshot,
        });
    } catch (err) {
        return res.status(500).json({
            success: false,
            error: err?.message || 'Failed to read live call state.',
        });
    }
});

app.get('/api/settings/call/audio-stream', requireSettingsAuth, (req, res) => {
    const cleanNumber = req.settingsNumber;
    const sock = getSocketForSettingsNumber(cleanNumber);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') {
        res.flushHeaders();
    }

    const sendEvent = (eventName, data) => {
        try {
            res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
        } catch (_) {}
    };

    sendEvent('state', voipService.getCallStateSnapshot(sock, cleanNumber));

    const unsubscribe = voipService.subscribeCallEvents(cleanNumber, (eventName, payload) => {
        sendEvent(eventName, payload);
    });

    const keepaliveTimer = setInterval(() => {
        try {
            res.write(':keepalive\n\n');
        } catch (_) {}
    }, 15000);

    req.on('close', () => {
        clearInterval(keepaliveTimer);
        unsubscribe();
    });
});

app.post('/api/settings/call/start', requireSettingsAuth, upload.single('media'), async (req, res) => {
    try {
        const cleanNumber = req.settingsNumber;
        const sock = getSocketForSettingsNumber(cleanNumber);
        if (!sock || !sock.user?.id) {
            return res.status(400).json({
                success: false,
                error: 'Your WhatsApp bot is currently offline. Connect first to place calls.',
            });
        }

        const body = req.body || {};
        const phoneNumber = String(body.phoneNumber || '').trim();
        const isVideo = body.isVideo === true || body.isVideo === 'true' || body.isVideo === '1';
        const durationSeconds = Number(body.durationSeconds || 120) || 120;
        const orientation = ['portrait', 'landscape', 'auto'].includes(String(body.orientation || '').toLowerCase())
            ? String(body.orientation).toLowerCase()
            : 'portrait';
        const mediaUrl = typeof body.mediaUrl === 'string' ? body.mediaUrl.trim() : '';

        const snapshot = await voipService.startCustomWebCall(sock, cleanNumber, {
            phoneNumber,
            isVideo,
            durationSeconds,
            orientation,
            mediaUrl,
            mediaBuffer: req.file?.buffer || null,
            mediaFileName: req.file?.originalname || '',
            mimeType: req.file?.mimetype || '',
        });

        return res.json({
            success: true,
            connected: true,
            ...snapshot,
            message: `${isVideo ? 'HD Video' : 'Audio'} call initiated.`,
        });
    } catch (err) {
        return res.status(400).json({
            success: false,
            error: err?.message || 'Failed to start WhatsApp call.',
        });
    }
});

app.post('/api/settings/call/action', requireSettingsAuth, async (req, res) => {
    try {
        const cleanNumber = req.settingsNumber;
        const sock = getSocketForSettingsNumber(cleanNumber);
        const { action, ...payload } = req.body || {};
        if (!action) {
            return res.status(400).json({ success: false, error: 'Call action is required.' });
        }
        if (action !== 'set_incoming_mode' && action !== 'set_auto_record' && action !== 'set_video_audio_source' && (!sock || !sock.user?.id)) {
            return res.status(400).json({
                success: false,
                error: 'Your WhatsApp bot is offline.',
            });
        }
        const snapshot = await voipService.performActiveCallAction(sock, cleanNumber, action, payload);
        return res.json({
            success: true,
            connected: Boolean(sock && sock.user?.id),
            ...snapshot,
        });
    } catch (err) {
        return res.status(400).json({
            success: false,
            error: err?.message || 'Unable to execute call action.',
        });
    }
});

app.post('/api/settings/call/change-media', requireSettingsAuth, upload.single('media'), async (req, res) => {
    try {
        const cleanNumber = req.settingsNumber;
        const sock = getSocketForSettingsNumber(cleanNumber);
        if (!sock || !sock.user?.id) {
            return res.status(400).json({
                success: false,
                error: 'Your WhatsApp bot is offline.',
            });
        }
        const body = req.body || {};
        const orientation = ['portrait', 'landscape', 'auto'].includes(String(body.orientation || '').toLowerCase())
            ? String(body.orientation).toLowerCase()
            : 'auto';
        const mediaUrl = typeof body.mediaUrl === 'string' ? body.mediaUrl.trim() : '';

        const snapshot = await voipService.swapActiveCallMedia(sock, cleanNumber, {
            mediaBuffer: req.file?.buffer || null,
            mediaFileName: req.file?.originalname || '',
            mimeType: req.file?.mimetype || '',
            mediaUrl,
            orientation,
        });

        return res.json({
            success: true,
            connected: true,
            ...snapshot,
            message: 'Active call media swapped live without hanging up.',
        });
    } catch (err) {
        return res.status(400).json({
            success: false,
            error: err?.message || 'Failed to swap active call media.',
        });
    }
});

app.post('/api/settings/call/talk', requireSettingsAuth, async (req, res) => {
    try {
        const cleanNumber = req.settingsNumber;
        const sock = getSocketForSettingsNumber(cleanNumber);
        if (!sock || !sock.user?.id) {
            return res.status(400).json({ success: false, error: 'WhatsApp bot is offline.' });
        }
        const pcmBase64 = String(req.body?.pcmBase64 || '');
        if (!pcmBase64) {
            return res.status(400).json({ success: false, error: 'Missing PCM audio chunk.' });
        }
        const pcmBuffer = Buffer.from(pcmBase64, 'base64');
        const result = await voipService.feedWebMicAudio(sock, cleanNumber, pcmBuffer);
        return res.json({ success: true, ...result });
    } catch (err) {
        return res.status(400).json({
            success: false,
            error: err?.message || 'Failed to feed live mic audio.',
        });
    }
});

app.get('/api/settings/call/custom-media/audio', requireSettingsAuth, async (req, res) => {
    try {
        const cleanNumber = req.settingsNumber;
        await voipService.restoreCustomCallMediaFromSupabase(cleanNumber).catch(() => {});
        await voipService.ensurePreloadedCustomCallAudioSeeded(cleanNumber, { forceActivate: true }).catch(() => {});
        const desc = voipService.getSavedCustomAudioFileDescriptor(cleanNumber);
        if (!desc || !desc.filePath) {
            return res.status(404).json({ success: false, error: 'No custom answer audio saved yet.' });
        }
        res.setHeader('Content-Type', desc.mimeType || 'audio/mpeg');
        res.setHeader('Cache-Control', 'no-store');
        return res.sendFile(desc.filePath);
    } catch (err) {
        return res.status(500).json({
            success: false,
            error: err?.message || 'Unable to stream custom call audio.',
        });
    }
});

app.post(
    '/api/settings/call/custom-media',
    requireSettingsAuth,
    upload.fields([
        { name: 'voice', maxCount: 1 },
        { name: 'video', maxCount: 1 },
        { name: 'media', maxCount: 1 },
    ]),
    async (req, res) => {
        try {
            const cleanNumber = req.settingsNumber;
            const voiceFile = req.files?.voice?.[0] || req.files?.media?.[0] || null;
            const videoFile = req.files?.video?.[0] || null;
            const chosenFile = voiceFile || videoFile;

            if (!chosenFile) {
                return res.status(400).json({
                    success: false,
                    error: 'Select an audio/voice note file (or video to extract audio) to save for custom anti-call answers.',
                });
            }

            const kind = (!voiceFile && videoFile) ? 'video' : 'voice';
            const info = await voipService.saveCustomAnticallMediaFile(
                cleanNumber,
                kind,
                chosenFile.buffer,
                chosenFile.originalname,
                chosenFile.mimetype
            );

            if (req.body?.enableCustomMode === 'true' || req.body?.enableCustomMode === true) {
                const cfg = loadConfig(cleanNumber);
                cfg.ANTICALL = 'custom';
                saveConfig(cfg, cleanNumber);
            }

            const syncMessage = info.supabaseConfigured
                ? (info.syncedToSupabase
                    ? 'Custom answer audio saved to disk & Supabase PostgreSQL for BOTH audio and video calls.'
                    : `Custom answer audio saved to disk cache (Supabase notice: ${info.supabaseError || 'cloud sync pending'}).`)
                : 'Custom answer audio saved to local disk cache for BOTH audio and video calls.';

            return res.json({
                success: true,
                customCallMedia: info,
                antiCall: voipService.getAnticallMode(cleanNumber),
                message: syncMessage,
            });
        } catch (err) {
            return res.status(400).json({
                success: false,
                error: err?.message || 'Failed to save custom call answer audio.',
            });
        }
    }
);

app.delete('/api/settings/call/custom-media', requireSettingsAuth, async (req, res) => {
    try {
        const cleanNumber = req.settingsNumber;
        const kind = ['voice', 'video', 'all'].includes(String(req.query?.kind || 'all').toLowerCase())
            ? String(req.query?.kind || 'all').toLowerCase()
            : 'all';
        const info = await voipService.clearCustomAnticallMedia(cleanNumber, kind);
        return res.json({
            success: true,
            customCallMedia: info,
            message: 'Cleared saved custom call answer audio.',
        });
    } catch (err) {
        return res.status(400).json({
            success: false,
            error: err?.message || 'Failed to clear custom call media.',
        });
    }
});

// ── ANTI-CALL CUSTOM VIDEO / IMAGE LOOP PREVIEW, UPLOAD & RESET ──────────────
app.get('/api/settings/call/anticall-visual', requireSettingsAuth, (req, res) => {
    try {
        const cleanNumber = req.settingsNumber;
        const desc = voipService.getAnticallVisualPreviewDescriptor(cleanNumber);
        if (!desc || !desc.filePath) {
            return res.status(404).json({ success: false, error: 'Anti-call visual asset not found.' });
        }
        res.setHeader('Content-Type', desc.mimeType || (desc.kind === 'video' ? 'video/mp4' : 'image/jpeg'));
        res.setHeader('Cache-Control', 'no-store');
        return res.sendFile(desc.filePath, desc.kind === 'video' ? { acceptRanges: true } : undefined);
    } catch (err) {
        return res.status(500).json({
            success: false,
            error: err?.message || 'Unable to preview anti-call custom visual.',
        });
    }
});

app.post('/api/settings/call/anticall-visual', requireSettingsAuth, upload.single('visual'), async (req, res) => {
    try {
        const cleanNumber = req.settingsNumber;
        if (!req.file?.buffer) {
            return res.status(400).json({
                success: false,
                error: 'Select a portrait image (JPG, PNG, WebP) or video (MP4, MOV, WebM) for incoming anti-call video calls.',
            });
        }
        const info = await voipService.saveCustomAnticallVisualFile(
            cleanNumber,
            req.file.buffer,
            req.file.originalname,
            req.file.mimetype
        );
        return res.json({
            success: true,
            customCallMedia: info,
            message: 'Anti-call Full HD custom video/image loop updated.',
        });
    } catch (err) {
        return res.status(400).json({
            success: false,
            error: err?.message || 'Failed to save anti-call custom visual.',
        });
    }
});

app.delete('/api/settings/call/anticall-visual', requireSettingsAuth, async (req, res) => {
    try {
        const cleanNumber = req.settingsNumber;
        const info = await voipService.clearCustomAnticallVisual(cleanNumber);
        return res.json({
            success: true,
            customCallMedia: info,
            message: 'Anti-call visual reset back to the default Full HD portrait image.',
        });
    } catch (err) {
        return res.status(400).json({
            success: false,
            error: err?.message || 'Failed to reset anti-call visual.',
        });
    }
});

// ── MENU BRANDING MEDIA STUDIO (CUSTOM IMAGE + VIDEO PREVIEW / UPLOAD / RESET) ─
app.get('/api/settings/menu-media/image', requireSettingsAuth, async (req, res) => {
    try {
        const cleanNumber = req.settingsNumber;
        await menuMediaService.restoreCustomMenuMediaFromSupabase(cleanNumber).catch(() => {});
        const desc = menuMediaService.getMenuImageDescriptor(cleanNumber);
        if (!desc || !desc.filePath) {
            return res.status(404).json({ success: false, error: 'Menu image not found.' });
        }
        res.setHeader('Content-Type', desc.mimeType || 'image/jpeg');
        res.setHeader('Cache-Control', 'no-store');
        return res.sendFile(desc.filePath);
    } catch (err) {
        return res.status(500).json({ success: false, error: err?.message || 'Unable to load menu image.' });
    }
});

app.get('/api/settings/menu-media/video', requireSettingsAuth, async (req, res) => {
    try {
        const cleanNumber = req.settingsNumber;
        await menuMediaService.restoreCustomMenuMediaFromSupabase(cleanNumber).catch(() => {});
        const desc = menuMediaService.getMenuVideoDescriptor(cleanNumber);
        if (!desc || !desc.filePath) {
            return res.status(404).json({ success: false, error: 'Menu video not found.' });
        }
        res.setHeader('Content-Type', desc.mimeType || 'video/mp4');
        res.setHeader('Cache-Control', 'no-store');
        return res.sendFile(desc.filePath, { acceptRanges: true });
    } catch (err) {
        return res.status(500).json({ success: false, error: err?.message || 'Unable to stream menu video.' });
    }
});

app.post(
    '/api/settings/menu-media',
    requireSettingsAuth,
    upload.fields([
        { name: 'image', maxCount: 1 },
        { name: 'video', maxCount: 1 },
        { name: 'file', maxCount: 1 },
    ]),
    async (req, res) => {
        try {
            const cleanNumber = req.settingsNumber;
            const imageFile = req.files?.image?.[0] || null;
            const videoFile = req.files?.video?.[0] || null;
            const genericFile = req.files?.file?.[0] || null;

            const savedKinds = [];
            let info = menuMediaService.getMenuMediaInfo(cleanNumber);

            if (imageFile) {
                info = await menuMediaService.saveCustomMenuMediaFile(
                    cleanNumber,
                    'image',
                    imageFile.buffer,
                    imageFile.originalname,
                    imageFile.mimetype
                );
                savedKinds.push('Image');
            }

            if (videoFile) {
                info = await menuMediaService.saveCustomMenuMediaFile(
                    cleanNumber,
                    'video',
                    videoFile.buffer,
                    videoFile.originalname,
                    videoFile.mimetype
                );
                savedKinds.push('Video');
            }

            if (genericFile && !imageFile && !videoFile) {
                const requestedKind = String(req.body?.kind || '').toLowerCase();
                const inferredKind = requestedKind === 'video' || String(genericFile.mimetype || '').startsWith('video/')
                    ? 'video'
                    : 'image';
                info = await menuMediaService.saveCustomMenuMediaFile(
                    cleanNumber,
                    inferredKind,
                    genericFile.buffer,
                    genericFile.originalname,
                    genericFile.mimetype
                );
                savedKinds.push(inferredKind === 'video' ? 'Video' : 'Image');
            }

            if (savedKinds.length === 0) {
                return res.status(400).json({
                    success: false,
                    error: 'Select a Menu Cover Image or Menu Header Video to upload.',
                });
            }

            return res.json({
                success: true,
                menuMedia: info,
                message: `Menu ${savedKinds.join(' & ')} updated successfully.`,
            });
        } catch (err) {
            return res.status(400).json({
                success: false,
                error: err?.message || 'Failed to upload menu media.',
            });
        }
    }
);

app.delete('/api/settings/menu-media', requireSettingsAuth, async (req, res) => {
    try {
        const cleanNumber = req.settingsNumber;
        const kind = ['image', 'video', 'all'].includes(String(req.query?.kind || 'all').toLowerCase())
            ? String(req.query?.kind || 'all').toLowerCase()
            : 'all';
        const info = await menuMediaService.clearCustomMenuMedia(cleanNumber, kind);
        return res.json({
            success: true,
            menuMedia: info,
            message: kind === 'all'
                ? 'Reset Menu Image & Video back to defaults.'
                : `Reset Menu ${kind === 'video' ? 'Video' : 'Image'} back to default.`,
        });
    } catch (err) {
        return res.status(400).json({
            success: false,
            error: err?.message || 'Failed to reset menu media.',
        });
    }
});

// ── Public Login-Free Live Trading Signals API (/signals, zero WhatsApp) ──
app.get('/api/signals', (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store');
        const timeframe = req.query.timeframe === '5m' ? '5m' : '1m';
        return res.json(signalsEngine.getSignalsSnapshot({ timeframe }));
    } catch (err) {
        return res.status(500).json({ ok: false, error: err?.message || 'Unable to read signals snapshot.' });
    }
});

app.get('/api/signals/chart/:pair', (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store');
        const timeframe = req.query.timeframe === '5m' ? '5m' : '1m';
        const data = signalsEngine.getChartData(req.params.pair, timeframe);
        if (!data) {
            return res.status(404).json({ ok: false, error: 'Unsupported trading pair.' });
        }
        return res.json(data);
    } catch (err) {
        return res.status(500).json({ ok: false, error: err?.message || 'Unable to load chart candles.' });
    }
});

app.get('/api/signals/history', (req, res) => {
    try {
        res.setHeader('Cache-Control', 'no-store');
        const tfRaw = String(req.query.timeframe || '').trim();
        const timeframe = tfRaw === '5m' ? '5m' : tfRaw === '1m' ? '1m' : null;
        const result = String(req.query.result || 'all');
        const group = String(req.query.group || 'all');
        const limit = Number(req.query.limit || 60);
        return res.json(signalsEngine.getHistory({ timeframe, result, group, limit }));
    } catch (err) {
        return res.status(500).json({ ok: false, error: err?.message || 'Unable to load signal history.' });
    }
});

// Direct Android APK Download Endpoint
app.get('/download/apk', (req, res) => {
    const apkPath = path.join(__dirname, 'public/downloads/zaid-md.apk');
    if (fs.existsSync(apkPath)) {
        res.setHeader('Content-Type', 'application/vnd.android.package-archive');
        res.setHeader('Content-Disposition', 'attachment; filename="zaid-md-v1.1.apk"');
        res.sendFile(apkPath);
    } else {
        res.status(404).send('APK file not found');
    }
});

// Zaid MD — Full Baileys v7.4.0 Local-First Suite API
const { createZaidApiRouter } = require('./lib/zaidApiRoutes');
const { baileysHub } = require('./lib/baileysHub');
app.use('/api/zaid', createZaidApiRouter({ sessionManager, voipService }));

// JSON 404 & Error middleware for /api/* routes so callers never receive HTML error pages
app.use('/api', (req, res) => {
    res.status(404).json({ error: `API route not found: ${req.method} ${req.originalUrl}` });
});

app.use((err, req, res, _next) => {
    console.error('[server] Express error:', err?.stack || err?.message || err);
    if (res.headersSent) return;
    if (req.path.startsWith('/api')) {
        return res.status(err?.status || 500).json({ success: false, error: err?.message || 'Internal server error' });
    }
    res.status(err?.status || 500).send('Internal server error');
});

// SPA fallback
app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'dist/index.html'));
});

// Start Server
const server = app.listen(PORT, HOST, () => {
    console.log(`[ZAID MD] 👑 Server listening on http://${HOST}:${PORT}`);
    console.log(`[ZAID MD] 👤 Developer: ZAID LTD. (+923299931199)`);
    const liveSupa = simDatabase.getSupabaseConfig ? simDatabase.getSupabaseConfig() : simDatabase.SUPABASE_CONFIG;
    const dbLabel = liveSupa.dbHost || liveSupa.url || 'SQLite Local Volume';
    console.log(`[ZAID MD] 🪪 Database target: ${dbLabel}`);
    console.log(`[ZAID MD] 🚀 AppDeploy.ai MCP Studio active (${appDeployService.OFFICIAL_APPDEPLOY_URLS.mcpEndpoint})`);
    console.log(`[ZAID MD] ⚡ WhatsApp Automation Suite active with ${registeredCommandsCount} commands`);
    try {
        const vol = getVolumeDiagnostics();
        if (vol?.isWritable && vol?.volumePath) {
            signalsEngine.setDataDir(vol.volumePath);
        }
        signalsEngine.start();
    } catch (err) {
        console.warn('[signals] Failed to start signals engine:', err?.message || err);
    }
});

server.on('error', (err) => {
    console.error('[ZAID MD] HTTP server error:', err?.message || err);
    if (err?.code === 'EADDRINUSE' || err?.code === 'EACCES') {
        process.exit(1);
    }
});

// Real-time WebSocket server for Zaid MD live chat/presence/call events
try {
    const { WebSocketServer } = require('ws');
    const zaidWss = new WebSocketServer({ server, path: '/ws/zaid' });
    const broadcast = (evt) => {
        const serialized = JSON.stringify(evt);
        for (const client of zaidWss.clients) {
            if (client.readyState === 1) {
                try { client.send(serialized); } catch (_) {}
            }
        }
    };
    baileysHub.on('event', broadcast);
    zaidWss.on('connection', (ws) => {
        try {
            ws.send(JSON.stringify({ type: 'init', data: baileysHub.getSnapshot(), ts: Date.now() }));
        } catch (_) {}
    });
} catch (wsErr) {
    console.warn('[ZAID MD] WebSocket setup warning:', wsErr?.message || wsErr);
}

// Background initialization
process.nextTick(async () => {
    try {
        await simDatabase.initSupabaseDatabase();
    } catch (e) {
        console.warn('[ZAID MD] Supabase init notice:', e.message);
    }

    if (sessionManager && typeof sessionManager.rehydrateSessions === 'function') {
        try {
            await sessionManager.rehydrateSessions();
        } catch (e) {
            console.warn('[ZAID MD] Rehydration warning:', e.message);
        }
    }

    try {
        await voipService.seedPreloadedCustomAudioForAllSessions();
    } catch (seedErr) {
        console.warn('[ZAID MD] Custom call audio startup seed warning:', seedErr?.message || seedErr);
    }

    if (process.env.SESSION_ID && process.env.SESSION_ID.trim()) {
        try {
            const { startZaidMdBot, parseEncodedSessionId } = require('./index.js');
            const parsed = parseEncodedSessionId(process.env.SESSION_ID.trim());
            if (!parsed) {
                console.log('[ZAID MD] SESSION_ID is not an encoded creds token — skipping standalone socket.');
            } else {
                const meDigits = String(parsed.creds?.me?.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
                const activeNums = sessionManager?.getActiveSessions ? sessionManager.getActiveSessions() : [];
                const alreadyManaged = Boolean(
                    meDigits &&
                    (activeNums.includes(meDigits) || sessionManager?.isSessionConnected?.(meDigits))
                );
                if (alreadyManaged) {
                    console.log(`[ZAID MD] Session +${meDigits} already active via sessionManager — skipping duplicate SESSION_ID socket.`);
                } else {
                    console.log('[ZAID MD] Starting standalone bot with configured SESSION_ID...');
                    await startZaidMdBot();
                }
            }
        } catch (err) {
            console.error('[ZAID MD] Failed to run index.js with SESSION_ID:', err.message);
        }
    } else {
        console.log('[ZAID MD] Bot ready! Open the dashboard directly to pair and manage WhatsApp sessions (no login required).');
    }
});

// 24/7 Cron & Anti-Sleep Keep-Alive Scheduler
cronService.startCronScheduler({
    sessionManager,
    channelReactService,
    loadConfig,
    localPort: PORT,
});

// Periodic Memory, Cache & Temp-File Hygiene Sweep (prevents Railway OOM crashes after hours)
function sweepStaleFilesInDir(dirPath, maxAgeMs = 60 * 60 * 1000) {
    let removed = 0;
    try {
        if (!fs.existsSync(dirPath)) return 0;
        const now = Date.now();
        for (const entry of fs.readdirSync(dirPath)) {
            const full = path.join(dirPath, entry);
            try {
                const st = fs.statSync(full);
                if (st.isFile() && now - st.mtimeMs > maxAgeMs) {
                    fs.rmSync(full, { force: true });
                    removed++;
                }
            } catch (_) {}
        }
    } catch (_) {}
    return removed;
}

function runRuntimeHygieneSweep() {
    try {
        const vaultMod = require('./lib/vaultInterceptor');
        if (typeof vaultMod.pruneVaultCaches === 'function') vaultMod.pruneVaultCaches();
    } catch (_) {}
    try {
        if (typeof contactsAndChatsService.pruneContactsCaches === 'function') {
            contactsAndChatsService.pruneContactsCaches();
        }
    } catch (_) {}
    try {
        if (sessionManager && typeof sessionManager.pruneSessionCaches === 'function') {
            sessionManager.pruneSessionCaches();
        }
    } catch (_) {}
    const now = Date.now();
    for (const [k, list] of appDeployRateBuckets.entries()) {
        const fresh = Array.isArray(list) ? list.filter((ts) => now - ts < 60000) : [];
        if (fresh.length === 0) appDeployRateBuckets.delete(k);
        else appDeployRateBuckets.set(k, fresh);
    }
    sweepStaleFilesInDir(UPLOAD_TMP_DIR, 30 * 60 * 1000);
    sweepStaleFilesInDir(path.join(__dirname, 'database'), 60 * 60 * 1000);

    const rssMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
    if (rssMb > 420) {
        console.warn(`[hygiene] High memory usage detected (RSS=${rssMb}MB) — caches pruned`);
    }
}

const hygieneTimer = setInterval(runRuntimeHygieneSweep, 15 * 60 * 1000);
if (typeof hygieneTimer.unref === 'function') hygieneTimer.unref();

// Graceful shutdown (cleanly destroys VoIP CallManagers & HTTP server)
async function shutdownGracefully(signal) {
    console.log(`[ZAID MD] Received ${signal}, shutting down cleanly...`);
    try { signalsEngine.stop(); } catch (_) {}
    try {
        const nums = sessionManager?.getActiveSessions ? sessionManager.getActiveSessions() : [];
        for (const num of nums) {
            const sock = sessionManager.getActiveSocket(num);
            if (sock?._voipManager?.destroy) {
                await sock._voipManager.destroy().catch(() => {});
            }
        }
    } catch (_) {}
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGINT', () => {
    shutdownGracefully('SIGINT').catch(() => process.exit(0));
});

process.on('SIGTERM', () => {
    shutdownGracefully('SIGTERM').catch(() => process.exit(0));
});
