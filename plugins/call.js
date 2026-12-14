'use strict';

/**
 * ZAID MD — VoIP Voice & Video Calling Plugin
 * Commands:
 * - .call / .call,+923299931199,60 (Audio Call)
 * - .vcall / .vcall,+923299931199,120 (Video Call)
 * - .callmode <menu|auto|outgoing> (Incoming Call Handling when Anti-Call is off)
 * - Live Call Controls: .endcall, .hangup, .mutecall, .unmutecall, .screenshare, .upgradecall, .callstatus, .callreact
 */

const { bot } = require('../lib/pluginLoader');
const voipService = require('../lib/voipService');

function extractCommandText(message, fallbackCmd, args) {
    let m = message?.message;
    if (m?.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    if (m?.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    if (m?.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
    if (m?.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;

    if (m?.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson) {
        try {
            const parsed = JSON.parse(m.interactiveResponseMessage.nativeFlowResponseMessage.paramsJson);
            const picked = parsed.id || parsed.selectedRowId || parsed.selectedId || parsed.display_text || parsed.title;
            if (picked) return String(picked).trim();
        } catch (_) {}
    }

    const direct =
        m?.buttonsResponseMessage?.selectedButtonId ||
        m?.templateButtonReplyMessage?.selectedId ||
        m?.listResponseMessage?.singleSelectReply?.selectedRowId ||
        m?.conversation ||
        m?.extendedTextMessage?.text ||
        m?.imageMessage?.caption ||
        m?.videoMessage?.caption ||
        m?.documentMessage?.caption ||
        '';

    if (direct && String(direct).trim()) return String(direct).trim();
    const argStr = Array.isArray(args) && args.length ? ` ${args.join(' ')}` : '';
    return `.${fallbackCmd}${argStr}`;
}

bot(
    {
        command: ['call', 'acall', 'audiocall'],
        menuCommands: ['call', 'call,+number,sec'],
        description: 'Make an owner-only WhatsApp voice call using replied audio/video or media URL',
        category: 'calling',
    },
    async (sock, chatId, message, args) => {
        const rawText = extractCommandText(message, 'call', args);
        await voipService.handleVoipCommand(sock, chatId, message, rawText);
    }
);

bot(
    {
        command: ['vcall', 'videocall', 'vc'],
        menuCommands: ['vcall', 'vcall,+number,sec'],
        description: 'Make an owner-only WhatsApp video call using replied video or media URL',
        category: 'owner',
    },
    async (sock, chatId, message, args) => {
        const rawText = extractCommandText(message, 'vcall', args);
        await voipService.handleVoipCommand(sock, chatId, message, rawText);
    }
);

bot(
    {
        command: ['callmode'],
        menuCommands: ['callmode'],
        description: 'Choose incoming call handling when Anti-Call is off (menu, auto, outgoing)',
        category: 'owner',
    },
    async (sock, chatId, message, args) => {
        const rawText = extractCommandText(message, 'callmode', args);
        await voipService.handleVoipCommand(sock, chatId, message, rawText);
    }
);

bot(
    {
        command: ['endcall', 'hangup', 'mutecall', 'unmutecall', 'screenshare', 'stopscreenshare', 'upgradecall', 'callstatus', 'callreact'],
        menuCommands: ['endcall', 'mutecall', 'screenshare', 'upgradecall'],
        description: 'Control an active WhatsApp VoIP call (mute, screen share, upgrade to video, status, hangup)',
        category: 'owner',
    },
    async (sock, chatId, message, args, _q, ctx) => {
        const fallback = ctx?.c || 'callstatus';
        const rawText = extractCommandText(message, fallback, args);
        await voipService.handleVoipCommand(sock, chatId, message, rawText);
    }
);

bot(
    {
        command: [
            'voip_guide_audio',
            'voip_guide_video',
            'voip_accept_audio',
            'voip_accept_video',
            'voip_reject',
            'voip_mute',
            'voip_unmute',
            'voip_screenshare_on',
            'voip_screenshare_off',
            'voip_upgrade_video',
            'voip_hand_on',
            'voip_hand_off',
            'voip_react',
            'voip_status',
            'voip_end',
        ],
        description: 'Interactive VoIP menu callbacks',
        category: 'owner',
        hidden: true,
    },
    async (sock, chatId, message, args, _q, ctx) => {
        const fallback = ctx?.c || 'call';
        const rawText = extractCommandText(message, fallback, args);
        await voipService.handleVoipCommand(sock, chatId, message, rawText);
    }
);
