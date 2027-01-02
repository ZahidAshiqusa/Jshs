'use strict';

const { bot } = require('../lib/pluginLoader');
const { baileysHub, isPersonalDmJid, safeHttpUrl } = require('../lib/baileysHub');

function extractRawArgs(message) {
    const text = message?.message?.conversation
        || message?.message?.extendedTextMessage?.text
        || message?.message?.imageMessage?.caption
        || message?.message?.videoMessage?.caption
        || '';
    const trimmed = String(text || '').trim();
    const spaceIdx = trimmed.indexOf(' ');
    return spaceIdx >= 0 ? trimmed.slice(spaceIdx + 1).trim() : '';
}

bot({
    command: ['service', 'notice', 'sysnotice'],
    description: 'Send WhatsApp service-style notices, limit sharing, disappearing, chat theme, or announcement cards',
    category: 'baileys',
}, async (sock, chatId, message) => {
    try {
        const raw = extractRawArgs(message);
        if (!raw) {
            await sock.sendMessage(chatId, {
                text: [
                    '*Service-Style & System Notice Commands*',
                    '',
                    '• `.service Your notice text | https://example.com` — Send service card with Learn more link',
                    '• `.service local Your banner text | https://example.com` — Save amber banner in Web Hub view',
                    '• `.service limit on` / `off` — Real WhatsApp Limit Sharing notice',
                    '• `.service disappear 0` / `1` / `7` / `90` — Disappearing messages notice (days)',
                    '• `.service theme WhatsApp-Green` / `Emerald` / `off` — Android chat theme notice',
                    '• `.service reqphone` — Request phone number',
                    '• `.service sharephone` — Share phone number',
                    '• `.service reqloc` — Request location',
                    '',
                    '_Note: WhatsApp blocks spoofing fake E2EE encryption banners to other phones; protocol modes above send real system notices._',
                ].join('\n'),
            }, { quoted: message });
            return;
        }

        const lower = raw.toLowerCase();
        if (lower.startsWith('limit ')) {
            const flag = lower.slice(6).trim();
            const enabled = flag !== 'off' && flag !== 'false' && flag !== '0';
            await baileysHub.sendRichMessage(sock, { jid: chatId, kind: 'service', mode: 'limit_sharing', enabled });
            return;
        }
        if (lower.startsWith('disappear ')) {
            const days = Number(lower.slice(10).trim()) || 0;
            await baileysHub.sendRichMessage(sock, { jid: chatId, kind: 'service', mode: 'disappearing', durationSeconds: days * 86400 });
            return;
        }
        if (lower.startsWith('theme ')) {
            const scheme = raw.slice(6).trim() || 'WhatsApp-Green';
            await baileysHub.sendRichMessage(sock, { jid: chatId, kind: 'service', mode: 'chat_theme', colorScheme: scheme });
            return;
        }
        if (lower === 'reqphone') {
            await baileysHub.sendRichMessage(sock, { jid: chatId, kind: 'service', mode: 'request_phone' });
            return;
        }
        if (lower === 'sharephone') {
            await baileysHub.sendRichMessage(sock, { jid: chatId, kind: 'service', mode: 'share_phone' });
            return;
        }
        if (lower === 'reqloc') {
            await baileysHub.sendRichMessage(sock, { jid: chatId, kind: 'service', mode: 'request_location' });
            return;
        }

        const isLocal = lower.startsWith('local ');
        const payloadText = isLocal ? raw.slice(6).trim() : raw;
        const [bodyPart, linkPart, labelPart] = payloadText.split('|').map((s) => String(s || '').trim());
        const learnMoreUrl = safeHttpUrl(linkPart);
        const res = await baileysHub.sendRichMessage(sock, {
            jid: chatId,
            kind: 'service',
            mode: isLocal ? 'local' : 'card',
            text: bodyPart || 'Messages and calls are end-to-end encrypted.',
            learnMoreUrl,
            learnMoreLabel: labelPart || 'Learn more',
            tone: 'amber',
            icon: 'lock',
        });
        if (isLocal && res.ok) {
            await sock.sendMessage(chatId, { text: 'Added amber service-style banner to the Zaid MD Web Hub chat view.' }, { quoted: message });
        }
    } catch (err) {
        await sock.sendMessage(chatId, { text: `Service notice failed: ${err?.message || 'Unknown error'}` }, { quoted: message });
    }
});

