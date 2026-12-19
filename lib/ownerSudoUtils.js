'use strict';

const { downloadContentFromMessage } = require('baileys');
const isOwner = require('./isOwner');
const { isSudo } = require('./index');

function getSessionId(sock) {
    const raw = sock?._sessionNumber || sock?.user?.id || '';
    return String(raw).split('@')[0].split(':')[0].replace(/\D/g, '') || null;
}

/**
 * Returns true if the message sender is an owner or a configured sudo user.
 */
async function checkOwnerOrSudo(sock, message) {
    if (!message) return false;
    const sessionId = getSessionId(sock);
    if (isOwner(null, message, sock, sessionId)) {
        return true;
    }

    const candidates = isOwner.extractCandidateIds(message, '');
    for (const candidate of candidates) {
        if (!candidate) continue;
        try {
            if (await isSudo(candidate, sessionId)) {
                return true;
            }
        } catch (_) {}
    }
    return false;
}

/**
 * Resolves the linked session owner's self-DM JID.
 */
function getOwnerDmJid(sock) {
    const candidates = [
        sock?._sessionNumber,
        sock?.user?.id,
        process.env.OWNER_NUMBER,
        '923299931199'
    ];
    for (const raw of candidates) {
        const digits = String(raw || '').split('@')[0].split(':')[0].replace(/\D/g, '');
        if (digits.length >= 8) {
            return `${digits}@s.whatsapp.net`;
        }
    }
    return '923299931199@s.whatsapp.net';
}

/**
 * Normalizes a target phone number or WhatsApp JID.
 * - Preserves explicit @lid or @s.whatsapp.net JIDs
 * - Converts Pakistani local 03XXXXXXXXX -> 923XXXXXXXXX, +92 / 0092 -> 92
 * - Accepts valid 8-15 digit international numbers without rewriting foreign codes
 */
function normalizeTargetPhone(raw) {
    const input = String(raw || '').trim();
    if (!input) return null;

    if (input.endsWith('@lid')) {
        const digits = input.split('@')[0].split(':')[0].replace(/\D/g, '');
        if (digits.length < 5) return null;
        return { clean: digits, display: `${digits}@lid`, jid: `${digits}@lid`, isLid: true };
    }

    if (input.endsWith('@s.whatsapp.net')) {
        const digits = input.split('@')[0].split(':')[0].replace(/\D/g, '');
        if (digits.length < 8 || digits.length > 15) return null;
        return { clean: digits, display: `+${digits}`, jid: `${digits}@s.whatsapp.net`, isLid: false };
    }

    let digits = input.replace(/\D/g, '');
    if (!digits) return null;

    if (digits.startsWith('00')) {
        digits = digits.slice(2);
    }

    if (/^03\d{9}$/.test(digits)) {
        digits = `92${digits.slice(1)}`;
    } else if (/^3\d{9}$/.test(digits)) {
        digits = `92${digits}`;
    } else if (/^9203\d{9}$/.test(digits)) {
        digits = `92${digits.slice(3)}`;
    }

    if (digits.length < 8 || digits.length > 15) {
        return null;
    }

    return {
        clean: digits,
        display: `+${digits}`,
        jid: `${digits}@s.whatsapp.net`,
        isLid: false
    };
}

/**
 * Safely unwraps Baileys container messages (ephemeral, viewOnce, documentWithCaption).
 */
function unwrapMessageContainer(rawMsg) {
    let current = rawMsg;
    let guard = 0;
    while (current && typeof current === 'object' && guard < 8) {
        guard++;
        if (current.ephemeralMessage?.message) {
            current = current.ephemeralMessage.message;
        } else if (current.viewOnceMessage?.message) {
            current = current.viewOnceMessage.message;
        } else if (current.viewOnceMessageV2?.message) {
            current = current.viewOnceMessageV2.message;
        } else if (current.viewOnceMessageV2Extension?.message) {
            current = current.viewOnceMessageV2Extension.message;
        } else if (current.documentWithCaptionMessage?.message) {
            current = current.documentWithCaptionMessage.message;
        } else {
            break;
        }
    }
    return current || null;
}

