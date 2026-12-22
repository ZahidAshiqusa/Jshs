// YouTube Direct Video Downloader (.video, .ytmp4, .ytv)
const { executeYtDownload } = require('../lib/ytPariApi');
const { getLang } = require('../lib/lang');
const { sendButtonMessage } = require('../lib/buttonHelper');
const { sendFlowInputPrompt } = require('../lib/flowInputHelper');
const { bot } = require('../lib/pluginLoader');

async function videoCommand(sock, chatId, message, args, query) {
    try {
        let m = message?.message || {};
        if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
        let interactiveText = '';
        if (m.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson) {
            try {
                const p = JSON.parse(m.interactiveResponseMessage.nativeFlowResponseMessage.paramsJson);
                interactiveText = String(p.id || p.selectedRowId || p.selectedId || '').trim();
            } catch (_) {}
        }
        const rawText =
            interactiveText ||
            m.conversation ||
            m.extendedTextMessage?.text ||
            m.imageMessage?.caption ||
            m.videoMessage?.caption ||
            m.buttonsResponseMessage?.selectedButtonId ||
            m.listResponseMessage?.singleSelectReply?.selectedRowId ||
            '';
        const searchQuery =
            (query && String(query).trim()) ||
            (Array.isArray(args) && args.length ? args.join(' ').trim() : '') ||
            rawText.split(/\s+/).slice(1).join(' ').trim();

        if (!searchQuery) {
            return await sendFlowInputPrompt(sock, chatId, {
                command: 'video',
                headerTitle: 'YouTube Video HD',
                heading: 'Download Video',
                description: 'Type the video title or paste a YouTube link to download MP4.',
                bodyText: 'Tap *Enter Video Name* below to open the popup and get the HD video in this chat.',
                ctaLabel: 'Enter Video Name',
                fieldLabel: 'Video Title or URL',
                helperText: 'e.g. Alan Walker Faded',
                submitLabel: 'Send Video',
                example: 'Alan Walker Faded',
                footer: 'Powered By ZAID LTD.',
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
    command: ['video', 'ytmp4', 'ytv'],
    menuCommands: ['video', 'ytmp4'],
    description: 'Download YouTube video directly in MP4 format',
    category: 'download',
}, async (sock, chatId, message, args, query) => {
    await videoCommand(sock, chatId, message, args, query);
});