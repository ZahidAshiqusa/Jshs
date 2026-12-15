// Menu & Button Style Setter (.bset)
// Sends simple text prompt to reply with 1, 2, 3, or 4 to change menu/button style,
// and also accepts direct numeric replies (1, 2, 3, 4) after .bset is shown.

const { loadConfig, saveConfig } = require('../lib/config');
const { bot } = require('../lib/pluginLoader');

const pendingBsetPrompts = new Map(); // sessionKey:chatId -> { promptMsgId, expiresAt }
const PROMPT_TTL_MS = 5 * 60 * 1000;

function getBsetKey(sock, chatId) {
    const sess = String(sock?._sessionNumber || 'main').replace(/\D/g, '') || 'main';
    return `${sess}:${String(chatId || '').trim()}`;
}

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

    const names = {
        '1': 'Interactive Buttons (.button1)',
        '2': 'Selector List Menu (.button2)',
        '3': 'Bottom-Sheet New Style Buttons (.button3)',
        '4': 'Plain Text (No Buttons)',
        '5': 'Rich Msg Menu Style (AIRich / .button5)'
    };

    await sock.sendMessage(chatId, {
        text: `✅ *Menu Style Updated Successfully!*\n\nNew Style: *${names[arg]}*\n\nTest it now by typing \`.menu\``
    }, { quoted: message });
}

async function bsetCommand(sock, chatId, message, args) {
    const sessionNumber = sock?._sessionNumber || null;
    const cfg = loadConfig(sessionNumber);
    const arg = String(args[0] || '').trim();

    if (!['1', '2', '3', '4', '5'].includes(arg)) {
        const currentStyle = cfg.BUTTONMODE === 'off' ? '4' : (cfg.BUTTON_STYLE || '1');
        const styleDescriptions = {
            '1': '1. Interactive Tap Buttons (.button1 — Default)',
            '2': '2. Selector List Menu (.button2)',
            '3': '3. Bottom-Sheet Buttons (.button3)',
            '4': '4. Plain Text / No Buttons',
            '5': '5. Rich Msg Menu Style (.button5)'
        };

        const text =
            `⚙️ *MENU & BUTTON STYLE SETTINGS*\n\n` +
            `Active Style: *${styleDescriptions[currentStyle] || '1. Interactive Tap Buttons (.button1)'}*\n\n` +
            `Tap a button below or reply with *1*, *2*, *3*, *4*, or *5*:\n` +
            `*1.* Interactive Tap Buttons (.button1 — Default)\n` +
            `*2.* Selector List Menu (.button2)\n` +
            `*3.* New Style Bottom-Sheet Buttons (.button3)\n` +
            `*4.* Plain Text (No Buttons)\n` +
            `*5.* Rich Msg Menu Style (AIRich / menurich)\n\n` +
            `_Example: Reply 1 or type .bset 1_`;

        let sentMsg;
        if (cfg.BUTTONMODE !== 'off') {
            const { sendButtonMessage } = require('../lib/buttonHelper');
            sentMsg = await sendButtonMessage(sock, chatId, {
                text,
                footer: 'Powered By ZAID LTD.',
                buttons: [
                    { id: '.bset 1', text: '1️⃣ Interactive Tap' },
                    { id: '.bset 3', text: '3️⃣ Bottom Sheet' },
                    { id: '.bset 5', text: '5️⃣ Rich AI Card' },
                    { id: '.bset 4', text: '4️⃣ Plain Text' },
                ],
            }, { quoted: message });
        } else {
            const prevFlag = Boolean(sock?._sendingInteractiveButtons);
            if (sock) sock._sendingInteractiveButtons = true;
            try {
                sentMsg = await sock.sendMessage(chatId, { text }, { quoted: message });
            } finally {
                if (sock) sock._sendingInteractiveButtons = prevFlag;
            }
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
 * Intercept plain numeric replies ("1"-"5") sent right after .bset prompt or quoting it.
 */
async function handlePendingBsetReply(sock, chatId, message) {
    if (!sock || !chatId || !message?.message) return false;
    const m = message.message.ephemeralMessage?.message || message.message;
    const text = String(m.conversation || m.extendedTextMessage?.text || '').trim();
    if (!/^[1-5]$/.test(text)) return false;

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
    description: 'Configure menu and button styles via simple text prompt (1-5)',
    category: 'general',
}, async (sock, chatId, message, args) => {
    await bsetCommand(sock, chatId, message, args);
});

module.exports = {
    bsetCommand,
    handlePendingBsetReply,
};
