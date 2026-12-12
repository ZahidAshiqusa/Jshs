'use strict';

/**
 * Dani MD — VoIP Voice & Video Call Service (@udmodz0/baileys)
 *
 * Capabilities:
 * - Outgoing 1-on-1 Audio (.call) and Video (.vcall) calls via conn.call.voice / conn.call.video
 * - Comma & space syntax parsing (e.g. .vcall,+923299931199,120)
 * - Pakistani & international phone number normalization (03XX -> 923XX)
 * - Staged media extraction from replied WhatsApp media, attached media, direct URLs, or YouTube URLs
 * - Configurable incoming call handling when ANTICALL is off ('menu' | 'auto' | 'outgoing')
 * - Live ActiveCall controls: mute/unmute, screen share, upgrade to video, raise hand, react, hangup
 * - Interactive native "Menu" single_select sheets via lib/buttonHelper.js
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { downloadContentFromMessage } = require('@udmodz0/baileys');
const { sendButtonMessage } = require('./buttonHelper');
const { loadConfig, saveConfig } = require('./config');
const isOwnerHelper = require('./isOwner');
const { isLinkedSessionOwner } = require('./statusService');

const VOIP_TMP_DIR = path.join(os.tmpdir(), 'dani-md-voip');
const DEFAULT_DURATION_SECONDS = 120;
const MIN_DURATION_SECONDS = 5;
const MAX_DURATION_SECONDS = 3600;
const MAX_MEDIA_BYTES = 50 * 1024 * 1024;
const DEFAULT_AUDIO_PATH = path.join(__dirname, '../media/menu.mp3');

const sessionStates = new Map(); // sessionKey -> { activeCall, pendingIncoming: Map, handledOffers: Set }
const processedVoipMsgIds = new Set();

function markVoipMessageProcessed(msgId) {
    if (!msgId) return false;
    if (processedVoipMsgIds.has(msgId)) return true;
    processedVoipMsgIds.add(msgId);
    if (processedVoipMsgIds.size > 500) {
        const oldest = processedVoipMsgIds.values().next().value;
        processedVoipMsgIds.delete(oldest);
    }
    return false;
}

function isVoipCommandText(rawText) {
    const trimmed = String(rawText || '').trim();
    if (!trimmed) return false;
    if (/^[.!#/@]?(?:voip_guide_audio|voip_guide_video|voip_accept_audio|voip_accept_video|voip_reject|voip_mute|voip_unmute|voip_screenshare_on|voip_screenshare_off|voip_upgrade_video|voip_hand_on|voip_hand_off|voip_react|voip_status|voip_end)(?:\s|$)/i.test(trimmed)) {
        return true;
    }
    return /^[.!#/@]\s*(?:vcall|videocall|vc|call|acall|audiocall|callmode|endcall|hangup|mutecall|unmutecall|screenshare|stopscreenshare|upgradecall|callstatus|callreact)(?:,|\/|\s|$)/i.test(trimmed);
}

function ensureTmpDir() {
    if (!fs.existsSync(VOIP_TMP_DIR)) {
        fs.mkdirSync(VOIP_TMP_DIR, { recursive: true });
    }
    return VOIP_TMP_DIR;
}

function getSessionKey(sock) {
    if (sock?._sessionNumber) return String(sock._sessionNumber).replace(/\D/g, '') || 'main';
    const uid = String(sock?.user?.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
    return uid || 'main';
}

function getSessionState(sock) {
    const key = getSessionKey(sock);
    if (!sessionStates.has(key)) {
        sessionStates.set(key, {
            activeCall: null,
            pendingIncoming: new Map(),
            handledOffers: new Set(),
        });
    }
    return sessionStates.get(key);
}

function markOfferHandled(state, callId) {
    if (!callId) return false;
    if (state.handledOffers.has(callId)) return true;
    state.handledOffers.add(callId);
    if (state.handledOffers.size > 200) {
        const oldest = state.handledOffers.values().next().value;
        state.handledOffers.delete(oldest);
    }
    return false;
}

function isVoipOwner(sock, message) {
    if (!message || !message.key) return false;
    if (isLinkedSessionOwner(sock, message)) return true;
    return isOwnerHelper(null, message, sock, sock?._sessionNumber || null);
}

function getOwnerDmJid(sock) {
    const sessionDigits = String(sock?._sessionNumber || '').replace(/\D/g, '');
    const userDigits = String(sock?.user?.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
    const envDigits = String(process.env.OWNER_NUMBER || '').replace(/\D/g, '');
    const digits = sessionDigits || userDigits || envDigits || '923291001302';
    return `${digits}@s.whatsapp.net`;
}

/**
 * Normalize phone numbers using Pakistani & international standards (03XX -> 923XX).
 * Preserves @lid JIDs when provided directly.
 */
function normalizePhoneTarget(raw) {
    if (!raw) return null;
    const str = String(raw).trim();
    if (!str) return null;

    if (str.endsWith('@lid')) {
        return {
            target: str,
            digits: str.split('@')[0].split(':')[0].replace(/\D/g, ''),
            display: str,
            jid: str,
        };
    }

    let candidate = str;
    if (candidate.includes('@')) {
        candidate = candidate.split('@')[0].split(':')[0];
    }
    let digits = candidate.replace(/\D/g, '');
    if (digits.startsWith('00')) digits = digits.slice(2);
    if (digits.startsWith('0') && digits.length === 11) {
        digits = '92' + digits.slice(1);
    }
    if (digits.length < 7 || digits.length > 15) return null;

    return {
        target: digits,
        digits,
        display: `+${digits}`,
        jid: `${digits}@s.whatsapp.net`,
    };
}

