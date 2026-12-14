'use strict';

const crypto = require('crypto');
const database = require('./database');

const { sendButtonMessage } = require('./buttonHelper');

let detectedPublicBaseUrl = '';

function setDetectedPublicBaseUrl(url) {
    if (!url || typeof url !== 'string') return;
    const trimmed = url.trim().replace(/\/+$/, '');
    if (/^https?:\/\/[^/\s]+/i.test(trimmed) && !trimmed.includes('127.0.0.1') && !trimmed.includes('localhost')) {
        detectedPublicBaseUrl = trimmed;
    }
}

function getSiteSettingsUrl() {
    const envUrl = String(
        process.env.APP_URL ||
        (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : '') ||
        detectedPublicBaseUrl ||
        ''
    )
        .trim()
        .replace(/\/+$/, '');

    if (envUrl && !envUrl.includes('MY_APP_URL')) {
        return `${envUrl}/settings`;
    }
    return `http://localhost:${Number(process.env.PORT) || 3000}/settings`;
}

function generateRandomSettingsPassword(length = 10) {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
    let out = '';
    for (let i = 0; i < length; i++) {
        out += alphabet[crypto.randomInt(0, alphabet.length)];
    }
    return out;
}

function resolveSessionPhoneNumber(sock, message) {
    const rawCandidates = [
        sock?.user?.id,
        sock?._sessionNumber,
        message?.key?.fromMe ? message?.key?.remoteJid : null,
        process.env.OWNER_NUMBER,
        '923299931199',
    ];

    for (const raw of rawCandidates) {
        if (!raw) continue;
        const clean = database.normalizeWhatsAppDigits(String(raw).split(':')[0].split('@')[0]);
        if (clean && clean.length >= 7 && clean.length <= 15) {
            return clean;
        }
    }
    return '923299931199';
}

async function handleSettingsPasswordCommand(sock, chatId, message, mode = 'settings') {
    const ownerNumber = resolveSessionPhoneNumber(sock, message);
    const ownerJid = `${ownerNumber}@s.whatsapp.net`;
    const password = generateRandomSettingsPassword(10);

    database.saveSettingsPassword(ownerNumber, password);

    const deliveryJid = String(chatId || '').endsWith('@g.us') ? ownerJid : chatId;
    const isPasswordOnly = String(mode || '').toLowerCase() === 'password';

    if (isPasswordOnly) {
        const copyOnlyButtons = [
            {
                name: 'cta_copy',
                buttonParamsJson: JSON.stringify({
                    display_text: '📋 Copy Password',
                    id: 'copy_settings_password',
                    copy_code: password,
                }),
            },
        ];

        let sent = false;
        try {
            await sendButtonMessage(
                sock,
                deliveryJid,
                {
                    text: password,
                    footer: '',
                    clean: true,
                    forceButtons: true,
                    forceNativeFlow: true,
                    buttonStyle: '1',
                    buttons: copyOnlyButtons,
                },
                deliveryJid === chatId ? { quoted: message } : undefined
            );
            sent = true;
        } catch (err) {
            console.warn('[settingsAuth] password clean button fallback:', err.message);
        }

        if (!sent) {
            await sock.sendMessage(
                deliveryJid,
                { text: password, _skipAutoCaption: true },
                deliveryJid === chatId ? { quoted: message } : undefined
            );
        }

        if (deliveryJid !== chatId) {
            await sock.sendMessage(
                chatId,
                { text: password, _skipAutoCaption: true },
                { quoted: message }
            );
        }
        return true;
    }

    const settingsUrl = getSiteSettingsUrl();

    const messageText =
        `🔐 *ZAID MD — BOT SETTINGS ACCESS*\n\n` +
        `🌐 *Settings Link:* ${settingsUrl}\n` +
        `📱 *WhatsApp Number:* +${ownerNumber}\n` +
        `🔑 *Password:* \`${password}\`\n\n` +
        `Tap *Copy Password* below, open the settings link, and sign in with your WhatsApp number and password to manage Always Online, Auto React, Prefix, Profile Picture, and all WhatsApp Privacy settings.\n\n` +
        `_Powered By ZAID LTD._`;

    const buttons = [
        {
            name: 'cta_copy',
            buttonParamsJson: JSON.stringify({
                display_text: '📋 Copy Password',
                id: 'copy_settings_password',
                copy_code: password,
            }),
        },
        {
            name: 'cta_url',
            buttonParamsJson: JSON.stringify({
                display_text: '⚙️ Open Settings',
                url: settingsUrl,
                merchant_url: settingsUrl,
            }),
        },
    ];

    let sent = false;
    try {
        await sendButtonMessage(
            sock,
            deliveryJid,
            {
                text: messageText,
                footer: 'Powered By ZAID LTD.',
                buttons,
                menuTitle: 'Menu',
            },
            deliveryJid === chatId ? { quoted: message } : undefined
        );
        sent = true;
    } catch (err) {
        console.warn('[settingsAuth] sendButtonMessage fallback:', err.message);
    }

    if (!sent) {
        await sock.sendMessage(
            deliveryJid,
            { text: messageText },
            deliveryJid === chatId ? { quoted: message } : undefined
        );
    }

    if (deliveryJid !== chatId) {
        await sock.sendMessage(
            chatId,
            {
                text: `🔐 Your personal settings link and random password have been sent to your Private DM (+${ownerNumber}).`,
            },
            { quoted: message }
        );
    }

    return true;
}

module.exports = {
    setDetectedPublicBaseUrl,
    getSiteSettingsUrl,
    generateRandomSettingsPassword,
    resolveSessionPhoneNumber,
    handleSettingsPasswordCommand,
};
