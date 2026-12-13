'use strict';

/**
 * Unified Variables Manager Service (Dashboard + WhatsApp .variable Command)
 * Manages all Boolean Toggles, Default Bot Identity, Automation, Cloud/Database, and Custom Variables
 * Syncs across data/config.json, session config_<sid>.json, process.env, and env.z.env
 *
 * Supports full interactive button management in WhatsApp (.variable) for ALL variables
 * including default/system variables, with zero caption/footer on button messages.
 */

const fs = require('fs');
const path = require('path');
const { DATA_DIR, CONFIG_PATH, ROOT_DIR } = require('./storagePaths');
const { loadConfig, saveConfig } = require('./config');

const { sendButtonMessage } = require('./buttonHelper');

const ENV_FILE_PATH = path.join(ROOT_DIR, 'env.z.env');
const SENSITIVE_SECRET_KEY_REGEX = /(?:API_KEY|SECRET_KEY|SERVICE_ROLE|ANON_KEY|PUBLISHABLE_KEY|PASSWORD|PGPASSWORD|DATABASE_URL|SUPABASE_DB_URL|MONGO_URI|REDIS_URL|CRON_SECRET)/i;
const SENSITIVE_DISPLAY_KEY_REGEX = /(?:KEY|SECRET|PASSWORD|PASS|TOKEN|DATABASE_URL|DB_URL|URI|SESSION_ID)/i;

function isSensitiveSecretKey(key) {
    return SENSITIVE_SECRET_KEY_REGEX.test(String(key || '').trim());
}

function isSensitiveDisplayKey(key) {
    return SENSITIVE_DISPLAY_KEY_REGEX.test(String(key || '').trim());
}

