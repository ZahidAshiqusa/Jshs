// Migrated from commands/attp.js

const sharp = require('sharp');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Jimp, loadFont, measureText, measureTextHeight } = require('jimp');
const { SANS_64_BLACK } = require('jimp/fonts');
const { getLang } = require('../lib/lang');

async function attpCommand(sock, chatId, message) {
    const userMessage = message.message.conversation || message.message.extendedTextMessage?.text || '';
    const text = userMessage.split(' ').slice(1).join(' ');

    if (!text) {
        await sock.sendMessage(chatId, { text: getLang(sock).attp_no_text });
        return;
    }

    const width = 512;
    const height = 512;
    const tempDir = path.join(os.tmpdir(), 'zaid_temp');
    try { if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true }); } catch (_) {}
    const stickerPath = path.join(tempDir, `sticker-${Date.now()}.png`);

    try {
        const font = await loadFont(SANS_64_BLACK);
        const image = new Jimp({ width, height, color: 0xffffffff });

        const textWidth = measureText(font, text);
        const textHeight = measureTextHeight(font, text, width);

        const x = Math.max(0, (width - textWidth) / 2);
        const y = Math.max(0, (height - textHeight) / 2);

        image.print({ font, x, y, text, maxWidth: width });
        await image.write(stickerPath);

        const stickerBuffer = await sharp(stickerPath)
            .resize(512, 512, { fit: 'cover' })
            .webp()
            .toBuffer();

        await sock.sendMessage(chatId, {
            sticker: stickerBuffer,
            mimetype: 'image/webp',
            packname: 'My Sticker Pack',
            author: 'My Bot',
        });
    } catch (error) {
        console.error('Error generating sticker:', error);
        await sock.sendMessage(chatId, { text: getLang(sock).attp_failed });
    } finally {
        try { if (fs.existsSync(stickerPath)) fs.unlinkSync(stickerPath); } catch (_) {}
    }
}



const { bot } = require('../lib/pluginLoader');

bot({
  command: ['attp'],
  description: 'Animated text sticker',
  category: 'photo',
}, async (sock, chatId, message) => {
  await attpCommand(sock, chatId, message);
});