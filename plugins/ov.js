'use strict';

const { generateWAMessageFromContent } = require('baileys');
const { Jimp, loadFont, measureText, measureTextHeight } = require('jimp');
const { SANS_64_WHITE, SANS_32_WHITE, SANS_16_WHITE } = require('jimp/fonts');
const { bot } = require('../lib/pluginLoader');
const {
    checkOwnerOrSudo,
    normalizeTargetPhone,
    unwrapQuotedMessage,
    downloadMediaFromContent,
    parseTargetAndText
} = require('../lib/ownerSudoUtils');

const SUPPORTED_MEDIA_TYPES = {
    imageMessage: { downloadType: 'image', sendKey: 'image', defaultMime: 'image/jpeg' },
    videoMessage: { downloadType: 'video', sendKey: 'video', defaultMime: 'video/mp4' },
    ptvMessage: { downloadType: 'video', sendKey: 'video', defaultMime: 'video/mp4' },
    audioMessage: { downloadType: 'audio', sendKey: 'audio', defaultMime: 'audio/ogg; codecs=opus' }
};

const MAX_CARD_TEXT_LENGTH = 900;
let _fontCachePromise = null;

function getCardFonts() {
    if (!_fontCachePromise) {
        _fontCachePromise = Promise.all([
            loadFont(SANS_64_WHITE),
            loadFont(SANS_32_WHITE),
            loadFont(SANS_16_WHITE)
        ]).then(([large, medium, small]) => ({ large, medium, small }))
            .catch((err) => {
                _fontCachePromise = null;
                throw err;
            });
    }
    return _fontCachePromise;
}

function normalizeTextForBitmapFont(input) {
    return String(input || '')
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
        .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
        .replace(/[\u2013\u2014\u2015]/g, '-')
        .replace(/\u2026/g, '...')
        .replace(/\u00A0/g, ' ')
        .trim();
}

function canRenderWithBitmapFont(text) {
    if (!text || text.length > MAX_CARD_TEXT_LENGTH) return false;
    // Allow printable ASCII, newlines, and tabs (what Jimp's built-in SANS fonts render accurately)
    return /^[\x20-\x7E\n\t]+$/.test(text);
}

/**
 * Wraps plain text into lines that fit maxWidth with the provided Jimp font.
 */
function wrapTextLines(font, text, maxWidth) {
    const paragraphs = text.split('\n');
    const lines = [];

    for (const para of paragraphs) {
        const trimmed = para.trim();
        if (!trimmed) {
            lines.push('');
            continue;
        }
        const words = trimmed.split(/\s+/);
        let current = '';

        for (const word of words) {
            const candidate = current ? `${current} ${word}` : word;
            if (measureText(font, candidate) <= maxWidth) {
                current = candidate;
            } else {
                if (current) {
                    lines.push(current);
                    current = '';
                }
                // Break overly long unbroken tokens (e.g. URLs) cleanly
                if (measureText(font, word) > maxWidth) {
                    let chunk = '';
                    for (const ch of word) {
                        const nextChunk = chunk + ch;
                        if (measureText(font, nextChunk) > maxWidth && chunk) {
                            lines.push(chunk);
                            chunk = ch;
                        } else {
                            chunk = nextChunk;
                        }
                    }
                    current = chunk;
                } else {
                    current = word;
                }
            }
        }
        if (current) {
            lines.push(current);
        }
    }

    return lines;
}

/**
 * Draws a clean 1px-style horizontal or vertical solid rectangle directly on a Jimp image.
 */
function drawRect(img, x, y, w, h, color) {
    const width = img.bitmap.width;
    const height = img.bitmap.height;
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(width, Math.floor(x + w));
    const y1 = Math.min(height, Math.floor(y + h));
    for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
            img.setPixelColor(color, px, py);
        }
    }
}

/**
 * Renders a crisp minimalist dark card PNG so View Once text actually delivers
 * as a real tappable View Once bubble on all WhatsApp Android/iOS/Web clients.
 */
