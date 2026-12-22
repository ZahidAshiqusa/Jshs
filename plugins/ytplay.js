// YouTube Play (.ytplay) via https://yt-down-pari.vercel.app/api/download
const { sendYtSelectionMenu } = require('../lib/ytPariApi');
const { getLang } = require('../lib/lang');
const { sendButtonMessage } = require('../lib/buttonHelper');
const { sendFlowInputPrompt } = require('../lib/flowInputHelper');
const { bot } = require('../lib/pluginLoader');

async function ytplayCommand(sock, chatId, query, message) {
    if (!query) {
        return await sendFlowInputPrompt(sock, chatId, {
            command: 'ytplay',
            headerTitle: 'YouTube Play',
            heading: 'YouTube Play',
            description: 'Enter a song or video name to choose Audio or Video quality.',
            bodyText: 'Tap *Enter Song Name* below to enter your song name and tap *Send Answer*.',
            ctaLabel: 'Enter Song Name',
            fieldLabel: 'Song Name or URL',
            helperText: 'e.g. Faded',
            submitLabel: 'Send Answer',
            example: 'Faded',
            footer: 'Powered By ZAID LTD.',
        }, message);
    }

    try {
        await sendYtSelectionMenu(sock, chatId, message, query, 'YouTube Play');
    } catch (error) {
        console.error('YTPlay Error:', error.message);
        await sock.sendMessage(chatId, { react: { text: '❌', key: message.key } });
        await sendButtonMessage(sock, chatId, {
            text: getLang(sock).dl_error || '❌ Error processing YouTube request.',
            footer: 'Powered By ZAID LTD.',
            buttons: [
                { id: '.help download', text: '📥 Download Menu' },
                { id: '.menu', text: '📋 Main Menu' }
            ]
        }, message);
    }
}

bot({
    command: ['ytplay'],
    description: 'Play YouTube audio/video with interactive quality buttons',
    category: 'download',
}, async (sock, chatId, message, args, query) => {
    await ytplayCommand(sock, chatId, query, message);
});