'use strict';

const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./storagePaths');
const { normalizeTargetPhone, getOwnerDmJid } = require('./ownerSudoUtils');

const TRACE_FILE = path.join(DATA_DIR, 'trace_targets.json');
const MAX_HISTORY_PER_TARGET = 40;

let memoryCache = null;

function ensureStoreLoaded() {
    if (memoryCache && typeof memoryCache === 'object') return memoryCache;
    try {
        if (fs.existsSync(TRACE_FILE)) {
            const parsed = JSON.parse(fs.readFileSync(TRACE_FILE, 'utf8'));
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                memoryCache = parsed;
                return memoryCache;
            }
        }
    } catch (err) {
        console.warn('[trace] Could not read trace_targets.json:', err?.message || err);
    }
    memoryCache = {};
    return memoryCache;
}

function saveStore() {
    const store = ensureStoreLoaded();
    try {
        fs.mkdirSync(path.dirname(TRACE_FILE), { recursive: true });
        fs.writeFileSync(TRACE_FILE, JSON.stringify(store, null, 2), 'utf8');
    } catch (err) {
        console.warn('[trace] Could not persist trace_targets.json:', err?.message || err);
    }
}

function normalizeSessionKey(sessionKey) {
    const digits = String(sessionKey || '').split('@')[0].split(':')[0].replace(/\D/g, '');
    return digits || 'default';
}

function extractDigits(raw) {
    return String(raw || '').split('@')[0].split(':')[0].replace(/\D/g, '');
}

/**
 * Formats a Date into exact 12-hour lowercase format, e.g. "05:37 am" or "08:26 pm".
 */
function formatTime12h(date = new Date()) {
    const d = date instanceof Date ? date : new Date(date);
    let hours = d.getHours();
    const minutes = String(d.getMinutes()).padStart(2, '0');
    const period = hours >= 12 ? 'pm' : 'am';
    hours = hours % 12;
    if (hours === 0) hours = 12;
    const hh = String(hours).padStart(2, '0');
    return `${hh}:${minutes} ${period}`;
}

/**
 * Maps WhatsApp lastKnownPresence values to normalized 'online' | 'offline' | null.
 */
function mapPresenceToState(rawPresence) {
    const p = String(rawPresence || '').trim().toLowerCase();
    if (p === 'available' || p === 'composing' || p === 'recording') {
        return 'online';
    }
    if (p === 'unavailable') {
        return 'offline';
    }
    return null;
}

async function resolveOptionalLid(sock, jid) {
    if (!sock || typeof sock.onWhatsApp !== 'function' || !jid || jid.endsWith('@lid')) {
        return { resolvedJid: jid, lid: '' };
    }
    try {
        const res = await sock.onWhatsApp(jid);
        const first = Array.isArray(res) ? res[0] : null;
        if (first && first.exists) {
            const lidRaw = first.lid ? String(first.lid) : '';
            return {
                resolvedJid: first.jid || jid,
                lid: lidRaw ? extractDigits(lidRaw) : ''
            };
        }
    } catch (_) {}
    return { resolvedJid: jid, lid: '' };
}

/**
 * Starts real-time online/offline tracing for a target phone number under a session.
 */
async function startTrace(sock, sessionKey, rawTarget) {
    const target = normalizeTargetPhone(rawTarget);
    if (!target) {
        return { ok: false, error: 'Invalid phone number. Example: `.trace +923299931199`' };
    }

    const sKey = normalizeSessionKey(sessionKey);
    const store = ensureStoreLoaded();
    if (!store[sKey] || typeof store[sKey] !== 'object') {
        store[sKey] = {};
    }

    let resolvedJid = target.jid;
    let lidDigits = target.isLid ? target.clean : '';
    if (sock && !target.isLid) {
        const info = await resolveOptionalLid(sock, target.jid);
        resolvedJid = info.resolvedJid || target.jid;
        lidDigits = info.lid || '';
    }

    const existing = store[sKey][target.clean];
    const now = Date.now();
    const entry = {
        digits: target.clean,
        jid: resolvedJid,
        lid: lidDigits || existing?.lid || '',
        display: target.display,
        startedAt: existing?.startedAt || now,
        lastState: existing?.lastState || null,
        lastChangedAt: existing?.lastChangedAt || null,
        history: Array.isArray(existing?.history) ? existing.history.slice(0, MAX_HISTORY_PER_TARGET) : []
    };

    store[sKey][target.clean] = entry;
    saveStore();

    let subscribed = false;
    if (sock && typeof sock.presenceSubscribe === 'function') {
        try {
            await sock.presenceSubscribe(entry.jid);
            subscribed = true;
        } catch (err) {
            console.warn('[trace] presenceSubscribe warning:', err?.message || err);
        }
        if (entry.lid) {
            try {
                await sock.presenceSubscribe(`${entry.lid}@lid`);
            } catch (_) {}
        }
    }

    return { ok: true, entry, subscribed };
}

