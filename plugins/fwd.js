'use strict';

const fs = require('fs');
const path = require('path');
const { bot } = require('../lib/pluginLoader');
const { toPTT } = require('../lib/converter');
const {
    checkOwnerOrSudo,
    normalizeTargetPhone,
    unwrapQuotedMessage,
    downloadMediaFromContent,
    parseTargetAndText
} = require('../lib/ownerSudoUtils');

const CONVERTER_TMP_DIR = path.join(__dirname, '..', 'database');

function inferAudioExt(mimetype) {
    const m = String(mimetype || '').toLowerCase();
    if (m.includes('ogg') || m.includes('opus')) return 'ogg';
    if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
    if (m.includes('mp4') || m.includes('m4a') || m.includes('aac')) return 'm4a';
    if (m.includes('wav')) return 'wav';
    if (m.includes('webm')) return 'webm';
    return 'mp3';
}

function ensureConverterDir() {
    try {
        if (!fs.existsSync(CONVERTER_TMP_DIR)) {
            fs.mkdirSync(CONVERTER_TMP_DIR, { recursive: true });
        }
    } catch (_) {}
}

bot({
    command: ['fwd', 'forward', 'nofwd'],
    menuCommands: ['.fwd <number> (reply)'],
    description: 'Forward any replied message without the forwarded tag; sends audio as a live voice note (Owner/Sudo)',
    category: 'owner'
}, async (sock, chatId, message, args, query) => {
    const allowed = await checkOwnerOrSudo(sock, message);
    if (!allowed) {
        return sock.sendMessage(chatId, {
            text: 'Access denied. Only the owner and sudo users can use `.fwd`.'
        }, { quoted: message });
    }

    const { targetToken } = parseTargetAndText(args, query);
    const target = normalizeTargetPhone(targetToken);
    if (!target) {
        return sock.sendMessage(chatId, {
            text: '*Direct Forward — Zaid LTD.*\n\nReply to any message and send:\n• `.fwd +923299931199`\n\nAudio and voice messages are sent as live recorded PTT voice notes with no forwarded tag.'
        }, { quoted: message });
    }

    const quoted = unwrapQuotedMessage(message);
    if (!quoted) {
        return sock.sendMessage(chatId, {
            text: 'Reply to the message you want to forward with `.fwd ' + target.display + '`.'
        }, { quoted: message });
    }

    const { contentType, content } = quoted;

    try {
        if (contentType === 'conversation') {
            const text = String(content || '');
            await sock.sendMessage(target.jid, { text });
        } else if (contentType === 'extendedTextMessage') {
            const text = String(content?.text || '');
            await sock.sendMessage(target.jid, { text });
        } else if (contentType === 'audioMessage') {
            const rawAudio = await downloadMediaFromContent(content, 'audio');
            let pttBuffer = rawAudio;
            let mimetype = 'audio/ogg; codecs=opus';

            try {
                ensureConverterDir();
                const ext = inferAudioExt(content.mimetype);
                const converted = await toPTT(rawAudio, ext);
                if (Buffer.isBuffer(converted) && converted.length > 0) {
                    pttBuffer = converted;
                }
            } catch (convErr) {
                console.warn('[fwd] toPTT conversion warning, sending raw audio as PTT:', convErr?.message || convErr);
                mimetype = content.mimetype || 'audio/ogg; codecs=opus';
            }

            const audioPayload = {
                audio: pttBuffer,
                mimetype,
                ptt: true
            };
            if (typeof content.seconds === 'number' && content.seconds > 0) {
                audioPayload.seconds = content.seconds;
            }
            await sock.sendMessage(target.jid, audioPayload);
        } else if (contentType === 'imageMessage') {
            const imgBuffer = await downloadMediaFromContent(content, 'image');
            const payload = {
                image: imgBuffer,
                mimetype: content.mimetype || 'image/jpeg'
            };
            if (content.caption) payload.caption = content.caption;
            await sock.sendMessage(target.jid, payload);
        } else if (contentType === 'videoMessage' || contentType === 'ptvMessage') {
            const vidBuffer = await downloadMediaFromContent(content, 'video');
            const payload = {
                video: vidBuffer,
                mimetype: content.mimetype || 'video/mp4'
            };
            if (content.caption) payload.caption = content.caption;
            if (content.gifPlayback) payload.gifPlayback = true;
            if (contentType === 'ptvMessage') payload.ptv = true;
            await sock.sendMessage(target.jid, payload);
        } else if (contentType === 'stickerMessage') {
            const stickerBuffer = await downloadMediaFromContent(content, 'sticker');
            await sock.sendMessage(target.jid, { sticker: stickerBuffer });
        } else if (contentType === 'documentMessage') {
            const docBuffer = await downloadMediaFromContent(content, 'document');
            const payload = {
                document: docBuffer,
                mimetype: content.mimetype || 'application/octet-stream',
                fileName: content.fileName || 'file'
            };
            if (content.caption) payload.caption = content.caption;
            await sock.sendMessage(target.jid, payload);
        } else if (contentType === 'contactMessage') {
            await sock.sendMessage(target.jid, {
                contacts: {
                    displayName: content.displayName || 'Contact',
                    contacts: [{ vcard: content.vcard }]
                }
            });
        } else if (contentType === 'contactsArrayMessage') {
            const list = Array.isArray(content.contacts) ? content.contacts : [];
            await sock.sendMessage(target.jid, {
                contacts: {
                    displayName: content.displayName || `${list.length} Contacts`,
                    contacts: list.map((c) => ({ vcard: c.vcard }))
                }
            });
        } else if (contentType === 'locationMessage' || contentType === 'liveLocationMessage') {
            await sock.sendMessage(target.jid, {
                location: {
                    degreesLatitude: content.degreesLatitude,
                    degreesLongitude: content.degreesLongitude,
                    name: content.name || undefined,
                    address: content.address || undefined
                }
            });
        } else {
            return sock.sendMessage(chatId, {
                text: `Message type \`${contentType}\` is not supported for clean forwarding.`
            }, { quoted: message });
        }

        const label = contentType === 'audioMessage' ? 'live voice note (PTT)' : contentType.replace(/Message$/, '');
        return sock.sendMessage(chatId, {
            text: `Sent *${label}* cleanly to *${target.display}* with no forwarded tag.`
        }, { quoted: message });
    } catch (err) {
        console.error('[fwd] failed:', err?.message || err);
        return sock.sendMessage(chatId, {
            text: `Failed to forward message to *${target.display}*: ${err?.message || 'Unknown error'}`
        }, { quoted: message });
    }
});
