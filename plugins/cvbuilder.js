'use strict';

const { downloadContentFromMessage, normalizeMessageContent } = require('baileys');
const { bot } = require('../lib/pluginLoader');
const { checkOwnerOrSudo } = require('../lib/ownerSudoUtils');
const { sendCvStyleAlbum } = require('../lib/cvBuilder/session');
const {
    listAllStyles,
    listPacks,
    importStylesFromZipBuffer,
    MAX_ZIP_BYTES,
} = require('../lib/cvBuilder/store');

function getQuotedDocumentMessage(message) {
    const m = normalizeMessageContent(message?.message) || message?.message || {};
    const quotedRaw = m?.extendedTextMessage?.contextInfo?.quotedMessage || null;
    const quoted = quotedRaw ? (normalizeMessageContent(quotedRaw) || quotedRaw) : null;
    const directDoc = m?.documentMessage || m?.documentWithCaptionMessage?.message?.documentMessage || null;
    if (directDoc) return directDoc;
    if (quoted) {
        return quoted.documentMessage || quoted.documentWithCaptionMessage?.message?.documentMessage || null;
    }
    return null;
}

async function downloadDocumentBuffer(docMsg) {
    const declaredSize = Number(docMsg?.fileLength || 0);
    if (declaredSize > MAX_ZIP_BYTES) {
        throw new Error('ZIP file exceeds the 25 MB limit.');
    }
    const stream = await downloadContentFromMessage(docMsg, 'document');
    const chunks = [];
    let total = 0;
    for await (const chunk of stream) {
        total += chunk.length;
        if (total > MAX_ZIP_BYTES) {
            throw new Error('ZIP file exceeds the 25 MB limit.');
        }
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}

bot(
    {
        command: ['cv', 'cvbuilder', 'cvmenu', 'resume', 'resumebuilder'],
        menuCommands: ['cv', 'cvbuilder'],
        description: 'Open CV Builder Menu with swipeable style cards and A4 PDF export',
        category: 'cv',
    },
    async (sock, chatId, message) => {
        await sendCvStyleAlbum(sock, chatId, message, 0);
    }
);

bot(
    {
        command: ['cvstyles', 'resumestyles'],
        menuCommands: ['cvstyles'],
        description: 'List all available built-in and ZIP-imported CV styles',
        category: 'cv',
    },
    async (sock, chatId, message) => {
        const styles = listAllStyles({ includeDisabled: false });
        const packs = listPacks();
        const lines = [
            `╭──────────────────────╮`,
            `│   *CV STYLE LIBRARY* │`,
            `╰──────────────────────╯`,
            ``,
            `Available styles: *${styles.length}*${packs.length ? ` (${packs.length} ZIP pack${packs.length === 1 ? '' : 's'})` : ''}`,
            ``,
            ...styles.map((s, idx) => `${idx + 1}. *${s.name}* — ${s.source === 'zip' ? 'ZIP Pack' : 'Built-in'}\n   _${s.tagline || s.layout}_`),
            ``,
            `_Send \`.cv\` to browse swipeable preview cards and create your PDF._`,
        ];
        await sock.sendMessage(chatId, { text: lines.join('\n') }, { quoted: message });
    }
);

bot(
    {
        command: ['cvimport', 'importcvzip'],
        menuCommands: ['cvimport'],
        description: 'Owner only: Reply to a CV Builder ZIP file to import all styles',
        category: 'cv',
    },
    async (sock, chatId, message) => {
        const allowed = Boolean(message?.key?.fromMe) || await checkOwnerOrSudo(sock, message);
        if (!allowed) {
            await sock.sendMessage(chatId, { text: '🔒 Only the bot owner can import CV style ZIP packs.' }, { quoted: message });
            return;
        }

        const docMsg = getQuotedDocumentMessage(message);
        if (!docMsg) {
            await sock.sendMessage(
                chatId,
                { text: 'Reply to a *.zip* CV Builder style pack document with `.cvimport` (or upload it in Settings → CV Styles).' },
                { quoted: message }
            );
            return;
        }

        const fileName = String(docMsg.fileName || 'cv-styles.zip');
        const isZip = /\.zip$/i.test(fileName) || /zip/i.test(String(docMsg.mimetype || ''));
        if (!isZip) {
            await sock.sendMessage(chatId, { text: 'Please reply to a valid `.zip` file containing CV styles.' }, { quoted: message });
            return;
        }

        try {
            await sock.sendMessage(chatId, { text: '⏳ Inspecting & safely importing CV styles from ZIP...' }, { quoted: message });
            const buffer = await downloadDocumentBuffer(docMsg);
            const { pack, addedStyles } = importStylesFromZipBuffer(buffer, fileName);
            const summary = [
                `✅ *CV Style Pack Imported!*`,
                `📦 *Pack:* ${pack.name}`,
                `🎨 *Added Styles:* ${addedStyles.length}`,
                ``,
                ...addedStyles.slice(0, 12).map((s, i) => `${i + 1}. ${s.name}`),
                addedStyles.length > 12 ? `...and ${addedStyles.length - 12} more` : '',
                ``,
                `_Send \`.cv\` to preview all styles in the swipeable album._`,
            ].filter(Boolean).join('\n');
            await sock.sendMessage(chatId, { text: summary }, { quoted: message });
        } catch (err) {
            await sock.sendMessage(
                chatId,
                { text: `❌ Could not import ZIP: ${err?.message || 'Unknown error'}` },
                { quoted: message }
            );
        }
    }
);
