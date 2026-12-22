'use strict';

// Selector-Only Menu Status Command (.bset)
// All bot menus are unified on the native WhatsApp Selector Drawer (`single_select`).

const { loadConfig, saveConfig } = require('../lib/config');
const { bot } = require('../lib/pluginLoader');
const { sendButtonMessage } = require('../lib/buttonHelper');
const { getFlowInputStatus } = require('../lib/flowInputHelper');

async function bsetCommand(sock, chatId, message) {
    const sessionNumber = sock?._sessionNumber || null;
    const cfg = loadConfig(sessionNumber);
    cfg.BUTTONMODE = 'on';
    cfg.BUTTON_STYLE = '2';
    saveConfig(cfg, sessionNumber);

    const flowStatus = getFlowInputStatus();
    const text =
        `All menus now use the unified *Selector Drawer (single_select)* theme.\n\n` +
        `• *Menu Style:* Selector-Only\n` +
        `• *Other Menu Styles:* Removed\n` +
        `• *Popup Input Form:* ${flowStatus.metaFlowConfigured ? 'Meta Flow + Built-In Popup Ready' : 'Built-In Popup Ready (Zero Setup)'}`;

    await sendButtonMessage(
        sock,
        chatId,
        {
            title: 'ZAID LTD. • Menu Theme',
            subtitle: 'Selector-Only Active',
            text,
            compactText: text,
            footer: 'Powered By ZAID LTD.',
            menuTitle: 'Quick Actions',
            buttonText: 'Quick Actions',
            sectionTitle: 'Selector Navigation',
            singleMessage: true,
            sections: [
                {
                    title: 'Navigation',
                    rows: [
                        { id: '.menu', title: '📋 Open .menu', description: 'Open the full command selector' },
                        { id: '.help download', title: '📥 Downloads', description: 'Open media & search commands' },
                        { id: '.callingmenu', title: '📞 Calling Menu', description: 'Audio, video call & anti-call tools' },
                    ],
                },
            ],
        },
        { quoted: message }
    );
}

/**
 * Plain numeric replies are no longer intercepted since only Selector Menu is active.
 */
async function handlePendingBsetReply() {
    return false;
}

bot(
    {
        command: ['bset', 'bsettings', 'buttonset'],
        menuCommands: ['bset'],
        description: 'View unified Selector-Only menu theme status',
        category: 'general',
    },
    async (sock, chatId, message) => {
        await bsetCommand(sock, chatId, message);
    }
);

module.exports = {
    bsetCommand,
    handlePendingBsetReply,
};
