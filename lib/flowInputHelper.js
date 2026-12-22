'use strict';

/**
 * Zero-Secret Built-In WhatsApp Popup Input Helper (Baileys `cta_url` + Hosted Popup Form)
 *
 * Works out-of-the-box with ZERO Meta Business accounts, ZERO Flow IDs, and ZERO required env vars:
 *   1. User sends an empty media command (`.yts`, `.play`, `.video`, `.xnxx`, `.ig`, `.fb`, `.pinterest`, etc.)
 *   2. Bot sends a sleek boxed interactive card with a single `cta_url` button (e.g. "Enter Song Name")
 *   3. Tapping the button opens `/flow-input?t=<signed-token>` on this server (auto-detecting APP_URL or Railway domain)
 *   4. Submitting the popup validates the single-use HMAC token + strict command allowlist and runs the plugin directly
 *      so the song, video, or swipeable result cards arrive straight inside the original WhatsApp chat.
 *
 * No plain text-reply or "awaiting next message" listener is ever attached.
 */

const crypto = require('crypto');
const { generateWAMessageFromContent, proto } = require('baileys');
const { loadConfig } = require('./config');

const FLOW_MESSAGE_VERSION = '3';
const FLOW_SCREEN_ID = 'QUERY_SCREEN';
const FLOW_TOKEN_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_STORED_SESSIONS = 500;
const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

// Explicit allowlist of safe media/search commands executable via the popup form.
const ALLOWED_FLOW_COMMANDS = Object.freeze({
    yts: { isUrl: false, defaultLabel: 'Song or Video Name', defaultHeading: 'Search YouTube' },
    ytsearch: { isUrl: false, defaultLabel: 'Song or Video Name', defaultHeading: 'Search YouTube' },
    play: { isUrl: false, defaultLabel: 'Song Name', defaultHeading: 'Play Song' },
    song: { isUrl: false, defaultLabel: 'Song Name', defaultHeading: 'Download Song' },
    mp3: { isUrl: false, defaultLabel: 'Song Name', defaultHeading: 'Download MP3' },
    music: { isUrl: false, defaultLabel: 'Song Name', defaultHeading: 'Play Music' },
    ytmp3: { isUrl: false, defaultLabel: 'Song Name or YouTube URL', defaultHeading: 'YouTube MP3' },
    playaudio: { isUrl: false, defaultLabel: 'Song Name', defaultHeading: 'Play Audio' },
    video: { isUrl: false, defaultLabel: 'Video Name', defaultHeading: 'Download Video' },
    ytmp4: { isUrl: false, defaultLabel: 'Video Name or URL', defaultHeading: 'YouTube MP4' },
    ytv: { isUrl: false, defaultLabel: 'Video Name or URL', defaultHeading: 'YouTube Video' },
    ytplay: { isUrl: false, defaultLabel: 'Song Name or URL', defaultHeading: 'YouTube Play' },
    xnxx: { isUrl: false, defaultLabel: 'Search Keyword', defaultHeading: 'Media Search' },
    xnxxsearch: { isUrl: false, defaultLabel: 'Search Keyword', defaultHeading: 'Media Search' },
    ig: { isUrl: true, defaultLabel: 'Instagram URL', defaultHeading: 'Instagram Downloader' },
    instagram: { isUrl: true, defaultLabel: 'Instagram URL', defaultHeading: 'Instagram Downloader' },
    insta: { isUrl: true, defaultLabel: 'Instagram URL', defaultHeading: 'Instagram Downloader' },
    fb: { isUrl: true, defaultLabel: 'Facebook URL', defaultHeading: 'Facebook Downloader' },
    facebook: { isUrl: true, defaultLabel: 'Facebook URL', defaultHeading: 'Facebook Downloader' },
    pinterest: { isUrl: true, defaultLabel: 'Pinterest URL', defaultHeading: 'Pinterest Downloader' },
    pin: { isUrl: true, defaultLabel: 'Pinterest URL', defaultHeading: 'Pinterest Downloader' },
});