function formatDuration(seconds) {
    const total = Math.max(0, Math.round(Number(seconds) || 0));
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    if (mins > 0 && secs > 0) return `${mins}m ${secs}s`;
    if (mins > 0) return `${mins}m`;
    return `${secs}s`;
}

function getAnticallMode(sessionNumber) {
    const cfg = loadConfig(sessionNumber);
    const raw = String(cfg?.ANTICALL ?? 'decline').trim().toLowerCase();
    if (raw === 'off' || raw === 'false' || raw === '0' || raw === 'no') return 'off';
    if (raw === 'block') return 'block';
    return 'decline';
}

function getIncomingCallMode(sessionNumber) {
    const cfg = loadConfig(sessionNumber);
    const raw = String(cfg?.VOIP_INCOMING_MODE || 'menu').trim().toLowerCase();
    if (['menu', 'auto', 'outgoing'].includes(raw)) return raw;
    return 'menu';
}

function setIncomingCallMode(sessionNumber, mode) {
    const normalized = String(mode || '').trim().toLowerCase();
    if (!['menu', 'auto', 'outgoing'].includes(normalized)) {
        throw new Error('Invalid incoming call mode. Choose: menu, auto, or outgoing.');
    }
    const cfg = loadConfig(sessionNumber);
    cfg.VOIP_INCOMING_MODE = normalized;
    saveConfig(cfg, sessionNumber);
    return normalized;
}

function unwrapInnerMessage(msgObj) {
    let m = msgObj;
    let safety = 0;
    while (m && typeof m === 'object' && safety < 6) {
        safety++;
        if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
        else if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
        else if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;
        else if (m.viewOnceMessageV2Extension?.message) m = m.viewOnceMessageV2Extension.message;
        else if (m.documentWithCaptionMessage?.message) m = m.documentWithCaptionMessage.message;
        else break;
    }
    return m || null;
}

function getMessageContextInfo(message) {
    const m = unwrapInnerMessage(message?.message);
    if (!m) return null;
    return (
        m.extendedTextMessage?.contextInfo ||
        m.imageMessage?.contextInfo ||
        m.videoMessage?.contextInfo ||
        m.audioMessage?.contextInfo ||
        m.documentMessage?.contextInfo ||
        m.ptvMessage?.contextInfo ||
        null
    );
}

function extractMediaCandidateFromMessageObj(msgObj) {
    const m = unwrapInnerMessage(msgObj);
    if (!m) return null;
    if (m.videoMessage) return { kind: 'video', type: 'video', node: m.videoMessage, ext: '.mp4' };
    if (m.ptvMessage) return { kind: 'video', type: 'ptv', node: m.ptvMessage, ext: '.mp4' };
    if (m.audioMessage) {
        const mime = String(m.audioMessage.mimetype || '').toLowerCase();
        const ext = mime.includes('mpeg') || mime.includes('mp3') ? '.mp3' : (mime.includes('mp4') || mime.includes('m4a') ? '.m4a' : '.ogg');
        return { kind: 'audio', type: 'audio', node: m.audioMessage, ext };
    }
    if (m.documentMessage) {
        const mime = String(m.documentMessage.mimetype || '').toLowerCase();
        const fileName = String(m.documentMessage.fileName || '');
        if (mime.startsWith('video/') || /\.(mp4|mov|mkv|webm|avi|m4v|3gp)$/i.test(fileName)) {
            return { kind: 'video', type: 'document', node: m.documentMessage, ext: path.extname(fileName) || '.mp4' };
        }
        if (mime.startsWith('audio/') || /\.(mp3|ogg|opus|wav|m4a|aac|flac)$/i.test(fileName)) {
            return { kind: 'audio', type: 'document', node: m.documentMessage, ext: path.extname(fileName) || '.mp3' };
        }
    }
    return null;
}

async function downloadBaileysMediaToTemp(candidate) {
    ensureTmpDir();
    const stream = await downloadContentFromMessage(candidate.node, candidate.type);
    const chunks = [];
    let total = 0;
    for await (const chunk of stream) {
        total += chunk.length;
        if (total > MAX_MEDIA_BYTES) {
            throw new Error('Replied media exceeds 50 MB limit for VoIP streaming.');
        }
        chunks.push(chunk);
    }
    const buf = Buffer.concat(chunks);
    if (!buf.length) {
        throw new Error('Downloaded media buffer is empty.');
    }
    const outPath = path.join(
        VOIP_TMP_DIR,
        `voip_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${candidate.ext || '.bin'}`
    );
    fs.writeFileSync(outPath, buf);
    return outPath;
}

function guessExtFromUrlAndType(urlStr, contentType, isVideo) {
    const cleanPath = String(urlStr || '').split('?')[0].split('#')[0];
    const ext = path.extname(cleanPath).toLowerCase();
    if (/^\.(mp4|mov|webm|mkv|avi|m4v|3gp|mp3|ogg|opus|wav|m4a|aac|flac)$/.test(ext)) {
        return ext;
    }
    const ct = String(contentType || '').toLowerCase();
    if (ct.includes('video/')) return '.mp4';
    if (ct.includes('audio/mpeg') || ct.includes('audio/mp3')) return '.mp3';
    if (ct.includes('audio/ogg') || ct.includes('opus')) return '.ogg';
    if (ct.includes('audio/')) return '.m4a';
    return isVideo ? '.mp4' : '.mp3';
}

