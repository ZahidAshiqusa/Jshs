// YouTube Direct Video Downloader (.video, .ytmp4, .ytv)
const { executeYtDownload } = require('../lib/ytPariApi');
const { getLang } = require('../lib/lang');
const { sendButtonMessage } = require('../lib/buttonHelper');
const { bot } = require('../lib/pluginLoader');

async function videoCommand(sock, chatId, message, args, query) {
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
            return await sendButtonMessage(sock, chatId, {
                text: `🎬 *${getLang(sock).dl_no_video || 'Please provide a video title or YouTube URL!'}*\n\nExample: \`.video Alan Walker Faded\``,
                footer: 'Powered By Dani Joiya',
                menuTitle: 'Menu',
                buttons: [
                    { id: '.help download', text: '📥 Download Menu' },
                    { id: '.menu', text: '📋 Main Menu' }
                ]
            }, message);
        }

        // Send HD video directly in 720p without asking resolution
        await executeYtDownload(sock, chatId, message, '720p', searchQuery, { skipFollowUpButtons: true });
    } catch (error) {
        console.error('[video.js] Error:', error.message);
        try {
            await sock.sendMessage(chatId, { react: { text: '❌', key: message.key } });
            await sendButtonMessage(sock, chatId, {
                text: '❌ Download failed. Please try again later.',
                footer: 'Powered By Dani Joiya',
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
    command: ['video', 'ytmp4', 'ytv'],
    menuCommands: ['video', 'ytmp4'],
    description: 'Download YouTube video directly in MP4 format',
    category: 'download',
}, async (sock, chatId, message, args, query) => {
    await videoCommand(sock, chatId, message, args, query);
});