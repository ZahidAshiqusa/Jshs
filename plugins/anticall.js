const { bot } = require('../lib/pluginLoader');
const { hasOwnerPrivileges } = require('./sudo');
const { sendButtonMessage } = require('../lib/buttonHelper');
const { loadConfig, saveConfig } = require('../lib/config');
const voipService = require('../lib/voipService');

async function sendPromptOrButtons(sock, chatId, payload, message) {
  try {
    await sendButtonMessage(sock, chatId, { ...payload, buttonStyle: '1' }, message);
  } catch (_) {
    await sock.sendMessage(chatId, { text: payload.text }, { quoted: message });
  }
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

    // Step 1: No arg -> Ask ON / OFF via interactive tap buttons
    if (!rawArg) {
      await sendPromptOrButtons(
        sock,
        chatId,
        {
          text:
            `🛡️ *ZAID MD — Anti-Call Settings*\n\n` +
            `📌 *Current Status:* ${currentMode === 'off' ? 'OFF ❌' : `ON ✅ (${currentMode.toUpperCase()})`}\n` +
            `💾 _All Anti-Call & Custom Audio settings sync automatically to Supabase._\n\n` +
            `Tap a button below:`,
          footer: 'POWERED BY ZAID ASHIQ',
          buttons: [
            { id: '.anticall on', text: '✅ Turn ON' },
            { id: '.anticall off', text: '❌ Turn OFF' },
            { id: '.ccallmedia', text: '🎙️ Change Call Audio' },
          ],
        },
        message
      );
      return;
    }

    // Step 2: ON -> Ask Reject Calls vs Answer with Custom Audio (+ Block)
    if (rawArg === 'on') {
      await sendPromptOrButtons(
        sock,
        chatId,
        {
          text:
            `📞 *Anti-Call ON — Select Behavior*\n\n` +
            `Choose what happens when someone calls your bot:`,
          footer: 'POWERED BY ZAID ASHIQ',
          buttons: [
            { id: '.anticall reject', text: '📵 Reject All Calls' },
            { id: '.anticall custom', text: '🎙️ Custom Audio Answer' },
            { id: '.anticall block', text: '🚫 Reject & Block' },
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
              `✅ *Anti-Call: Custom Audio Answer Activated!*\n\n` +
              `🎙️ *Saved Audio File:* ${mediaInfo.voiceName}\n` +
              `📞 *Applies To:* BOTH Audio Calls & Video Calls\n` +
              `🛡️ *Owner Protection:* Incoming calls are forcibly answered & stopped before ringing your phone!\n\n` +
              `Type \`.ccallmedia\` anytime to replace this audio file.`,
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

      voipService.startCustomCallMediaCaptureSession(sock, sessionNumber, chatId);
      await sendPromptOrButtons(
        sock,
        chatId,
        {
          text:
            `🎙️ *Custom Call Audio Capture Started (2 Minutes)*\n\n` +
            `Send *1 Voice Note, Audio file, or Video* right here in chat.\n\n` +
            `📌 *How it works:*\n` +
            `• One single audio file is saved permanently in Supabase & bot storage.\n` +
            `• This same voice/audio plays automatically on *BOTH* incoming Audio Calls and Video Calls.\n` +
            `• Incoming calls will NOT transfer or ring on your device.\n\n` +
            `⏳ Send your audio/voice note within 2 minutes (or upload via Web \`/settings\`).`,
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
        text: '📌 Usage: `.anticall` (buttons) | `.anticall on` | `.anticall off` | `.anticall reject` | `.anticall custom` | `.anticall block`',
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
    description: 'Start a 2-minute session to save/update single Custom Call Answer Audio',
    category: 'calling',
  },
  async (sock, chatId, message, _args, _q, ctx) => {
    if (!hasOwnerPrivileges(ctx.senderId, message, sock.user?.id, ctx.sessionNumber)) {
      await sock.sendMessage(chatId, { text: '❌ Owner only.' }, { quoted: message });
      return;
    }

    const sessionNumber = ctx.sessionNumber || sock?._sessionNumber || null;
    voipService.startCustomCallMediaCaptureSession(sock, sessionNumber, chatId);

    await sendPromptOrButtons(
      sock,
      chatId,
      {
        text:
          `🔄 *Change Custom Call Audio — 2-Minute Session Open*\n\n` +
          `Send *1 Voice Note, Audio file, or Video* right here in chat.\n` +
          `• Automatically saved permanently to disk & Supabase.\n` +
          `• Used for *BOTH* incoming Audio & Video calls when \`.anticall custom\` is active.\n\n` +
          `⏳ *Session Duration:* 2 Minutes`,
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
