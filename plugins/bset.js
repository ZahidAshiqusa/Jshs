// Menu & Button Style Setter (.bset)
// Sends simple text prompt to reply with 1, 2, 3, or 4 to change menu/button style.

const { loadConfig, saveConfig } = require('../lib/config');
const { bot } = require('../lib/pluginLoader');

async function bsetCommand(sock, chatId, message, args) {
    const sessionNumber = sock?._sessionNumber || null;
    const cfg = loadConfig(sessionNumber);
    const arg = String(args[0] || '').trim();

    if (!['1', '2', '3', '4'].includes(arg)) {
        const currentStyle = cfg.BUTTON_STYLE || (cfg.BUTTONMODE === 'off' ? '4' : '2');
        const styleDescriptions = {
            '1': '1. Classic Interactive Buttons (.button1)',
            '2': '2. Selector List Menu (.button2) (Active)',
            '3': '3. New Style Buttons (.button3)',
            '4': '4. Plain Text / No Buttons'
        };

        const text =
            `⚙️ *MENU & BUTTON STYLE SETTINGS*\n\n` +
            `Current Style: *${styleDescriptions[currentStyle] || '2. Selector List Menu'}*\n\n` +
            `Reply with \`.bset <number>\` or type a number from 1 to 4:\n` +
            `*1.* Classic Interactive Buttons\n` +
            `*2.* Selector List Menu\n` +
            `*3.* New Style Buttons\n` +
            `*4.* Plain Text (No Buttons)\n\n` +
            `_Example: .bset 1_`;

        await sock.sendMessage(chatId, { text }, { quoted: message });
        return;
    }

    if (arg === '4') {
        cfg.BUTTONMODE = 'off';
        cfg.BUTTON_STYLE = '4';
    } else {
        cfg.BUTTONMODE = 'on';
        cfg.BUTTON_STYLE = arg;
    }
    saveConfig(cfg, sessionNumber);

    const names = {
        '1': 'Classic Interactive Buttons (.button1)',
        '2': 'Selector List Menu (.button2)',
        '3': 'New Style Buttons (.button3)',
        '4': 'Plain Text (No Buttons)'
    };

    await sock.sendMessage(chatId, {
        text: `✅ *Menu Style Updated Successfully!*\n\nNew Style: *${names[arg]}*\n\nTest it by typing \`.menu\``
    }, { quoted: message });
}

bot({
    command: ['bset', 'bsettings', 'buttonset'],
    menuCommands: ['bset'],
    description: 'Configure menu and button styles via simple text prompt (1-4)',
    category: 'general',
}, async (sock, chatId, message, args) => {
    await bsetCommand(sock, chatId, message, args);
});
