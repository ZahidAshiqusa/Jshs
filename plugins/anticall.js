'use strict';

const { bot } = require('../lib/pluginLoader');
const { hasOwnerPrivileges } = require('./sudo');
const { sendButtonMessage } = require('../lib/buttonHelper');
const { loadConfig, saveConfig } = require('../lib/config');
const voipService = require('../lib/voipService');

async function sendPromptOrButtons(sock, chatId, payload, message) {
  try {
    await sendButtonMessage(
      sock,
      chatId,
      {
        ...payload,
        singleMessage: true,
      },
      { quoted: message }
    );
  } catch (_) {
    await sock.sendMessage(chatId, { text: payload.text, _skipInteractiveUpgrade: true }, { quoted: message });
  }
}

function formatCustomSaveSummary(info) {
  const syncBadge = info.supabaseConfigured
    ? (info.syncedToSupabase ? 'Disk & Supabase PostgreSQL ✅' : `Disk Saved ✅ (Cloud Sync Notice: ${info.supabaseError || 'retrying'})`)
    : 'Local Disk Cache ✅';

  return (
    `✅ *Custom Call Audio Saved & Activated!*\n\n` +
    `🎙️ *Audio File:* ${info.voiceName}\n` +
    `📞 *Plays Automatically For:* BOTH Incoming Audio & Video Calls\n` +
    `💾 *Storage:* ${syncBadge}\n` +
    `📵 *Owner Ringing Blocked:* Incoming calls stop before ringing your phone and play this audio like an IVR.`
  );
}