bot({
    command: ['bstyle', 'baileysstyle', 'legacymsg'],
    description: 'Send fresh Baileys 7.4.0 and classic/legacy interactive message styles',
    category: 'baileys',
}, async (sock, chatId, message) => {
    try {
        const raw = extractRawArgs(message);
        const parts = raw.split('|').map((s) => s.trim());
        const sub = String(parts[0] || '').toLowerCase();

        if (!sub || sub === 'help') {
            await sock.sendMessage(chatId, {
                text: [
                    '*Baileys 7.4.0 Fresh & Legacy Message Styles*',
                    '',
                    '• `.bstyle buttons | Title | Body | Btn1,Btn2,Btn3` — Legacy 3-pill buttonsMessage',
                    '• `.bstyle template | Title | Body | BtnLabel | https://url` — Legacy hydrated template',
                    '• `.bstyle list | Title | Body | Row1,Row2,Row3` — Legacy listMessage drawer',
                    '• `.bstyle invoice | Title | 140000 | Notes | https://pay` — PKR Service Invoice card',
                    '• `.bstyle form | Title | Body | Name,Phone,City` — Baileys 7.4.0 in-chat form_message',
                    '• `.bstyle poll | Question | Opt1,Opt2,Opt3` — Poll V6',
                    '• `.bstyle event | Title | Description` — Calendar Event',
                    '• `.bstyle votext | Secret text` — View Once text (personal DM only)',
                    '',
                    'Or tap *+* inside any chat in the Zaid MD Web Hub for full visual composers.',
                ].join('\n'),
            }, { quoted: message });
            return;
        }

        if (sub === 'buttons') {
            const title = parts[1] || 'Zaid MD';
            const body = parts[2] || 'Choose an option below:';
            const labels = (parts[3] || 'Yes,No,Menu').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 3);
            await baileysHub.sendRichMessage(sock, {
                jid: chatId,
                kind: 'legacy_buttons',
                title,
                body,
                buttons: labels.map((text, i) => ({ id: `btn_${i + 1}`, text })),
            });
            return;
        }

        if (sub === 'template') {
            const title = parts[1] || 'Zaid MD';
            const body = parts[2] || 'Open link or tap below:';
            const label = parts[3] || 'Learn more';
            const url = safeHttpUrl(parts[4]);
            const btns = url
                ? [{ type: 'url', text: label, value: url }, { type: 'reply', text: 'Menu', id: '.menu' }]
                : [{ type: 'reply', text: label, id: '.menu' }];
            await baileysHub.sendRichMessage(sock, {
                jid: chatId,
                kind: 'legacy_template',
                title,
                body,
                buttons: btns,
            });
            return;
        }

        if (sub === 'list') {
            const title = parts[1] || 'Options Menu';
            const body = parts[2] || 'Select an item from the list:';
            const rowLabels = (parts[3] || 'Option 1,Option 2').split(',').map((s) => s.trim()).filter(Boolean);
            await baileysHub.sendRichMessage(sock, {
                jid: chatId,
                kind: 'legacy_list',
                title,
                body,
                buttonText: 'Open List',
                sections: [{ title: 'Options', rows: rowLabels.map((t, i) => ({ id: `opt_${i + 1}`, title: t })) }],
            });
            return;
        }

        if (sub === 'invoice') {
            await baileysHub.sendRichMessage(sock, {
                jid: chatId,
                kind: 'invoice',
                title: parts[1] || 'Service Invoice',
                amount: parts[2] || '0',
                notes: parts[3] || '',
                paymentUrl: parts[4] || '',
            });
            return;
        }

        if (sub === 'form') {
            const fieldLabels = (parts[3] || 'Full Name,Phone Number').split(',').map((s) => s.trim()).filter(Boolean);
            await baileysHub.sendRichMessage(sock, {
                jid: chatId,
                kind: 'form',
                title: parts[1] || 'Quick Form',
                body: parts[2] || 'Please fill out this form:',
                fields: fieldLabels.map((label) => ({
                    label,
                    type: /phone|num/i.test(label) ? 'phone' : /mail/i.test(label) ? 'email' : 'text',
                    required: true,
                })),
            });
            return;
        }

        if (sub === 'poll') {
            const question = parts[1] || 'Quick Poll';
            const options = (parts[2] || 'Yes,No').split(',').map((s) => s.trim()).filter(Boolean);
            await baileysHub.sendRichMessage(sock, { jid: chatId, kind: 'poll', question, options });
            return;
        }

        if (sub === 'event') {
            await baileysHub.sendRichMessage(sock, {
                jid: chatId,
                kind: 'event',
                name: parts[1] || 'Scheduled Event',
                description: parts[2] || '',
            });
            return;
        }

        if (sub === 'votext') {
            if (!isPersonalDmJid(chatId)) {
                await sock.sendMessage(chatId, { text: 'View Once text is only allowed in personal 1-on-1 DMs.' }, { quoted: message });
                return;
            }
            const secret = parts.slice(1).join(' | ') || 'Private message';
            await baileysHub.sendRichMessage(sock, { jid: chatId, kind: 'text', text: secret, viewOnce: true });
            return;
        }

        await sock.sendMessage(chatId, { text: 'Unknown style. Send `.bstyle help` to see all available Baileys 7.4.0 fresh & legacy styles.' }, { quoted: message });
    } catch (err) {
        await sock.sendMessage(chatId, { text: `Style send failed: ${err?.message || 'Unknown error'}` }, { quoted: message });
    }
});
