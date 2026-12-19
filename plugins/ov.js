'use strict';

const { generateWAMessageFromContent } = require('baileys');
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

bot({
    command: ['ov', 'viewonce'],
    menuCommands: ['.ov <number> <text>'],
    description: 'Send text or replied media to a number in View Once format (Owner/Sudo)',
    category: 'owner'
}, async (sock, chatId, message, args, query) => {
    const allowed = await checkOwnerOrSudo(sock, message);
    if (!allowed) {
        return sock.sendMessage(chatId, {
            text: 'Access denied. Only the owner and sudo users can use `.ov`.'
        }, { quoted: message });
    }

    const { targetToken, trailingText } = parseTargetAndText(args, query);
    const target = normalizeTargetPhone(targetToken);
    if (!target) {
        return sock.sendMessage(chatId, {
            text: '*View Once Sender — Zaid LTD.*\n\nUsage:\n• `.ov +923299931199 Your message`\n• Reply to an image, video, or audio and send `.ov +923299931199 [optional caption]`'
        }, { quoted: message });
    }

    const quoted = unwrapQuotedMessage(message);

    try {
        // Mode 1: Reply to media -> send media with viewOnce: true
        if (quoted && SUPPORTED_MEDIA_TYPES[quoted.contentType]) {
            const spec = SUPPORTED_MEDIA_TYPES[quoted.contentType];
            const mediaBuffer = await downloadMediaFromContent(quoted.content, spec.downloadType);
            if (!mediaBuffer || mediaBuffer.length === 0) {
                return sock.sendMessage(chatId, {
                    text: 'Could not download the replied media. Please try again with a valid image, video, or audio.'
                }, { quoted: message });
            }

            const payload = {
                [spec.sendKey]: mediaBuffer,
                mimetype: quoted.content.mimetype || spec.defaultMime,
                viewOnce: true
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

            await sock.sendMessage(target.jid, payload);

            const mediaLabel = spec.sendKey === 'image'
                ? 'image'
                : spec.sendKey === 'video'
                    ? 'video'
                    : (payload.ptt ? 'voice note' : 'audio');

            return sock.sendMessage(chatId, {
                text: `Sent *${mediaLabel}* in View Once format to *${target.display}*.`
            }, { quoted: message });
        }

        // Mode 2: Text-only -> wrap inside viewOnceMessageV2
        if (!trailingText) {
            return sock.sendMessage(chatId, {
                text: 'Provide a message text or reply to an image, video, or audio.\nExample: `.ov +923299931199 Hello there`'
            }, { quoted: message });
        }

        const innerMessage = {
            viewOnceMessageV2: {
                message: {
                    extendedTextMessage: {
                        text: trailingText
                    }
                }
            }
        };

        const waMsg = generateWAMessageFromContent(target.jid, innerMessage, {
            userJid: sock?.user?.id || target.jid
        });

        await sock.relayMessage(target.jid, waMsg.message, {
            messageId: waMsg.key.id
        });

        return sock.sendMessage(chatId, {
            text: `Sent text message in View Once envelope to *${target.display}*.\n_Note: Some WhatsApp client versions may render text-only view-once bubbles differently._`
        }, { quoted: message });
    } catch (err) {
        console.error('[ov] failed:', err?.message || err);
        return sock.sendMessage(chatId, {
            text: `Failed to send View Once message to *${target.display}*: ${err?.message || 'Unknown error'}`
        }, { quoted: message });
    }
});