bot(
  {
    command: ['anticall'],
    menuCommands: ['anticall'],
    description: 'Configure Anti-Call (ON/OFF, Reject Calls, or Answer with Single Custom Audio)',
    category: 'calling',
  },
  async (sock, chatId, message, args, _q, ctx) => {
    if (!hasOwnerPrivileges(ctx.senderId, message, sock.user?.id, ctx.sessionNumber)) {
      await sock.sendMessage(chatId, { text: '❌ Owner only.' }, { quoted: message });
      return;
    }

    const sessionNumber = ctx.sessionNumber || sock?._sessionNumber || null;
    const rawArg = String(args[0] || '').trim().toLowerCase();
    const currentMode = voipService.getAnticallMode(sessionNumber);

    if (!rawArg) {
      await sendPromptOrButtons(
        sock,
        chatId,
        {
          title: '🛡️ Anti-Call Settings',
          text:
            `🛡️ *ZAID MD — Anti-Call Settings*\n\n` +
            `📌 *Current Status:* ${currentMode === 'off' ? 'OFF ❌' : `ON ✅ (${currentMode.toUpperCase()})`}\n` +
            `💾 _Settings & custom IVR audio sync automatically to disk & Supabase._\n\n` +
            `Tap an option below:`,
          compactText:
            `Status: *${currentMode === 'off' ? 'OFF ❌' : `ON ✅ (${currentMode.toUpperCase()})`}*\n` +
            `_Choose an anti-call action below._`,
          footer: 'POWERED BY ZAID ASHIQ',
          menuTitle: 'Anti-Call Options',
          buttons: [
            { id: '.anticall on', text: '✅ Turn ON', description: 'Choose reject, block, or custom audio IVR' },
            { id: '.anticall off', text: '❌ Turn OFF', description: 'Allow normal incoming calls' },
            { id: '.ccallmedia', text: '🎙️ Change Call Audio', description: 'Update custom IVR audio for calls' },
          ],
        },
        message
      );
      return;
    }

    if (rawArg === 'on') {
      await sendPromptOrButtons(
        sock,
        chatId,
        {
          title: '📞 Anti-Call Behavior',
          text:
            `📞 *Anti-Call ON — Select Behavior*\n\n` +
            `Choose what happens when someone calls your bot:`,
          compactText: `_Select what happens when someone calls your bot:_`,
          footer: 'POWERED BY ZAID ASHIQ',
          menuTitle: 'Select Mode',
          buttons: [
            { id: '.anticall reject', text: '📵 Reject All Calls', description: 'Decline incoming calls immediately' },
            { id: '.anticall custom', text: '🎙️ Custom Audio IVR', description: 'Play saved custom audio on audio & video calls' },
            { id: '.anticall block', text: '🚫 Reject & Block', description: 'Reject and block callers automatically' },
          ],
        },
        message
      );
      return;
    }

    if (rawArg === 'off') {
      const cfg = loadConfig(sessionNumber);
      cfg.ANTICALL = 'off';
      saveConfig(cfg, sessionNumber);
      await sendPromptOrButtons(
        sock,
        chatId,
        {
          text: '❌ *Anti-Call turned OFF.* Normal incoming call mode resumed.',
          footer: 'POWERED BY ZAID ASHIQ',
          buttons: [
            { id: '.anticall on', text: '✅ Turn ON Again' },
            { id: '.call', text: '📞 Open Calling Menu' },
          ],
        },
        message
      );
      return;
    }

    if (rawArg === 'reject' || rawArg === 'decline' || rawArg === 'block') {
      const targetMode = rawArg === 'block' ? 'block' : 'decline';
      const cfg = loadConfig(sessionNumber);
      cfg.ANTICALL = targetMode;
      saveConfig(cfg, sessionNumber);
      await sendPromptOrButtons(
        sock,
        chatId,
        {
          text:
            targetMode === 'block'
              ? '🚫 *Anti-Call set to BLOCK.* Incoming calls will be forcibly rejected and blocked (no ring to owner).'
              : '📵 *Anti-Call set to REJECT.* Incoming calls will be forcibly declined immediately (no ring to owner).',
          footer: 'POWERED BY ZAID ASHIQ',
          buttons: [
            { id: '.anticall custom', text: '🎙️ Switch Custom Audio' },
            { id: '.anticall off', text: '❌ Turn OFF' },
          ],
        },
        message
      );
      return;
    }

    if (rawArg === 'custom' || rawArg === 'media') {
      // 1. Check if the user attached or replied to an audio/voice/video right on .anticall custom
      try {
        const inlineSaved = await voipService.trySaveInlineOrQuotedCustomCallMedia(sock, sessionNumber, message);
        if (inlineSaved?.saved && inlineSaved.info) {
          await sendPromptOrButtons(
            sock,
            chatId,
            {
              text: formatCustomSaveSummary(inlineSaved.info),
              footer: 'POWERED BY ZAID ASHIQ',
              buttons: [
                { id: '.ccallmedia', text: '🔄 Change Call Audio' },
                { id: '.anticall reject', text: '📵 Reject Calls' },
                { id: '.anticall off', text: '❌ Turn OFF' },
              ],
            },
            message
          );
          return;
        }
      } catch (inlineErr) {
        await sock.sendMessage(chatId, {
          text: `⚠️ Could not save replied/attached audio: ${inlineErr?.message || 'Error'}`,
          _skipInteractiveUpgrade: true,
        }, { quoted: message });
        return;
      }

      // 2. Otherwise enable custom mode & check existing saved audio (local + Supabase)
      const cfg = loadConfig(sessionNumber);
      cfg.ANTICALL = 'custom';
      saveConfig(cfg, sessionNumber);

      await voipService.restoreCustomCallMediaFromSupabase(sessionNumber).catch(() => {});
      const mediaInfo = voipService.getCustomAnticallMediaInfo(sessionNumber);

      if (mediaInfo.hasVoice) {
        await sendPromptOrButtons(
          sock,
          chatId,
          {
            text:
              `✅ *Anti-Call: Custom Audio IVR Activated!*\n\n` +
              `🎙️ *Saved Audio File:* ${mediaInfo.voiceName}\n` +
              `📞 *Applies To:* BOTH Audio Calls & Video Calls\n` +
              `🛡️ *Owner Protection:* Incoming calls are answered by the bot silently without ringing your phone!\n\n` +
              `_Reply to any voice note/audio with \`.ccallmedia\` to replace it._`,
            footer: 'POWERED BY ZAID ASHIQ',
            buttons: [
              { id: '.ccallmedia', text: '🔄 Change Call Audio' },
              { id: '.anticall reject', text: '📵 Reject Calls' },
              { id: '.anticall off', text: '❌ Turn OFF' },
            ],
          },
          message
        );
        return;
      }

      // 3. No audio saved yet -> start 2-minute live capture window
      voipService.startCustomCallMediaCaptureSession(sock, sessionNumber, chatId);
      await sendPromptOrButtons(
        sock,
        chatId,
        {
          text:
            `🎙️ *Custom Call Audio Capture Started (2 Minutes)*\n\n` +
            `Send *1 Voice Note, Audio file, or Video* right here in chat (or reply to one with \`.ccallmedia\`).\n\n` +
            `📌 *How it works:*\n` +
            `• Saved permanently in Disk Cache & Supabase PostgreSQL.\n` +
            `• Same voice plays automatically on *BOTH* Audio & Video calls.\n` +
            `• Calls stop before ringing your phone.\n\n` +
            `⏳ Waiting 2 minutes for your media (or upload via Web \`/settings\`).`,
          footer: 'POWERED BY ZAID ASHIQ',
          buttons: [
            { id: '.anticall reject', text: '📵 Reject Calls Instead' },
            { id: '.anticall off', text: '❌ Cancel & Turn OFF' },
          ],
        },
        message
      );
      return;
    }

    await sendPromptOrButtons(
      sock,
      chatId,
      {
        text: '📌 Usage: `.anticall` | `.anticall on` | `.anticall off` | `.anticall reject` | `.anticall custom` | `.anticall block`',
        footer: 'POWERED BY ZAID ASHIQ',
        buttons: [
          { id: '.anticall on', text: '✅ Turn ON' },
          { id: '.anticall custom', text: '🎙️ Custom Audio' },
          { id: '.anticall reject', text: '📵 Reject Calls' },
        ],
      },
      message
    );
  }
);

