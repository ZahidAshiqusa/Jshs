const fs = require('fs');
const path = require('path');

const { DATA_DIR } = require('./storagePaths');

const DEFAULT_CONFIG = {
    BOT_NAME: 'ZAID MD',
    BOT_OWNER: 'ZAID LTD.',
    CAPTION: 'Powered By ZAID LTD.',
    AUTOREAD: 'false',
    AUTOTYPE: 'false',
    AUTORECORD: 'false',
    AUTORECORDTYPE: 'false',
    ALWAYSONLINE: 'false',
    AUTO_STATUS_REACT: 'false',
    AUTO_STATUS_REPLY: 'false',
    AUTO_STATUS_MSG: 'Viewed By ZAID MD — Powered By ZAID LTD.',
    ANTICALL: 'decline',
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

function loadConfig(sessionNumber) {
    const configPath = getConfigPath(sessionNumber);
    try {
        if (!fs.existsSync(configPath)) {
            if (sessionNumber) {
                const mainCfg = loadConfig(null);
                const seeded = Object.assign({}, DEFAULT_CONFIG, mainCfg);
                seeded.PREFIX = seeded.PREFIX || '';
                seeded.ALWAYSONLINE = 'false';
                seeded.AUTOTYPE = 'false';
                seeded.AUTORECORD = 'false';
                seeded.AUTORECORDTYPE = 'false';
                if (!['1', '2', '3', '4', '5'].includes(String(seeded.BUTTON_STYLE || ''))) {
                    seeded.BUTTON_STYLE = '1';
                }
                fs.mkdirSync(path.dirname(configPath), { recursive: true });
                fs.writeFileSync(configPath, JSON.stringify(seeded, null, 2), 'utf8');
                return seeded;
            }
            return Object.assign({}, DEFAULT_CONFIG);
        }
        const parsed = Object.assign({}, DEFAULT_CONFIG, JSON.parse(fs.readFileSync(configPath, 'utf8')));
        parsed.AUTOTYPE = 'false';
        parsed.AUTORECORD = 'false';
        parsed.AUTORECORDTYPE = 'false';
        if (!['1', '2', '3', '4', '5'].includes(String(parsed.BUTTON_STYLE || ''))) {
            parsed.BUTTON_STYLE = parsed.BUTTONMODE === 'off' ? '4' : '1';
        }
        return parsed;
    } catch (err) {
        console.error('Failed to load config for', sessionNumber || 'main', err);
        return Object.assign({}, DEFAULT_CONFIG);
    }
}

function saveConfig(newConfig, sessionNumber, options = {}) {
    const configPath = getConfigPath(sessionNumber);
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify(newConfig, null, 2), 'utf8');

    if (!options?.skipCloudSync) {
        try {
            const { syncSessionSettingsToSupabase } = require('./authState');
            if (typeof syncSessionSettingsToSupabase === 'function') {
                const safePayload = extractSyncableSettings(newConfig);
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
        const merged = Object.assign({}, current, extractSyncableSettings(remote));
        merged.AUTOTYPE = 'false';
        merged.AUTORECORD = 'false';
        merged.AUTORECORDTYPE = 'false';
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
