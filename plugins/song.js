// YouTube Direct MP3 Audio Downloader (.play, .song, .mp3, .music, .ytmp3) & .ytdl callback
const { executeYtDownload } = require('../lib/ytPariApi');
const { getLang } = require('../lib/lang');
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

async function songCommand(sock, chatId, message, args, query) {
    try {
        const text = getRawCommandText(message);
        const searchQuery =
            (query && String(query).trim()) ||
            (Array.isArray(args) && args.length ? args.join(' ').trim() : '') ||
            text.split(/\s+/).slice(1).join(' ').trim();

        if (!searchQuery) {
            return await sendFlowInputPrompt(sock, chatId, {
                command: 'play',
                headerTitle: 'Play Song MP3',
                heading: 'Play Song',
                description: 'Type the song name or paste a YouTube link to download MP3 audio.',
                bodyText: 'Tap *Enter Song Name* below to open the popup and receive your song in this chat.',
                ctaLabel: 'Enter Song Name',
                fieldLabel: 'Song Name',
                helperText: 'e.g. Alan Walker Faded',
                submitLabel: 'Send Song',
                example: 'Alan Walker Faded',
                footer: 'Powered By ZAID LTD.',
            }, message);
        }

        // Send song directly in MP3 without asking Audio/Video
        await executeYtDownload(sock, chatId, message, 'audio', searchQuery, { skipFollowUpButtons: true });
    } catch (error) {
        console.error('Error in songCommand:', error.message);
        if (error.message?.includes('Connection Closed') || error.message?.includes('Connection Terminated')) return;
        try {
            await sock.sendMessage(chatId, { react: { text: '❌', key: message.key } });
            await sendButtonMessage(sock, chatId, {
                text: getLang(sock).dl_failed || '❌ Download failed. Please try again.',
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

async function ytdlCallbackCommand(sock, chatId, message, args, query) {
    try {
        const text = getRawCommandText(message);
        const rawRest =
            (query && String(query).trim()) ||
            (Array.isArray(args) && args.length ? args.join(' ').trim() : '') ||
            text.split(/\s+/).slice(1).join(' ').trim();

        const parts = rawRest.split(/\s+/).filter(Boolean);
        const mode = parts[0] || 'audio';
        const videoTarget = parts.slice(1).join(' ').trim();

        if (!videoTarget) {
            return await sendButtonMessage(sock, chatId, {
                text: '❌ Please specify a YouTube song or video first using `.yts <query>`, `.play <query>`, or `.video <query>`.',
                footer: 'Powered By ZAID LTD.',
                menuTitle: 'Menu',
                buttons: [
                    { id: '.help download', text: '📥 Download Menu' },
                    { id: '.menu', text: '📋 Main Menu' }
                ]
            }, message);
        }

        await executeYtDownload(sock, chatId, message, mode, videoTarget, { skipFollowUpButtons: true });
    } catch (error) {
        console.error('Error in ytdlCallbackCommand:', error.message);
        try {
            await sock.sendMessage(chatId, { react: { text: '❌', key: message.key } });
            await sendButtonMessage(sock, chatId, {
                text: `❌ Download error: ${error.message}`,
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

bot({
    command: ['play', 'song', 'mp3', 'music', 'ytmp3'],
    menuCommands: ['play', 'song', 'mp3'],
    description: 'Download YouTube song directly in MP3 format',
    category: 'download',
}, async (sock, chatId, message, args, query) => {
    await songCommand(sock, chatId, message, args, query);
});

bot({
    command: ['ytdl'],
    hidden: true,
    description: 'Internal callback for interactive YouTube Audio/Video selection',
    category: 'download',
}, async (sock, chatId, message, args, query) => {
    await ytdlCallbackCommand(sock, chatId, message, args, query);
});