// Complete catalog of managed variables (Boolean + Default/System Variables)
// Note: Presence variables (ALWAYSONLINE, AUTOTYPE, AUTORECORD, AUTORECORDTYPE) are OFF ('false') by default
// so the bot never shows typing..., recording..., or online presence to anyone.
const VARIABLE_DEFINITIONS = [
    // ── Boolean / Toggle Variables ──
    {
        key: 'ALWAYSONLINE',
        label: '24/7 Always Online Presence',
        category: 'WhatsApp Presence & Automation',
        type: 'boolean',
        defaultValue: 'false',
        description: 'Stealth mode: OFF by default so bot never shows online presence'
    },
    {
        key: 'AUTOTYPE',
        label: 'Auto-Typing Presence Indicator',
        category: 'WhatsApp Presence & Automation',
        type: 'boolean',
        defaultValue: 'false',
        description: 'Stealth mode: OFF by default so bot never shows typing...'
    },
    {
        key: 'AUTORECORD',
        label: 'Auto-Recording Presence Indicator',
        category: 'WhatsApp Presence & Automation',
        type: 'boolean',
        defaultValue: 'false',
        description: 'Stealth mode: OFF by default so bot never shows recording...'
    },
    {
        key: 'AUTORECORDTYPE',
        label: 'Hybrid Typing + Recording Presence',
        category: 'WhatsApp Presence & Automation',
        type: 'boolean',
        defaultValue: 'false',
        description: 'Stealth mode: OFF by default so bot never shows presence'
    },
    {
        key: 'AUTOREAD',
        label: 'Auto-Read Incoming Messages',
        category: 'WhatsApp Presence & Automation',
        type: 'boolean',
        defaultValue: 'true',
        description: 'Automatically mark incoming messages as read'
    },
    {
        key: 'AUTO_STATUS_REACT',
        label: 'Auto-React to WhatsApp Statuses',
        category: 'WhatsApp Status',
        type: 'boolean',
        defaultValue: 'true',
        description: 'Automatically react to contacts WhatsApp status updates'
    },
    {
        key: 'AUTO_STATUS_REPLY',
        label: 'Auto-Reply to WhatsApp Statuses',
        category: 'WhatsApp Status',
        type: 'boolean',
        defaultValue: 'true',
        description: 'Automatically send status reply message when viewing statuses'
    },
    {
        key: 'STATUS_UPLOADER_ENABLED',
        label: 'WhatsApp Status Stories Uploader',
        category: 'WhatsApp Status',
        type: 'boolean',
        defaultValue: 'true',
        description: 'Enable .status command and dashboard status story uploader'
    },
    {
        key: 'STATUS_VOICE_NOTE_ENABLED',
        label: 'Direct Audio-to-Voice Note PTT Status',
        category: 'WhatsApp Status',
        type: 'boolean',
        defaultValue: 'true',
        description: 'Convert audio files into Opus Voice Notes on WhatsApp Status'
    },
    {
        key: 'BUTTONMODE',
        label: 'Interactive Button Messenger Mode',
        category: 'WhatsApp Presence & Automation',
        type: 'boolean',
        defaultValue: 'true',
        description: 'Enable interactive native flow buttons in bot responses'
    },
    {
        key: 'ANTICALL',
        label: 'Anti-Call Protection Guard',
        category: 'WhatsApp Presence & Automation',
        type: 'boolean',
        defaultValue: 'true',
        description: 'Automatically decline incoming WhatsApp voice/video calls'
    },
    {
        key: 'VOIP_INCOMING_MODE',
        label: 'Incoming Call Mode (When Anti-Call Off)',
        category: 'WhatsApp Presence & Automation',
        type: 'string',
        defaultValue: 'menu',
        buttonPresets: [
            { label: 'Interactive Accept/Reject Menu', value: 'menu' },
            { label: 'Auto-Answer Default Audio', value: 'auto' },
            { label: 'Outgoing Calls Only', value: 'outgoing' }
        ],
        description: 'How incoming calls behave when Anti-Call is off (menu | auto | outgoing)'
    },
    {
        key: 'CHATBOT_ENABLED',
        label: 'ChatGPT Auto-Reply Chatbot',
        category: 'WhatsApp Presence & Automation',
        type: 'boolean',
        defaultValue: 'false',
        description: 'Automatic AI/ChatGPT replies to messages (OFF by default)'
    },
    {
        key: 'AUTOREPLY_ENABLED',
        label: 'First-Message DM Auto-Reply',
        category: 'WhatsApp Presence & Automation',
        type: 'boolean',
        defaultValue: 'false',
        description: 'Send automatic away message on first DM (OFF by default)'
    },
    {
        key: 'AUTO_REAUTH_ENABLED',
        label: 'Zero-Logout Session Auto-Reauth',
        category: 'Cloud & Session Persistence',
        type: 'boolean',
        defaultValue: 'true',
        description: 'Automatically reconnect sessions without logging out'
    },
    {
        key: 'NEVER_AUTO_LOGOUT',
        label: 'Never Auto-Logout Sessions',
        category: 'Cloud & Session Persistence',
        type: 'boolean',
        defaultValue: 'true',
        description: 'Prevent automatic deletion of sessions on disconnect or 401'
    },

    // ── Default Bot Identity & Behaviour Variables (With Button Presets) ──
    {
        key: 'BOT_NAME',
        label: 'Bot Name',
        category: 'Bot Identity & Behaviour',
        type: 'string',
        defaultValue: 'Dani MD',
        buttonPresets: [
            { label: 'Default (Dani MD)', value: 'Dani MD' },
            { label: 'Dani MD', value: 'Dani MD' }
        ],
        description: 'Display name of the WhatsApp bot suite'
    },
    {
        key: 'BOT_OWNER',
        label: 'Bot Owner Name',
        category: 'Bot Identity & Behaviour',
        type: 'string',
        defaultValue: 'Dani MD',
        buttonPresets: [
            { label: 'Default (Dani MD)', value: 'Dani MD' },
            { label: 'Dani Joiya', value: 'Dani Joiya' }
        ],
        description: 'Owner name displayed across bot menus and cards'
    },
    {
        key: 'OWNER_NUMBER',
        label: 'Owner WhatsApp Number',
        category: 'Bot Identity & Behaviour',
        type: 'string',
        defaultValue: '923291001302',
        buttonPresets: [
            { label: 'Default (923291001302)', value: '923291001302' }
        ],
        description: 'Primary owner WhatsApp phone number (digits with country code)'
    },
    {
        key: 'PREFIX',
        label: 'Command Prefix',
        category: 'Bot Identity & Behaviour',
        type: 'string',
        defaultValue: '.',
        buttonPresets: [
            { label: 'Dot (.)', value: '.' },
            { label: 'Exclamation (!)', value: '!' },
            { label: 'Hash (#)', value: '#' }
        ],
        description: 'Command trigger prefix (e.g. . or ! or #)'
    },
    {
        key: 'COMMAND_MODE',
        label: 'Command Mode (public / private)',
        category: 'Bot Identity & Behaviour',
        type: 'string',
        defaultValue: 'public',
        buttonPresets: [
            { label: 'Public Mode', value: 'public' },
            { label: 'Private Mode', value: 'private' }
        ],
        description: 'Bot command access mode (public or private)'
    },
    {
        key: 'TIMEZONE',
        label: 'Bot Timezone',
        category: 'Bot Identity & Behaviour',
        type: 'string',
        defaultValue: 'Asia/Karachi',
        buttonPresets: [
            { label: 'Asia/Karachi', value: 'Asia/Karachi' },
            { label: 'Asia/Dubai', value: 'Asia/Dubai' },
            { label: 'UTC', value: 'UTC' }
        ],
        description: 'Timezone for timestamps, cron jobs, and scheduled messages'
    },
    {
        key: 'LANGUAGE',
        label: 'Bot Language',
        category: 'Bot Identity & Behaviour',
        type: 'string',
        defaultValue: 'en',
        buttonPresets: [
            { label: 'English (en)', value: 'en' },
            { label: 'Urdu (ur)', value: 'ur' }
        ],
        description: 'Language code for bot responses (e.g. en)'
    },
    {
        key: 'AUTO_STATUS_MSG',
        label: 'Auto Status Reply Message',
        category: 'WhatsApp Status',
        type: 'string',
        defaultValue: 'Status Viewed by Dani MD',
        buttonPresets: [
            { label: 'Default Status Msg', value: 'Status Viewed by Dani MD' },
            { label: 'Viewed By Dani Joiya', value: 'Viewed By Dani MD' }
        ],
        description: 'Default text sent when AUTO_STATUS_REPLY is enabled'
    },
    {
        key: 'PACK_NAME',
        label: 'Sticker Pack Name',
        category: 'Bot Identity & Behaviour',
        type: 'string',
        defaultValue: 'Dani MD',
        buttonPresets: [
            { label: 'Default Pack Name', value: 'Dani MD' }
        ],
        description: 'Sticker pack title metadata'
    },
    {
        key: 'PACK_AUTHOR',
        label: 'Sticker Pack Author',
        category: 'Bot Identity & Behaviour',
        type: 'string',
        defaultValue: 'Dani MD',
        buttonPresets: [
            { label: 'Default Pack Author', value: 'Dani MD' }
        ],
        description: 'Sticker pack author metadata'
    },

    // ── Cloud, Database & External Integrations ──
    {
        key: 'KEEP_ALIVE_INTERVAL_MS',
        label: 'Keep-Alive Interval (ms)',
        category: 'Cloud & Session Persistence',
        type: 'string',
        defaultValue: '45000',
        buttonPresets: [
            { label: '30s (30000)', value: '30000' },
            { label: '45s (45000)', value: '45000' },
            { label: '60s (60000)', value: '60000' }
        ],
        description: 'Heartbeat interval in milliseconds (default 45000)'
    },
    {
        key: 'SIM_DB_API_URL',
        label: 'SIM & CNIC Live API URL',
        category: 'External APIs & Databases',
        type: 'string',
        defaultValue: 'https://sim-db-api.faizankhichi.me/',
        buttonPresets: [
            { label: 'Default SIM API URL', value: 'https://sim-db-api.faizankhichi.me/' }
        ],
        description: 'Endpoint for live Pakistan SIM & CNIC lookups'
    },
    {
        key: 'SESSION_ID',
        label: 'WhatsApp Session ID',
        category: 'Cloud & Session Persistence',
        type: 'string',
        defaultValue: '',
        description: 'Optional base64 session token (Dani~...)'
    },
    {
        key: 'RAILWAY_BACKEND_URL',
        label: 'Railway Backend URL',
        category: 'Cloud & Session Persistence',
        type: 'string',
        defaultValue: '',
        description: 'Optional 24/7 Railway backend URL bridge'
    },
    {
        key: 'SUPABASE_URL',
        label: 'Supabase Project URL',
        category: 'External APIs & Databases',
        type: 'string',
        defaultValue: '',
        description: 'Supabase project URL for cloud session dual-sync'
    },
    {
        key: 'SUPABASE_PUBLISHABLE_KEY',
        label: 'Supabase Publishable / Anon Key',
        category: 'External APIs & Databases',
        type: 'string',
        defaultValue: '',
        description: 'Supabase anon/publishable key'
    },
    {
        key: 'SUPABASE_SECRET_KEY',
        label: 'Supabase Secret / Service Role Key',
        category: 'External APIs & Databases',
        type: 'string',
        defaultValue: '',
        description: 'Supabase service_role key for cloud session persistence'
    },
    {
        key: 'SUPABASE_DB_HOST',
        label: 'Supabase Postgres Host',
        category: 'External APIs & Databases',
        type: 'string',
        defaultValue: 'db.jtranedwjgveqstfmxms.supabase.co',
        description: 'PostgreSQL server hostname (e.g. db.<project>.supabase.co)'
    },
    {
        key: 'SUPABASE_DB_PORT',
        label: 'Supabase Postgres Port',
        category: 'External APIs & Databases',
        type: 'string',
        defaultValue: '5432',
        description: 'PostgreSQL server port (default 5432)'
    },
    {
        key: 'SUPABASE_DB_NAME',
        label: 'Supabase Postgres Database',
        category: 'External APIs & Databases',
        type: 'string',
        defaultValue: 'postgres',
        description: 'PostgreSQL database name (default postgres)'
    },
    {
        key: 'SUPABASE_DB_USER',
        label: 'Supabase Postgres User',
        category: 'External APIs & Databases',
        type: 'string',
        defaultValue: 'postgres',
        description: 'PostgreSQL database username (default postgres)'
    },
    {
        key: 'SUPABASE_DB_PASSWORD',
        label: 'Supabase Postgres Password',
        category: 'External APIs & Databases',
        type: 'string',
        defaultValue: '',
        description: 'PostgreSQL password (set via environment secrets)'
    },
    {
        key: 'SUPABASE_DB_URL',
        label: 'Supabase Postgres Connection URI',
        category: 'External APIs & Databases',
        type: 'string',
        defaultValue: '',
        description: 'Direct PostgreSQL URI for Supabase session dual-sync'
    },
    {
        key: 'DATABASE_URL',
        label: 'PostgreSQL Database URL',
        category: 'External APIs & Databases',
        type: 'string',
        defaultValue: '',
        description: 'Optional external Postgres database connection string'
    },
    {
        key: 'GIPHY_API_KEY',
        label: 'Giphy API Key',
        category: 'External APIs & Databases',
        type: 'string',
        defaultValue: '',
        description: 'Optional API key for GIF search commands'
    },
    {
        key: 'MONGO_URI',
        label: 'MongoDB Connection URI',
        category: 'External APIs & Databases',
        type: 'string',
        defaultValue: '',
        description: 'Optional MongoDB URI'
    },
    {
        key: 'REDIS_URL',
        label: 'Redis Connection URL',
        category: 'External APIs & Databases',
        type: 'string',
        defaultValue: '',
        description: 'Optional Redis cache URL'
    }
];

