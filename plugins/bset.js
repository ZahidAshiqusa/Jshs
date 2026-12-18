// Menu & Button Style Setter (.bset)
// Sends prompt to choose style 1-5 in the session's active style (or plain text if OFF),
// accepts button taps or direct numeric replies (1-5), and previews the newly chosen style immediately.

const { loadConfig, saveConfig } = require('../lib/config');
const { bot } = require('../lib/pluginLoader');
const { sendButtonMessage } = require('../lib/buttonHelper');

const pendingBsetPrompts = new Map(); // sessionKey:chatId -> { promptMsgId, expiresAt }
const PROMPT_TTL_MS = 5 * 60 * 1000;

function getBsetKey(sock, chatId) {
    const sess = String(sock?._sessionNumber || 'main').replace(/\D/g, '') || 'main';
    return `${sess}:${String(chatId || '').trim()}`;
}

const STYLE_LABELS = {
    '1': 'Native Flow Cards (.button1)',
    '2': 'Sectioned Drawer List (.button2)',
    '3': 'Classic Reply Buttons (.button3)',
    '4': 'Plain Text Only (.button4)',
    '5': 'Rich Swipeable Carousel (.button5)',
    '6': 'Rich Message Buttons (.button6)',
};

async function applyButtonStyleSelection(sock, chatId, message, arg) {
    const sessionNumber = sock?._sessionNumber || null;
    const cfg = loadConfig(sessionNumber);

    if (arg === '4') {
        cfg.BUTTONMODE = 'off';
        cfg.BUTTON_STYLE = '4';
    } else {
        cfg.BUTTONMODE = 'on';
        cfg.BUTTON_STYLE = arg;
    }
    saveConfig(cfg, sessionNumber);

    const summaryText =
        `✅ *Menu & Button Style Updated!*\n\n` +
        `Active Style: *${STYLE_LABELS[arg]}*\n\n` +
        `All menus and interactive commands will now use this layout. Type \`.menu\` to explore it.`;

    if (arg === '4') {
        await sock.sendMessage(chatId, {
            text: summaryText,
            _skipInteractiveUpgrade: true,
        }, { quoted: message });
        return;
    }

    await sendButtonMessage(sock, chatId, {
        title: 'Style Applied ✅',
        text: summaryText,
        footer: 'Powered By ZAID LTD.',
        menuTitle: 'Test Menu',
        sectionTitle: 'Quick Preview',
        forceStyle: arg,
        forceButtons: true,
        singleMessage: true,
        buttons: [
            { id: '.menu', text: '📋 Open .menu' },
            { id: '.bset', text: '🎛️ Change Style' },
            { id: '.callingmenu', text: '📞 Calling Menu' },
        ],
    }, { quoted: message });
}

async function bsetCommand(sock, chatId, message, args) {
    const sessionNumber = sock?._sessionNumber || null;
    const cfg = loadConfig(sessionNumber);
    const arg = String(args[0] || '').trim();

    if (!['1', '2', '3', '4', '5', '6'].includes(arg)) {
        const currentStyle = cfg.BUTTONMODE === 'off' ? '4' : (cfg.BUTTON_STYLE || '1');
        const text =
            `⚙️ *MENU & BUTTON STYLE SETTINGS*\n\n` +
            `Active Style: *${STYLE_LABELS[currentStyle] || STYLE_LABELS['1']}*\n\n` +
            `Select an option or reply with *1*–*6*:\n` +
            `*1.* ${STYLE_LABELS['1']}\n` +
            `*2.* ${STYLE_LABELS['2']}\n` +
            `*3.* ${STYLE_LABELS['3']}\n` +
            `*4.* ${STYLE_LABELS['4']}\n` +
            `*5.* ${STYLE_LABELS['5']}\n` +
            `*6.* ${STYLE_LABELS['6']}\n\n` +
            `_Applies globally to .menu and all interactive bot commands._`;

        const compactText =
            `Active Style: *${STYLE_LABELS[currentStyle] || STYLE_LABELS['1']}*\n` +
            `_Choose a layout below (or reply 1–6)._`;

        let sentMsg;
        if (cfg.BUTTONMODE !== 'off' && currentStyle !== '4') {
            sentMsg = await sendButtonMessage(sock, chatId, {
                title: 'ZAID LTD. • Button Styles',
                text,
                compactText,
                footer: 'Powered By ZAID LTD.',
                menuTitle: 'Choose Style',
                sectionTitle: 'Button Layouts (1-6)',
                singleMessage: true,
                buttons: [
                    { id: '.bset 1', text: '1️⃣ Native Flow', description: 'Modern interactive tap cards' },
                    { id: '.bset 2', text: '2️⃣ List Drawer', description: 'Native WhatsApp sectioned menu drawer' },
                    { id: '.bset 3', text: '3️⃣ Classic Reply', description: 'Legacy 3-pill reply buttons' },
                    { id: '.bset 5', text: '5️⃣ Rich Carousel', description: 'Swipeable multi-card rich carousel' },
                    { id: '.bset 6', text: '6️⃣ Rich Buttons', description: 'Media card banner with rich interactive buttons' },
                    { id: '.bset 4', text: '4️⃣ Plain Text', description: 'Clean text menu without buttons' },
                ],
            }, { quoted: message });
        } else {
            sentMsg = await sock.sendMessage(chatId, { text, _skipInteractiveUpgrade: true }, { quoted: message });
        }

        pendingBsetPrompts.set(getBsetKey(sock, chatId), {
            promptMsgId: sentMsg?.key?.id || null,
            expiresAt: Date.now() + PROMPT_TTL_MS,
        });
        return;
    }

    pendingBsetPrompts.delete(getBsetKey(sock, chatId));
    await applyButtonStyleSelection(sock, chatId, message, arg);
}

/**
 * Intercept plain numeric replies ("1"-"6") sent right after .bset prompt or quoting it.
 */
async function handlePendingBsetReply(sock, chatId, message) {
    if (!sock || !chatId || !message?.message) return false;
    const m = message.message.ephemeralMessage?.message || message.message;
    const text = String(m.conversation || m.extendedTextMessage?.text || '').trim();
    if (!/^[1-6]$/.test(text)) return false;

    const key = getBsetKey(sock, chatId);
    const pending = pendingBsetPrompts.get(key);
    const quotedStanzaId = m.extendedTextMessage?.contextInfo?.stanzaId || '';

    const matchesQuotedPrompt = pending?.promptMsgId && quotedStanzaId && pending.promptMsgId === quotedStanzaId;
    const isFreshPrompt = pending && Date.now() <= pending.expiresAt;

    if (!matchesQuotedPrompt && !isFreshPrompt) {
        if (pending && Date.now() > pending.expiresAt) pendingBsetPrompts.delete(key);
        return false;
    }

    pendingBsetPrompts.delete(key);
    await applyButtonStyleSelection(sock, chatId, message, text);
    return true;
}

bot({
    command: ['bset', 'bsettings', 'buttonset'],
    menuCommands: ['bset'],
    description: 'Configure global menu & button styles (1-6)',
    category: 'general',
}, async (sock, chatId, message, args) => {
    await bsetCommand(sock, chatId, message, args);
});

module.exports = {
    bsetCommand,
    handlePendingBsetReply,
};
