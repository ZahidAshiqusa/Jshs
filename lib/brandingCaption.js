'use strict';

const settings = require('../settings');
const { loadConfig } = require('./config');
const { sanitizeContextInfo } = require('./messageConfig');

const DEFAULT_CAPTION = 'Powered By Dani Joiya';
const DEFAULT_BOT_NAME = 'Dani MD';
const DEFAULT_OWNER_NAME = 'Dani Joiya';
const DEFAULT_OWNER_NUMBER = '923291001302';

function getBotCaption(sessionNumber = null) {
    try {
        if (sessionNumber) {
            const cfg = loadConfig(sessionNumber);
            if (cfg && typeof cfg.CAPTION === 'string' && cfg.CAPTION.trim()) {
                return cfg.CAPTION.trim();
            }
        }
    } catch (_) {}
    return String(process.env.BOT_CAPTION || settings.caption || DEFAULT_CAPTION).trim() || DEFAULT_CAPTION;
}

function sanitizeLegacyText(value) {
    if (typeof value !== 'string' || !value) return value;
    let out = value;
    out = out.replace(/Zaid Ashiq X Ultra V\. Coder/gi, DEFAULT_BOT_NAME);
    out = out.replace(/Zaid Ashiq/gi, DEFAULT_OWNER_NAME);
    out = out.replace(/Urooj Choudhary/gi, DEFAULT_OWNER_NAME);
    out = out.replace(/Queen[\s-]?Riam/gi, DEFAULT_BOT_NAME);
    out = out.replace(/Dev-Kango|OfficialKango|Hector Manuel/gi, DEFAULT_OWNER_NAME);
    out = out.replace(/254141693915|923299931199|233257767765/g, DEFAULT_OWNER_NUMBER);
    out = out.replace(/\b(RIAM|Queen|Urooj)~/g, 'Dani~');
    out = out.replace(/©\s*(?:DANI MD|QUEEN RIAM|Urooj Choudhary)/gi, DEFAULT_CAPTION);
    return out;
}

function shouldAttachChannelForward() {
    return false;
}

function applyMessageCaptionAndBranding(content, sessionNumber = null) {
    if (!content || typeof content !== 'object' || content._daniBranded) {
        return content;
    }

    const captionText = getBotCaption(sessionNumber);
    const next = { ...content, _daniBranded: true };

    if (typeof next.text === 'string') {
        next.text = sanitizeLegacyText(next.text);
    }
    if (typeof next.footer === 'string') {
        next.footer = sanitizeLegacyText(next.footer);
    }

    // Apply Powered By Dani Joiya caption on any file/media/document sent by the bot
    const isMediaOrFile = Boolean(
        next.document ||
        next.image ||
        (next.video && !next.ptv)
    );

    if (isMediaOrFile && !next._skipAutoCaption) {
        const existingCaption = typeof next.caption === 'string' ? sanitizeLegacyText(next.caption).trim() : '';
        if (!existingCaption) {
            next.caption = captionText;
        } else if (!existingCaption.toLowerCase().includes(captionText.toLowerCase())) {
            next.caption = `${existingCaption}\n\n${captionText}`;
        } else {
            next.caption = existingCaption;
        }
    } else if (typeof next.caption === 'string') {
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

    delete next._daniBranded;
    delete next._skipAutoCaption;
    delete next._skipChannelForward;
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
    getBotCaption,
    sanitizeLegacyText,
    shouldAttachChannelForward,
    applyMessageCaptionAndBranding,
    attachChannelContextToRelayMessage,
};