/**
 * Stops tracing a specific target number or all targets for a session.
 */
function stopTrace(sessionKey, rawTargetOrAll) {
    const sKey = normalizeSessionKey(sessionKey);
    const store = ensureStoreLoaded();
    const bucket = store[sKey];
    if (!bucket || typeof bucket !== 'object') {
        return { ok: true, removedCount: 0, removed: null };
    }

    const arg = String(rawTargetOrAll || '').trim().toLowerCase();
    if (arg === 'all' || arg === '*') {
        const count = Object.keys(bucket).length;
        store[sKey] = {};
        saveStore();
        return { ok: true, removedCount: count, removedAll: true };
    }

    const target = normalizeTargetPhone(rawTargetOrAll);
    const keyToDelete = target?.clean || extractDigits(rawTargetOrAll);
    if (!keyToDelete || !bucket[keyToDelete]) {
        return { ok: false, removedCount: 0, removed: null };
    }

    const removed = bucket[keyToDelete];
    delete bucket[keyToDelete];
    saveStore();
    return { ok: true, removedCount: 1, removed };
}

/**
 * Returns all active traced targets for a session.
 */
function listTraces(sessionKey) {
    const sKey = normalizeSessionKey(sessionKey);
    const store = ensureStoreLoaded();
    const bucket = store[sKey];
    if (!bucket || typeof bucket !== 'object') return [];
    return Object.values(bucket);
}

/**
 * Processes a Baileys presence.update payload and sends deduplicated Online/Offline alerts to owner DM.
 */
async function handlePresenceUpdate(sock, sessionKey, update) {
    try {
        const { id, presences } = update || {};
        if (!presences || typeof presences !== 'object') return [];

        const sKey = normalizeSessionKey(sessionKey);
        const store = ensureStoreLoaded();
        const bucket = store[sKey];
        if (!bucket || typeof bucket !== 'object') return [];

        const entries = Object.values(bucket);
        if (entries.length === 0) return [];

        const ownerDmJid = getOwnerDmJid(sock);
        const emitted = [];

        for (const [participant, presenceData] of Object.entries(presences)) {
            const nextState = mapPresenceToState(presenceData?.lastKnownPresence);
            if (!nextState) continue;

            const actorDigits = extractDigits(participant || id);
            if (!actorDigits) continue;

            const matched = entries.find((e) => (
                e.digits === actorDigits ||
                (e.lid && e.lid === actorDigits) ||
                extractDigits(e.jid) === actorDigits
            ));
            if (!matched) continue;

            // Deduplicate consecutive identical states
            if (matched.lastState === nextState) continue;

            const nowDate = new Date();
            const timestamp = nowDate.getTime();
            const timeStr = formatTime12h(nowDate);
            const label = nextState === 'online' ? 'Online' : 'Offline';

            matched.lastState = nextState;
            matched.lastChangedAt = timestamp;
            matched.history = Array.isArray(matched.history) ? matched.history : [];
            matched.history.unshift({ state: nextState, timeStr, timestamp });
            if (matched.history.length > MAX_HISTORY_PER_TARGET) {
                matched.history.length = MAX_HISTORY_PER_TARGET;
            }
            saveStore();

            const alertText = `${label} at ${timeStr}\nTarget: ${matched.display}`;
            emitted.push({ digits: matched.digits, display: matched.display, state: nextState, timeStr, alertText });

            if (sock && typeof sock.sendMessage === 'function') {
                try {
                    await sock.sendMessage(ownerDmJid, { text: alertText });
                } catch (sendErr) {
                    console.warn('[trace] Failed to deliver alert to owner DM:', sendErr?.message || sendErr);
                }
            }
        }

        return emitted;
    } catch (err) {
        console.warn('[trace] handlePresenceUpdate error:', err?.message || err);
        return [];
    }
}

/**
 * Re-subscribes to presence updates for all persisted targets when a socket reconnects.
 */
async function rehydrateTracesForSocket(sock, sessionKey) {
    if (!sock || typeof sock.presenceSubscribe !== 'function') return 0;
    const entries = listTraces(sessionKey);
    let count = 0;
    for (const entry of entries) {
        try {
            await sock.presenceSubscribe(entry.jid);
            count++;
            if (entry.lid) {
                await sock.presenceSubscribe(`${entry.lid}@lid`).catch(() => {});
            }
        } catch (err) {
            console.warn(`[trace] Could not re-subscribe ${entry.display}:`, err?.message || err);
        }
    }
    return count;
}

module.exports = {
    TRACE_FILE,
    formatTime12h,
    mapPresenceToState,
    startTrace,
    stopTrace,
    listTraces,
    handlePresenceUpdate,
    rehydrateTracesForSocket
};