function normalizeBooleanString(val, fallback = 'false') {
    if (val === undefined || val === null || val === '') return fallback;
    const s = String(val).trim().toLowerCase();
    if (['true', '1', 'on', 'yes', 'enable', 'enabled', 'decline'].includes(s)) return 'true';
    if (['false', '0', 'off', 'no', 'disable', 'disabled'].includes(s)) return 'false';
    return fallback;
}

function readChatbotEnabled(sessionNumber = null) {
    try {
        const file = sessionNumber
            ? path.join(DATA_DIR, `chatbot_${sessionNumber}.json`)
            : path.join(DATA_DIR, 'chatbot.json');
        if (fs.existsSync(file)) {
            const data = JSON.parse(fs.readFileSync(file, 'utf8'));
            return data.enabled === true ? 'true' : 'false';
        }
    } catch (_) {}
    return 'false';
}

function writeChatbotEnabled(enabledBool, sessionNumber = null) {
    try {
        const targets = [path.join(DATA_DIR, 'chatbot.json')];
        if (sessionNumber) targets.push(path.join(DATA_DIR, `chatbot_${sessionNumber}.json`));
        const repoCopy = path.join(ROOT_DIR, 'data', 'chatbot.json');
        if (!targets.includes(repoCopy)) targets.push(repoCopy);

        for (const file of targets) {
            let current = {
                enabled: false,
                mode: 'dm',
                systemPrompt: 'You are Dani MD, a friendly WhatsApp bot.',
                replyMode: 'text'
            };
            if (fs.existsSync(file)) {
                try {
                    current = Object.assign(current, JSON.parse(fs.readFileSync(file, 'utf8')));
                } catch (_) {}
            }
            current.enabled = Boolean(enabledBool);
            fs.writeFileSync(file, JSON.stringify(current, null, 2), 'utf8');
        }
    } catch (_) {}
}

