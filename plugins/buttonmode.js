// Toggle button UI mode & distinct button styles (.buttonmode, .button1..5, .richmenu)

const { loadConfig, saveConfig } = require('../lib/config');
const { isButtonModeOn, sendButtonMessage } = require('../lib/buttonHelper');
const { bot } = require('../lib/pluginLoader');

const STYLE_LABELS = {
    '1': 'Native Flow Cards (.button1)',
    '2': 'Sectioned Drawer List (.button2)',
    '3': 'Classic Reply Buttons (.button3)',
    '4': 'Plain Text Only (.button4 / off)',
    '5': 'Rich Swipeable Carousel (.button5)',
    '6': 'Rich Message Buttons (.button6 / .richbtn)',
};

async function buttonmodeCommand(sock, chatId, message, args) {
    const sessionNumber = sock?._sessionNumber || null;
    const cfg = loadConfig(sessionNumber);
    const arg = String(args[0] || '').toLowerCase().trim();

    if (!arg || !['on', 'off', '1', '2', '3', '4', '5', '6', 'rich', 'richbtn'].includes(arg)) {
        const currentMode = cfg.BUTTONMODE === 'off' ? 'OFF ❌' : 'ON ✅';
        const currentStyle = cfg.BUTTONMODE === 'off' ? '4' : (cfg.BUTTON_STYLE || '1');
        const styleName = STYLE_LABELS[currentStyle] || STYLE_LABELS['1'];
        const text =
            `🔘 *Button Mode & Style Settings*\n\n` +
            `Status: *${currentMode}*\n` +
            `Active Style: *${styleName}*\n\n` +
            `*Quick Commands:*\n` +
            `• \`.button1\` — Native Flow Interactive Cards\n` +
            `• \`.button2\` — Sectioned Drawer List Menu\n` +
            `• \`.button3\` — Classic Legacy Reply Buttons\n` +
            `• \`.button4\` / \`.buttonmode off\` — Plain Text Only\n` +
            `• \`.button5\` / \`.richmenu\` — Swipeable Rich Carousel\n` +
            `• \`.button6\` / \`.richbtn\` — Rich Message Buttons\n` +
            `• \`.bset\` — Interactive 1-6 Style Picker`;

        const compactText =
            `Status: *${currentMode}*\n` +
            `Active Style: *${styleName}*\n\n` +
            `_Pick a button style below._`;

        if (isButtonModeOn(sock)) {
            await sendButtonMessage(sock, chatId, {
                title: 'ZAID LTD. • Button Mode',
                text,
                compactText,
                footer: 'Powered By ZAID LTD.',
                menuTitle: 'Style Picker',
                sectionTitle: 'Select Button Style',
                singleMessage: true,
                buttons: [
                    { id: '.button1', text: '1️⃣ Native Flow', description: 'Modern interactive tap cards' },
                    { id: '.button2', text: '2️⃣ List Drawer', description: 'Native WhatsApp sectioned menu drawer' },
                    { id: '.button3', text: '3️⃣ Classic Reply', description: 'Legacy 3-pill reply buttons' },
                    { id: '.button5', text: '5️⃣ Rich Carousel', description: 'Swipeable multi-card rich carousel' },
                    { id: '.button6', text: '6️⃣ Rich Buttons', description: 'Media card banner with rich interactive buttons' },
                    { id: '.button4', text: '4️⃣ Plain Text', description: 'Plain text without interactive widgets' },
                ],
            }, { quoted: message });
        } else {
            await sock.sendMessage(chatId, { text, _skipInteractiveUpgrade: true }, { quoted: message });
        }
        return;
    }

    if (arg === 'on' || arg === 'off') {
        cfg.BUTTONMODE = arg;
        if (arg === 'off') cfg.BUTTON_STYLE = '4';
        else if (!['1', '2', '3', '5', '6'].includes(String(cfg.BUTTON_STYLE || ''))) cfg.BUTTON_STYLE = '1';
        saveConfig(cfg, sessionNumber);
        if (arg === 'off') {
            await sock.sendMessage(chatId, {
                text: '❌ Button mode turned OFF (Plain Text menu active). Type `.menu` to test.',
                _skipInteractiveUpgrade: true,
            }, { quoted: message });
        } else {
            await sendButtonMessage(sock, chatId, {
                title: 'Button Mode ON ✅',
                text: `✅ Button mode turned ON (*${STYLE_LABELS[cfg.BUTTON_STYLE] || STYLE_LABELS['1']}*). Type \`.menu\` to test.`,
                footer: 'Powered By ZAID LTD.',
                menuTitle: 'Menu',
                sectionTitle: 'Quick Actions',
                forceStyle: cfg.BUTTON_STYLE,
                forceButtons: true,
                singleMessage: true,
                buttons: [
                    { id: '.menu', text: '📋 Test .menu' },
                    { id: '.bset', text: '🎛️ Switch Style' },
                ],
            }, { quoted: message });
        }
        return;
    }

    if (arg === '4') {
        cfg.BUTTONMODE = 'off';
        cfg.BUTTON_STYLE = '4';
        saveConfig(cfg, sessionNumber);
        await sock.sendMessage(chatId, {
            text: '✅ *Menu Style Updated!*\n\nActive Style: *Plain Text Only (.button4 / off)*\n\nType `.menu` to test it.',
            _skipInteractiveUpgrade: true,
        }, { quoted: message });
        return;
    }

    const mappedArg = arg === 'rich' ? '5' : (arg === 'richbtn' ? '6' : arg);
    if (['1', '2', '3', '5', '6'].includes(mappedArg)) {
        cfg.BUTTONMODE = 'on';
        cfg.BUTTON_STYLE = mappedArg;
        saveConfig(cfg, sessionNumber);

        await sendButtonMessage(sock, chatId, {
            title: 'Button Style Updated ✅',
            text: `✅ *Button Style Updated!*\n\nActive Style: *${STYLE_LABELS[mappedArg]}*\n\nAll menus & interactive commands now use this layout.`,
            footer: 'Powered By ZAID LTD.',
            menuTitle: 'Quick Actions',
            sectionTitle: 'Test New Style',
            forceStyle: mappedArg,
            forceButtons: true,
            singleMessage: true,
            buttons: [
                { id: '.menu', text: '📋 Test .menu Now' },
                { id: '.bset', text: '⚙️ Style Settings' },
                { id: '.callingmenu', text: '📞 Calling Menu' },
            ],
        }, { quoted: message });
    }
}

bot({
    command: ['buttonmode', 'button1', 'button2', 'button3', 'button4', 'button5', 'button6', 'richmenu', 'richbtn'],
    menuCommands: ['buttonmode', 'button1', 'button2', 'button3', 'button4', 'button5', 'button6', 'richmenu', 'richbtn'],
    description: 'Configure global menu & interactive button styles (1-6)',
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
    else if (/^[.!#/@]?\s*button4\b/.test(raw)) styleArg = ['4'];
    else if (/^[.!#/@]?\s*(?:button5|richmenu)\b/.test(raw)) styleArg = ['5'];
    else if (/^[.!#/@]?\s*(?:button6|richbtn)\b/.test(raw)) styleArg = ['6'];
    await buttonmodeCommand(sock, chatId, message, styleArg);
});