async function downloadUrlMediaToTemp(urlStr, isVideo) {
    ensureTmpDir();

    // Check YouTube URL support via existing ytPariApi helper
    try {
        const ytPariApi = require('./ytPariApi');
        if (ytPariApi.extractYoutubeId(urlStr)) {
            const dl = isVideo
                ? await ytPariApi.getVideo(urlStr, '360p')
                : await ytPariApi.getAudio(urlStr);
            if (!dl?.buffer?.length) {
                throw new Error('Failed to fetch YouTube media stream.');
            }
            const outPath = path.join(
                VOIP_TMP_DIR,
                `voip_yt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${isVideo ? '.mp4' : '.mp3'}`
            );
            fs.writeFileSync(outPath, dl.buffer);
            return {
                filePath: outPath,
                kind: isVideo ? 'video' : 'audio',
                label: dl.title || 'YouTube Media',
            };
        }
    } catch (ytErr) {
        // Only abort if it actually was a YouTube link
        if (/youtube\.com|youtu\.be/i.test(urlStr)) {
            throw new Error(`YouTube media fetch failed: ${ytErr.message}`);
        }
    }

    const res = await fetch(urlStr, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(45000),
    });
    if (!res.ok) {
        throw new Error(`Media URL download failed (HTTP ${res.status}).`);
    }
    const contentLength = Number(res.headers.get('content-length') || 0);
    if (contentLength && contentLength > MAX_MEDIA_BYTES) {
        throw new Error('Remote media exceeds 50 MB limit for VoIP streaming.');
    }
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('text/html')) {
        throw new Error('URL points to a webpage instead of a direct audio/video file or YouTube link.');
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) {
        throw new Error('Downloaded media URL is empty.');
    }
    if (buf.length > MAX_MEDIA_BYTES) {
        throw new Error('Remote media exceeds 50 MB limit for VoIP streaming.');
    }
    const ext = guessExtFromUrlAndType(urlStr, contentType, isVideo);
    const kind = /\.(mp4|mov|webm|mkv|avi|m4v|3gp)$/i.test(ext) || contentType.includes('video/') ? 'video' : 'audio';
    const outPath = path.join(
        VOIP_TMP_DIR,
        `voip_url_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`
    );
    fs.writeFileSync(outPath, buf);
    return {
        filePath: outPath,
        kind,
        label: 'Media URL',
    };
}

function cleanupTempFiles(files = []) {
    for (const filePath of files) {
        if (!filePath) continue;
        try {
            if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        } catch (_) {}
    }
}

/**
 * Parse .call / .vcall arguments supporting comma syntax (.vcall,+923299931199,120),
 * space syntax, and international/Pakistani phone numbers.
 */