function readAutoReplyEnabled(sessionNumber = null) {
    try {
        const file = sessionNumber
            ? path.join(DATA_DIR, `autoreply_${sessionNumber}.json`)
            : path.join(DATA_DIR, 'autoreply.json');
        if (fs.existsSync(file)) {
            const data = JSON.parse(fs.readFileSync(file, 'utf8'));
            return data.enabled === true ? 'true' : 'false';
        }
    } catch (_) {}
    return 'false';
}

function writeAutoReplyEnabled(enabledBool, sessionNumber = null) {
    try {
        const targets = [path.join(DATA_DIR, 'autoreply.json')];
        if (sessionNumber) targets.push(path.join(DATA_DIR, `autoreply_${sessionNumber}.json`));
        for (const file of targets) {
            let current = {
                enabled: false,
                message: "my owners isn't available at the moment you can leave your message",
                seenUsers: []
            };
            if (fs.existsSync(file)) {
                try {
                    current = Object.assign(current, JSON.parse(fs.readFileSync(file, 'utf8')));
                } catch (_) {}
            }
            current.enabled = Boolean(enabledBool);
            fs.writeFileSync(file, JSON.stringify(current, null, 2), 'utf8');
        }
    } catch (_) {}
}

/**
 * Get all variables merged from config.json, session config, process.env, and userCfg
 */
function getAllVariables(options = {}) {
    const { userId = null, sessionNumber = null, database = null } = options;

    let fileConfig = {};
    try {
        if (fs.existsSync(CONFIG_PATH)) {
            fileConfig = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
        }
    } catch (_) {}

    let sessionConfig = {};
    if (sessionNumber) {
        try {
            sessionConfig = loadConfig(sessionNumber) || {};
        } catch (_) {}
    }

    const userCfg = (userId && database && typeof database.getUserConfig === 'function')
        ? database.getUserConfig(userId)
        : null;
    const userSettings = userCfg?.settings || {};

    const valuesMap = {};
    const definedKeys = new Set(VARIABLE_DEFINITIONS.map(d => d.key));

    for (const def of VARIABLE_DEFINITIONS) {
        const k = def.key;
        let rawVal;

        if (k === 'CHATBOT_ENABLED') {
            rawVal = fileConfig.CHATBOT_ENABLED ?? readChatbotEnabled(sessionNumber);
        } else if (k === 'AUTOREPLY_ENABLED') {
            rawVal = fileConfig.AUTOREPLY_ENABLED ?? readAutoReplyEnabled(sessionNumber);
        } else if (k === 'BOT_NAME') {
            rawVal = userCfg?.botName || sessionConfig.BOT_NAME || fileConfig.BOT_NAME || process.env.BOT_NAME || def.defaultValue;
            if (rawVal === 'Dani Joiya') rawVal = 'Dani MD';
        } else if (k === 'BOT_OWNER') {
            rawVal = userCfg?.botOwner || sessionConfig.BOT_OWNER || fileConfig.BOT_OWNER || process.env.BOT_OWNER || def.defaultValue;
            if (rawVal === 'Dani Joiya' || rawVal === 'Dani Joiya') rawVal = 'Dani MD';
        } else if (k === 'OWNER_NUMBER') {
            rawVal = userCfg?.ownerNumber || sessionConfig.OWNER_NUMBER || fileConfig.OWNER_NUMBER || process.env.OWNER_NUMBER || def.defaultValue;
        } else if (k === 'PREFIX') {
            rawVal = userCfg?.prefix || sessionConfig.PREFIX || fileConfig.PREFIX || process.env.PREFIX || def.defaultValue;
        } else if (k === 'SESSION_ID') {
            rawVal = userCfg?.sessionId || fileConfig.SESSION_ID || process.env.SESSION_ID || def.defaultValue;
        } else if (k === 'RAILWAY_BACKEND_URL') {
            rawVal = userCfg?.railwayBackendUrl || fileConfig.RAILWAY_BACKEND_URL || process.env.RAILWAY_BACKEND_URL || def.defaultValue;
        } else {
            rawVal =
                (sessionNumber && sessionConfig[k] !== undefined ? sessionConfig[k] : undefined) ??
                userSettings[k] ??
                fileConfig[k] ??
                process.env[k] ??
                def.defaultValue;
        }

        if (def.type === 'boolean') {
            valuesMap[k] = normalizeBooleanString(rawVal, def.defaultValue);
        } else {
            valuesMap[k] = String(rawVal ?? def.defaultValue);
        }
    }

    // Also include any custom variables stored in fileConfig
    const customVars = {};
    const ignoredKeys = new Set(['CUSTOM_VARIABLES']);
    for (const [k, v] of Object.entries(fileConfig)) {
        if (!definedKeys.has(k) && !ignoredKeys.has(k) && typeof v !== 'object') {
            customVars[k] = String(v);
            valuesMap[k] = String(v);
        }
    }
    if (fileConfig.CUSTOM_VARIABLES && typeof fileConfig.CUSTOM_VARIABLES === 'object') {
        for (const [k, v] of Object.entries(fileConfig.CUSTOM_VARIABLES)) {
            if (!definedKeys.has(k)) {
                customVars[k] = String(v);
                valuesMap[k] = String(v);
            }
        }
    }

    const detailedList = VARIABLE_DEFINITIONS.map(def => ({
        ...def,
        value: def.type === 'boolean' ? valuesMap[def.key] === 'true' : valuesMap[def.key],
        stringValue: valuesMap[def.key]
    }));

    for (const [ck, cv] of Object.entries(customVars)) {
        const isBool = cv === 'true' || cv === 'false';
        detailedList.push({
            key: ck,
            label: ck.replace(/_/g, ' '),
            category: 'Custom Variables',
            type: isBool ? 'boolean' : 'string',
            defaultValue: cv,
            description: 'Custom user-defined variable',
            value: isBool ? cv === 'true' : cv,
            stringValue: cv,
            isCustom: true
        });
    }

    return {
        variables: detailedList,
        valuesMap,
        booleanVariables: detailedList.filter(v => v.type === 'boolean'),
        stringVariables: detailedList.filter(v => v.type !== 'boolean')
    };
}

