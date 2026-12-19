'use strict';

const { bot } = require('../lib/pluginLoader');
const {
    checkOwnerOrSudo,
    getSessionId,
    getOwnerDmJid
} = require('../lib/ownerSudoUtils');
const {
    startTrace,
    stopTrace,
    listTraces,
    formatTime12h
} = require('../lib/presenceTraceService');

bot({
    command: ['trace'],
    menuCommands: ['.trace <number>'],
    description: 'Trace online/offline presence and send real-time logs to owner DM (Owner/Sudo)',
    category: 'owner'
}, async (sock, chatId, message, args, query) => {
    const allowed = await checkOwnerOrSudo(sock, message);
    if (!allowed) {
        return sock.sendMessage(chatId, {
            text: 'Access denied. Only the owner and sudo users can use `.trace`.'
        }, { quoted: message });
    }

    const sessionKey = getSessionId(sock) || 'default';
    const rawInput = String(query || (Array.isArray(args) ? args.join(' ') : '')).trim();
    const parts = rawInput ? rawInput.split(/\s+/) : [];
    const sub = String(parts[0] || '').toLowerCase();

    if (!rawInput) {
        return sock.sendMessage(chatId, {
            text: '*Presence Trace — Zaid LTD.*\n\nCommands:\n• `.trace +923299931199` — Start real-time online/offline alerts to owner DM\n• `.trace list` — Show active traced targets & latest logs\n• `.trace stop +923299931199` — Stop tracing one number\n• `.trace stop all` — Stop all active traces'
        }, { quoted: message });
    }

    // .trace list
    if (sub === 'list') {
        const entries = listTraces(sessionKey);
        if (entries.length === 0) {
            return sock.sendMessage(chatId, {
                text: 'No active presence traces right now.\nStart one with `.trace +923299931199`.'
            }, { quoted: message });
        }

        const lines = entries.map((entry, idx) => {
            const recent = Array.isArray(entry.history) && entry.history.length > 0
                ? entry.history.slice(0, 3).map((h) => `   • ${h.state === 'online' ? 'Online' : 'Offline'} at ${h.timeStr}`).join('\n')
                : '   • Waiting for presence events...';
            const stateLabel = entry.lastState
                ? `${entry.lastState === 'online' ? 'Online' : 'Offline'} (since ${entry.lastChangedAt ? formatTime12h(entry.lastChangedAt) : '—'})`
                : 'Unknown';
            return `${idx + 1}. *${entry.display}* — ${stateLabel}\n${recent}`;
        });

        return sock.sendMessage(chatId, {
            text: `*Active Presence Traces (${entries.length})*\n\n${lines.join('\n\n')}`
        }, { quoted: message });
    }

    // .trace stop <number|all>
    if (sub === 'stop' || sub === 'off' || sub === 'remove' || sub === 'del') {
        const targetArg = parts.slice(1).join(' ').trim();
        if (!targetArg) {
            return sock.sendMessage(chatId, {
                text: 'Specify a number or `all`.\nExample: `.trace stop +923299931199` or `.trace stop all`'
            }, { quoted: message });
        }

        const res = stopTrace(sessionKey, targetArg);
        if (res.removedAll) {
            return sock.sendMessage(chatId, {
                text: `Stopped all active traces (${res.removedCount} removed).`
            }, { quoted: message });
        }
        if (!res.ok) {
            return sock.sendMessage(chatId, {
                text: `No active trace found for \`${targetArg}\`.`
            }, { quoted: message });
        }
        return sock.sendMessage(chatId, {
            text: `Stopped tracing *${res.removed.display}*.`
        }, { quoted: message });
    }

    // .trace <number>
    const result = await startTrace(sock, sessionKey, rawInput);
    if (!result.ok) {
        return sock.sendMessage(chatId, {
            text: result.error
        }, { quoted: message });
    }

    const ownerDmDigits = getOwnerDmJid(sock).split('@')[0];
    return sock.sendMessage(chatId, {
        text: `Now tracing *${result.entry.display}*.\n\nReal-time alerts formatted like \`Online at ${formatTime12h()}\` / \`Offline at ${formatTime12h()}\` will be sent to the owner DM (+${ownerDmDigits}).\n\nStop anytime with \`.trace stop ${result.entry.display}\`.`
    }, { quoted: message });
});