/**
 * Extracts contextInfo from any incoming message shape.
 */
function getContextInfo(message) {
    const msg = unwrapMessageContainer(message?.message);
    if (!msg) return null;
    const keys = Object.keys(msg);
    for (const key of keys) {
        const val = msg[key];
        if (val && typeof val === 'object' && val.contextInfo) {
            return val.contextInfo;
        }
    }
    return null;
}

/**
 * Unwraps the quoted/replied message from a command message.
 */
function unwrapQuotedMessage(message) {
    const contextInfo = getContextInfo(message);
    if (!contextInfo?.quotedMessage) return null;

    const rawQuoted = unwrapMessageContainer(contextInfo.quotedMessage);
    if (!rawQuoted || typeof rawQuoted !== 'object') return null;

    const ignoredKeys = new Set(['messageContextInfo', 'senderKeyDistributionMessage']);
    const contentType = Object.keys(rawQuoted).find((k) => !ignoredKeys.has(k) && rawQuoted[k] != null);
    if (!contentType) return null;

    return {
        rawQuoted,
        contentType,
        content: rawQuoted[contentType],
        stanzaId: contextInfo.stanzaId || '',
        participant: contextInfo.participant || ''
    };
}

/**
 * Streams and returns a Buffer for a Baileys media message object.
 */
async function downloadMediaFromContent(content, mediaType) {
    const stream = await downloadContentFromMessage(content, mediaType);
    const chunks = [];
    for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
}

/**
 * Extracts the raw text/caption/button payload string from a message.
 */
function getRawCommandText(message) {
    const msg = unwrapMessageContainer(message?.message);
    if (!msg) return '';
    return String(
        msg.conversation ||
        msg.extendedTextMessage?.text ||
        msg.imageMessage?.caption ||
        msg.videoMessage?.caption ||
        msg.buttonsResponseMessage?.selectedButtonId ||
        msg.listResponseMessage?.singleSelectReply?.selectedRowId ||
        msg.templateButtonReplyMessage?.selectedId ||
        ''
    ).trim();
}

/**
 * Splits a command body (after the command name) into target phone string and trailing text.
 * Prefers `query` (original case), falls back to stripping the command prefix/name from `message`,
 * then falls back to `args` (Array or string).
 */
function parseTargetAndText(args, query, message) {
    let rawQuery = String(query || '').trim();

    if (!rawQuery && message) {
        const rawText = getRawCommandText(message);
        const cmdMatch = rawText.match(/^(?:[.!#/@])?\S+(?:\s+([\s\S]*))?$/);
        if (cmdMatch && cmdMatch[1]) {
            rawQuery = String(cmdMatch[1]).trim();
        }
    }

    if (!rawQuery) {
        if (typeof args === 'string' && args.trim()) {
            rawQuery = args.trim();
        } else if (Array.isArray(args) && args.length > 0) {
            const targetToken = String(args[0] || '').trim();
            const trailing = args.slice(1).join(' ').trim();
            return { targetToken, trailingText: trailing };
        }
    }

    if (!rawQuery) {
        return { targetToken: '', trailingText: '' };
    }

    const match = rawQuery.match(/^(\S+)(?:\s+([\s\S]*))?$/);
    if (!match) {
        return { targetToken: rawQuery, trailingText: '' };
    }

    return {
        targetToken: match[1].trim(),
        trailingText: String(match[2] || '').trim()
    };
}

module.exports = {
    getSessionId,
    checkOwnerOrSudo,
    getOwnerDmJid,
    normalizeTargetPhone,
    unwrapMessageContainer,
    getContextInfo,
    unwrapQuotedMessage,
    downloadMediaFromContent,
    getRawCommandText,
    parseTargetAndText
};