// In-memory single-use popup session registry keyed by random nonce
const popupSessions = new Map();
let runtimeBaseUrl = '';

function getFlowSigningSecret() {
    return (
        process.env.WA_FLOW_TOKEN_SECRET ||
        process.env.SETTINGS_AUTH_SECRET ||
        process.env.PERMANENT_AUTH_SECRET ||
        EPHEMERAL_FALLBACK_SECRET
    );
}

function normalizeHttpOrigin(rawUrl) {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) return '';
    // Ignore placeholder values such as MY_APP_URL
    if (/^MY_APP_URL$/i.test(trimmed)) return '';
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
        const parsed = new URL(withScheme);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
        return parsed.origin;
    } catch (_) {
        return '';
    }
}

function setRuntimeBaseUrl(rawUrl) {
    const normalized = normalizeHttpOrigin(rawUrl);
    if (!normalized) return;
    // Never overwrite a real public HTTPS host with localhost/loopback
    const isLoopback = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(normalized);
    if (isLoopback && runtimeBaseUrl && !/^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(runtimeBaseUrl)) {
        return;
    }
    runtimeBaseUrl = normalized;
}

function resolvePublicBaseUrl() {
    const envCandidates = [
        process.env.APP_URL,
        process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : '',
        process.env.PUBLIC_URL,
        process.env.RENDER_EXTERNAL_URL,
        process.env.RAILWAY_STATIC_URL ? `https://${process.env.RAILWAY_STATIC_URL}` : '',
    ];
    for (const candidate of envCandidates) {
        const normalized = normalizeHttpOrigin(candidate);
        if (normalized) {
            return { url: normalized, source: 'env' };
        }
    }
    if (runtimeBaseUrl) {
        return { url: runtimeBaseUrl, source: 'request' };
    }
    const port = Number(process.env.PORT) || 3000;
    return { url: `http://127.0.0.1:${port}`, source: 'local_fallback' };
}

function getConfiguredFlowId() {
    return String(process.env.WA_FLOW_ID_INPUT || '').trim();
}

function getFlowInputStatus() {
    const flowId = getConfiguredFlowId();
    const resolved = resolvePublicBaseUrl();
    return {
        configured: true,
        mode: flowId ? 'meta_flow_and_popup' : 'builtin_popup',
        metaFlowConfigured: Boolean(flowId),
        flowVersion: FLOW_MESSAGE_VERSION,
        screenId: FLOW_SCREEN_ID,
        publicBaseUrl: resolved.url,
        urlSource: resolved.source,
        plainReplyFallback: false,
        allowedCommandsCount: Object.keys(ALLOWED_FLOW_COMMANDS).length,
    };
}