bot(
  {
    command: ['ccallmedia', 'changecallmedia'],
    menuCommands: ['ccallmedia', 'changecallmedia'],
    description: 'Save or update single Custom Call Answer Audio (reply to media or 2-minute capture)',
    category: 'calling',
  },
  async (sock, chatId, message, _args, _q, ctx) => {
    if (!hasOwnerPrivileges(ctx.senderId, message, sock.user?.id, ctx.sessionNumber)) {
      await sock.sendMessage(chatId, { text: '❌ Owner only.' }, { quoted: message });
      return;
    }

    const sessionNumber = ctx.sessionNumber || sock?._sessionNumber || null;

    // 1. Immediate save when owner replies to or attaches Voice Note / Audio / Video
    try {
      const inlineSaved = await voipService.trySaveInlineOrQuotedCustomCallMedia(sock, sessionNumber, message);
      if (inlineSaved?.saved && inlineSaved.info) {
        await sendPromptOrButtons(
          sock,
          chatId,
          {
            text: formatCustomSaveSummary(inlineSaved.info),
            footer: 'POWERED BY ZAID ASHIQ',
            buttons: [
              { id: '.ccallmedia', text: '🔄 Replace Again' },
              { id: '.anticall reject', text: '📵 Switch to Reject' },
              { id: '.anticall off', text: '❌ Turn Off' },
            ],
          },
          message
        );
        return;
      }
    } catch (inlineErr) {
      await sock.sendMessage(chatId, {
        text: `⚠️ Could not save custom call audio: ${inlineErr?.message || 'Error'}`,
        _skipInteractiveUpgrade: true,
      }, { quoted: message });
      return;
    }

    // 2. Otherwise open 2-minute chat capture session
    voipService.startCustomCallMediaCaptureSession(sock, sessionNumber, chatId);

    await sendPromptOrButtons(
      sock,
      chatId,
      {
        text:
          `🔄 *Change Custom Call Audio — 2-Minute Session Open*\n\n` +
          `Send *1 Voice Note, Audio file, or Video* right here in chat.\n` +
          `• Tip: You can also reply directly to any audio/video with \`.ccallmedia\`.\n` +
          `• Saved permanently to Disk Cache & Supabase PostgreSQL.\n` +
          `• Plays for *BOTH* incoming Audio & Video calls when \`.anticall custom\` is active.`,
        footer: 'POWERED BY ZAID ASHIQ',
        buttons: [
          { id: '.anticall custom', text: '🎙️ Enable Custom Mode' },
          { id: '.anticall off', text: '❌ Turn Off Anti-Call' },
        ],
      },
      message
    );
  }
);