async function renderViewOnceTextCard(rawText) {
    const text = normalizeTextForBitmapFont(rawText);
    const { large, medium, small } = await getCardFonts();

    const width = 1080;
    const padX = 84;
    const maxTextWidth = width - padX * 2;
    const headerHeight = 132;
    const footerPad = 88;

    let bodyFont = large;
    let lineStep = 78;
    if (text.length > 140) {
        bodyFont = medium;
        lineStep = 46;
    } else if (text.length > 48) {
        const largeHeight = measureTextHeight(large, text, maxTextWidth);
        if (largeHeight > 460) {
            bodyFont = medium;
            lineStep = 46;
        }
    }

    let lines = wrapTextLines(bodyFont, text, maxTextWidth);
    if (bodyFont === large && lines.length > 6) {
        bodyFont = medium;
        lineStep = 46;
        lines = wrapTextLines(bodyFont, text, maxTextWidth);
    }

    if (lines.length > 24) {
        return null;
    }

    const contentHeight = Math.max(lineStep, lines.length * lineStep);
    const height = Math.max(640, Math.min(1920, headerHeight + 56 + contentHeight + footerPad));

    const bgColor = 0x111214ff;
    const borderColor = 0x2a2c32ff;
    const accentColor = 0x4b5563ff;

    const img = new Jimp({ width, height, color: bgColor });

    // Subtle crisp frame around the card
    drawRect(img, 24, 24, width - 48, 2, borderColor);
    drawRect(img, 24, height - 26, width - 48, 2, borderColor);
    drawRect(img, 24, 24, 2, height - 48, borderColor);
    drawRect(img, width - 26, 24, 2, height - 48, borderColor);

    // Minimalist View Once header + hairline rule
    img.print({ font: small, x: padX, y: 66, text: 'VIEW ONCE MESSAGE' });
    drawRect(img, padX, 108, width - padX * 2, 2, accentColor);

    // Vertically center the wrapped body text inside the available area
    const bodyTopArea = headerHeight + 24;
    const bodyAvailHeight = height - bodyTopArea - footerPad;
    const startY = bodyTopArea + Math.max(24, Math.floor((bodyAvailHeight - contentHeight) / 2));

    let curY = startY;
    for (const line of lines) {
        if (line) {
            img.print({ font: bodyFont, x: padX, y: curY, text: line });
        }
        curY += lineStep;
    }

    return await img.getBuffer('image/png');
}

function extractQuotedText(quoted) {
    if (!quoted) return '';
    if (quoted.contentType === 'conversation') {
        return String(quoted.content || '').trim();
    }
    if (quoted.contentType === 'extendedTextMessage') {
        return String(quoted.content?.text || '').trim();
    }
    return '';
}

async function resolveTargetJid(sock, target) {
    if (!target || target.isLid || typeof sock?.onWhatsApp !== 'function') {
        return { exists: true, jid: target?.jid || '' };
    }
    try {
        const results = await sock.onWhatsApp(target.clean);
        if (Array.isArray(results) && results.length > 0) {
            const match = results[0];
            if (match && match.exists === false) {
                return { exists: false, jid: target.jid };
            }
            if (match && match.exists && match.jid) {
                return { exists: true, jid: match.jid };
            }
        }
    } catch (err) {
        console.warn('[ov] onWhatsApp lookup skipped:', err?.message || err);
    }
    return { exists: true, jid: target.jid };
}

function replyRaw(sock, chatId, text, quoted) {
    return sock.sendMessage(chatId, {
        text,
        _skipLegacySanitize: true
    }, quoted ? { quoted } : undefined);
}

