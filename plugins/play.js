// YouTube Direct Audio Command (.playaudio)
const { executeYtDownload } = require('../lib/ytPariApi');
const { getLang } = require('../lib/lang');
const { sendButtonMessage } = require('../lib/buttonHelper');
const { sendFlowInputPrompt } = require('../lib/flowInputHelper');
const { bot } = require('../lib/pluginLoader');

async function playCommand(sock, chatId, message, args, query) {
    try {
        const rawText =
            message.message?.conversation ||
            message.message?.extendedTextMessage?.text ||
            message.message?.imageMessage?.caption ||
            message.message?.videoMessage?.caption ||
            '';
        const searchQuery =
            (query && String(query).trim()) ||
            (Array.isArray(args) && args.length ? args.join(' ').trim() : '') ||
            rawText.split(/\s+/).slice(1).join(' ').trim();

        if (!searchQuery) {
            return await sendFlowInputPrompt(sock, chatId, {
                command: 'playaudio',
                headerTitle: 'Download Audio MP3',
                heading: 'Download Song MP3',
                description: 'Enter a song name or YouTube URL to receive the MP3 directly.',
                bodyText: 'Tap *Enter Song Name* below to open the popup and download MP3 audio in this chat.',
                ctaLabel: 'Enter Song Name',
                fieldLabel: 'Song Name or URL',
                helperText: 'e.g. Alan Walker Faded',
                submitLabel: 'Get MP3',
                example: 'Alan Walker Faded',
                footer: 'Powered By ZAID LTD.',
            }, message);
        }

        await executeYtDownload(sock, chatId, message, 'audio', searchQuery, { skipFollowUpButtons: true });
    } catch (error) {
        console.error('Error in playCommand:', error.message);
        if (error.message?.includes('Connection Closed') || error.message?.includes('Connection Terminated')) return;
        try {
            await sock.sendMessage(chatId, { react: { text: '❌', key: message.key } });
            await sendButtonMessage(sock, chatId, {
                text: getLang(sock).dl_failed || '❌ Download failed.',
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
    command: ['playaudio'],
    description: 'Download YouTube audio directly in MP3 format',
    category: 'download',
}, async (sock, chatId, message, args, query) => {
    await playCommand(sock, chatId, message, args, query);
});
