'use strict';

/**
 * In-Chat Boxed OTP-Style Input Prompt Helper (Zero External Website · Zero Setup)
 *
 * Keeps the entire interaction inside WhatsApp:
 *   1. User sends an empty media/search command (.play, .yts, .song, .video, .xnxx, .ig, .fb, .pin, etc.)
 *   2. Default (Zero Setup, No External Website): Bot sends a sleek boxed OTP-style card with
 *      a 5-minute expiry notice and a single Cancel quick-reply button.
 *      - Private chats (DMs): accepts either the user's next message OR a reply/quote to the boxed card.
 *      - Group chats: strictly requires replying/quoting the exact boxed card message ID.
 *      - Typing another bot command (e.g. .menu) safely cancels the wait and runs the new command.
 *   3. Optional Native Banking-Style Popup (Meta Flow): If WA_FLOW_ID_INPUT is ever configured,
 *      sends Meta's official galaxy_message modal ("Enter Song Name" -> text box -> "Send Answer").
 *      If Meta delivery fails, it falls back to the in-chat boxed card — never an external website.
 */

const crypto = require('crypto');
const { generateWAMessageFromContent, proto } = require('baileys');
const { loadConfig } = require('./config');

const FLOW_MESSAGE_VERSION = '3';
const FLOW_SCREEN_ID = 'QUERY_SCREEN';
const FLOW_TOKEN_TTL_MS = 10 * 60 * 1000; // 10 minutes for optional Meta Flow tokens
const PROMPT_TTL_MS = 5 * 60 * 1000; // 5 minutes for in-chat boxed prompts
const MAX_PENDING_PROMPTS = 500;
const CANCEL_ID_PREFIX = '.zcancel_';
const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

// Strict allowlist of media/search commands executable from boxed prompts or Meta Flow replies.
const ALLOWED_FLOW_COMMANDS = Object.freeze({
    yts: { isUrl: false, defaultLabel: 'Song or Video Name', defaultHeading: 'Search YouTube', defaultExample: 'Alan Walker Faded' },
    ytsearch: { isUrl: false, defaultLabel: 'Song or Video Name', defaultHeading: 'Search YouTube', defaultExample: 'Alan Walker Faded' },
    play: { isUrl: false, defaultLabel: 'Song Name', defaultHeading: 'Play Song', defaultExample: 'Alan Walker Faded' },
    song: { isUrl: false, defaultLabel: 'Song Name', defaultHeading: 'Download Song', defaultExample: 'Pasoori Coke Studio' },
    mp3: { isUrl: false, defaultLabel: 'Song Name', defaultHeading: 'Download MP3', defaultExample: 'Alan Walker Faded' },
    music: { isUrl: false, defaultLabel: 'Song Name', defaultHeading: 'Play Music', defaultExample: 'Alan Walker Faded' },
    ytmp3: { isUrl: false, defaultLabel: 'Song Name or YouTube URL', defaultHeading: 'YouTube MP3', defaultExample: 'Alan Walker Faded' },
    playaudio: { isUrl: false, defaultLabel: 'Song Name', defaultHeading: 'Play Audio', defaultExample: 'Alan Walker Faded' },
    video: { isUrl: false, defaultLabel: 'Video Name', defaultHeading: 'Download Video', defaultExample: 'Alan Walker Faded' },
    ytmp4: { isUrl: false, defaultLabel: 'Video Name or URL', defaultHeading: 'YouTube MP4', defaultExample: 'Alan Walker Faded' },
    ytv: { isUrl: false, defaultLabel: 'Video Name or URL', defaultHeading: 'YouTube Video', defaultExample: 'Alan Walker Faded' },
    ytplay: { isUrl: false, defaultLabel: 'Song Name or URL', defaultHeading: 'YouTube Play', defaultExample: 'Alan Walker Faded' },
    xnxx: { isUrl: false, defaultLabel: 'Search Keyword', defaultHeading: 'Media Search', defaultExample: 'Search keyword' },
    xnxxsearch: { isUrl: false, defaultLabel: 'Search Keyword', defaultHeading: 'Media Search', defaultExample: 'Search keyword' },
    ig: { isUrl: true, defaultLabel: 'Instagram URL', defaultHeading: 'Instagram Downloader', defaultExample: 'https://instagram.com/reel/...' },
    instagram: { isUrl: true, defaultLabel: 'Instagram URL', defaultHeading: 'Instagram Downloader', defaultExample: 'https://instagram.com/reel/...' },
    insta: { isUrl: true, defaultLabel: 'Instagram URL', defaultHeading: 'Instagram Downloader', defaultExample: 'https://instagram.com/reel/...' },
    fb: { isUrl: true, defaultLabel: 'Facebook URL', defaultHeading: 'Facebook Downloader', defaultExample: 'https://fb.watch/...' },
    facebook: { isUrl: true, defaultLabel: 'Facebook URL', defaultHeading: 'Facebook Downloader', defaultExample: 'https://fb.watch/...' },
    pinterest: { isUrl: true, defaultLabel: 'Pinterest URL', defaultHeading: 'Pinterest Downloader', defaultExample: 'https://pinterest.com/pin/...' },
    pin: { isUrl: true, defaultLabel: 'Pinterest URL', defaultHeading: 'Pinterest Downloader', defaultExample: 'https://pinterest.com/pin/...' },
    deploy: { isUrl: false, defaultLabel: 'Website Name', defaultHeading: 'Create Website', defaultExample: 'Ali Coffee Shop' },
});

