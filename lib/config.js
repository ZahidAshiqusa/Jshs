const fs = require('fs');
const path = require('path');

const { DATA_DIR } = require('./storagePaths');

const DEFAULT_CONFIG = {
    BOT_NAME: 'ZAID MD',
    BOT_OWNER: 'ZAID LTD.',
    CAPTION: 'Powered By ZAID LTD.',
    MENU_CAPTION: '',
    MENU_MEDIA_MODE: 'both',
    MENU_TYPEWRITER: 'true',
    CALL_AUTO_RECORD: 'true',
    VIDEO_CALL_USE_SAVED_AUDIO: 'false',
    AUTOREAD: 'false',
    AUTOTYPE: 'false',
    AUTORECORD: 'false',
    AUTORECORDTYPE: 'false',
    ALWAYSONLINE: 'false',
    AUTO_STATUS_REACT: 'false',
    AUTO_STATUS_REPLY: 'false',
    AUTO_STATUS_MSG: 'Viewed By ZAID MD — Powered By ZAID LTD.',
    ANTICALL: 'custom',
    VOIP_INCOMING_MODE: 'menu',
    BUTTONMODE: 'on',
    BUTTON_STYLE: '1',
    COMMAND_MODE: 'public',
    LANGUAGE: 'en',
    PREFIX: ''
};

const SYNCABLE_KEYS = [
    'BOT_NAME',
    'BOT_OWNER',
    'CAPTION',
    'MENU_CAPTION',
    'MENU_MEDIA_MODE',
    'MENU_TYPEWRITER',
    'CALL_AUTO_RECORD',
    'VIDEO_CALL_USE_SAVED_AUDIO',
    'AUTOREAD',
    'ALWAYSONLINE',
    'AUTO_STATUS_REACT',
    'AUTO_STATUS_REPLY',
    'AUTO_STATUS_MSG',
    'ANTICALL',
    'VOIP_INCOMING_MODE',
    'BUTTONMODE',
    'BUTTON_STYLE',
    'COMMAND_MODE',
    'LANGUAGE',
    'PREFIX',
    'PRIVACY',
    'DISABLE_LINK_PREVIEWS',
    'DISAPPEARING_DURATION',
];

function extractSyncableSettings(cfg) {
    const out = {};
    if (!cfg || typeof cfg !== 'object') return out;
    for (const k of SYNCABLE_KEYS) {
        if (cfg[k] !== undefined) out[k] = cfg[k];
    }
    return out;
}

function getConfigPath(sessionNumber) {
    if (!sessionNumber) return path.join(DATA_DIR, 'config.json');
    return path.join(DATA_DIR, 'config_' + sessionNumber + '.json');
}

function normalizeConfigValues(cfg) {
    cfg.AUTOTYPE = 'false';
    cfg.AUTORECORD = 'false';
    cfg.AUTORECORDTYPE = 'false';
    if (!['1', '2', '3', '4', '5', '6'].includes(String(cfg.BUTTON_STYLE || ''))) {
        cfg.BUTTON_STYLE = cfg.BUTTONMODE === 'off' ? '4' : '1';
    }
    const mediaMode = String(cfg.MENU_MEDIA_MODE || 'both').toLowerCase().trim();
    cfg.MENU_MEDIA_MODE = ['both', 'video', 'image'].includes(mediaMode) ? mediaMode : 'both';
    cfg.MENU_TYPEWRITER = String(cfg.MENU_TYPEWRITER ?? 'true').toLowerCase() === 'false' ? 'false' : 'true';
    cfg.CALL_AUTO_RECORD = String(cfg.CALL_AUTO_RECORD ?? 'true').toLowerCase() === 'false' ? 'false' : 'true';
    cfg.VIDEO_CALL_USE_SAVED_AUDIO = String(cfg.VIDEO_CALL_USE_SAVED_AUDIO ?? 'false').toLowerCase() === 'true' ? 'true' : 'false';
    if (typeof cfg.BOT_NAME !== 'string' || !cfg.BOT_NAME.trim()) {
        cfg.BOT_NAME = DEFAULT_CONFIG.BOT_NAME;
    }
    if (typeof cfg.BOT_OWNER !== 'string' || !cfg.BOT_OWNER.trim()) {
        cfg.BOT_OWNER = DEFAULT_CONFIG.BOT_OWNER;
    }
    if (typeof cfg.CAPTION !== 'string') {
        cfg.CAPTION = DEFAULT_CONFIG.CAPTION;
    }
    if (typeof cfg.MENU_CAPTION !== 'string') {
        cfg.MENU_CAPTION = '';
    }
    if (typeof cfg.AUTO_STATUS_MSG !== 'string' || !cfg.AUTO_STATUS_MSG.trim()) {
        cfg.AUTO_STATUS_MSG = DEFAULT_CONFIG.AUTO_STATUS_MSG;
    }
    return cfg;
}

function loadConfig(sessionNumber) {
    const configPath = getConfigPath(sessionNumber);
    try {
        if (!fs.existsSync(configPath)) {
            if (sessionNumber) {
                const mainCfg = loadConfig(null);
                const seeded = normalizeConfigValues(Object.assign({}, DEFAULT_CONFIG, mainCfg));
                seeded.PREFIX = seeded.PREFIX || '';
                seeded.ALWAYSONLINE = 'false';
                fs.mkdirSync(path.dirname(configPath), { recursive: true });
                fs.writeFileSync(configPath, JSON.stringify(seeded, null, 2), 'utf8');
                return seeded;
            }
            return Object.assign({}, DEFAULT_CONFIG);
        }
        const parsed = normalizeConfigValues(Object.assign({}, DEFAULT_CONFIG, JSON.parse(fs.readFileSync(configPath, 'utf8'))));
        return parsed;
    } catch (err) {
        console.error('Failed to load config for', sessionNumber || 'main', err);
        return Object.assign({}, DEFAULT_CONFIG);
    }
}

function saveConfig(newConfig, sessionNumber, options = {}) {
    const normalized = normalizeConfigValues(Object.assign({}, DEFAULT_CONFIG, newConfig || {}));
    const configPath = getConfigPath(sessionNumber);
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify(normalized, null, 2), 'utf8');

    if (!options?.skipCloudSync) {
        try {
            const { syncSessionSettingsToSupabase } = require('./authState');
            if (typeof syncSessionSettingsToSupabase === 'function') {
                const safePayload = extractSyncableSettings(normalized);
                syncSessionSettingsToSupabase(sessionNumber || 'main', safePayload).catch(() => {});
            }
        } catch (_) {}
    }
}

async function restoreSessionSettingsFromSupabase(sessionNumber) {
    const targetSession = sessionNumber || 'main';
    try {
        const { getSessionSettingsFromSupabase } = require('./authState');
        if (typeof getSessionSettingsFromSupabase !== 'function') return null;
        const remote = await getSessionSettingsFromSupabase(targetSession);
        if (!remote || typeof remote !== 'object') return null;

        const current = loadConfig(sessionNumber);
        const merged = normalizeConfigValues(Object.assign({}, current, extractSyncableSettings(remote)));
        saveConfig(merged, sessionNumber, { skipCloudSync: true });
        return merged;
    } catch (_) {
        return null;
    }
}

module.exports = {
    DEFAULT_CONFIG,
    loadConfig,
    saveConfig,
    restoreSessionSettingsFromSupabase,
};
