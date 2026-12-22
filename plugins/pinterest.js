// Migrated from commands/pinterest.js

const { getPinterestVideo, isValidPinterestUrl } = require('../lib/pinterestDownloader');
const { getLang } = require('../lib/lang');
const { sendFlowInputPrompt } = require('../lib/flowInputHelper');

async function pinterestCommand(sock, chatId, message) {
    try {
        const text = message.message?.conversation || message.message?.extendedTextMessage?.text || '';
        let url = text.split(' ').slice(1).join(' ').trim();

        if (!url) {
            const quoted = message.message?.extendedTextMessage?.contextInfo?.quotedMessage;
            url = (
                quoted?.conversation ||
                quoted?.extendedTextMessage?.text ||
                ''
            ).trim();
        }

        if (!url) {
            return await sendFlowInputPrompt(sock, chatId, {
                command: 'pinterest',
                headerTitle: 'Pinterest Downloader',
                heading: 'Enter Pinterest Link',
                description: 'Paste a Pinterest pin URL below to download the video.',
                bodyText: 'Tap *Enter Pin Link* below to paste your Pinterest link and tap *Send Answer*.',
                ctaLabel: 'Enter Pin Link',
                fieldLabel: 'Pinterest URL',
                helperText: 'https://pinterest.com/pin/...',
                submitLabel: 'Send Answer',
                example: 'https://pin.it/...',
                footer: 'Powered By ZAID LTD.',
            }, message);
        }

        if (!isValidPinterestUrl(url)) {
            return await sock.sendMessage(chatId, {
                text: getLang(sock).pinterest_invalid
            });
        }

        const data = await getPinterestVideo(url);

        if (!data.status) {
            return await sock.sendMessage(chatId, {
                text: `❌ ${data.error}`
            });
        }

        if (data.thumbnail) {
            await sock.sendMessage(chatId, {
                image: { url: data.thumbnail },
                caption: `📌 *${data.title}*\n\n𝘿𝙤𝙬𝙣𝙡𝙤𝙖𝙙𝙞𝙣𝙜... 🎬\n\n> ᴘᴏᴡᴇʀᴇᴅ ʙʏ ǫᴜᴇᴇɴ ʀɪᴀᴍ`
            });
        }

        await sock.sendMessage(chatId, {
            video: { url: data.downloadUrl },
            mimetype: 'video/mp4',
            caption: `📌 *${data.title}* | ${data.quality}\n\n> ᴘᴏᴡᴇʀᴇᴅ ʙʏ ǫᴜᴇᴇɴ ʀɪᴀᴍ`
        });

    } catch (err) {
        console.error('Pinterest command error:', err.message);
        await sock.sendMessage(chatId, {
            text: '❌ Download failed. Please try again later.'
        });
    }
}



const { bot } = require('../lib/pluginLoader');

bot({
  command: ['pinterest', 'pin'],
  description: 'Download Pinterest image',
  category: 'download',
}, async (sock, chatId, message) => {
  await pinterestCommand(sock, chatId, message);
});