/**
 * Sync updated key-values into env.z.env if writable
 */
function syncEnvZFile(updatesMap) {
    try {
        if (!fs.existsSync(ENV_FILE_PATH)) return;
        let content = fs.readFileSync(ENV_FILE_PATH, 'utf8');
        for (const [rawKey, rawVal] of Object.entries(updatesMap)) {
            const key = String(rawKey).trim();
            if (!/^[A-Z0-9_]+$/i.test(key)) continue;
            const cleanVal = String(rawVal ?? '').replace(/[\r\n]+/g, ' ').trim();
            const regex = new RegExp(`^${key}=.*$`, 'm');
            if (regex.test(content)) {
                content = content.replace(regex, `${key}=${cleanVal}`);
            } else {
                content = content.trimEnd() + `\n${key}=${cleanVal}\n`;
            }
        }
        fs.writeFileSync(ENV_FILE_PATH, content, 'utf8');
    } catch (_) {}
}

/**
 * Update one or multiple variables and persist across all stores
 */
function updateVariables(updates = {}, options = {}) {
    const { userId = null, sessionNumber = null, database = null, sock = null } = options;

    let current = {};
    try {
        if (fs.existsSync(CONFIG_PATH)) {
            current = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
        }
    } catch (_) {}

    const defMap = new Map(VARIABLE_DEFINITIONS.map(d => [d.key.toUpperCase(), d]));
    const applied = {};
    const persistApplied = {};
    const envUpdates = {};
    let touchesSupabaseOrPg = false;

    for (const [rawKey, rawValue] of Object.entries(updates)) {
        if (rawValue === undefined || rawValue === null) continue;
        const upperKey = String(rawKey).trim().toUpperCase();
        if (!upperKey) continue;

        const def = defMap.get(upperKey);
        let finalStr;
        if (def && def.type === 'boolean') {
            finalStr = normalizeBooleanString(rawValue, def.defaultValue);
        } else {
            const str = String(rawValue).trim();
            if (str === '__DEFAULT__' && def) {
                finalStr = def.defaultValue;
            } else if (['on', 'enable', 'enabled'].includes(str.toLowerCase()) && !def) {
                finalStr = 'true';
            } else if (['off', 'disable', 'disabled'].includes(str.toLowerCase()) && !def) {
                finalStr = 'false';
            } else {
                finalStr = str;
            }
        }

        process.env[upperKey] = finalStr;
        applied[upperKey] = finalStr;

        if (!isSensitiveSecretKey(upperKey)) {
            current[upperKey] = finalStr;
            persistApplied[upperKey] = finalStr;
            envUpdates[upperKey] = finalStr;
        }

        if (/^(?:SUPABASE_|DATABASE_URL|PG(?:HOST|PORT|USER|PASSWORD|DATABASE))/i.test(upperKey)) {
            touchesSupabaseOrPg = true;
        }

        if (upperKey === 'CHATBOT_ENABLED') {
            writeChatbotEnabled(finalStr === 'true', sessionNumber);
        }
        if (upperKey === 'AUTOREPLY_ENABLED') {
            writeAutoReplyEnabled(finalStr === 'true', sessionNumber);
        }
    }

    // Save main CONFIG_PATH (non-secret values only)
    try {
        if (Object.keys(persistApplied).length > 0) {
            fs.writeFileSync(CONFIG_PATH, JSON.stringify(current, null, 2), 'utf8');
        }
    } catch (_) {}

    // Also sync non-secret values to repo ./data/config.json if writable
    try {
        const repoConfigPath = path.join(ROOT_DIR, 'data', 'config.json');
        if (Object.keys(persistApplied).length > 0 && repoConfigPath !== CONFIG_PATH && fs.existsSync(path.dirname(repoConfigPath))) {
            let repoCfg = {};
            try { repoCfg = JSON.parse(fs.readFileSync(repoConfigPath, 'utf8')); } catch (_) {}
            Object.assign(repoCfg, persistApplied);
            fs.writeFileSync(repoConfigPath, JSON.stringify(repoCfg, null, 2), 'utf8');
        }
    } catch (_) {}

    // Sync non-secret values to per-session config_<sid>.json if active
    try {
        if (Object.keys(persistApplied).length > 0) {
            const sid = sessionNumber || (sock && sock._sessionNumber) || null;
            if (sid) {
                const sessCfg = loadConfig(sid) || {};
                for (const [k, v] of Object.entries(persistApplied)) {
                    sessCfg[k] = v;
                }
                saveConfig(sessCfg, sid);
            }
            if (fs.existsSync(DATA_DIR)) {
                const files = fs.readdirSync(DATA_DIR);
                for (const f of files) {
                    if (/^config_\d+\.json$/.test(f)) {
                        const fp = path.join(DATA_DIR, f);
                        try {
                            const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
                            Object.assign(parsed, persistApplied);
                            fs.writeFileSync(fp, JSON.stringify(parsed, null, 2), 'utf8');
                        } catch (_) {}
                    }
                }
            }
        }
    } catch (_) {}

    // Sync non-secret settings to SQLite user_configs if userId or default admin (1)
    try {
        const dbMod = database || require('./database');
        const targetUid = userId || 1;
        if (dbMod && typeof dbMod.saveUserConfig === 'function' && Object.keys(persistApplied).length > 0) {
            dbMod.saveUserConfig(targetUid, {
                botName: persistApplied.BOT_NAME,
                botOwner: persistApplied.BOT_OWNER,
                ownerNumber: persistApplied.OWNER_NUMBER,
                prefix: persistApplied.PREFIX,
                sessionId: persistApplied.SESSION_ID,
                railwayBackendUrl: persistApplied.RAILWAY_BACKEND_URL,
                settings: persistApplied
            });
        }
    } catch (_) {}

    // Sync non-secret values to env.z.env
    if (Object.keys(envUpdates).length > 0) {
        syncEnvZFile(envUpdates);
    }

    // Reconnect Supabase Postgres & Auth Dual-Sync pools immediately in background if DB vars changed
    if (touchesSupabaseOrPg) {
        try {
            const authState = require('./authState');
            if (authState && typeof authState.configureSupabaseSync === 'function') {
                authState.configureSupabaseSync({
                    supabaseUrl: applied.SUPABASE_URL,
                    supabaseKey: applied.SUPABASE_SECRET_KEY || applied.SUPABASE_SERVICE_ROLE_KEY,
                    supabaseDbUrl: applied.SUPABASE_DB_URL || applied.DATABASE_URL,
                    supabaseDbHost: applied.SUPABASE_DB_HOST || applied.PGHOST,
                    supabaseDbPort: applied.SUPABASE_DB_PORT || applied.PGPORT,
                    supabaseDbName: applied.SUPABASE_DB_NAME || applied.PGDATABASE,
                    supabaseDbUser: applied.SUPABASE_DB_USER || applied.PGUSER,
                    supabaseDbPassword: applied.SUPABASE_DB_PASSWORD || applied.PGPASSWORD
                }).catch(() => null);
            }
        } catch (_) {}
        try {
            const simDatabase = require('./simDatabase');
            if (simDatabase && typeof simDatabase.reconfigureSupabaseDatabase === 'function') {
                simDatabase.reconfigureSupabaseDatabase().catch(() => null);
            }
        } catch (_) {}
    }

    return {
        applied,
        ...getAllVariables({ userId, sessionNumber, database })
    };
}

