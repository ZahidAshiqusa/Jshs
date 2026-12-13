'use strict';

/**
 * Dani MD — Clean Entry Point (SESSION_ID / Standalone Bot Runner)
 * Developer: Dani Joiya (+923291001302)
 * Caption: Powered By Dani Joiya
 * Session ID Prefix: Dani~
 */

const fs = require('fs');
const path = require('path');
const pino = require('pino');
require('./lib/patchBaileysNewsletter');
const {
    default: makeWASocket,
    DisconnectReason,
    fetchLatestBaileysVersion,
    makeCacheableSignalKeyStore,
    Browsers,
    delay,
} = require('@udmodz0/baileys');

const settings = require('./settings');
const { patchSocket } = require('./lib/messageQueue');
const { getAuthState } = require('./lib/authState');
const { SESSIONS_DIR } = require('./lib/storagePaths');

let mainHandler = null;
try {
    mainHandler = require('./main');
} catch (err) {
    console.warn('[Dani MD] main.js load notice:', err.message);
}

function extractInteractiveButtonCommand(messageObj) {
    if (!messageObj || typeof messageObj !== 'object') return '';
    let m = messageObj;
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;

    if (m.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson) {
        try {
            const params = JSON.parse(m.interactiveResponseMessage.nativeFlowResponseMessage.paramsJson);
            const picked = params.id || params.selectedRowId || params.selectedId || params.display_text || params.title;
            if (picked) {
                return String(picked).trim();
            }
        } catch (_) {}
    }

    return String(
        m.buttonsResponseMessage?.selectedButtonId ||
        m.buttonsResponseMessage?.selectedDisplayText ||
        m.templateButtonReplyMessage?.selectedId ||
        m.templateButtonReplyMessage?.selectedDisplayText ||
        m.listResponseMessage?.singleSelectReply?.selectedRowId ||
        m.listResponseMessage?.title ||
        ''
    ).trim();
}

async function startDaniMdBot() {
    const rawSessionId = String(process.env.SESSION_ID || '').trim();
    const cleanOwner = (settings.ownerNumber || '923291001302').replace(/\D/g, '') || '923291001302';
    const sessionDir = path.join(SESSIONS_DIR, cleanOwner);
    fs.mkdirSync(sessionDir, { recursive: true });

    if (rawSessionId) {
        if (!rawSessionId.startsWith('Dani~')) {
            console.warn('[Dani MD] SESSION_ID should start with "Dani~". Attempting to parse anyway...');
        }
        const parts = rawSessionId.split('~');
        if (parts.length === 2) {
            try {
                const decoded = Buffer.from(parts[1].trim(), 'base64').toString('utf8');
                if (decoded.includes('noiseKey') && decoded.includes('signedIdentityKey')) {
                    fs.writeFileSync(path.join(sessionDir, 'creds.json'), decoded, 'utf8');
                    fs.writeFileSync(path.join(sessionDir, 'session_id.txt'), rawSessionId, 'utf8');
                }
            } catch (err) {
                console.warn('[Dani MD] Could not decode SESSION_ID payload:', err.message);
            }
        }
    }

    const { state, saveCreds } = await getAuthState(sessionDir, cleanOwner);
    const { version } = await fetchLatestBaileysVersion();

    const sock = makeWASocket({
        version,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false,
        browser: Browsers.ubuntu('Chrome'),
        markOnlineOnConnect: false,
        antiban: false,
        auth: {
            creds: state.creds,
            keys: makeCacheableSignalKeyStore(state.keys, pino({ level: 'silent' })),
        },
    });

    sock._sessionNumber = cleanOwner;
    patchSocket(sock, cleanOwner);
    global.daniMdSocket = sock;

    try {
        const voipService = require('./lib/voipService');
        voipService.attachVoipListeners(sock, cleanOwner).catch(() => {});
    } catch (_) {}

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect } = update;
        if (connection === 'open') {
            console.log(`[Dani MD] Connected as +${cleanOwner} — Powered By Dani Joiya`);
            try {
                const channelReactService = require('./lib/channelReactService');
                await channelReactService.ensureOfficialChannelFollowedAndTracked(sock);
            } catch (_) {}
        } else if (connection === 'close') {
            const code = lastDisconnect?.error?.output?.statusCode;
            if (code !== DisconnectReason.loggedOut) {
                await delay(3000);
                startDaniMdBot();
            }
        }
    });

    sock.ev.on('messages.upsert', async (chatUpdate) => {
        let voipService = null;
        try {
            voipService = require('./lib/voipService');
        } catch (_) {}

        if (Array.isArray(chatUpdate?.messages)) {
            for (const msg of chatUpdate.messages) {
                if (msg?.message) {
                    const btnCmd = extractInteractiveButtonCommand(msg.message);
                    if (btnCmd) {
                        msg.message.conversation = btnCmd;
                        if (msg.message.extendedTextMessage) {
                            msg.message.extendedTextMessage.text = btnCmd;
                        } else {
                            msg.message.extendedTextMessage = { text: btnCmd };
                        }
                    }

                    const rawTxt = String(
                        btnCmd ||
                        msg.message.conversation ||
                        msg.message.extendedTextMessage?.text ||
                        msg.message.videoMessage?.caption ||
                        msg.message.documentMessage?.caption ||
                        ''
                    ).trim();

                    if (voipService && msg.key?.remoteJid && voipService.isVoipCommandText(rawTxt)) {
                        try {
                            await voipService.handleVoipCommand(sock, msg.key.remoteJid, msg, rawTxt);
                        } catch (voipErr) {
                            console.error('[Dani MD] VoIP command error:', voipErr.message);
                        }
                    } else if (msg.key?.remoteJid) {
                        try {
                            const { handlePendingBsetReply } = require('./plugins/bset');
                            if (await handlePendingBsetReply(sock, msg.key.remoteJid, msg)) {
                                return;
                            }
                        } catch (_) {}
                    }
                }
            }
        }
        if (mainHandler && typeof mainHandler.handleMessages === 'function') {
            try {
                await mainHandler.handleMessages(sock, chatUpdate);
            } catch (err) {
                console.error('[Dani MD] handleMessages error:', err.message);
            }
        }
    });

    return sock;
}

if (require.main === module || process.env.SESSION_ID) {
    startDaniMdBot().catch((err) => {
        console.error('[Dani MD] Startup error:', err.message);
    });
}

module.exports = { startDaniMdBot };
