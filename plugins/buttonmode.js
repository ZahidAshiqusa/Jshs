// Toggle button UI mode & button styles (.buttonmode, .button1, .button2, .button3)

const { loadConfig, saveConfig } = require('../lib/config');
const { isButtonModeOn, sendButtonMessage } = require('../lib/buttonHelper');
const { getLang } = require('../lib/lang');

async function buttonmodeCommand(sock, chatId, message, args) {
    const cfg = loadConfig();
    const arg = args[0]?.toLowerCase();

    if (!arg || !['on', 'off', '1', '2', '3'].includes(arg)) {
        const currentMode = cfg.BUTTONMODE === 'off' ? 'OFF ❌' : 'ON ✅';
        const currentStyle = cfg.BUTTON_STYLE || '2';
        const styleName = currentStyle === '1' ? 'Classic Buttons (.button1)' : (currentStyle === '3' ? 'New Style Buttons (.button3)' : 'Selector List Menu (.button2)');
        const text =
            `🔘 *Button Mode & Style Settings*\n\n` +
            `Status: *${currentMode}*\n` +
            `Active Style: *${styleName}*\n\n` +
            `*Quick Commands:*\n` +
            `• \`.button1\` — Classic Interactive Buttons\n` +
            `• \`.button2\` — Selector List Menu\n` +
            `• \`.button3\` — New Style Buttons\n` +
            `• \`.buttonmode off\` — Disable buttons`;

        if (isButtonModeOn()) {
            await sendButtonMessage(sock, chatId, {
                text,
                footer: 'Powered By Dani Joiya',
                buttons: [
                    { id: '.button1', text: '1️⃣ Style 1' },
                    { id: '.button2', text: '2️⃣ Style 2' },
                    { id: '.button3', text: '3️⃣ Style 3' },
                ],
            }, message);
        } else {
            await sock.sendMessage(chatId, { text });
        }
        return;
    }

    if (arg === 'on' || arg === 'off') {
        cfg.BUTTONMODE = arg;
        saveConfig(cfg);
        await sock.sendMessage(chatId, {
            text: arg === 'on' ? '✅ Button mode turned ON.' : '❌ Button mode turned OFF.'
        });
        return;
    }

    if (['1', '2', '3'].includes(arg)) {
        cfg.BUTTONMODE = 'on';
        cfg.BUTTON_STYLE = arg;
        saveConfig(cfg);

        const names = {
            '1': 'Classic Interactive Buttons (.button1)',
            '2': 'Selector List Menu (.button2)',
            '3': 'New Style Buttons (.button3)',
        };

        await sock.sendMessage(chatId, {
            text: `✅ *Button Style Updated!*\n\nActive Style: *${names[arg]}*\n\nTest it by typing \`.menu\``
        });
        return;
    }
}

const { bot } = require('../lib/pluginLoader');

bot({
  command: ['buttonmode', 'button1', 'button2', 'button3'],
  menuCommands: ['buttonmode'],
  description: 'Configure interactive button styles (1, 2, 3)',
  category: 'owner',
}, async (sock, chatId, message, args, query, ctx) => {
    const raw = String(ctx?.userMessage || message?.message?.conversation || '').trim().toLowerCase();
    let styleArg = args;
    if (raw.includes('.button1')) styleArg = ['1'];
    else if (raw.includes('.button2')) styleArg = ['2'];
    else if (raw.includes('.button3')) styleArg = ['3'];
    await buttonmodeCommand(sock, chatId, message, styleArg);
});