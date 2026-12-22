'use strict';

const fs = require('fs');
const path = require('path');

let cachedChecked = false;
let cachedDatabaseSync = null;

/**
 * Safely attempts to load Node.js built-in `node:sqlite` (`DatabaseSync`).
 * Returns `null` instead of throwing ERR_UNKNOWN_BUILTIN_MODULE on older Node patches.
 */
function loadDatabaseSync() {
    if (cachedChecked) return cachedDatabaseSync;
    cachedChecked = true;
    try {
        // eslint-disable-next-line global-require
        const mod = require('node:sqlite');
        if (mod && typeof mod.DatabaseSync === 'function') {
            cachedDatabaseSync = mod.DatabaseSync;
            return cachedDatabaseSync;
        }
    } catch (err) {
        console.warn(
            `[sqliteCompat] node:sqlite unavailable (${err?.message || err}); using JSON fallback persistence.`
        );
    }
    return null;
}

function isSqliteAvailable() {
    return Boolean(loadDatabaseSync());
}

/**
 * Reads a JSON file safely, returning `defaultValue` on missing or corrupt files.
 */
function readJsonSafe(filePath, defaultValue) {
    try {
        if (!fs.existsSync(filePath)) return defaultValue;
        const raw = fs.readFileSync(filePath, 'utf8');
        if (!raw || !raw.trim()) return defaultValue;
        return JSON.parse(raw);
    } catch (_) {
        return defaultValue;
    }
}

/**
 * Atomically writes JSON to disk via temp file + rename so Railway restarts never corrupt state.
 */
function writeJsonAtomic(filePath, data) {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmpPath, JSON.stringify(data), 'utf8');
    fs.renameSync(tmpPath, filePath);
}

module.exports = {
    loadDatabaseSync,
    isSqliteAvailable,
    readJsonSafe,
    writeJsonAtomic,
};
