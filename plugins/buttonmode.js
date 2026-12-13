// Toggle button UI mode & button styles (.buttonmode, .button1, .button2, .button3)

const { loadConfig, saveConfig } = require('../lib/config');
const { isButtonModeOn, sendButtonMessage } = require('../lib/buttonHelper');
const { bot } = require('../lib/pluginLoader');

async function buttonmodeCommand(sock, chatId, message, args) {
    const sessionNumber = sock?._sessionNumber || null;
    const cfg = loadConfig(sessionNumber);
    const arg = String(args[0] || '').toLowerCase().trim();

    if (!arg || !['on', 'off', '1', '2', '3', '4'].includes(arg)) {
        const currentMode = cfg.BUTTONMODE === 'off' ? 'OFF ❌' : 'ON ✅';
        const currentStyle = cfg.BUTTONMODE === 'off' ? '4' : (cfg.BUTTON_STYLE || '2');
        const styleName = currentStyle === '1'
            ? 'Interactive Buttons (.button1)'
            : (currentStyle === '3'
                ? 'New Style Buttons (.button3)'
                : (currentStyle === '4' ? 'Plain Text (No Buttons)' : 'Selector List Menu (.button2)'));
        const text =
            `🔘 *Button Mode & Style Settings*\n\n` +
            `Status: *${currentMode}*\n` +
            `Active Style: *${styleName}*\n\n` +
            `*Quick Commands:*\n` +
            `• \`.button1\` — Interactive Tap Buttons\n` +
            `• \`.button2\` — Selector List Menu\n` +
            `• \`.button3\` — Bottom-Sheet New Style Buttons\n` +
            `• \`.bset\` — Reply 1-4 menu setter\n` +
            `• \`.buttonmode off\` — Plain Text Mode`;

        if (isButtonModeOn(sessionNumber)) {
            await sendButtonMessage(sock, chatId, {
                text,
                footer: 'Powered By Dani Joiya',
                menuTitle: 'Menu',
                sectionTitle: 'Select Button Style',
                buttons: [
                    { id: '.button1', text: '1️⃣ Interactive (.button1)' },
                    { id: '.button2', text: '2️⃣ Selector (.button2)' },
                    { id: '.button3', text: '3️⃣ New Style (.button3)' },
                ],
            }, message);
        } else {
            await sock.sendMessage(chatId, { text });
        }
        return;
    }

    if (arg === 'on' || arg === 'off') {
        cfg.BUTTONMODE = arg;
        if (arg === 'off') cfg.BUTTON_STYLE = '4';
        else if (cfg.BUTTON_STYLE === '4') cfg.BUTTON_STYLE = '2';
        saveConfig(cfg, sessionNumber);
        await sock.sendMessage(chatId, {
            text: arg === 'on' ? '✅ Button mode turned ON.' : '❌ Button mode turned OFF (Plain Text mode active).'
        });
        return;
    }

    if (arg === '4') {
        cfg.BUTTONMODE = 'off';
        cfg.BUTTON_STYLE = '4';
        saveConfig(cfg, sessionNumber);
        await sock.sendMessage(chatId, {
            text: '✅ *Button Style Updated!*\n\nActive Style: *Plain Text (No Buttons)*\n\nTest it with `.menu`'
        });
        return;
    }

    if (['1', '2', '3'].includes(arg)) {
        cfg.BUTTONMODE = 'on';
        cfg.BUTTON_STYLE = arg;
        saveConfig(cfg, sessionNumber);

        const names = {
            '1': 'Interactive Tap Buttons (.button1)',
            '2': 'Selector List Menu (.button2)',
            '3': 'Bottom-Sheet New Style Buttons (.button3)',
        };

        await sendButtonMessage(sock, chatId, {
            text: `✅ *Button Style Updated!*\n\nActive Style: *${names[arg]}*\n\nTest it right now with \`.menu\``,
            footer: 'Powered By Dani Joiya',
            menuTitle: 'Menu',
            sectionTitle: 'Test New Style',
            buttons: [
                { id: '.menu', text: '📋 Test .menu Now' },
                { id: '.bset', text: '⚙️ Style Settings' },
            ],
        }, message);
    }
}

bot({
  command: ['buttonmode', 'button1', 'button2', 'button3'],
  menuCommands: ['buttonmode', 'button1', 'button2', 'button3'],
  description: 'Configure interactive button styles (1, 2, 3)',
  category: 'owner',
}, async (sock, chatId, message, args, _query, ctx) => {
    const raw = String(
        ctx?.userMessage ||
        message?.message?.conversation ||
        message?.message?.extendedTextMessage?.text ||
        ''
    ).trim().toLowerCase();
    let styleArg = args;
    if (/^[.!#/@]?\s*button1\b/.test(raw)) styleArg = ['1'];
    else if (/^[.!#/@]?\s*button2\b/.test(raw)) styleArg = ['2'];
    else if (/^[.!#/@]?\s*button3\b/.test(raw)) styleArg = ['3'];
    await buttonmodeCommand(sock, chatId, message, styleArg);
});