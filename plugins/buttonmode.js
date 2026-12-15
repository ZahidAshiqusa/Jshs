// Toggle button UI mode & button styles (.buttonmode, .button1, .button2, .button3)

const { loadConfig, saveConfig } = require('../lib/config');
const { isButtonModeOn, sendButtonMessage } = require('../lib/buttonHelper');
const { bot } = require('../lib/pluginLoader');

async function buttonmodeCommand(sock, chatId, message, args) {
    const sessionNumber = sock?._sessionNumber || null;
    const cfg = loadConfig(sessionNumber);
    const arg = String(args[0] || '').toLowerCase().trim();

    if (!arg || !['on', 'off', '1', '2', '3', '4', '5', 'rich'].includes(arg)) {
        const currentMode = cfg.BUTTONMODE === 'off' ? 'OFF ❌' : 'ON ✅';
        const currentStyle = cfg.BUTTONMODE === 'off' ? '4' : (cfg.BUTTON_STYLE || '1');
        const styleName = currentStyle === '1'
            ? 'Interactive Buttons (.button1)'
            : (currentStyle === '3'
                ? 'New Style Buttons (.button3)'
                : (currentStyle === '5'
                    ? 'Rich Msg Menu Style (.button5)'
                    : (currentStyle === '4' ? 'Plain Text (No Buttons)' : 'Selector List Menu (.button2)')));
        const text =
            `🔘 *Button Mode & Style Settings*\n\n` +
            `Status: *${currentMode}*\n` +
            `Active Style: *${styleName}*\n\n` +
            `*Quick Commands:*\n` +
            `• \`.button1\` — Interactive Tap Buttons (Default)\n` +
            `• \`.button2\` — Selector List Menu\n` +
            `• \`.button3\` — Bottom-Sheet New Style Buttons\n` +
            `• \`.button5\` — Rich Msg Menu Style (AIRich / menurich)\n` +
            `• \`.bset\` — Reply 1-5 menu setter\n` +
            `• \`.buttonmode off\` — Plain Text Mode`;

        if (isButtonModeOn(sessionNumber)) {
            await sendButtonMessage(sock, chatId, {
                text,
                footer: 'Powered By ZAID LTD.',
                menuTitle: 'Menu',
                sectionTitle: 'Select Button Style',
                forceNativeFlow: true,
                buttons: [
                    { id: '.button1', text: '1️⃣ Interactive (.button1)' },
                    { id: '.button2', text: '2️⃣ Selector (.button2)' },
                    { id: '.button3', text: '3️⃣ New Style (.button3)' },
                    { id: '.button5', text: '5️⃣ Rich AI Menu (.button5)' },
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
        else if (cfg.BUTTON_STYLE === '4') cfg.BUTTON_STYLE = '1';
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

    const mappedArg = arg === 'rich' ? '5' : arg;
    if (['1', '2', '3', '5'].includes(mappedArg)) {
        cfg.BUTTONMODE = 'on';
        cfg.BUTTON_STYLE = mappedArg;
        saveConfig(cfg, sessionNumber);

        const names = {
            '1': 'Interactive Tap Buttons (.button1)',
            '2': 'Selector List Menu (.button2)',
            '3': 'Bottom-Sheet New Style Buttons (.button3)',
            '5': 'Rich Msg Menu Style (AIRich / menurich)',
        };

        await sendButtonMessage(sock, chatId, {
            text: `✅ *Button Style Updated!*\n\nActive Style: *${names[mappedArg]}*\n\nTest it right now with \`.menu\``,
            footer: 'Powered By ZAID LTD.',
            menuTitle: 'Menu',
            sectionTitle: 'Test New Style',
            forceNativeFlow: true,
            buttons: [
                { id: '.menu', text: '📋 Test .menu Now' },
                { id: '.bset', text: '⚙️ Style Settings' },
            ],
        }, message);
    }
}

bot({
  command: ['buttonmode', 'button1', 'button2', 'button3', 'button5', 'richmenu'],
  menuCommands: ['buttonmode', 'button1', 'button2', 'button3', 'button5', 'richmenu'],
  description: 'Configure interactive button & rich menu styles (1, 2, 3, 5)',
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
    else if (/^[.!#/@]?\s*(?:button5|richmenu)\b/.test(raw)) styleArg = ['5'];
    await buttonmodeCommand(sock, chatId, message, styleArg);
});