// Bounded in-memory pending in-chat prompt registry keyed by `${sessionNumber}:${chatJid}:${senderKey}`
const pendingPrompts = new Map();

function getFlowSigningSecret() {
    return (
        process.env.WA_FLOW_TOKEN_SECRET ||
        process.env.SETTINGS_AUTH_SECRET ||
        process.env.PERMANENT_AUTH_SECRET ||
        EPHEMERAL_FALLBACK_SECRET
    );
}

function getConfiguredFlowId() {
    return String(process.env.WA_FLOW_ID_INPUT || '').trim();
}

function getFlowInputStatus() {
    const flowId = getConfiguredFlowId();
    return {
        configured: true,
        mode: flowId ? 'meta_flow_and_boxed' : 'in_chat_boxed',
        metaFlowConfigured: Boolean(flowId),
        flowVersion: FLOW_MESSAGE_VERSION,
        screenId: FLOW_SCREEN_ID,
        externalWebsiteRemoved: true,
        promptTtlMinutes: Math.round(PROMPT_TTL_MS / 60_000),
        plainReplyFallback: true,
        allowedCommandsCount: Object.keys(ALLOWED_FLOW_COMMANDS).length,
    };
}

function isAllowedFlowCommand(cmd) {
    const clean = String(cmd || '').toLowerCase().replace(/^[.!#/@]+/, '').trim();
    return Object.prototype.hasOwnProperty.call(ALLOWED_FLOW_COMMANDS, clean);
}

function normalizeSenderKey(jid) {
    const raw = String(jid || '').trim();
    if (!raw) return 'unknown';
    return raw.split('@')[0].split(':')[0].replace(/[^\w.-]/g, '').slice(0, 40) || 'unknown';
}

function resolveSessionNumberFromSock(sock) {
    if (sock?._sessionNumber) {
        const cleaned = String(sock._sessionNumber).replace(/\D/g, '');
        if (cleaned) return cleaned;
    }
    const uid = String(sock?.user?.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
    return uid || 'default';
}

function makePromptKey(sessionNumber, chatJid, senderJid) {
    const cleanSession = String(sessionNumber || 'default').replace(/\D/g, '') || 'default';
    const cleanChat = String(chatJid || '').trim();
    const senderKey = normalizeSenderKey(senderJid || cleanChat);
    return `${cleanSession}:${cleanChat}:${senderKey}`;
}

function prunePendingPrompts(now = Date.now()) {
    for (const [key, rec] of pendingPrompts.entries()) {
        if (!rec || now > rec.expiresAt) {
            pendingPrompts.delete(key);
        }
    }
    while (pendingPrompts.size > MAX_PENDING_PROMPTS) {
        const oldestKey = pendingPrompts.keys().next().value;
        if (!oldestKey) break;
        pendingPrompts.delete(oldestKey);
    }
}

function clearPendingPromptByNonce(nonce, chatJid, senderJid) {
    const cleanNonce = String(nonce || '').trim();
    if (!cleanNonce) return null;
    const targetSender = normalizeSenderKey(senderJid || chatJid);
    for (const [key, rec] of pendingPrompts.entries()) {
        if (rec.nonce !== cleanNonce) continue;
        if (chatJid && rec.chatJid !== chatJid) return null;
        if (rec.senderKey && targetSender && rec.senderKey !== targetSender) return null;
        pendingPrompts.delete(key);
        return rec;
    }
    return null;
}

function getPendingPromptCount() {
    prunePendingPrompts();
    return pendingPrompts.size;
}

function registerPendingPrompt(params = {}) {
    prunePendingPrompts();
    const command = String(params.command || 'play').toLowerCase().replace(/^[.!#/@]+/, '').trim();
    if (!isAllowedFlowCommand(command)) {
        throw new Error(`Command "${command}" is not allowed in boxed input mode.`);
    }
    const spec = ALLOWED_FLOW_COMMANDS[command];
    const prefix = String(params.prefix || '.').trim().slice(0, 3) || '.';
    const sessionNumber = String(params.sessionNumber || 'default').replace(/\D/g, '') || 'default';
    const chatJid = String(params.chatJid || '').trim();
    const senderJid = String(params.senderJid || chatJid).trim();
    const senderKey = normalizeSenderKey(senderJid || chatJid);
    const key = makePromptKey(sessionNumber, chatJid, senderJid);
    const nonce = crypto.randomBytes(6).toString('base64url');
    const now = Date.now();
    const ttlMs = Number.isFinite(Number(params.ttlMs))
        ? Math.max(10_000, Math.min(30 * 60 * 1000, Number(params.ttlMs)))
        : PROMPT_TTL_MS;

    const record = {
        key,
        nonce,
        cancelId: `${CANCEL_ID_PREFIX}${nonce}`,
        command,
        prefix,
        sessionNumber,
        chatJid,
        senderJid,
        senderKey,
        isGroup: chatJid.endsWith('@g.us'),
        isUrl: Boolean(spec.isUrl),
        heading: String(params.heading || spec.defaultHeading).slice(0, 60),
        fieldLabel: String(params.fieldLabel || spec.defaultLabel).slice(0, 40),
        prefixArgs: String(params.prefixArgs || '').trim().slice(0, 60),
        promptMessageId: String(params.promptMessageId || '').trim(),
        createdAt: now,
        expiresAt: now + ttlMs,
    };

    pendingPrompts.set(key, record);
    return record;
}

function getPendingPromptForSender(sessionNumber, chatJid, senderJid) {
    prunePendingPrompts();
    const key = makePromptKey(sessionNumber, chatJid, senderJid);
    const rec = pendingPrompts.get(key) || null;
    if (rec && Date.now() > rec.expiresAt) {
        pendingPrompts.delete(key);
        return null;
    }
    return rec;
}

/**
 * Ready-made Meta WhatsApp Flow JSON blueprint matching the banking-style popup flow:
 * "Enter Song Name" CTA -> single text input box -> bottom "Send Answer" button.
 * Only needed if you later publish an official Meta Flow ID in WA_FLOW_ID_INPUT.
 */
function getWhatsAppFlowJsonSchema() {
    return {
        version: '6.0',
        screens: [
            {
                id: FLOW_SCREEN_ID,
                title: 'Enter Song Name',
                terminal: true,
                success: true,
                data: {
                    heading: { type: 'string', __example__: 'Play Song' },
                    description: { type: 'string', __example__: 'Type the song or video name below and tap Send Answer.' },
                    field_label: { type: 'string', __example__: 'Song Name' },
                    helper_text: { type: 'string', __example__: 'e.g. Alan Walker Faded' },
                    submit_label: { type: 'string', __example__: 'Send Answer' },
                },
                layout: {
                    type: 'SingleColumnLayout',
                    children: [
                        { type: 'TextHeading', text: '${data.heading}' },
                        { type: 'TextBody', text: '${data.description}' },
                        {
                            type: 'TextInput',
                            name: 'query',
                            label: '${data.field_label}',
                            'input-type': 'text',
                            required: true,
                            'helper-text': '${data.helper_text}',
                        },
                        {
                            type: 'Footer',
                            label: '${data.submit_label}',
                            'on-click-action': {
                                name: 'complete',
                                payload: { query: '${form.query}' },
                            },
                        },
                    ],
                },
            },
        ],
    };
}

function createFlowToken({
    command,
    prefix = '.',
    senderJid = '',
    sessionNumber = '',
    chatJid = '',
    nonce = '',
    ttlMs = FLOW_TOKEN_TTL_MS,
}) {
    const cleanCmd = String(command || '')
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, '')
        .slice(0, 24);
    const cleanPrefix = String(prefix || '.').trim().slice(0, 3) || '.';
    const cleanSender = String(senderJid || '').split('@')[0].split(':')[0].slice(0, 24);
    const cleanSession = String(sessionNumber || '').replace(/\D/g, '').slice(0, 20);
    const cleanChat = String(chatJid || '').trim().slice(0, 80);
    const cleanNonce = String(nonce || crypto.randomBytes(12).toString('base64url')).slice(0, 32);
    const exp = Date.now() + Math.max(30 * 1000, Math.min(60 * 60 * 1000, Number(ttlMs) || FLOW_TOKEN_TTL_MS));

    const payload = JSON.stringify({
        c: cleanCmd,
        p: cleanPrefix,
        s: cleanSender,
        sn: cleanSession,
        cj: cleanChat,
        n: cleanNonce,
        exp,
    });
    const payloadB64 = Buffer.from(payload, 'utf8').toString('base64url');
    const sig = crypto
        .createHmac('sha256', getFlowSigningSecret())
        .update(payloadB64)
        .digest('base64url')
        .slice(0, 24);

    return `zfl_${payloadB64}.${sig}`;
}

function verifyFlowToken(token) {
    if (typeof token !== 'string' || !token.startsWith('zfl_')) return null;
    const body = token.slice(4);
    const dotIdx = body.indexOf('.');
    if (dotIdx <= 0 || dotIdx >= body.length - 1) return null;

    const payloadB64 = body.slice(0, dotIdx);
    const sig = body.slice(dotIdx + 1);
    const expectedSig = crypto
        .createHmac('sha256', getFlowSigningSecret())
        .update(payloadB64)
        .digest('base64url')
        .slice(0, 24);

    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    try {
        const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
        if (!parsed || typeof parsed.c !== 'string' || !parsed.c) return null;
        if (!Number.isFinite(Number(parsed.exp)) || Date.now() > Number(parsed.exp)) return null;
        return {
            command: parsed.c,
            prefix: String(parsed.p || '.').slice(0, 3) || '.',
            sender: String(parsed.s || ''),
            sessionNumber: String(parsed.sn || ''),
            chatJid: String(parsed.cj || ''),
            nonce: String(parsed.n || ''),
            exp: Number(parsed.exp),
        };
    } catch (_) {
        return null;
    }
}

function unwrapMessageContent(messageObj) {
    let m = messageObj;
    for (let i = 0; i < 4 && m && typeof m === 'object'; i++) {
        if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
        else if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
        else if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
        else if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
        else break;
    }
    return m;
}

/**
 * Parses an incoming Meta Native WhatsApp Flow submission (`nfm_reply`) when WA_FLOW_ID_INPUT is set.
 * Always returns `null` for plain text messages.
 */
function parseNativeFlowReply(messageObj) {
    if (!messageObj || typeof messageObj !== 'object') return null;
    const m = unwrapMessageContent(messageObj);
    const nfm = m?.interactiveResponseMessage?.nativeFlowResponseMessage;
    if (!nfm || !nfm.paramsJson) return null;

    let params;
    try {
        params = typeof nfm.paramsJson === 'string' ? JSON.parse(nfm.paramsJson) : nfm.paramsJson;
    } catch (_) {
        return null;
    }
    if (!params || typeof params !== 'object') return null;

    const isFlowName = !nfm.name || nfm.name === 'galaxy_message' || nfm.name === 'flow';
    let responseObj = null;
    if (params.response_json) {
        try {
            responseObj = typeof params.response_json === 'string'
                ? JSON.parse(params.response_json)
                : params.response_json;
        } catch (_) {
            return null;
        }
    } else if (isFlowName && (params.flow_token || params.query || params.song_name)) {
        responseObj = params;
    }

    if (!responseObj || typeof responseObj !== 'object') return null;

    const rawToken = String(responseObj.flow_token || params.flow_token || '').trim();
    const verified = verifyFlowToken(rawToken);
    if (!verified || !isAllowedFlowCommand(verified.command)) return null;

    const enteredRaw =
        responseObj.query ??
        responseObj.song_name ??
        responseObj.search_query ??
        responseObj.video_name ??
        responseObj.url ??
        responseObj.input ??
        responseObj.value ??
        '';
    const cleanQuery = String(enteredRaw || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 300);
    if (!cleanQuery) return null;

    return {
        command: `${verified.prefix}${verified.command} ${cleanQuery}`,
        rawCommand: verified.command,
        prefix: verified.prefix,
        query: cleanQuery,
        sender: verified.sender,
    };
}

function resolveSessionPrefix(sock, explicitPrefix = null) {
    if (explicitPrefix && String(explicitPrefix).trim()) {
        return String(explicitPrefix).trim().slice(0, 3);
    }
    try {
        const sessionNumber = sock?._sessionNumber || null;
        const cfg = loadConfig(sessionNumber);
        if (cfg?.PREFIX && String(cfg.PREFIX).trim()) {
            return String(cfg.PREFIX).trim().slice(0, 3);
        }
    } catch (_) {}
    return '.';
}

function resolveSessionCaption(sock) {
    try {
        const sessionNumber = sock?._sessionNumber || null;
        const cfg = loadConfig(sessionNumber);
        return String(cfg?.CAPTION || 'Powered By ZAID LTD.').trim() || 'Powered By ZAID LTD.';
    } catch (_) {
        return 'Powered By ZAID LTD.';
    }
}

function extractRawTextAndQuote(messageObj) {
    const m = unwrapMessageContent(messageObj);
    if (!m || typeof m !== 'object') {
        return { text: '', buttonId: '', quotedStanzaId: '' };
    }

    let buttonId = '';
    if (m.templateButtonReplyMessage?.selectedId) {
        buttonId = String(m.templateButtonReplyMessage.selectedId).trim();
    } else if (m.buttonsResponseMessage?.selectedButtonId) {
        buttonId = String(m.buttonsResponseMessage.selectedButtonId).trim();
    } else if (m.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson) {
        try {
            const parsed = JSON.parse(m.interactiveResponseMessage.nativeFlowResponseMessage.paramsJson);
            buttonId = String(parsed.id || parsed.selectedRowId || parsed.selectedId || '').trim();
        } catch (_) {}
    }

    const text = String(
        buttonId ||
        m.conversation ||
        m.extendedTextMessage?.text ||
        ''
    ).trim();

    const quotedStanzaId = String(
        m.extendedTextMessage?.contextInfo?.stanzaId ||
        m.templateButtonReplyMessage?.contextInfo?.stanzaId ||
        m.buttonsResponseMessage?.contextInfo?.stanzaId ||
        ''
    ).trim();

    return { text, buttonId, quotedStanzaId };
}

function formatExpiryLabel(ttlMs = PROMPT_TTL_MS) {
    const mins = Math.max(1, Math.round(ttlMs / 60_000));
    return `${mins} min${mins === 1 ? '' : 's'}`;
}

function buildBoxedPromptText({ headerTitle, fieldLabel, helperText, isGroup, isUrl, ttlMs }) {
    const actionLine = isUrl
        ? `Paste the *${fieldLabel}* below in this chat.`
        : `Send the *${fieldLabel}* below in this chat.`;
    const hintLine = helperText ? `Example: _${helperText}_\n` : '';
    const scopeLine = isGroup
        ? `Group mode: *reply directly to this box* with your answer.`
        : `Reply to this box or send your next message.`;

    const titleClean = headerTitle.slice(0, 28);
    return (
        `┏━━━━━━━━━━━━━━━━━━━━━━━━┓\n` +
        `┃  *${titleClean}*\n` +
        `┗━━━━━━━━━━━━━━━━━━━━━━━━┛\n\n` +
        `${actionLine}\n` +
        `${hintLine}\n` +
        `${scopeLine}\n` +
        `Expires in *${formatExpiryLabel(ttlMs)}* · Tap *Cancel* to stop.`
    );
}

/**
 * Sends an in-chat boxed OTP-style input card with a Cancel quick-reply button and 5-minute expiry.
 * Never generates external website links.
 * If an optional Meta `WA_FLOW_ID_INPUT` env var is set, sends Meta's native banking-style modal
 * ("Enter Song Name" -> text input -> "Send Answer") first, falling back to the in-chat boxed card.
 */
async function sendFlowInputPrompt(sock, chatId, options = {}, quotedMessage = undefined) {
    if (!sock || typeof sock.sendMessage !== 'function') {
        throw new Error('WhatsApp socket is not ready');
    }

    const command = String(options.command || 'play').toLowerCase().replace(/^[.!#/@]+/, '').trim();
    if (!isAllowedFlowCommand(command)) {
        throw new Error(`Command "${command}" is not allowed in boxed input mode.`);
    }
    const spec = ALLOWED_FLOW_COMMANDS[command];
    const prefix = resolveSessionPrefix(sock, options.prefix);
    const sessionNumber = resolveSessionNumberFromSock(sock);
    const footer = String(options.footer || resolveSessionCaption(sock)).slice(0, 60);
    const headerTitle = String(options.headerTitle || spec.defaultHeading).slice(0, 60);
    const ctaLabel = String(options.ctaLabel || 'Enter Song Name').slice(0, 24);
    const fieldLabel = String(options.fieldLabel || spec.defaultLabel).slice(0, 40);
    const helperText = String(options.helperText || options.example || spec.defaultExample || '').slice(0, 80);
    const submitLabel = String(options.submitLabel || 'Send Answer').slice(0, 24);
    const heading = String(options.heading || headerTitle).slice(0, 60);
    const description = String(
        options.description ||
        `Enter your ${fieldLabel.toLowerCase()} below and tap ${submitLabel}.`
    ).slice(0, 240);
    const isGroup = String(chatId || '').endsWith('@g.us');

    const senderJid =
        quotedMessage?.key?.participant ||
        quotedMessage?.key?.remoteJid ||
        chatId ||
        '';

    // Optional official Meta WhatsApp Flow modal (banking-style "Enter Song Name" -> "Send Answer")
    const flowId = getConfiguredFlowId();
    if (flowId) {
        const flowToken = createFlowToken({ command, prefix, senderJid, sessionNumber, chatJid: chatId });
        const buttonParams = {
            flow_message_version: FLOW_MESSAGE_VERSION,
            flow_token: flowToken,
            flow_id: flowId,
            flow_cta: ctaLabel,
            flow_action: 'navigate',
            flow_action_payload: {
                screen: FLOW_SCREEN_ID,
                data: {
                    heading,
                    description,
                    field_label: fieldLabel,
                    helper_text: helperText,
                    submit_label: submitLabel,
                },
            },
        };
        const interactiveContent = {
            viewOnceMessage: {
                message: {
                    messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
                    interactiveMessage: proto.Message.InteractiveMessage.create({
                        header: proto.Message.InteractiveMessage.Header.create({
                            title: headerTitle,
                            hasMediaAttachment: false,
                        }),
                        body: proto.Message.InteractiveMessage.Body.create({
                            text: String(options.bodyText || description).slice(0, 1024),
                        }),
                        footer: proto.Message.InteractiveMessage.Footer.create({ text: footer }),
                        nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
                            buttons: [{ name: 'galaxy_message', buttonParamsJson: JSON.stringify(buttonParams) }],
                            messageVersion: 1,
                        }),
                    }),
                },
            },
        };
        try {
            const waMsg = generateWAMessageFromContent(chatId, interactiveContent, {
                userJid: sock.user?.id,
                ...(quotedMessage ? { quoted: quotedMessage } : {}),
            });
            await sock.relayMessage(chatId, waMsg.message, { messageId: waMsg.key.id });
            return waMsg;
        } catch (metaErr) {
            console.warn('[flowInputHelper] Meta galaxy_message failed, falling back to in-chat boxed card:', metaErr?.message || metaErr);
        }
    }

    // Default Zero-Website Path: In-chat boxed OTP-style prompt + Cancel quick-reply button + 5-min expiry
    const record = registerPendingPrompt({
        command,
        prefix,
        sessionNumber,
        chatJid: chatId,
        senderJid,
        heading,
        fieldLabel,
        prefixArgs: options.prefixArgs || '',
        ttlMs: options.ttlMs || PROMPT_TTL_MS,
    });

    const boxedText = buildBoxedPromptText({
        headerTitle,
        fieldLabel,
        helperText,
        isGroup,
        isUrl: record.isUrl,
        ttlMs: options.ttlMs || PROMPT_TTL_MS,
    });

    let sentMsg = null;
    try {
        sentMsg = await sock.sendMessage(
            chatId,
            {
                interactive: {
                    header: {
                        title: headerTitle,
                        subtitle: `${prefix}${command} · Expires in ${formatExpiryLabel(options.ttlMs || PROMPT_TTL_MS)}`,
                    },
                    body: boxedText,
                    footer,
                    nativeFlow: {
                        buttons: [
                            {
                                type: 'quick_reply',
                                id: record.cancelId,
                                text: 'Cancel',
                            },
                        ],
                        messageVersion: 1,
                    },
                },
                _skipInteractiveUpgrade: true,
                _skipAutoCaption: true,
            },
            quotedMessage ? { quoted: quotedMessage } : undefined
        );
    } catch (btnErr) {
        console.warn('[flowInputHelper] interactive Cancel button failed, sending boxed text card:', btnErr?.message || btnErr);
        sentMsg = await sock.sendMessage(
            chatId,
            {
                text: boxedText,
                _skipInteractiveUpgrade: true,
                _skipAutoCaption: true,
            },
            quotedMessage ? { quoted: quotedMessage } : undefined
        );
    }

    // Record exact prompt message ID for strict group quote matching
    if (sentMsg?.key?.id) {
        record.promptMessageId = String(sentMsg.key.id);
    }
    return sentMsg;
}

/**
 * Intercepts Cancel button taps and user answers for active in-chat boxed prompts.
 * - DMs: accepts next message OR direct quote of the boxed card.
 * - Groups: strictly requires quoting the exact boxed card message ID.
 * - Never intercepts bot's own messages or unrelated commands (typing `.menu` cancels the wait and runs `.menu`).
 * Returns `true` when the message was handled (consumed or cancelled), `false` otherwise.
 */
async function handlePendingInChatInput(sock, msg, options = {}) {
    if (!sock || !msg?.key?.remoteJid || !msg?.message) return false;
    if (msg.key.fromMe) return false;

    const chatJid = String(msg.key.remoteJid).trim();
    if (!chatJid || chatJid === 'status@broadcast') return false;

    const isGroup = chatJid.endsWith('@g.us');
    const senderJid = isGroup
        ? String(msg.key.participant || msg.participant || '')
        : chatJid;
    if (!senderJid) return false;

    const sessionNumber = resolveSessionNumberFromSock(sock);
    const { text, buttonId, quotedStanzaId } = extractRawTextAndQuote(msg.message);
    if (!text) return false;

    // 1. Handle Cancel quick-reply button tap
    const candidateCancel = buttonId || text;
    if (candidateCancel.startsWith(CANCEL_ID_PREFIX)) {
        const nonce = candidateCancel.slice(CANCEL_ID_PREFIX.length).trim();
        const cleared = clearPendingPromptByNonce(nonce, chatJid, senderJid);
        if (cleared) {
            await sock.sendMessage(
                chatJid,
                {
                    text: `Cancelled *${cleared.prefix}${cleared.command}* prompt. Send *${cleared.prefix}${cleared.command}* anytime to start again.`,
                    _skipInteractiveUpgrade: true,
                    _skipAutoCaption: true,
                },
                { quoted: msg }
            ).catch(() => {});
            return true;
        }
        return false;
    }

    // 2. Check if this sender has an active boxed prompt in this chat
    const record = getPendingPromptForSender(sessionNumber, chatJid, senderJid);
    if (!record) return false;

    // 3. In groups, strictly require quoting the exact boxed prompt card
    if (record.isGroup) {
        if (!record.promptMessageId || quotedStanzaId !== record.promptMessageId) {
            return false;
        }
    }

    // 4. Ignore other bot commands (e.g. .menu, .help) and clear the stale prompt so the command runs normally
    const activePrefix = record.prefix || '.';
    const isCommandText =
        text.startsWith(activePrefix) ||
        (/^[.!#/@][a-zA-Z]/.test(text) && !/^https?:\/\//i.test(text));
    if (isCommandText) {
        pendingPrompts.delete(record.key);
        return false;
    }

    // 5. Sanitize & validate input
    const cleaned = String(text).replace(/[\r\n]+/g, ' ').trim().slice(0, 300);
    if (!cleaned) {
        return false;
    }

    if (record.isUrl) {
        let validUrl = false;
        try {
            const parsed = new URL(cleaned);
            validUrl = parsed.protocol === 'http:' || parsed.protocol === 'https:';
        } catch (_) {
            validUrl = false;
        }
        if (!validUrl) {
            await sock.sendMessage(
                chatJid,
                {
                    text: `Please send a valid *https://* link for *${record.prefix}${record.command}*, or tap *Cancel* on the box above.`,
                    _skipInteractiveUpgrade: true,
                    _skipAutoCaption: true,
                },
                { quoted: msg }
            ).catch(() => {});
            return true;
        }
    }

    // 6. Atomically consume the prompt before dispatching to prevent duplicate executions
    pendingPrompts.delete(record.key);

    const dispatcher = typeof options.dispatch === 'function' ? options.dispatch : null;
    const combinedInput = record.prefixArgs ? `${record.prefixArgs} ${cleaned}` : cleaned;
    const args = combinedInput.split(/\s+/).filter(Boolean);
    const fullCommandText = `${record.prefix}${record.command} ${combinedInput}`;
    const syntheticMsg = {
        ...msg,
        key: { ...msg.key },
        message: {
            conversation: fullCommandText,
            extendedTextMessage: {
                text: fullCommandText,
                ...(msg.message?.extendedTextMessage?.contextInfo
                    ? { contextInfo: msg.message.extendedTextMessage.contextInfo }
                    : {}),
            },
        },
    };

    if (dispatcher) {
        await dispatcher({
            sock,
            chatJid,
            senderJid,
            record,
            query: combinedInput,
            rawUserInput: cleaned,
            args,
            fullCommandText,
            syntheticMsg,
        });
        return true;
    }

    const { pluginMap } = require('./pluginLoader');
    const pluginEntry = pluginMap.get(String(record.command || '').toLowerCase());
    if (!pluginEntry || typeof pluginEntry.handler !== 'function') {
        await sock.sendMessage(
            chatJid,
            {
                text: `Command *${record.prefix}${record.command}* is currently unavailable.`,
                _skipInteractiveUpgrade: true,
                _skipAutoCaption: true,
            },
            { quoted: msg }
        ).catch(() => {});
        return true;
    }

    try {
        await pluginEntry.handler(
            sock,
            chatJid,
            syntheticMsg,
            args,
            combinedInput,
            {
                userMessage: fullCommandText,
                rawText: fullCommandText,
                args,
                query: cleaned,
                sender: senderJid,
                sessionNumber: sessionNumber === 'default' ? null : sessionNumber,
                fromInChatBoxedPrompt: true,
            }
        );
    } catch (dispatchErr) {
        console.error(`[flowInputHelper] Dispatch error for ${record.command}:`, dispatchErr?.message || dispatchErr);
        await sock.sendMessage(
            chatJid,
            {
                text: `Could not complete *${record.prefix}${record.command}* for "${cleaned}": ${dispatchErr?.message || 'Unexpected error.'}`,
                _skipInteractiveUpgrade: true,
                _skipAutoCaption: true,
            },
            { quoted: msg }
        ).catch(() => {});
    }

    return true;
}

module.exports = {
    FLOW_MESSAGE_VERSION,
    FLOW_SCREEN_ID,
    PROMPT_TTL_MS,
    CANCEL_ID_PREFIX,
    ALLOWED_FLOW_COMMANDS,
    getConfiguredFlowId,
    getFlowInputStatus,
    isAllowedFlowCommand,
    getWhatsAppFlowJsonSchema,
    createFlowToken,
    verifyFlowToken,
    parseNativeFlowReply,
    registerPendingPrompt,
    getPendingPromptForSender,
    getPendingPromptCount,
    clearPendingPromptByNonce,
    sendFlowInputPrompt,
    handlePendingInChatInput,
};