/**
 * Delete a custom variable
 */
function deleteCustomVariable(key) {
    const upperKey = String(key || '').trim().toUpperCase();
    if (!upperKey) return false;
    const isBuiltIn = VARIABLE_DEFINITIONS.some(d => d.key === upperKey);
    if (isBuiltIn) {
        throw new Error(`${upperKey} is a built-in system variable and cannot be deleted (you can change its value instead).`);
    }
    try {
        if (fs.existsSync(CONFIG_PATH)) {
            const current = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
            delete current[upperKey];
            if (current.CUSTOM_VARIABLES) delete current.CUSTOM_VARIABLES[upperKey];
            fs.writeFileSync(CONFIG_PATH, JSON.stringify(current, null, 2), 'utf8');
        }
        delete process.env[upperKey];
        return true;
    } catch (_) {
        return false;
    }
}

/**
 * Helper to send clean button message with NO caption/footer
 */
async function sendCleanVariableButtons(sock, chatId, text, buttons, quotedMsg) {
    try {
        await sendButtonMessage(
            sock,
            chatId,
            {
                text,
                buttons: buttons.map(b => ({ id: b.id, text: b.text })),
                menuTitle: 'Menu',
                clean: true
            },
            quotedMsg ? { quoted: quotedMsg } : undefined
        );
        return;
    } catch (_) {}

    await sock.sendMessage(chatId, { text }, quotedMsg ? { quoted: quotedMsg } : {});
}

/**
 * Send interactive button prompt for a specific variable (supports both Boolean and Default/String variables)
 */
