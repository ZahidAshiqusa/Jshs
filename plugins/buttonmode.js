'use strict';

// Selector-Only Menu Status Command (.buttonmode and legacy aliases)

const { loadConfig, saveConfig } = require('../lib/config');
const { sendButtonMessage } = require('../lib/buttonHelper');
const { getFlowInputStatus } = require('../lib/flowInputHelper');
const { bot } = require('../lib/pluginLoader');

async function buttonmodeCommand(sock, chatId, message) {
    const sessionNumber = sock?._sessionNumber || null;
    const cfg = loadConfig(sessionNumber);
    cfg.BUTTONMODE = 'on';
    cfg.BUTTON_STYLE = '2';
    saveConfig(cfg, sessionNumber);

    const flowStatus = getFlowInputStatus();
    const text =
        `Selector Menu Theme is active for all bot menus.\n\n` +
        `• *Menu Style:* Selector Drawer (single_select)\n` +
        `• *Legacy Styles:* Removed\n` +
        `• *Popup Input Form:* ${flowStatus.metaFlowConfigured ? 'Meta Flow + Built-In Popup Ready' : 'Built-In Popup Ready (Zero Setup)'}\n\n` +
        `_Media search results (.yts, .xnxx, .sim) continue to support swipeable cards._`;

    await sendButtonMessage(
        sock,
        chatId,
        {
            title: 'ZAID LTD. • Selector Menu',
            subtitle: 'Unified Theme Active',
            text,
            compactText: text,
            footer: 'Powered By ZAID LTD.',
            menuTitle: 'Open Menu',
            buttonText: 'Open Menu',
            sectionTitle: 'Quick Actions',
            singleMessage: true,
            sections: [
                {
                    title: 'Navigation',
                    rows: [
                        { id: '.menu', title: '📋 Main Menu', description: 'Open the categorized selector menu' },
                        { id: '.help download', title: '📥 Downloads', description: 'Browse media & download commands' },
                        { id: '.callingmenu', title: '📞 Calling Menu', description: 'Audio, video call & anti-call commands' },
                    ],
                },
            ],
        },
        { quoted: message }
    );
}

bot(
    {
        command: ['buttonmode', 'button1', 'button2', 'button3', 'button4', 'button5', 'button6', 'richmenu', 'richbtn'],
        menuCommands: ['buttonmode'],
        description: 'View active Selector-Only menu theme status',
        category: 'owner',
    },
    async (sock, chatId, message) => {
        await buttonmodeCommand(sock, chatId, message);
    }
);