const { bot } = require('../lib/pluginLoader');
const { hasOwnerPrivileges } = require('./sudo');
const { sendButtonMessage } = require('../lib/buttonHelper');
const { loadConfig, saveConfig } = require('../lib/config');
const voipService = require('../lib/voipService');

async function sendPromptOrButtons(sock, chatId, payload, message) {
  try {
    await sendButtonMessage(sock, chatId, payload, message);
  } catch (_) {
    await sock.sendMessage(chatId, { text: payload.text }, { quoted: message });
  }
}

bot(
  {
    command: ['anticall'],
    menuCommands: ['anticall'],
    description: 'Configure Anti-Call (ON/OFF, Reject Calls, or Answer with Custom Media)',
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

    // Step 1: No arg -> Ask ON / OFF via interactive selector buttons
    if (!rawArg) {
      await sendPromptOrButtons(
        sock,
        chatId,
        {
          text:
            `🛡️ *ZAID MD — Anti-Call Settings*\n\n` +
            `📌 *Current Status:* ${currentMode === 'off' ? 'OFF ❌' : `ON ✅ (${currentMode.toUpperCase()})`}\n\n` +
            `Choose an option below:`,
          footer: 'POWERED BY ZAID ASHIQ',
          menuTitle: 'Anti-Call',
          sectionTitle: 'Toggle Anti-Call',
          buttons: [
            { id: '.anticall on', text: '✅ Turn ON', description: 'Reject calls or answer with custom media' },
            { id: '.anticall off', text: '❌ Turn OFF', description: 'Allow normal incoming calls' },
          ],
        },
        message
      );
      return;
    }

    // Step 2: ON -> Ask Reject Calls vs Answer with Custom Media (+ Block option)
    if (rawArg === 'on') {
      await sendPromptOrButtons(
        sock,
        chatId,
        {
          text:
            `📞 *Anti-Call ON — Select Behavior*\n\n` +
            `Choose what happens when someone calls your bot:`,
          footer: 'POWERED BY ZAID ASHIQ',
          menuTitle: 'Select Mode',
          sectionTitle: 'Anti-Call Action',
          buttons: [
            { id: '.anticall reject', text: '📵 Reject Calls', description: 'Automatically reject all incoming calls' },
            { id: '.anticall custom', text: '🎥 Answer with Custom Media', description: 'Play your saved Voice & Video in calls' },
            { id: '.anticall block', text: '🚫 Block Callers', description: 'Reject and block unknown callers' },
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
      await sock.sendMessage(chatId, { text: '❌ *Anti-Call turned OFF.* Normal incoming call mode resumed.' }, { quoted: message });
      return;
    }

    if (rawArg === 'reject' || rawArg === 'decline' || rawArg === 'block') {
      const targetMode = rawArg === 'block' ? 'block' : 'decline';
      const cfg = loadConfig(sessionNumber);
      cfg.ANTICALL = targetMode;
      saveConfig(cfg, sessionNumber);
      await sock.sendMessage(
        chatId,
        {
          text:
            targetMode === 'block'
              ? '🚫 *Anti-Call set to BLOCK.* Incoming calls will be rejected and blocked.'
              : '📵 *Anti-Call set to REJECT CALLS.* Incoming calls will be declined automatically.',
        },
        { quoted: message }
      );
      return;
    }

    if (rawArg === 'custom' || rawArg === 'media') {
      const cfg = loadConfig(sessionNumber);
      cfg.ANTICALL = 'custom';
      saveConfig(cfg, sessionNumber);

      const mediaInfo = voipService.getCustomAnticallMediaInfo(sessionNumber);
      if (mediaInfo.hasVoice && mediaInfo.hasVideo) {
        await sendPromptOrButtons(
          sock,
          chatId,
          {
            text:
              `✅ *Anti-Call: Answer with Custom Media Enabled!*\n\n` +
              `🎙️ *Audio Calls:* ${mediaInfo.voiceName}\n` +
              `🎥 *Video Calls:* ${mediaInfo.videoName} (${mediaInfo.videoResolution || 'Full HD'})\n\n` +
              `Your saved files are ready. Type \`.ccallmedia\` anytime to replace them.`,
            footer: 'POWERED BY ZAID ASHIQ',
            menuTitle: 'Custom Media',
            sectionTitle: 'Call Media Options',
            buttons: [
              { id: '.ccallmedia', text: '🔄 Change Call Media', description: 'Open 2-min upload session' },
              { id: '.anticall off', text: '❌ Turn Off Anti-Call', description: 'Disable auto-answer' },
            ],
          },
          message
        );
        return;
      }

      voipService.startCustomCallMediaCaptureSession(sock, sessionNumber, chatId);
      await sock.sendMessage(
        chatId,
        {
          text:
            `🎥 *Custom Call Media Capture Started (2 Minutes)*\n\n` +
            `Please send:\n` +
            `${mediaInfo.hasVoice ? '✅ Voice/Audio already saved' : '1️⃣ *1 Voice Note or Audio* (for Audio Calls)'}\n` +
            `${mediaInfo.hasVideo ? '✅ Video already saved' : '2️⃣ *1 Video* (for Video Calls)'}\n\n` +
            `📌 *Rules:* Only the *first* voice/audio and *first* video sent within 2 minutes will be captured and saved permanently. Extra files will not be fetched.\n` +
            `You can also manage them anytime in Web \`/settings\`.`,
        },
        { quoted: message }
      );
      return;
    }

    await sock.sendMessage(
      chatId,
      { text: '📌 Usage: `.anticall` (interactive menu) | `.anticall on` | `.anticall off` | `.anticall reject` | `.anticall custom` | `.anticall block`' },
      { quoted: message }
    );
  }
);

bot(
  {
    command: ['ccallmedia', 'changecallmedia'],
    menuCommands: ['ccallmedia', 'changecallmedia'],
    description: 'Start a 2-minute session to save/update Custom Call Answer Voice & Video',
    category: 'calling',
  },
  async (sock, chatId, message, _args, _q, ctx) => {
    if (!hasOwnerPrivileges(ctx.senderId, message, sock.user?.id, ctx.sessionNumber)) {
      await sock.sendMessage(chatId, { text: '❌ Owner only.' }, { quoted: message });
      return;
    }

    const sessionNumber = ctx.sessionNumber || sock?._sessionNumber || null;
    voipService.startCustomCallMediaCaptureSession(sock, sessionNumber, chatId);

    await sock.sendMessage(
      chatId,
      {
        text:
          `🔄 *Change Custom Call Media — 2-Minute Session Open*\n\n` +
          `Send right here in chat:\n` +
          `1️⃣ *1 Voice Note or Audio* (for incoming Audio Calls)\n` +
          `2️⃣ *1 Video* (for incoming Video Calls)\n\n` +
          `⏳ *Session Duration:* 2 Minutes\n` +
          `⚡ *Note:* Once you send the first voice and/or first video, both are saved permanently. Any additional media in this window is ignored.`,
      },
      { quoted: message }
    );
  }
);