function isAllowedFlowCommand(cmd) {
    const clean = String(cmd || '').toLowerCase().replace(/^[.!#/@]+/, '').trim();
    return Object.prototype.hasOwnProperty.call(ALLOWED_FLOW_COMMANDS, clean);
}

function prunePopupSessions(now = Date.now()) {
    for (const [nonce, rec] of popupSessions.entries()) {
        if (!rec || now > rec.expiresAt + 60_000) {
            popupSessions.delete(nonce);
        }
    }
    while (popupSessions.size > MAX_STORED_SESSIONS) {
        const oldestKey = popupSessions.keys().next().value;
        if (!oldestKey) break;
        popupSessions.delete(oldestKey);
    }
}

/**
 * Returns the optional Meta WhatsApp Flow JSON blueprint for users who ever want to publish
 * an official Meta Business Flow ID later. Not required for zero-secret built-in popup mode.
 */
function getWhatsAppFlowJsonSchema() {
    return {
        version: '6.0',
        screens: [
            {
                id: FLOW_SCREEN_ID,
                title: 'Enter Input',
                terminal: true,
                success: true,
                data: {
                    heading: { type: 'string', __example__: 'Search Song on YouTube' },
                    description: { type: 'string', __example__: 'Type the song or video name below and tap Submit.' },
                    field_label: { type: 'string', __example__: 'Song Name' },
                    helper_text: { type: 'string', __example__: 'e.g. Alan Walker Faded' },
                    submit_label: { type: 'string', __example__: 'Submit' },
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

function createPopupSession(params = {}) {
    prunePopupSessions();
    const command = String(params.command || 'yts').toLowerCase().replace(/^[.!#/@]+/, '').trim();
    if (!isAllowedFlowCommand(command)) {
        throw new Error(`Command "${command}" is not allowed in popup input mode.`);
    }
    const spec = ALLOWED_FLOW_COMMANDS[command];
    const prefix = String(params.prefix || '.').trim().slice(0, 3) || '.';
    const sessionNumber = String(params.sessionNumber || '').replace(/\D/g, '');
    const chatJid = String(params.chatJid || '').trim();
    const senderJid = String(params.senderJid || '').trim();
    const nonce = crypto.randomBytes(12).toString('base64url');
    const now = Date.now();
    const expiresAt = now + FLOW_TOKEN_TTL_MS;

    const record = {
        nonce,
        command,
        prefix,
        sessionNumber,
        chatJid,
        senderJid,
        botPhone: sessionNumber,
        heading: String(params.heading || params.headerTitle || spec.defaultHeading).slice(0, 60),
        description: String(params.description || 'Type your request below and tap Send to receive it in WhatsApp.').slice(0, 240),
        ctaLabel: String(params.ctaLabel || 'Enter Input').slice(0, 24),
        fieldLabel: String(params.fieldLabel || spec.defaultLabel).slice(0, 40),
        helperText: String(params.helperText || '').slice(0, 100),
        submitLabel: String(params.submitLabel || 'Send to WhatsApp').slice(0, 28),
        example: String(params.example || '').slice(0, 120),
        isUrl: Boolean(spec.isUrl),
        createdAt: now,
        expiresAt,
        used: false,
        usedAt: null,
        quotedKey: params.quotedMessage?.key
            ? {
                id: params.quotedMessage.key.id,
                remoteJid: params.quotedMessage.key.remoteJid || chatJid,
                participant: params.quotedMessage.key.participant || undefined,
            }
            : null,
    };

    popupSessions.set(nonce, record);
    const token = createFlowToken({
        command,
        prefix,
        senderJid,
        sessionNumber,
        chatJid,
        nonce,
        ttlMs: FLOW_TOKEN_TTL_MS,
    });
    const base = resolvePublicBaseUrl().url;
    const url = `${base}/flow-input?t=${encodeURIComponent(token)}`;
    return { token, url, record };
}

function getPopupSessionState(token) {
    prunePopupSessions();
    const verified = verifyFlowToken(token);
    if (!verified) {
        return { ok: false, reason: 'invalid_or_expired', message: 'This link has expired or is invalid. Send the command again in WhatsApp to get a fresh button.' };
    }
    if (!isAllowedFlowCommand(verified.command)) {
        return { ok: false, reason: 'disallowed_command', message: 'This command is not supported for popup input.' };
    }
    const record = verified.nonce ? popupSessions.get(verified.nonce) : null;
    if (!record) {
        return { ok: false, reason: 'not_found', message: 'This popup session has expired or the server restarted. Send the command again in WhatsApp.' };
    }
    if (record.used) {
        return { ok: false, reason: 'already_used', message: 'This input was already submitted. Check your WhatsApp chat for the result or send the command again.' };
    }
    if (Date.now() > record.expiresAt) {
        popupSessions.delete(verified.nonce);
        return { ok: false, reason: 'expired', message: 'This popup link expired after 10 minutes. Send the command again in WhatsApp for a fresh link.' };
    }
    return {
        ok: true,
        session: {
            command: record.command,
            prefix: record.prefix,
            heading: record.heading,
            description: record.description,
            fieldLabel: record.fieldLabel,
            helperText: record.helperText,
            submitLabel: record.submitLabel,
            example: record.example,
            isUrl: record.isUrl,
            expiresAt: record.expiresAt,
            botPhone: record.botPhone,
            chatIsGroup: record.chatJid.endsWith('@g.us'),
        },
    };
}

function consumePopupSession(token, rawInput) {
    prunePopupSessions();
    const verified = verifyFlowToken(token);
    if (!verified) {
        return { ok: false, status: 400, reason: 'invalid_or_expired', error: 'This link has expired or is invalid. Send the command again in WhatsApp.' };
    }
    if (!isAllowedFlowCommand(verified.command)) {
        return { ok: false, status: 403, reason: 'disallowed_command', error: 'This command is not allowed via popup input.' };
    }
    const record = verified.nonce ? popupSessions.get(verified.nonce) : null;
    if (!record) {
        return { ok: false, status: 404, reason: 'not_found', error: 'This popup session expired or the server restarted. Send the command again in WhatsApp.' };
    }
    if (record.used) {
        return { ok: false, status: 409, reason: 'already_used', error: 'This form was already submitted. Check your WhatsApp chat for the result.' };
    }
    if (Date.now() > record.expiresAt) {
        popupSessions.delete(verified.nonce);
        return { ok: false, status: 410, reason: 'expired', error: 'This link expired. Send the command again in WhatsApp to open a new popup.' };
    }

    const cleaned = String(rawInput ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 300);
    if (!cleaned) {
        return { ok: false, status: 400, reason: 'empty_input', error: 'Please enter a value before sending.' };
    }

    if (record.isUrl) {
        try {
            const parsed = new URL(cleaned);
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
                return { ok: false, status: 400, reason: 'invalid_url', error: 'Please paste a valid https:// or http:// link.' };
            }
        } catch (_) {
            return { ok: false, status: 400, reason: 'invalid_url', error: 'Please paste a valid https:// link.' };
        }
    }

    // Mark used atomically before async bot dispatch to prevent replay attacks
    record.used = true;
    record.usedAt = Date.now();
    return {
        ok: true,
        record,
        query: cleaned,
    };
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
 * Parses an incoming Meta Native WhatsApp Flow submission (`nfm_reply`) if WA_FLOW_ID_INPUT is optionally enabled.
 * Always returns `null` for plain text replies.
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

function resolveSessionNumberFromSock(sock) {
    if (sock?._sessionNumber) {
        const cleaned = String(sock._sessionNumber).replace(/\D/g, '');
        if (cleaned) return cleaned;
    }
    const uid = String(sock?.user?.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
    return uid || '';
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

/**
 * Sends a sleek boxed Baileys interactive card with a button that opens the zero-secret popup input form.
 * If an optional Meta `WA_FLOW_ID_INPUT` env var IS configured, uses native `galaxy_message`;
 * otherwise uses the zero-secret `cta_url` popup form hosted directly by this server.
 */
async function sendFlowInputPrompt(sock, chatId, options = {}, quotedMessage = undefined) {
    if (!sock || typeof sock.sendMessage !== 'function') {
        throw new Error('WhatsApp socket is not ready');
    }

    const command = String(options.command || 'yts').toLowerCase().replace(/^[.!#/@]+/, '').trim();
    const prefix = resolveSessionPrefix(sock, options.prefix);
    const sessionNumber = resolveSessionNumberFromSock(sock);
    const footer = String(options.footer || resolveSessionCaption(sock)).slice(0, 60);
    const headerTitle = String(options.headerTitle || 'ZAID MD • Quick Input').slice(0, 60);
    const bodyText = String(
        options.bodyText ||
        `Tap the button below to open the input popup and enter your request.`
    ).slice(0, 1024);
    const ctaLabel = String(options.ctaLabel || 'Enter Input').slice(0, 24);
    const fieldLabel = String(options.fieldLabel || ctaLabel).slice(0, 40);
    const helperText = String(options.helperText || 'Type your input and tap Send').slice(0, 80);
    const submitLabel = String(options.submitLabel || 'Send to WhatsApp').slice(0, 24);
    const heading = String(options.heading || headerTitle).slice(0, 60);
    const description = String(options.description || bodyText).slice(0, 240);
    const example = String(options.example || '').slice(0, 120);

    const senderJid =
        quotedMessage?.key?.participant ||
        quotedMessage?.key?.remoteJid ||
        chatId ||
        '';

    // Optional path: if owner explicitly configured a published Meta Flow ID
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
                        body: proto.Message.InteractiveMessage.Body.create({ text: bodyText }),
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
            console.warn('[flowInputHelper] Meta galaxy_message failed, falling back to built-in popup:', metaErr?.message || metaErr);
        }
    }

    // Default Zero-Secret Path: boxed Baileys `cta_url` card opening the built-in popup form
    const { url: popupUrl } = createPopupSession({
        command,
        prefix,
        sessionNumber,
        chatJid: chatId,
        senderJid,
        headerTitle,
        heading,
        description,
        ctaLabel,
        fieldLabel,
        helperText,
        submitLabel,
        example,
        quotedMessage,
    });

    const boxedBody =
        `┏━━━━━━━━━━━━━━━━━━┓\n` +
        `┃ *${headerTitle}* ┃\n` +
        `┗━━━━━━━━━━━━━━━━━━┛\n\n` +
        `${bodyText}\n\n` +
        `_Tap *${ctaLabel}* below — results return straight to this chat. Link expires in 10 min._`;

    try {
        return await sock.sendMessage(
            chatId,
            {
                interactive: {
                    header: {
                        title: headerTitle,
                        subtitle: `${prefix}${command} · Popup Input`,
                    },
                    body: boxedBody,
                    footer,
                    nativeFlow: {
                        buttons: [
                            {
                                type: 'cta_url',
                                text: ctaLabel,
                                url: popupUrl,
                                merchantUrl: popupUrl,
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
    } catch (ctaErr) {
        console.warn('[flowInputHelper] interactive cta_url send failed, trying raw proto relay:', ctaErr?.message || ctaErr);
        try {
            const rawInteractive = {
                viewOnceMessage: {
                    message: {
                        messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
                        interactiveMessage: proto.Message.InteractiveMessage.create({
                            header: proto.Message.InteractiveMessage.Header.create({
                                title: headerTitle,
                                hasMediaAttachment: false,
                            }),
                            body: proto.Message.InteractiveMessage.Body.create({ text: boxedBody }),
                            footer: proto.Message.InteractiveMessage.Footer.create({ text: footer }),
                            nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
                                buttons: [
                                    {
                                        name: 'cta_url',
                                        buttonParamsJson: JSON.stringify({
                                            display_text: ctaLabel,
                                            url: popupUrl,
                                            merchant_url: popupUrl,
                                        }),
                                    },
                                ],
                                messageVersion: 1,
                            }),
                        }),
                    },
                },
            };
            const waMsg = generateWAMessageFromContent(chatId, rawInteractive, {
                userJid: sock.user?.id,
                ...(quotedMessage ? { quoted: quotedMessage } : {}),
            });
            await sock.relayMessage(chatId, waMsg.message, { messageId: waMsg.key.id });
            return waMsg;
        } catch (relayErr) {
            console.warn('[flowInputHelper] raw cta_url relay failed, sending boxed link fallback:', relayErr?.message || relayErr);
            return await sock.sendMessage(
                chatId,
                {
                    text: `${boxedBody}\n\n${ctaLabel}:\n${popupUrl}`,
                    _skipInteractiveUpgrade: true,
                    _skipAutoCaption: true,
                },
                quotedMessage ? { quoted: quotedMessage } : undefined
            );
        }
    }
}

module.exports = {
    FLOW_MESSAGE_VERSION,
    FLOW_SCREEN_ID,
    ALLOWED_FLOW_COMMANDS,
    setRuntimeBaseUrl,
    resolvePublicBaseUrl,
    getConfiguredFlowId,
    getFlowInputStatus,
    isAllowedFlowCommand,
    getWhatsAppFlowJsonSchema,
    createFlowToken,
    verifyFlowToken,
    createPopupSession,
    getPopupSessionState,
    consumePopupSession,
    parseNativeFlowReply,
    sendFlowInputPrompt,
};