async function sendSingleVariableButtonMenu(sock, chatId, found, message) {
    if (found.type === 'boolean') {
        const statusLabel = found.value ? 'ON ✅' : 'OFF ❌';
        const msgText =
            `⚙️ *${found.key}*\n` +
            `📝 ${found.label}\n` +
            `📊 Current Status: *${statusLabel}*\n` +
            `🔧 Default Value: \`${found.defaultValue}\`\n\n` +
            `Tap a button below to turn *${found.key}* ON or OFF:`;
        await sendCleanVariableButtons(sock, chatId, msgText, [
            { id: `.var_set:${found.key}:true`, text: `${found.key} ON` },
            { id: `.var_set:${found.key}:false`, text: `${found.key} OFF` },
            { id: `.var_page:1`, text: `All Variables Menu` }
        ], message);
        return;
    }

    // Default / String Variable -> Provide interactive preset buttons + Reset to Default button
    const presets = Array.isArray(found.buttonPresets) ? found.buttonPresets : [];
    const buttons = [];

    for (const p of presets.slice(0, 2)) {
        buttons.push({
            id: `.var_set:${found.key}:${p.value}`,
            text: `${p.label}`.slice(0, 20)
        });
    }

    if (found.defaultValue && !buttons.some(b => b.id === `.var_set:${found.key}:${found.defaultValue}`)) {
        buttons.push({
            id: `.var_set:${found.key}:__DEFAULT__`,
            text: `Reset Default`
        });
    }
    buttons.push({
        id: `.var_page:1`,
        text: `All Variables Menu`
    });

    const maskedCurrent = isSensitiveDisplayKey(found.key) && found.stringValue
        ? '•••••••• (configured)'
        : (found.stringValue || '(empty)');
    const msgText =
        `⚙️ *${found.key}* (Default/System Variable)\n` +
        `📝 ${found.label}\n` +
        `📊 Current Value: \`${maskedCurrent}\`\n` +
        `🔧 Default Value: \`${found.defaultValue || '(empty)'}\`\n\n` +
        `Tap a button below to apply a preset, or set any custom value with:\n` +
        `\`.variable ${found.key} <new_value>\``;

    await sendCleanVariableButtons(sock, chatId, msgText, buttons.slice(0, 3), message);
}

/**
 * Handle WhatsApp .variable / .variables / .setvar / .getvar command & button replies
 * Lists ALL variables (including all default variables) and allows managing every variable via buttons
 */
