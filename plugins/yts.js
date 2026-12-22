// Interactive YouTube Search & Audio/Video Selector (.yts, .ytsearch)
const { sendYtsSearchMenu, sendYtsFormatPrompt } = require('../lib/ytPariApi');
const { sendButtonMessage } = require('../lib/buttonHelper');
const { sendFlowInputPrompt } = require('../lib/flowInputHelper');
const { bot } = require('../lib/pluginLoader');

function getRawCommandText(message) {
    let m = message?.message || {};
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    if (m.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson) {
        try {
            const p = JSON.parse(m.interactiveResponseMessage.nativeFlowResponseMessage.paramsJson);
            const val = p.id || p.selectedRowId || p.selectedId || p.display_text || p.title;
            if (val) return String(val).trim();
        } catch (_) {}
    }
    return (
        m.conversation ||
        m.extendedTextMessage?.text ||
        m.imageMessage?.caption ||
        m.videoMessage?.caption ||
        m.buttonsResponseMessage?.selectedButtonId ||
        m.buttonsResponseMessage?.selectedDisplayText ||
        m.listResponseMessage?.singleSelectReply?.selectedRowId ||
        ''
    ).trim();
}

async function ytsCommand(sock, chatId, message, args, query) {
    try {
        const text = getRawCommandText(message);
        const searchQuery =
            (query && String(query).trim()) ||
            (Array.isArray(args) && args.length ? args.join(' ').trim() : '') ||
            text.split(/\s+/).slice(1).join(' ').trim();

        if (!searchQuery) {
            return await sendFlowInputPrompt(sock, chatId, {
                command: 'yts',
                headerTitle: 'YouTube Search',
                heading: 'Search YouTube',
                description: 'Type the song or video name below and tap Submit to view results.',
                bodyText: 'Tap *Enter Song Name* below to open the popup and search YouTube directly in this chat.',
                ctaLabel: 'Enter Song Name',
                fieldLabel: 'Song Name',
                helperText: 'e.g. Alan Walker Faded',
                submitLabel: 'Search Now',
                example: 'Alan Walker Faded',
                footer: 'Powered By ZAID LTD.',
            }, message);
        }

        await sendYtsSearchMenu(sock, chatId, message, searchQuery);
    } catch (error) {
        console.error('[yts.js] Error:', error.message);
        try {
            await sock.sendMessage(chatId, { react: { text: '❌', key: message.key } });
            await sendButtonMessage(sock, chatId, {
                text: `❌ YouTube search failed: ${error.message}`,
                footer: 'Powered By ZAID LTD.',
                menuTitle: 'Menu',
                buttons: [
                    { id: '.help download', text: '📥 Download Menu' },
                    { id: '.menu', text: '📋 Main Menu' }
                ]
            }, message);
        } catch (_) {}
    }
}

async function ytsPickCommand(sock, chatId, message, args, query) {
    try {
        const text = getRawCommandText(message);
        const videoTarget =
            (query && String(query).trim()) ||
            (Array.isArray(args) && args.length ? args.join(' ').trim() : '') ||
            text.split(/\s+/).slice(1).join(' ').trim();

        if (!videoTarget) {
            return await sendButtonMessage(sock, chatId, {
                text: '❌ No YouTube track selected. Try `.yts <song name>`.',
                footer: 'Powered By ZAID LTD.',
                menuTitle: 'Menu',
                buttons: [
                    { id: '.help download', text: '📥 Download Menu' },
                    { id: '.menu', text: '📋 Main Menu' }
                ]
            }, message);
        }

        await sendYtsFormatPrompt(sock, chatId, message, videoTarget);
    } catch (error) {
        console.error('[yts.js] ytsPick error:', error.message);
        try {
            await sock.sendMessage(chatId, { react: { text: '❌', key: message.key } });
            await sock.sendMessage(chatId, { text: `❌ Failed to load selected video: ${error.message}` }, { quoted: message });
        } catch (_) {}
    }
}

bot({
    command: ['yts', 'ytsearch'],
    menuCommands: ['yts'],
    description: 'Search YouTube songs and choose Audio or Video via Menu selector',
    category: 'download',
}, async (sock, chatId, message, args, query) => {
    await ytsCommand(sock, chatId, message, args, query);
});

bot({
    command: ['yts_pick'],
    hidden: true,
    description: 'Internal callback after selecting a YouTube result from .yts Menu',
    category: 'download',
}, async (sock, chatId, message, args, query) => {
    await ytsPickCommand(sock, chatId, message, args, query);
});
