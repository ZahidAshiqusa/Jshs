'use strict';

const settings = require('../settings');
const { loadConfig } = require('./config');
const { sanitizeContextInfo } = require('./messageConfig');

const DEFAULT_CAPTION = 'Powered By ZAID LTD.';
const DEFAULT_BOT_NAME = 'ZAID MD';
const DEFAULT_OWNER_NAME = 'ZAID LTD.';
const DEFAULT_OWNER_NUMBER = '923299931199';

function getBotBranding(sessionNumber = null) {
    let cfg = null;
    try {
        cfg = loadConfig(sessionNumber || null);
    } catch (_) {}
    const botName = sanitizeLegacyText(String(cfg?.BOT_NAME || process.env.BOT_NAME || DEFAULT_BOT_NAME).trim()) || DEFAULT_BOT_NAME;
    const ownerName = sanitizeLegacyText(String(cfg?.BOT_OWNER || process.env.BOT_OWNER || DEFAULT_OWNER_NAME).trim()) || DEFAULT_OWNER_NAME;
    const caption = sanitizeLegacyText(String(cfg?.CAPTION || process.env.BOT_CAPTION || settings.caption || DEFAULT_CAPTION).trim()) || DEFAULT_CAPTION;
    const menuCaption = typeof cfg?.MENU_CAPTION === 'string' ? sanitizeLegacyText(cfg.MENU_CAPTION.trim()) : '';
    const menuMediaMode = ['both', 'video', 'image'].includes(String(cfg?.MENU_MEDIA_MODE || 'both').toLowerCase())
        ? String(cfg.MENU_MEDIA_MODE).toLowerCase()
        : 'both';
    const menuTypewriter = String(cfg?.MENU_TYPEWRITER ?? 'true').toLowerCase() !== 'false';
    return { botName, ownerName, caption, menuCaption, menuMediaMode, menuTypewriter };
}

function getBotCaption(sessionNumber = null) {
    return getBotBranding(sessionNumber).caption;
}

function sanitizeLegacyText(value) {
    if (typeof value !== 'string' || !value) return value;
    let out = value;
    out = out.replace(/Dani Joiya|Urooj Choudhary|Dev-Kango|OfficialKango|Hector Manuel/gi, DEFAULT_OWNER_NAME);
    out = out.replace(/Queen[\s-]?Riam|Dani[\s-]?MD/gi, DEFAULT_BOT_NAME);
    out = out.replace(/254141693915|923291001302|233257767765/g, DEFAULT_OWNER_NUMBER);
    out = out.replace(/\b(RIAM|Queen|Urooj|Dani)~/g, 'ZAID~');
    out = out.replace(/©\s*(?:DANI MD|QUEEN RIAM|Urooj Choudhary|Dani Joiya)/gi, DEFAULT_CAPTION);
    return out;
}

function shouldAttachChannelForward() {
    return false;
}

function applyMessageCaptionAndBranding(content, sessionNumber = null) {
    if (!content || typeof content !== 'object' || content._zaidBranded) {
        return content;
    }

    const captionText = getBotCaption(sessionNumber);
    const skipLegacySanitize = Boolean(content._skipLegacySanitize);
    const next = { ...content, _zaidBranded: true };

    if (!skipLegacySanitize) {
        if (typeof next.text === 'string') {
            next.text = sanitizeLegacyText(next.text);
        }
        if (typeof next.footer === 'string') {
            next.footer = sanitizeLegacyText(next.footer);
        }
    }

    // Apply Powered By ZAID LTD. caption on any file/media/document sent by the bot
    const isMediaOrFile = Boolean(
        next.document ||
        next.image ||
        (next.video && !next.ptv)
    );

    if (isMediaOrFile && !next._skipAutoCaption) {
        const existingCaption = typeof next.caption === 'string'
            ? (skipLegacySanitize ? next.caption : sanitizeLegacyText(next.caption)).trim()
            : '';
        if (!existingCaption) {
            next.caption = captionText;
        } else if (!existingCaption.toLowerCase().includes(captionText.toLowerCase())) {
            next.caption = `${existingCaption}\n\n${captionText}`;
        } else {
            next.caption = existingCaption;
        }
    } else if (typeof next.caption === 'string' && !skipLegacySanitize) {
        next.caption = sanitizeLegacyText(next.caption);
    }

    // Strip any channel-forwarded contextInfo from outgoing bot messages
    if (next.contextInfo) {
        const cleaned = sanitizeContextInfo(next.contextInfo);
        if (cleaned) {
            next.contextInfo = cleaned;
        } else {
            delete next.contextInfo;
        }
    }

    delete next._zaidBranded;
    delete next._skipAutoCaption;
    delete next._skipChannelForward;
    delete next._skipLegacySanitize;
    return next;
}

function attachChannelContextToRelayMessage(msg) {
    if (!msg || typeof msg !== 'object') return msg;
    if (msg.interactiveMessage && typeof msg.interactiveMessage === 'object' && msg.interactiveMessage.contextInfo) {
        const cleaned = sanitizeContextInfo(msg.interactiveMessage.contextInfo);
        msg.interactiveMessage = { ...msg.interactiveMessage };
        if (cleaned) msg.interactiveMessage.contextInfo = cleaned;
        else delete msg.interactiveMessage.contextInfo;
    }
    for (const wrapperKey of ['viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension']) {
        const inner = msg[wrapperKey]?.message;
        if (inner?.interactiveMessage && typeof inner.interactiveMessage === 'object' && inner.interactiveMessage.contextInfo) {
            const cleaned = sanitizeContextInfo(inner.interactiveMessage.contextInfo);
            inner.interactiveMessage = { ...inner.interactiveMessage };
            if (cleaned) inner.interactiveMessage.contextInfo = cleaned;
            else delete inner.interactiveMessage.contextInfo;
        }
    }
    if (msg.extendedTextMessage && typeof msg.extendedTextMessage === 'object' && msg.extendedTextMessage.contextInfo) {
        const cleaned = sanitizeContextInfo(msg.extendedTextMessage.contextInfo);
        msg.extendedTextMessage = { ...msg.extendedTextMessage };
        if (cleaned) msg.extendedTextMessage.contextInfo = cleaned;
        else delete msg.extendedTextMessage.contextInfo;
    }
    return msg;
}

module.exports = {
    DEFAULT_CAPTION,
    DEFAULT_BOT_NAME,
    DEFAULT_OWNER_NAME,
    DEFAULT_OWNER_NUMBER,
    getBotBranding,
    getBotCaption,
    sanitizeLegacyText,
    shouldAttachChannelForward,
    applyMessageCaptionAndBranding,
    attachChannelContextToRelayMessage,
};