async function handleVariableCommand(sock, chatId, message, rawText = '') {
    const sid = sock?._sessionNumber || null;
    const trimmed = String(rawText || '').trim();

    // 1. Paginated interactive button menu: .var_page:<pageNum>
    const pageMatch = trimmed.match(/^[.!#/]?\s*var_page:(\d+)$/i);
    if (pageMatch) {
        const page = Math.max(1, parseInt(pageMatch[1], 10) || 1);
        const { variables } = getAllVariables({ sessionNumber: sid });
        const pageSize = 2; // 2 variables per button page + 1 "Next Page" button (3 buttons total)
        const totalPages = Math.ceil(variables.length / pageSize) || 1;
        const safePage = ((page - 1) % totalPages) + 1;
        const startIdx = (safePage - 1) * pageSize;
        const slice = variables.slice(startIdx, startIdx + pageSize);

        const lines = slice.map((v, idx) => {
            const valDisplay = v.type === 'boolean'
                ? (v.value ? '✅ ON (true)' : '❌ OFF (false)')
                : `\`${v.stringValue || '(empty)'}\``;
            return `${startIdx + idx + 1}. *${v.key}*\n   📝 ${v.label}\n   📊 Current: ${valDisplay} | Default: \`${v.defaultValue || 'none'}\``;
        }).join('\n\n');

        const buttons = slice.map(v => ({
            id: `.var_select:${v.key}`,
            text: `Manage ${v.key}`.slice(0, 20)
        }));

        const nextPage = safePage < totalPages ? safePage + 1 : 1;
        buttons.push({
            id: `.var_page:${nextPage}`,
            text: `Next Variables (${nextPage}/${totalPages})`
        });

        const msgText =
            `🧩 *Variables Button Selector (Page ${safePage}/${totalPages})*\n\n` +
            `${lines}\n\n` +
            `Tap a variable button below to change or toggle it:`;

        await sendCleanVariableButtons(sock, chatId, msgText, buttons, message);
        return true;
    }

    // 2. Variable inspect/manage button callback: .var_select:KEY
    const selectMatch = trimmed.match(/^[.!#/]?\s*var_select:([A-Z0-9_]+)$/i);
    if (selectMatch) {
        const targetKey = selectMatch[1].toUpperCase();
        const { variables } = getAllVariables({ sessionNumber: sid });
        const found = variables.find(v => v.key === targetKey);
        if (!found) {
            await sock.sendMessage(chatId, { text: `❌ Variable *${targetKey}* not found.` }, { quoted: message });
            return true;
        }
        await sendSingleVariableButtonMenu(sock, chatId, found, message);
        return true;
    }

    // 3. Variable set button callback: .var_set:KEY:VALUE
    const setBtnMatch = trimmed.match(/^[.!#/]?\s*var_set:([A-Z0-9_]+):(.+)$/i);
    if (setBtnMatch) {
        const targetKey = setBtnMatch[1].toUpperCase();
        const rawVal = setBtnMatch[2].trim();
        const result = updateVariables({ [targetKey]: rawVal }, { sessionNumber: sid, sock });
        const newVal = result.applied[targetKey];
        const updatedDef = result.variables.find(v => v.key === targetKey);

        if (updatedDef && updatedDef.type === 'boolean') {
            const stateText = newVal === 'true' ? 'ON ✅' : 'OFF ❌';
            const msgText = `✅ *${targetKey}* is now set to *${stateText}*`;
            await sendCleanVariableButtons(sock, chatId, msgText, [
                { id: `.var_set:${targetKey}:true`, text: `${targetKey} ON` },
                { id: `.var_set:${targetKey}:false`, text: `${targetKey} OFF` },
                { id: `.var_page:1`, text: `All Variables Menu` }
            ], message);
        } else {
            const displayVal = isSensitiveDisplayKey(targetKey) && newVal ? '•••••••• (configured)' : newVal;
            const msgText = `✅ *${targetKey}* updated to \`${displayVal}\``;
            await sendCleanVariableButtons(sock, chatId, msgText, [
                { id: `.var_select:${targetKey}`, text: `Manage ${targetKey}`.slice(0, 20) },
                { id: `.var_page:1`, text: `Browse All Variables` }
            ], message);
        }
        return true;
    }

    // Parse command body after .variable / .variables / .setvar / .getvar / .var
    const body = trimmed.replace(/^[.!#/]?\s*(?:variables?|setvar|getvar|var)\b/i, '').trim();

    // 4. No args -> Show COMPLETE list of ALL variables (Boolean + Default/System Variables) + interactive buttons
    if (!body) {
        const { booleanVariables, stringVariables } = getAllVariables({ sessionNumber: sid });

        const boolLines = booleanVariables.map((v, i) => {
            const icon = v.value ? '✅ ON' : '❌ OFF';
            return `${i + 1}. *${v.key}*: ${icon} _(Default: ${v.defaultValue})_`;
        }).join('\n');

        const strLines = stringVariables.map((v, i) => {
            const isSensitive = /(?:KEY|SECRET|PASSWORD|PASS|TOKEN|DATABASE_URL|DB_URL|URI|SESSION_ID)/i.test(v.key);
            const valStr = v.stringValue
                ? (isSensitive ? '•••••••• (configured)' : v.stringValue)
                : '(empty)';
            const defStr = v.defaultValue || 'none';
            return `${i + 1}. *${v.key}*: \`${valStr}\` _(Default: ${defStr})_`;
        }).join('\n');

        const menuText =
            `🧩 *Dani MD — All Variables (${booleanVariables.length + stringVariables.length})*\n\n` +
            `*━━━ 1. BOOLEAN VARIABLES (${booleanVariables.length}) ━━━*\n` +
            `${boolLines}\n\n` +
            `*━━━ 2. DEFAULT & SYSTEM VARIABLES (${stringVariables.length}) ━━━*\n` +
            `${strLines}\n\n` +
            `*━━━ MANAGE BY BUTTONS OR COMMAND ━━━*\n` +
            `• Tap *Browse All by Buttons* below to manage every variable via buttons\n` +
            `• Or type \`.variable <KEY>\` (e.g. \`.variable PREFIX\`, \`.variable COMMAND_MODE\`, \`.variable AUTOREAD\`) to open its buttons\n` +
            `• Or type \`.variable <KEY> <VALUE>\` to set any value directly`;

        await sendCleanVariableButtons(sock, chatId, menuText, [
            { id: '.var_page:1', text: 'Browse All by Buttons' },
            { id: '.var_select:PREFIX', text: 'Manage PREFIX' },
            { id: '.var_select:COMMAND_MODE', text: 'Manage COMMAND_MODE' }
        ], message);
        return true;
    }

    // 5. Check if user passed KEY=VALUE or KEY VALUE
    let keyPart = '';
    let valPart = '';

    if (body.includes('=')) {
        const idx = body.indexOf('=');
        keyPart = body.slice(0, idx).trim().toUpperCase();
        valPart = body.slice(idx + 1).trim();
    } else {
        const tokens = body.split(/\s+/);
        keyPart = (tokens[0] || '').trim().toUpperCase();
        valPart = tokens.slice(1).join(' ').trim();
    }

    const { variables } = getAllVariables({ sessionNumber: sid });
    const existingVar = variables.find(v => v.key.toUpperCase() === keyPart);

    // If only KEY was provided (no value), inspect that variable and show its interactive buttons
    if (!valPart) {
        if (!existingVar) {
            await sock.sendMessage(chatId, {
                text:
                    `ℹ️ Variable *${keyPart}* is not set yet.\n\n` +
                    `To create or set it, type:\n` +
                    `\`.variable ${keyPart} <value>\``
            }, { quoted: message });
            return true;
        }

        await sendSingleVariableButtonMenu(sock, chatId, existingVar, message);
        return true;
    }

    // 6. Both KEY and VALUE provided -> Update variable immediately & return buttons
    const result = updateVariables({ [keyPart]: valPart }, { sessionNumber: sid, sock });
    const newVal = result.applied[keyPart];
    const updatedDef = result.variables.find(v => v.key === keyPart);

    if (updatedDef && updatedDef.type === 'boolean') {
        const badge = newVal === 'true' ? 'ON ✅' : 'OFF ❌';
        const confirmText =
            `✅ *Variable Updated*\n\n` +
            `• *Variable:* \`${keyPart}\`\n` +
            `• *New Status:* *${badge}*\n` +
            `• *Default:* \`${updatedDef.defaultValue}\``;
        await sendCleanVariableButtons(sock, chatId, confirmText, [
            { id: `.var_set:${keyPart}:true`, text: `${keyPart} ON` },
            { id: `.var_set:${keyPart}:false`, text: `${keyPart} OFF` },
            { id: `.var_page:1`, text: `All Variables Menu` }
        ], message);
    } else {
        const displayNewVal = isSensitiveDisplayKey(keyPart) && newVal ? '•••••••• (configured)' : newVal;
        const confirmText =
            `✅ *Variable Updated*\n\n` +
            `• *Variable:* \`${keyPart}\`\n` +
            `• *New Value:* \`${displayNewVal}\`\n` +
            (updatedDef?.defaultValue ? `• *Default:* \`${updatedDef.defaultValue}\`` : '');
        await sendCleanVariableButtons(sock, chatId, confirmText, [
            { id: `.var_select:${keyPart}`, text: `Manage ${keyPart}`.slice(0, 20) },
            { id: `.var_page:1`, text: `All Variables Menu` }
        ], message);
    }
    return true;
}

module.exports = {
    VARIABLE_DEFINITIONS,
    isSensitiveSecretKey,
    isSensitiveDisplayKey,
    getAllVariables,
    updateVariables,
    deleteCustomVariable,
    handleVariableCommand
};