function parseCallArguments(rawText, message, chatId) {
    const trimmed = String(rawText || '').trim();
    const match = trimmed.match(/^[.!#/@]?\s*(vcall|videocall|vc|call|acall|audiocall)(?:[\s,/]+([\s\S]*))?$/i);
    const rawCmd = (match?.[1] || 'call').toLowerCase();
    const isVideo = rawCmd === 'vcall' || rawCmd === 'videocall' || rawCmd === 'vc';
    const tail = (match?.[2] || '').trim();

    if (!tail) {
        return {
            isVideo,
            hasArgs: false,
            target: null,
            durationSeconds: DEFAULT_DURATION_SECONDS,
            mediaUrl: null,
        };
    }

    const segments = tail.includes(',')
        ? tail.split(',').map(s => s.trim()).filter(Boolean)
        : tail.split(/\s+/).map(s => s.trim()).filter(Boolean);

    let target = null;
    let durationSeconds = null;
    let mediaUrl = null;

    for (const seg of segments) {
        if (/^https?:\/\//i.test(seg)) {
            if (!mediaUrl) mediaUrl = seg;
            continue;
        }
        if (/^\d{1,5}$/.test(seg) && durationSeconds === null && target !== null) {
            durationSeconds = Number(seg);
            continue;
        }
        if (/^\d{1,5}$/.test(seg) && durationSeconds === null && target === null && segments.length === 1) {
            durationSeconds = Number(seg);
            continue;
        }
        if (!target) {
            const normalized = normalizePhoneTarget(seg);
            if (normalized) {
                target = normalized;
                continue;
            }
        }
        if (/^\d{1,5}$/.test(seg) && durationSeconds === null) {
            durationSeconds = Number(seg);
        }
    }

    const ctxInfo = getMessageContextInfo(message);
    if (!target) {
        const mentioned = Array.isArray(ctxInfo?.mentionedJid) ? ctxInfo.mentionedJid[0] : null;
        if (mentioned) {
            target = normalizePhoneTarget(mentioned);
        } else if (ctxInfo?.participant) {
            target = normalizePhoneTarget(ctxInfo.participant);
        } else if (chatId && !String(chatId).endsWith('@g.us') && !String(chatId).endsWith('@newsletter')) {
            target = normalizePhoneTarget(chatId);
        }
    }

    const finalDuration = Math.min(
        MAX_DURATION_SECONDS,
        Math.max(MIN_DURATION_SECONDS, durationSeconds || DEFAULT_DURATION_SECONDS)
    );

    return {
        isVideo,
        hasArgs: true,
        target,
        durationSeconds: finalDuration,
        mediaUrl,
    };
}

/**
 * Resolve required media from replied WhatsApp media, directly attached media, or URL.
 */
async function stageMediaForCall(message, mediaUrl, isVideo) {
    const ctxInfo = getMessageContextInfo(message);
    const quotedCandidate = ctxInfo?.quotedMessage
        ? extractMediaCandidateFromMessageObj(ctxInfo.quotedMessage)
        : null;
    const directCandidate = extractMediaCandidateFromMessageObj(message?.message);
    const mediaCandidate = quotedCandidate || directCandidate;

    if (mediaCandidate) {
        const filePath = await downloadBaileysMediaToTemp(mediaCandidate);
        return {
            filePath,
            kind: mediaCandidate.kind,
            label: quotedCandidate ? 'Replied Media' : 'Attached Media',
        };
    }

    if (mediaUrl) {
        return await downloadUrlMediaToTemp(mediaUrl, isVideo);
    }

    return null;
}

function buildLiveCallButtons(active) {
    const rows = [];
    if (active.muted) {
        rows.push({ id: '.voip_unmute', text: '🔊 Unmute Audio', description: 'Resume audio playback in call' });
    } else {
        rows.push({ id: '.voip_mute', text: '🔇 Mute Audio', description: 'Mute call audio stream' });
    }

    if (active.isVideo) {
        if (active.screenSharing) {
            rows.push({ id: '.voip_screenshare_off', text: '🛑 Stop Screen Share', description: 'Turn off screen sharing' });
        } else {
            rows.push({ id: '.voip_screenshare_on', text: '🖥️ Start Screen Share', description: 'Enable screen share mode' });
        }
    } else {
        rows.push({ id: '.voip_upgrade_video', text: '🎥 Upgrade to Video', description: 'Switch this audio call to video' });
    }

    if (active.handRaised) {
        rows.push({ id: '.voip_hand_off', text: '⬇️ Lower Hand', description: 'Lower raised hand' });
    } else {
        rows.push({ id: '.voip_hand_on', text: '✋ Raise Hand', description: 'Raise hand in active call' });
    }

    rows.push({ id: '.voip_react ❤️', text: '❤️ Send Reaction', description: 'Send heart reaction in call' });
    rows.push({ id: '.voip_status', text: '📊 Call Status', description: 'View live timer and state' });
    rows.push({ id: '.voip_end', text: '📴 End Call', description: 'Hang up the active call now' });
    return rows;
}

async function sendCallControlMenu(sock, chatId, active, headline, quotedMsg) {
    const elapsedSec = Math.max(0, Math.floor((Date.now() - active.startedAt) / 1000));
    const maxSec = Math.round((active.durationMs || 0) / 1000);
    const body =
        `${headline}\n\n` +
        `👤 *Peer:* ${active.peerDisplay}\n` +
        `📡 *Type:* ${active.isVideo ? 'Video Call' : 'Audio Call'}\n` +
        `⏱️ *Duration:* ${formatDuration(elapsedSec)} / ${formatDuration(maxSec)}\n` +
        `🎙️ *Audio:* ${active.muted ? 'Muted' : 'Active'}\n` +
        (active.isVideo ? `🖥️ *Screen Share:* ${active.screenSharing ? 'ON' : 'OFF'}\n` : '') +
        `🆔 *Call ID:* \`${active.callId}\``;

    await sendButtonMessage(
        sock,
        chatId,
        {
            text: body,
            footer: 'Dani MD VoIP Engine — Powered By Dani Joiya',
            menuTitle: 'Menu',
            sectionTitle: 'Live Call Controls',
            buttons: buildLiveCallButtons(active),
        },
        quotedMsg
    );
}

async function sendVoipIdleMenu(sock, chatId, message, preferredVideo = false) {
    const sessionNumber = sock?._sessionNumber || null;
    const state = getSessionState(sock);
    const anticall = getAnticallMode(sessionNumber);
    const incomingMode = getIncomingCallMode(sessionNumber);

    const modeLabels = {
        menu: 'Interactive Accept/Reject Menu',
        auto: 'Auto-Answer (Default Audio)',
        outgoing: 'Outgoing Calls Only',
    };

    const buttons = [];
    if (state.activeCall) {
        buttons.push(...buildLiveCallButtons(state.activeCall));
    }

    buttons.push(
        { id: '.voip_guide_audio', text: '📞 Audio Call (.call)', description: 'Reply audio/video: .call,+923001234567,60' },
        { id: '.voip_guide_video', text: '🎥 Video Call (.vcall)', description: 'Reply video: .vcall,+923001234567,120' },
        { id: '.callmode menu', text: '📲 Incoming: Ask Menu', description: incomingMode === 'menu' ? 'Currently Active' : 'Notify owner with Accept/Reject' },
        { id: '.callmode auto', text: '🤖 Incoming: Auto Answer', description: incomingMode === 'auto' ? 'Currently Active' : 'Auto-answer with default audio' },
        { id: '.callmode outgoing', text: '🚫 Incoming: Outgoing Only', description: incomingMode === 'outgoing' ? 'Currently Active' : 'Ignore incoming call offers' }
    );

    if (anticall !== 'off') {
        buttons.push({
            id: '.anticall off',
            text: '🔓 Turn Anti-Call Off',
            description: `Anti-Call is currently ${anticall.toUpperCase()}`,
        });
    } else {
        buttons.push({
            id: '.anticall decline',
            text: '📵 Turn Anti-Call Decline On',
            description: 'Automatically decline incoming calls',
        });
    }

    const activeBanner = state.activeCall
        ? `\n🟢 *Active ${state.activeCall.isVideo ? 'Video' : 'Audio'} Call:* ${state.activeCall.peerDisplay} (\`${state.activeCall.callId}\`)\n`
        : '';

    const text =
        `${preferredVideo ? '🎥 *Dani MD — Video Call (.vcall)*' : '📞 *Dani MD — Voice & Video Calls*'}\n` +
        activeBanner +
        `\n*Reply to any Audio/Video or pass a Media URL:*\n` +
        `• \`.call,+923299931199,60\` — 60s Audio Call\n` +
        `• \`.vcall,+923299931199,120\` — 120s Video Call\n` +
        `• \`.vcall +923299931199 120 https://...mp4\`\n\n` +
        `📥 *Incoming Mode:* ${modeLabels[incomingMode]}\n` +
        `🛡️ *Anti-Call:* ${anticall.toUpperCase()}` +
        (anticall !== 'off' ? ' _(Incoming calls are declined while Anti-Call is active)_' : '');

    await sendButtonMessage(
        sock,
        chatId,
        {
            text,
            footer: 'Dani MD VoIP — Powered By Dani Joiya',
            menuTitle: 'Menu',
            sectionTitle: state.activeCall ? 'Call Controls & Settings' : 'VoIP Options',
            buttons,
        },
        message
    );
}

function attachActiveCallEvents(sock, state, activeRecord) {
    const { activeCallObj: activeCall, chatId } = activeRecord;
    if (!activeCall || typeof activeCall.on !== 'function') return;

    activeCall.on('ringing', async () => {
        try {
            await sock.sendMessage(chatId, {
                text: `🔔 *Ringing* ${activeRecord.peerDisplay} (${activeRecord.isVideo ? 'Video' : 'Audio'})...`,
            });
        } catch (_) {}
    });

    activeCall.on('connected', async () => {
        activeRecord.connectedAt = Date.now();
        try {
            await sendCallControlMenu(sock, chatId, activeRecord, '🟢 *Call Connected!*');
        } catch (_) {}
    });

    activeCall.on('ended', async (reason) => {
        cleanupTempFiles(activeRecord.tempFiles);
        if (state.activeCall?.callId === activeRecord.callId) {
            state.activeCall = null;
        }
        try {
            const totalSec = activeRecord.connectedAt
                ? Math.max(1, Math.round((Date.now() - activeRecord.connectedAt) / 1000))
                : 0;
            await sock.sendMessage(chatId, {
                text:
                    `📴 *Call Ended*\n\n` +
                    `👤 *Peer:* ${activeRecord.peerDisplay}\n` +
                    `📝 *Reason:* ${String(reason || 'ended')}\n` +
                    (totalSec ? `⏱️ *Talk Time:* ${formatDuration(totalSec)}` : ''),
            });
        } catch (_) {}
    });

    activeCall.on('error', async (err) => {
        try {
            await sock.sendMessage(chatId, {
                text: `⚠️ *Call Error:* ${err?.message || String(err)}`,
            });
        } catch (_) {}
    });
}

async function normalizeVideoForVoip(inputPath) {
    if (!inputPath || !fs.existsSync(inputPath)) {
        return 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4';
    }
    ensureTmpDir();
    const outputPath = path.join(VOIP_TMP_DIR, `stream_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.mp4`);
    return new Promise((resolve) => {
        const { execFile } = require('child_process');
        execFile('ffmpeg', [
            '-i', inputPath,
            '-c:v', 'libx264',
            '-profile:v', 'baseline',
            '-level', '3.0',
            '-pix_fmt', 'yuv420p',
            '-r', '30',
            '-s', '1280x720',
            '-c:a', 'aac',
            '-b:a', '128k',
            '-ar', '44100',
            '-ac', '2',
            '-shortest',
            '-y',
            outputPath
        ], { timeout: 35000 }, (err) => {
            if (err || !fs.existsSync(outputPath) || fs.statSync(outputPath).size < 1000) {
                resolve(inputPath);
            } else {
                resolve(outputPath);
            }
        });
    });
}

async function placeOutgoingCall(sock, chatId, message, parsed) {
    if (!isVoipOwner(sock, message)) {
        await sock.sendMessage(chatId, { text: '❌ Owner only.' }, { quoted: message });
        return;
    }

    if (typeof sock?.call?.voice !== 'function' || typeof sock?.call?.video !== 'function') {
        await sock.sendMessage(chatId, {
            text: '❌ VoIP calling is unavailable on this socket.',
        }, { quoted: message });
        return;
    }

    const state = getSessionState(sock);
    if (state.activeCall && !state.activeCall.activeCallObj?.ended) {
        await sendCallControlMenu(
            sock,
            chatId,
            state.activeCall,
            '⚠️ *Another call is already active.* End it first or manage it below:',
            message
        );
        return;
    }

    if (!parsed.target) {
        await sock.sendMessage(chatId, {
            text:
                `❌ *Target Phone Number Required*\n\n` +
                `Reply to an audio/video file with:\n` +
                `• \`.call,+923299931199,60\`\n` +
                `• \`.vcall,+923299931199,120\``,
        }, { quoted: message });
        return;
    }

    // Strict Policy: Require replied audio, video, or media link
    const staged = await stageMediaForCall(message, parsed.mediaUrl, parsed.isVideo);
    if (!staged) {
        await sock.sendMessage(chatId, {
            text:
                `📎 *Media Required*\n\n` +
                `Please *reply to an Audio or Video message* (or include a direct media/YouTube URL) with your command.\n\n` +
                `*Example:*\n` +
                `Reply to a video with \`.vcall,${parsed.target.display},${parsed.durationSeconds}\``,
        }, { quoted: message });
        return;
    }

    const tempFiles = [staged.filePath];
    const durationMs = parsed.durationSeconds * 1000;

    try {
        await sock.sendMessage(chatId, {
            text:
                `⏳ *Starting ${parsed.isVideo ? 'Video' : 'Audio'} Call...*\n\n` +
                `👤 *To:* ${parsed.target.display}\n` +
                `🎬 *Source:* ${staged.label} (${staged.kind})\n` +
                `⏱️ *Duration Limit:* ${formatDuration(parsed.durationSeconds)}`,
        }, { quoted: message });

        let activeCallObj;
        if (parsed.isVideo) {
            if (staged.kind !== 'video') {
                throw new Error('Video calls (.vcall) require a replied video or video URL. Use .call for audio.');
            }
            const streamingVideoSource = await normalizeVideoForVoip(staged.filePath);
            if (streamingVideoSource !== staged.filePath) {
                tempFiles.push(streamingVideoSource);
            }
            activeCallObj = await sock.call.video(parsed.target.target, {
                videoSource: streamingVideoSource,
                audioSource: streamingVideoSource,
                durationMs,
            });
        } else {
            activeCallObj = await sock.call.voice(parsed.target.target, {
                audioSource: staged.filePath,
                durationMs,
            });
        }

        const activeRecord = {
            callId: activeCallObj.callId,
            activeCallObj,
            peerJid: parsed.target.jid,
            peerDisplay: parsed.target.display,
            isVideo: parsed.isVideo,
            chatId,
            startedAt: Date.now(),
            connectedAt: null,
            durationMs,
            muted: false,
            screenSharing: false,
            handRaised: false,
            tempFiles,
        };

        state.activeCall = activeRecord;
        attachActiveCallEvents(sock, state, activeRecord);

        await sendCallControlMenu(
            sock,
            chatId,
            activeRecord,
            `📞 *${parsed.isVideo ? 'Video' : 'Audio'} Call Initiated!*`,
            message
        );
    } catch (err) {
        cleanupTempFiles(tempFiles);
        if (state.activeCall?.tempFiles === tempFiles) {
            state.activeCall = null;
        }
        await sock.sendMessage(chatId, {
            text: `❌ *Call Failed:* ${err?.message || 'Unable to place VoIP call.'}`,
        }, { quoted: message });
    }
}

async function handleIncomingOffer(sock, cleanNumber, offer) {
    const state = getSessionState(sock);
    const { callId, fromJid, isVideo } = offer || {};
    if (!callId || !fromJid) return;
    if (markOfferHandled(state, callId)) return;

    const anticall = getAnticallMode(cleanNumber || sock?._sessionNumber);
    const callerTarget = normalizePhoneTarget(fromJid) || { display: fromJid, jid: fromJid };

    const safeReject = async () => {
        try {
            const client = typeof sock?.call?.client === 'function' ? await sock.call.client() : null;
            if (client?.coordinator?.getCall?.(callId)) {
                await client.coordinator.rejectCall(callId);
                return;
            }
        } catch (_) {}
        try {
            if (typeof sock?.rejectCall === 'function') {
                await sock.rejectCall(callId, fromJid);
            }
        } catch (_) {}
    };

    if (anticall === 'decline' || anticall === 'block') {
        await safeReject();
        if (anticall === 'block' && typeof sock?.updateBlockStatus === 'function') {
            await sock.updateBlockStatus(fromJid, 'block').catch(() => {});
        }
        return;
    }

    const incomingMode = getIncomingCallMode(cleanNumber || sock?._sessionNumber);
    if (incomingMode === 'outgoing') return;

    const ownerDm = getOwnerDmJid(sock);

    if (incomingMode === 'auto') {
        try {
            const client = await sock.call.client();
            const audioSource = fs.existsSync(DEFAULT_AUDIO_PATH) ? DEFAULT_AUDIO_PATH : 'silence';
            const activeCallObj = await client.answer(callId, {
                audioSource,
                durationMs: 120000,
            });
            const activeRecord = {
                callId: activeCallObj.callId || callId,
                activeCallObj,
                peerJid: fromJid,
                peerDisplay: callerTarget.display,
                isVideo: Boolean(isVideo),
                chatId: ownerDm,
                startedAt: Date.now(),
                connectedAt: Date.now(),
                durationMs: 120000,
                muted: false,
                screenSharing: false,
                handRaised: false,
                tempFiles: [],
            };
            state.activeCall = activeRecord;
            attachActiveCallEvents(sock, state, activeRecord);
            await sendCallControlMenu(sock, ownerDm, activeRecord, '🤖 *Auto-Answered Incoming Call!*');
        } catch (err) {
            console.warn('[voip] Auto-answer failed:', err?.message || err);
        }
        return;
    }

    // incomingMode === 'menu': Send interactive Accept & Reject Menu to Owner DM
    state.pendingIncoming.set(callId, {
        callId,
        fromJid,
        peerDisplay: callerTarget.display,
        isVideo: Boolean(isVideo),
        receivedAt: Date.now(),
    });

    try {
        await sendButtonMessage(sock, ownerDm, {
            text:
                `📲 *Incoming ${isVideo ? 'Video' : 'Voice'} Call*\n\n` +
                `👤 *Caller:* ${callerTarget.display}\n` +
                `🆔 *Call ID:* \`${callId}\`\n\n` +
                `Select an action below:`,
            footer: 'Dani MD VoIP — Powered By Dani Joiya',
            menuTitle: 'Menu',
            sectionTitle: 'Incoming Call Options',
            buttons: [
                { id: `.voip_accept_audio ${callId}`, text: '✅ Accept Audio Call', description: 'Answer with default bot audio' },
                { id: `.voip_accept_video ${callId}`, text: '🎥 Accept Video Call', description: 'Answer incoming call' },
                { id: `.voip_reject ${callId}`, text: '❌ Reject Call', description: 'Decline incoming call' },
            ],
        });
    } catch (err) {
        console.warn('[voip] Could not notify owner of incoming call:', err?.message || err);
    }
}

async function attachVoipListeners(sock, cleanNumber) {
    if (!sock || sock._voipListenersAttached) return;
    sock._voipListenersAttached = true;

    let voipClientWired = false;
    const ensureVoipClientWired = async () => {
        if (voipClientWired || typeof sock?.call?.client !== 'function') return;
        try {
            const client = await sock.call.client();
            const coord = client?.coordinator;
            if (coord && !coord._daniVoipWired) {
                coord._daniVoipWired = true;
                coord.on('call_incoming', (info) => {
                    handleIncomingOffer(sock, cleanNumber, {
                        callId: info.callId,
                        fromJid: info.peerJid,
                        isVideo: info.mediaType === 2 || String(info.mediaType).toLowerCase() === 'video',
                    }).catch(() => {});
                });
                coord.on('call_ended', (info) => {
                    const st = getSessionState(sock);
                    if (info?.callId) st.pendingIncoming.delete(info.callId);
                });
                voipClientWired = true;
            }
        } catch (err) {
            console.warn('[voip] VoipClient pre-wire notice:', err?.message || err);
        }
    };

    if (sock.user?.id) {
        ensureVoipClientWired().catch(() => {});
    }

    sock.ev?.on?.('connection.update', (update) => {
        if (update?.connection === 'open') {
            ensureVoipClientWired().catch(() => {});
        }
    });

    sock.ev?.on?.('call', async (callEvents) => {
        if (!Array.isArray(callEvents)) return;
        const st = getSessionState(sock);
        for (const ev of callEvents) {
            if (!ev?.id) continue;
            if (ev.status === 'offer') {
                await handleIncomingOffer(sock, cleanNumber, {
                    callId: ev.id,
                    fromJid: ev.from || ev.chatId,
                    isVideo: Boolean(ev.isVideo),
                });
            } else if (['terminate', 'reject', 'timeout'].includes(ev.status)) {
                st.pendingIncoming.delete(ev.id);
            }
        }
    });
}

async function handleVoipAction(sock, chatId, message, rawText) {
    if (!isVoipOwner(sock, message)) {
        await sock.sendMessage(chatId, { text: '❌ Owner only.' }, { quoted: message });
        return true;
    }

    const trimmed = String(rawText || '').trim();
    const parts = trimmed.replace(/^[.!#/@]/, '').split(/\s+/);
    const cmd = (parts[0] || '').toLowerCase();
    const arg1 = (parts[1] || '').trim();
    const state = getSessionState(sock);
    const sessionNumber = sock?._sessionNumber || null;

    if (cmd === 'callmode') {
        const mode = arg1.toLowerCase();
        if (!['menu', 'auto', 'outgoing'].includes(mode)) {
            await sendVoipIdleMenu(sock, chatId, message, false);
            return true;
        }
        setIncomingCallMode(sessionNumber, mode);
        const desc = {
            menu: 'Interactive Accept/Reject Menu sent to Owner DM',
            auto: 'Auto-Answer incoming calls with default audio',
            outgoing: 'Handle Outgoing Calls Only',
        }[mode];
        await sendButtonMessage(
            sock,
            chatId,
            {
                text: `✅ *Incoming Call Mode Updated*\n\n📥 *Mode:* \`${mode}\`\n📝 ${desc}`,
                footer: 'Dani MD VoIP — Powered By Dani Joiya',
                menuTitle: 'Menu',
                sectionTitle: 'VoIP Actions',
                buttons: [
                    { id: '.call', text: '📞 Open Call Menu', description: 'Back to VoIP hub' },
                    { id: '.anticall off', text: '🔓 Ensure Anti-Call Off', description: 'Required for incoming call mode' },
                ],
            },
            message
        );
        return true;
    }

    if (cmd === 'voip_guide_audio' || cmd === 'voip_guide_video') {
        const isV = cmd === 'voip_guide_video';
        await sock.sendMessage(chatId, {
            text:
                `${isV ? '🎥 *How to Make a Video Call (.vcall)*' : '📞 *How to Make an Audio Call (.call)*'}\n\n` +
                `1️⃣ Reply to any ${isV ? 'Video' : 'Audio, Voice Note, or Video'} in chat.\n` +
                `2️⃣ Type:\n` +
                `\`${isV ? '.vcall,+923299931199,120' : '.call,+923299931199,60'}\`\n\n` +
                `Or pass a media/YouTube link directly:\n` +
                `\`${isV ? '.vcall +923299931199 120 https://...' : '.call +923299931199 60 https://...'}\``,
        }, { quoted: message });
        return true;
    }

    if (cmd === 'voip_accept_audio' || cmd === 'voip_accept_video' || cmd === 'voip_reject') {
        let targetCallId = arg1;
        if (!targetCallId && state.pendingIncoming.size > 0) {
            targetCallId = [...state.pendingIncoming.keys()].pop();
        }
        if (!targetCallId) {
            await sock.sendMessage(chatId, { text: '❌ No pending incoming call found.' }, { quoted: message });
            return true;
        }
        const pending = state.pendingIncoming.get(targetCallId);
        state.pendingIncoming.delete(targetCallId);

        if (cmd === 'voip_reject') {
            try {
                const client = await sock.call.client();
                if (client?.coordinator?.getCall?.(targetCallId)) {
                    await client.coordinator.rejectCall(targetCallId);
                } else if (pending?.fromJid && typeof sock.rejectCall === 'function') {
                    await sock.rejectCall(targetCallId, pending.fromJid);
                }
                await sock.sendMessage(chatId, { text: `❌ *Call Rejected:* \`${targetCallId}\`` }, { quoted: message });
            } catch (err) {
                await sock.sendMessage(chatId, { text: `⚠️ Could not reject call: ${err.message}` }, { quoted: message });
            }
            return true;
        }

        const asVideo = cmd === 'voip_accept_video';
        try {
            const client = await sock.call.client();
            const info = client?.coordinator?.getCall?.(targetCallId);
            if (!info || !info.canAccept) {
                throw new Error('Incoming call already ended or is no longer ringing.');
            }
            const audioSource = fs.existsSync(DEFAULT_AUDIO_PATH) ? DEFAULT_AUDIO_PATH : 'silence';
            const activeCallObj = await client.answer(targetCallId, {
                audioSource,
                durationMs: 120000,
            });
            const activeRecord = {
                callId: activeCallObj.callId || targetCallId,
                activeCallObj,
                peerJid: pending?.fromJid || info.peerJid,
                peerDisplay: pending?.peerDisplay || info.peerJid,
                isVideo: asVideo || Boolean(pending?.isVideo),
                chatId,
                startedAt: Date.now(),
                connectedAt: Date.now(),
                durationMs: 120000,
                muted: false,
                screenSharing: false,
                handRaised: false,
                tempFiles: [],
            };
            state.activeCall = activeRecord;
            attachActiveCallEvents(sock, state, activeRecord);
            await sendCallControlMenu(sock, chatId, activeRecord, '✅ *Incoming Call Accepted!*', message);
        } catch (err) {
            await sock.sendMessage(chatId, { text: `❌ *Accept Failed:* ${err.message}` }, { quoted: message });
        }
        return true;
    }

    // Active-call controls below
    const active = state.activeCall;
    if (!active || active.activeCallObj?.ended) {
        state.activeCall = null;
        await sock.sendMessage(chatId, {
            text: 'ℹ️ No active call right now. Use `.call` or `.vcall` while replying to audio/video to start one.',
        }, { quoted: message });
        return true;
    }

    const callObj = active.activeCallObj;

    try {
        if (cmd === 'voip_mute' || cmd === 'mutecall') {
            callObj.setMute(true);
            active.muted = true;
            await sendCallControlMenu(sock, chatId, active, '🔇 *Call Audio Muted*', message);
        } else if (cmd === 'voip_unmute' || cmd === 'unmutecall') {
            callObj.setMute(false);
            active.muted = false;
            await sendCallControlMenu(sock, chatId, active, '🔊 *Call Audio Unmuted*', message);
        } else if (cmd === 'voip_screenshare_on' || cmd === 'screenshare') {
            if (!active.isVideo) {
                throw new Error('Screen Share requires an active video call (.vcall or Upgrade to Video first).');
            }
            await callObj.shareScreen(true);
            active.screenSharing = true;
            await sendCallControlMenu(sock, chatId, active, '🖥️ *Screen Share Started*', message);
        } else if (cmd === 'voip_screenshare_off' || cmd === 'stopscreenshare') {
            await callObj.shareScreen(false);
            active.screenSharing = false;
            await sendCallControlMenu(sock, chatId, active, '🛑 *Screen Share Stopped*', message);
        } else if (cmd === 'voip_upgrade_video' || cmd === 'upgradecall') {
            const ctxInfo = getMessageContextInfo(message);
            const quotedMedia = ctxInfo?.quotedMessage
                ? extractMediaCandidateFromMessageObj(ctxInfo.quotedMessage)
                : null;
            if (quotedMedia && quotedMedia.kind === 'video') {
                const videoPath = await downloadBaileysMediaToTemp(quotedMedia);
                active.tempFiles.push(videoPath);
                const client = await sock.call.client();
                await client.coordinator.loadVideo(active.callId, videoPath);
            }
            await callObj.upgradeToVideo();
            active.isVideo = true;
            await sendCallControlMenu(sock, chatId, active, '🎥 *Upgraded Call to Video!*', message);
        } else if (cmd === 'voip_hand_on') {
            await callObj.raiseHand(true);
            active.handRaised = true;
            await sendCallControlMenu(sock, chatId, active, '✋ *Hand Raised*', message);
        } else if (cmd === 'voip_hand_off') {
            await callObj.raiseHand(false);
            active.handRaised = false;
            await sendCallControlMenu(sock, chatId, active, '⬇️ *Hand Lowered*', message);
        } else if (cmd === 'voip_react' || cmd === 'callreact') {
            const emoji = arg1 || '❤️';
            callObj.react(emoji);
            await sock.sendMessage(chatId, { text: `${emoji} Sent call reaction!` }, { quoted: message });
        } else if (cmd === 'voip_status' || cmd === 'callstatus') {
            await sendCallControlMenu(sock, chatId, active, '📊 *Live Call Status*', message);
        } else if (cmd === 'voip_end' || cmd === 'endcall' || cmd === 'hangup') {
            await callObj.end();
            cleanupTempFiles(active.tempFiles);
            state.activeCall = null;
            await sock.sendMessage(chatId, { text: `📴 *Hung up call with ${active.peerDisplay}.*` }, { quoted: message });
        }
    } catch (err) {
        await sock.sendMessage(chatId, {
            text: `⚠️ *Call Control Notice:* ${err?.message || 'Action could not be completed.'}`,
        }, { quoted: message });
    }
    return true;
}

async function handleVoipCommand(sock, chatId, message, rawInput) {
    if (markVoipMessageProcessed(message?.key?.id)) {
        return true;
    }
    if (!isVoipOwner(sock, message)) {
        await sock.sendMessage(chatId, { text: '❌ Owner only.' }, { quoted: message });
        return true;
    }

    const trimmed = String(rawInput || '').trim();
    const isAction = /^[.!#/@]?(?:callmode|voip_guide_audio|voip_guide_video|voip_accept_audio|voip_accept_video|voip_reject|voip_mute|voip_unmute|voip_screenshare_on|voip_screenshare_off|voip_upgrade_video|voip_hand_on|voip_hand_off|voip_react|voip_status|voip_end|mutecall|unmutecall|screenshare|stopscreenshare|upgradecall|callreact|callstatus|endcall|hangup)(?:\s|$)/i.test(trimmed);
    if (isAction) {
        return await handleVoipAction(sock, chatId, message, trimmed);
    }

    const parsed = parseCallArguments(trimmed, message, chatId);
    if (!parsed.hasArgs) {
        await sendVoipIdleMenu(sock, chatId, message, parsed.isVideo);
        return true;
    }

    await placeOutgoingCall(sock, chatId, message, parsed);
    return true;
}

module.exports = {
    attachVoipListeners,
    handleVoipCommand,
    handleVoipAction,
    isVoipCommandText,
    parseCallArguments,
    normalizePhoneTarget,
    getAnticallMode,
    getIncomingCallMode,
    setIncomingCallMode,
    isVoipOwner,
};