bot({
    command: ['ov', 'viewonce'],
    menuCommands: ['.ov <number> <text>'],
    description: 'Send text or replied media to a number in View Once format (Owner/Sudo)',
    category: 'owner'
}, async (sock, chatId, message, args, query) => {
    const allowed = await checkOwnerOrSudo(sock, message);
    if (!allowed) {
        return replyRaw(sock, chatId, 'Access denied. Only the owner and sudo users can use `.ov`.', message);
    }

    const { targetToken, trailingText } = parseTargetAndText(args, query, message);
    const target = normalizeTargetPhone(targetToken);
    if (!target) {
        return replyRaw(
            sock,
            chatId,
            '*View Once Sender — Zaid LTD.*\n\nUsage:\n• `.ov 254141693915 Your message`\n• `.ov +923299931199 Your message`\n• Reply to a text, image, video, or audio and send `.ov 254141693915`',
            message
        );
    }

    const quoted = unwrapQuotedMessage(message);

    try {
        const resolved = await resolveTargetJid(sock, target);
        if (!resolved.exists) {
            return replyRaw(
                sock,
                chatId,
                `The number *${target.display}* is not registered on WhatsApp.`,
                message
            );
        }
        const targetJid = resolved.jid || target.jid;

        // Mode 1: Reply to media -> send media with viewOnce: true
        if (quoted && SUPPORTED_MEDIA_TYPES[quoted.contentType]) {
            const spec = SUPPORTED_MEDIA_TYPES[quoted.contentType];
            const mediaBuffer = await downloadMediaFromContent(quoted.content, spec.downloadType);
            if (!mediaBuffer || mediaBuffer.length === 0) {
                return replyRaw(
                    sock,
                    chatId,
                    'Could not download the replied media. Please try again with a valid image, video, or audio.',
                    message
                );
            }

            const payload = {
                [spec.sendKey]: mediaBuffer,
                mimetype: quoted.content.mimetype || spec.defaultMime,
                viewOnce: true,
                _skipAutoCaption: true,
                _skipLegacySanitize: true
            };

            if (spec.sendKey === 'audio') {
                payload.ptt = Boolean(quoted.content.ptt);
                if (typeof quoted.content.seconds === 'number') {
                    payload.seconds = quoted.content.seconds;
                }
            } else {
                const caption = trailingText || quoted.content.caption || '';
                if (caption) {
                    payload.caption = caption;
                }
                if (spec.sendKey === 'video' && quoted.content.gifPlayback) {
                    payload.gifPlayback = true;
                }
            }

            await sock.sendMessage(targetJid, payload);

            const mediaLabel = spec.sendKey === 'image'
                ? 'image'
                : spec.sendKey === 'video'
                    ? 'video'
                    : (payload.ptt ? 'voice note' : 'audio');

            return replyRaw(
                sock,
                chatId,
                `Sent *${mediaLabel}* in View Once format to *${target.display}*.`,
                message
            );
        }

        // Mode 2: Text-only (typed directly or replied to a text message)
        const textToSend = trailingText || extractQuotedText(quoted);
        if (!textToSend) {
            return replyRaw(
                sock,
                chatId,
                `Provide message text or reply to a text/image/video/audio.\nExample: \`.ov ${target.clean} Hello there\``,
                message
            );
        }

        // WhatsApp mobile clients do not natively display plain text view-once bubbles;
        // render Latin text as a real View Once image card so it delivers and opens once on all devices.
        const normalizedForCard = normalizeTextForBitmapFont(textToSend);
        if (canRenderWithBitmapFont(normalizedForCard)) {
            let cardBuffer = null;
            try {
                cardBuffer = await renderViewOnceTextCard(normalizedForCard);
            } catch (renderErr) {
                console.warn('[ov] text card render failed, falling back to envelope:', renderErr?.message || renderErr);
            }

            if (cardBuffer && cardBuffer.length > 0) {
                await sock.sendMessage(targetJid, {
                    image: cardBuffer,
                    mimetype: 'image/png',
                    viewOnce: true,
                    _skipAutoCaption: true,
                    _skipLegacySanitize: true
                });

                return replyRaw(
                    sock,
                    chatId,
                    `Sent text in View Once card to *${target.display}*.`,
                    message
                );
            }
        }

        // Fallback for non-Latin scripts, emojis, or very long text: raw viewOnceMessageV2 envelope
        const innerMessage = {
            viewOnceMessageV2: {
                message: {
                    messageContextInfo: {
                        deviceListMetadata: {},
                        deviceListMetadataVersion: 2
                    },
                    extendedTextMessage: {
                        text: textToSend
                    }
                }
            }
        };

        const waMsg = generateWAMessageFromContent(targetJid, innerMessage, {
            userJid: sock?.user?.id || targetJid
        });

        await sock.relayMessage(targetJid, waMsg.message, {
            messageId: waMsg.key.id
        });

        return replyRaw(
            sock,
            chatId,
            `Sent text message in View Once envelope to *${target.display}*.\n_Note: Some WhatsApp mobile clients restrict plain text-only view-once bubbles._`,
            message
        );
    } catch (err) {
        console.error('[ov] failed:', err?.message || err);
        return replyRaw(
            sock,
            chatId,
            `Failed to send View Once message to *${target.display}*: ${err?.message || 'Unknown error'}`,
            message
        );
    }
});
