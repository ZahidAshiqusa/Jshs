'use strict';

/**
 * Dani MD — VoIP Voice & Video Call Service (@udmodz0/baileys)
 *
 * Capabilities:
 * - Outgoing 1-on-1 Audio (.call) and HD Portrait/Landscape Video (.vcall) calls
 * - Native ffprobe stream & rotation detection -> true 9:16 full-screen HD without squishing or silent-track crashes
 * - Live incoming/outgoing call control & real-time peer voice PCM streaming (16kHz) for Web Settings Live Call Studio
 * - Optional browser microphone live talkback via coordinator.setExternalAudioMode / feedLiveAudio
 * - Pakistani & international phone number normalization (03XX -> 923XX)
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { EventEmitter } = require('events');
const { downloadContentFromMessage } = require('@udmodz0/baileys');
const { sendButtonMessage } = require('./buttonHelper');
const { loadConfig, saveConfig } = require('./config');
const isOwnerHelper = require('./isOwner');
const { isLinkedSessionOwner } = require('./statusService');

const VOIP_TMP_DIR = path.join(os.tmpdir(), 'dani-md-voip');
const DEFAULT_DURATION_SECONDS = 120;
const MIN_DURATION_SECONDS = 5;
const MAX_DURATION_SECONDS = 3600;
const MAX_MEDIA_BYTES = 100 * 1024 * 1024;
const DEFAULT_AUDIO_PATH = path.join(__dirname, '../media/menu.mp3');

const sessionStates = new Map(); // sessionKey -> { activeCall, pendingIncoming: Map, handledOffers: Set, history: [] }
const processedVoipMsgIds = new Set();
const callEventBus = new EventEmitter();
callEventBus.setMaxListeners(100);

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

function getSessionState(sockOrKey) {
    const key = typeof sockOrKey === 'string'
        ? (sockOrKey.replace(/\D/g, '') || 'main')
        : getSessionKey(sockOrKey);
    if (!sessionStates.has(key)) {
        sessionStates.set(key, {
            activeCall: null,
            pendingIncoming: new Map(),
            handledOffers: new Set(),
            history: [],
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

/**
 * Inspect local media file dimensions, rotation metadata, and audio/video streams via ffprobe.
 */
async function probeMediaInfo(filePath) {
    return new Promise((resolve) => {
        if (!filePath || !fs.existsSync(filePath)) {
            resolve({ hasVideo: false, hasAudio: false, width: 0, height: 0, duration: 0, codec: '', pixFmt: '', fps: 0 });
            return;
        }
        execFile(
            'ffprobe',
            ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', filePath],
            { timeout: 6000 },
            (err, stdout) => {
                if (err || !stdout) {
                    resolve({ hasVideo: true, hasAudio: true, width: 0, height: 0, duration: 0, codec: '', pixFmt: '', fps: 0 });
                    return;
                }
                try {
                    const data = JSON.parse(stdout);
                    const streams = Array.isArray(data.streams) ? data.streams : [];
                    const vStream = streams.find((s) => s.codec_type === 'video');
                    const aStream = streams.find((s) => s.codec_type === 'audio');

                    let width = Number(vStream?.width || 0);
                    let height = Number(vStream?.height || 0);
                    let rotation = Number(vStream?.tags?.rotate || 0);
                    if (!rotation && Array.isArray(vStream?.side_data_list)) {
                        const disp = vStream.side_data_list.find((sd) => typeof sd?.rotation === 'number');
                        if (disp) rotation = Number(disp.rotation || 0);
                    }
                    if (Math.abs(rotation) === 90 || Math.abs(rotation) === 270) {
                        const tmp = width;
                        width = height;
                        height = tmp;
                    }

                    let fps = 0;
                    const rateStr = String(vStream?.avg_frame_rate || vStream?.r_frame_rate || '');
                    if (rateStr.includes('/')) {
                        const [num, den] = rateStr.split('/').map(Number);
                        if (num > 0 && den > 0) fps = num / den;
                    }

                    resolve({
                        hasVideo: Boolean(vStream),
                        hasAudio: Boolean(aStream),
                        width,
                        height,
                        duration: Number(data?.format?.duration || 0),
                        codec: String(vStream?.codec_name || '').toLowerCase(),
                        pixFmt: String(vStream?.pix_fmt || '').toLowerCase(),
                        fps: Number.isFinite(fps) ? Number(fps.toFixed(2)) : 0,
                    });
                } catch (_) {
                    resolve({ hasVideo: true, hasAudio: true, width: 0, height: 0, duration: 0, codec: '', pixFmt: '', fps: 0 });
                }
            }
        );
    });
}

/**
 * Always output Full HD 1080p dimensions matching portrait (9:16) or landscape (16:9).
 */
function resolveVoipVideoConfig(probe, orientation = 'auto') {
    const mode = String(orientation || 'auto').toLowerCase();
    const isPortraitSource = probe && probe.width > 0 && probe.height > 0
        ? probe.height >= probe.width
        : true;
    const usePortrait = mode === 'portrait' ? true : (mode === 'landscape' ? false : isPortraitSource);

    if (usePortrait) {
        return { width: 1080, height: 1920, frameRate: 24 };
    }

    return { width: 1920, height: 1080, frameRate: 24 };
}

/**
 * Normalize 4K (>1920px), non-H.264 (HEVC/VP9/AV1), 10-bit, high-fps (>35fps), or ultra-short (<1.5s)
 * sources to clean CFR Full HD baseline MP4 so real-time streaming never stalls on frame 1 or loop points.
 */
async function prepareFastVideoSource(inputPath, probe, videoConfig = null) {
    if (!inputPath || !fs.existsSync(inputPath)) {
        return inputPath;
    }
    const maxDim = Math.max(probe?.width || 0, probe?.height || 0);
    const nonH264 = Boolean(probe?.codec && probe.codec !== 'h264');
    const nonStandardPix = Boolean(probe?.pixFmt && probe.pixFmt !== 'yuv420p');
    const highFps = Boolean(probe?.fps && probe.fps > 35);
    const tooShort = Boolean(probe?.duration && probe.duration > 0 && probe.duration < 1.5);

    if (maxDim <= 1920 && !nonH264 && !nonStandardPix && !highFps && !tooShort && !probe?.needsRemux) {
        return inputPath;
    }

    ensureTmpDir();
    const outPath = path.join(VOIP_TMP_DIR, `voip_fhd_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.mp4`);
    const outW = videoConfig?.width || ((probe?.height || 0) >= (probe?.width || 0) ? 1080 : 1920);
    const outH = videoConfig?.height || ((probe?.height || 0) >= (probe?.width || 0) ? 1920 : 1080);
    const targetScale = `scale=${outW}:${outH}:force_original_aspect_ratio=increase,crop=${outW}:${outH},fps=24,setsar=1`;

    const inputArgs = tooShort
        ? ['-stream_loop', '3', '-i', inputPath]
        : ['-i', inputPath];

    return new Promise((resolve) => {
        execFile(
            'ffmpeg',
            [
                '-hide_banner', '-loglevel', 'error',
                ...inputArgs,
                '-vf', targetScale,
                '-c:v', 'libx264', '-profile:v', 'baseline', '-level', '4.0',
                '-preset', 'ultrafast', '-crf', '20', '-g', '24', '-bf', '0', '-pix_fmt', 'yuv420p',
                ...(probe?.hasAudio ? ['-c:a', 'aac', '-b:a', '128k'] : ['-an']),
                '-movflags', '+faststart',
                '-y', outPath,
            ],
            { timeout: 35000 },
            (err) => {
                if (err || !fs.existsSync(outPath) || fs.statSync(outPath).size < 1000) {
                    resolve(inputPath);
                } else {
                    resolve(outPath);
                }
            }
        );
    });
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
            throw new Error('Replied media exceeds 100 MB limit for VoIP streaming.');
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

    try {
        const ytPariApi = require('./ytPariApi');
        if (ytPariApi.extractYoutubeId(urlStr)) {
            let dl = null;
            if (isVideo) {
                try {
                    dl = await ytPariApi.getVideo(urlStr, '1080p');
                } catch (_) {
                    try {
                        dl = await ytPariApi.getVideo(urlStr, '720p');
                    } catch (_) {
                        dl = await ytPariApi.getVideo(urlStr, '360p');
                    }
                }
            } else {
                dl = await ytPariApi.getAudio(urlStr);
            }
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
                label: dl.title || 'YouTube HD Media',
            };
        }
    } catch (ytErr) {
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
        throw new Error('Remote media exceeds 100 MB limit for VoIP streaming.');
    }
    const contentType = res.headers.get('content-type') || '';

    // If HTML page contains og:video or direct mp4 source, try resolving the underlying stream URL once
    if (contentType.includes('text/html')) {
        const html = await res.text();
        const ogMatch = html.match(/property=["']og:video(?::secure_url|:url)?["'][^>]*content=["']([^"']+)["']/i)
            || html.match(/<video[^>]+src=["']([^"']+\.mp4[^"']*)["']/i)
            || html.match(/["'](https?:\/\/[^"'\s]+\.(?:mp4|m3u8)(?:\?[^"'\s]*)?)["']/i);
        if (ogMatch && ogMatch[1]) {
            const resolvedUrl = ogMatch[1].replace(/&amp;/g, '&');
            if (/\.m3u8(\?|$)/i.test(resolvedUrl)) {
                const segOut = path.join(VOIP_TMP_DIR, `voip_hls_${Date.now()}.mp4`);
                await new Promise((resolve, reject) => {
                    execFile('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', resolvedUrl, '-t', '180', '-c', 'copy', '-y', segOut], { timeout: 30000 }, (e) => {
                        if (e) reject(e);
                        else resolve();
                    });
                });
                if (fs.existsSync(segOut) && fs.statSync(segOut).size > 2000) {
                    return { filePath: segOut, kind: 'video', label: 'Live Video Stream' };
                }
            } else {
                const subRes = await fetch(resolvedUrl, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(45000) });
                if (subRes.ok) {
                    const subBuf = Buffer.from(await subRes.arrayBuffer());
                    if (subBuf.length > 0 && subBuf.length <= MAX_MEDIA_BYTES) {
                        const outPath = path.join(VOIP_TMP_DIR, `voip_ext_${Date.now()}.mp4`);
                        fs.writeFileSync(outPath, subBuf);
                        return { filePath: outPath, kind: isVideo ? 'video' : 'audio', label: 'Extracted Video URL' };
                    }
                }
            }
        }
        throw new Error('URL points to a webpage with no playable MP4/YouTube stream.');
    }

    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) {
        throw new Error('Downloaded media URL is empty.');
    }
    if (buf.length > MAX_MEDIA_BYTES) {
        throw new Error('Remote media exceeds 100 MB limit for VoIP streaming.');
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
        ? tail.split(',').map((s) => s.trim()).filter(Boolean)
        : tail.split(/\s+/).map((s) => s.trim()).filter(Boolean);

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

function serializeActiveCall(active) {
    if (!active) return null;
    return {
        callId: active.callId,
        peerJid: active.peerJid,
        peerDisplay: active.peerDisplay,
        isVideo: Boolean(active.isVideo),
        status: active.status || (active.connectedAt ? 'connected' : 'ringing'),
        muted: Boolean(active.muted),
        screenSharing: Boolean(active.screenSharing),
        handRaised: Boolean(active.handRaised),
        micTalkback: Boolean(active.micTalkback),
        videoResolution: active.videoConfig ? `${active.videoConfig.width}x${active.videoConfig.height}` : null,
        startedAt: active.startedAt,
        connectedAt: active.connectedAt || null,
        durationMs: active.durationMs || 120000,
    };
}

function getCallStateSnapshot(sock, sessionKey) {
    const cleanNum = String(sessionKey || getSessionKey(sock)).replace(/\D/g, '') || 'main';
    const state = getSessionState(cleanNum);
    const pendingIncoming = Array.from(state.pendingIncoming.values()).map((p) => ({
        callId: p.callId,
        fromJid: p.fromJid,
        peerDisplay: p.peerDisplay,
        isVideo: Boolean(p.isVideo),
        receivedAt: p.receivedAt,
    }));

    return {
        activeCall: state.activeCall && !state.activeCall.activeCallObj?.ended
            ? serializeActiveCall(state.activeCall)
            : null,
        pendingIncoming,
        incomingMode: getIncomingCallMode(cleanNum),
        antiCall: getAnticallMode(cleanNum),
        history: (state.history || []).slice(0, 12),
    };
}

function emitStateUpdate(sock, sessionKey) {
    const cleanNum = String(sessionKey || getSessionKey(sock)).replace(/\D/g, '') || 'main';
    callEventBus.emit(`state:${cleanNum}`, getCallStateSnapshot(sock, cleanNum));
}

function subscribeCallEvents(sessionKey, onEvent) {
    const cleanNum = String(sessionKey || 'main').replace(/\D/g, '') || 'main';
    const onAudio = (payload) => onEvent('audio', payload);
    const onState = (payload) => onEvent('state', payload);
    callEventBus.on(`audio:${cleanNum}`, onAudio);
    callEventBus.on(`state:${cleanNum}`, onState);
    return () => {
        callEventBus.off(`audio:${cleanNum}`, onAudio);
        callEventBus.off(`state:${cleanNum}`, onState);
    };
}

async function sendCallControlMenu(sock, chatId, active, headline, quotedMsg) {
    if (!chatId || chatId === 'web_studio') return;
    const elapsedSec = Math.max(0, Math.floor((Date.now() - active.startedAt) / 1000));
    const maxSec = Math.round((active.durationMs || 0) / 1000);
    const resLine = active.isVideo && active.videoConfig
        ? `📐 *Stream:* ${active.videoConfig.width}×${active.videoConfig.height} HD\n`
        : '';
    const body =
        `${headline}\n\n` +
        `👤 *Peer:* ${active.peerDisplay}\n` +
        `📡 *Type:* ${active.isVideo ? 'Video Call' : 'Audio Call'}\n` +
        resLine +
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
        `• \`.vcall,+923299931199,120\` — 120s HD Video Call\n` +
        `• \`.vcall +923299931199 120 https://...mp4\`\n\n` +
        `📥 *Incoming Mode:* ${modeLabels[incomingMode]}\n` +
        `🛡️ *Anti-Call:* ${anticall.toUpperCase()}` +
        (anticall !== 'off' ? ' _(Incoming calls declined while Anti-Call active)_' : '');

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
    const sessionKey = activeRecord.sessionKey || getSessionKey(sock);
    if (!activeCall || typeof activeCall.on !== 'function') return;

    activeCall.on('inbound_audio', (pcmFloat32) => {
        if (!pcmFloat32 || !pcmFloat32.length) return;
        const int16 = new Int16Array(pcmFloat32.length);
        let energySum = 0;
        for (let i = 0; i < pcmFloat32.length; i++) {
            const s = Math.max(-1, Math.min(1, Number(pcmFloat32[i]) || 0));
            int16[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
            energySum += s * s;
        }
        const rms = Math.min(1, Math.sqrt(energySum / pcmFloat32.length) * 3.2);
        const pcmBase64 = Buffer.from(int16.buffer, int16.byteOffset, int16.byteLength).toString('base64');
        callEventBus.emit(`audio:${sessionKey}`, {
            callId: activeRecord.callId,
            sampleRate: 16000,
            level: Number(rms.toFixed(3)),
            pcmBase64,
        });
    });

    activeCall.on('ringing', async () => {
        activeRecord.status = 'ringing';
        emitStateUpdate(sock, sessionKey);
        if (chatId && chatId !== 'web_studio') {
            try {
                await sock.sendMessage(chatId, {
                    text: `🔔 *Ringing* ${activeRecord.peerDisplay} (${activeRecord.isVideo ? 'HD Video' : 'Audio'})...`,
                });
            } catch (_) {}
        }
    });

    activeCall.on('connected', async () => {
        activeRecord.connectedAt = Date.now();
        activeRecord.status = 'connected';
        emitStateUpdate(sock, sessionKey);
        try {
            await sendCallControlMenu(sock, chatId, activeRecord, '🟢 *Call Connected!*');
        } catch (_) {}
    });

    activeCall.on('ended', async (reason) => {
        cleanupTempFiles(activeRecord.tempFiles);
        const talkSec = activeRecord.connectedAt
            ? Math.max(1, Math.round((Date.now() - activeRecord.connectedAt) / 1000))
            : 0;
        state.history = [
            {
                callId: activeRecord.callId,
                peerDisplay: activeRecord.peerDisplay,
                isVideo: Boolean(activeRecord.isVideo),
                reason: String(reason || 'ended'),
                talkSeconds: talkSec,
                endedAt: Date.now(),
            },
            ...(state.history || []),
        ].slice(0, 15);

        if (state.activeCall?.callId === activeRecord.callId) {
            state.activeCall = null;
        }
        emitStateUpdate(sock, sessionKey);

        if (chatId && chatId !== 'web_studio') {
            try {
                await sock.sendMessage(chatId, {
                    text:
                        `📴 *Call Ended*\n\n` +
                        `👤 *Peer:* ${activeRecord.peerDisplay}\n` +
                        `📝 *Reason:* ${String(reason || 'ended')}\n` +
                        (talkSec ? `⏱️ *Talk Time:* ${formatDuration(talkSec)}` : ''),
                });
            } catch (_) {}
        }
    });

    activeCall.on('error', async (err) => {
        emitStateUpdate(sock, sessionKey);
        if (chatId && chatId !== 'web_studio') {
            try {
                await sock.sendMessage(chatId, {
                    text: `⚠️ *Call Error:* ${err?.message || String(err)}`,
                });
            } catch (_) {}
        }
    });
}

async function placeCallFromStagedMedia(sock, {
    target,
    isVideo,
    durationSeconds,
    staged,
    orientation = 'auto',
    chatId = 'web_studio',
}) {
    if (typeof sock?.call?.voice !== 'function' || typeof sock?.call?.video !== 'function') {
        throw new Error('VoIP calling is unavailable on this WhatsApp socket.');
    }

    const sessionKey = getSessionKey(sock);
    const state = getSessionState(sessionKey);
    if (state.activeCall && !state.activeCall.activeCallObj?.ended) {
        throw new Error(`Another call with ${state.activeCall.peerDisplay} is already active. Hang up first.`);
    }

    const durationMs = Math.min(
        MAX_DURATION_SECONDS,
        Math.max(MIN_DURATION_SECONDS, Number(durationSeconds) || DEFAULT_DURATION_SECONDS)
    ) * 1000;

    const tempFiles = [];
    if (staged?.isTemp !== false && staged?.filePath && staged.filePath !== DEFAULT_AUDIO_PATH) {
        tempFiles.push(staged.filePath);
    }

    try {
        let activeCallObj;
        let videoConfig = null;

        if (isVideo) {
            if (!staged || staged.kind !== 'video') {
                throw new Error('Video calls require a valid video file or video URL.');
            }
            const probe = await probeMediaInfo(staged.filePath);
            videoConfig = resolveVoipVideoConfig(probe, orientation);
            const readyVideoPath = await prepareFastVideoSource(staged.filePath, probe, videoConfig);
            if (readyVideoPath !== staged.filePath) {
                tempFiles.push(readyVideoPath);
            }
            const audioSource = probe.hasAudio ? readyVideoPath : 'silence';

            activeCallObj = await sock.call.video(target.target, {
                videoSource: readyVideoPath,
                audioSource,
                videoConfig,
                durationMs,
            });
        } else {
            const audioSource = staged?.filePath || (fs.existsSync(DEFAULT_AUDIO_PATH) ? DEFAULT_AUDIO_PATH : 'silence');
            activeCallObj = await sock.call.voice(target.target, {
                audioSource,
                durationMs,
            });
        }

        const activeRecord = {
            callId: activeCallObj.callId,
            activeCallObj,
            sessionKey,
            peerJid: target.jid,
            peerDisplay: target.display,
            isVideo: Boolean(isVideo),
            videoConfig,
            status: 'initiating',
            chatId,
            startedAt: Date.now(),
            connectedAt: null,
            durationMs,
            muted: false,
            screenSharing: false,
            handRaised: false,
            micTalkback: false,
            tempFiles,
        };

        state.activeCall = activeRecord;
        attachActiveCallEvents(sock, state, activeRecord);
        emitStateUpdate(sock, sessionKey);
        return activeRecord;
    } catch (err) {
        cleanupTempFiles(tempFiles);
        if (state.activeCall?.tempFiles === tempFiles) {
            state.activeCall = null;
        }
        emitStateUpdate(sock, sessionKey);
        throw err;
    }
}

async function placeOutgoingCall(sock, chatId, message, parsed) {
    if (!isVoipOwner(sock, message)) {
        await sock.sendMessage(chatId, { text: '❌ Owner only.' }, { quoted: message });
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

    await sock.sendMessage(chatId, {
        text:
            `⏳ *Starting ${parsed.isVideo ? 'HD Video' : 'Audio'} Call...*\n\n` +
            `👤 *To:* ${parsed.target.display}\n` +
            `🎬 *Source:* ${staged.label} (${staged.kind})\n` +
            `⏱️ *Duration Limit:* ${formatDuration(parsed.durationSeconds)}`,
    }, { quoted: message });

    try {
        const activeRecord = await placeCallFromStagedMedia(sock, {
            target: parsed.target,
            isVideo: parsed.isVideo,
            durationSeconds: parsed.durationSeconds,
            staged,
            orientation: 'auto',
            chatId,
        });

        await sendCallControlMenu(
            sock,
            chatId,
            activeRecord,
            `📞 *${parsed.isVideo ? 'HD Video' : 'Audio'} Call Initiated!*`,
            message
        );
    } catch (err) {
        await sock.sendMessage(chatId, {
            text: `❌ *Call Failed:* ${err?.message || 'Unable to place VoIP call.'}`,
        }, { quoted: message });
    }
}

async function handleIncomingOffer(sock, cleanNumber, offer) {
    const sessionKey = String(cleanNumber || getSessionKey(sock)).replace(/\D/g, '') || 'main';
    const state = getSessionState(sessionKey);
    const { callId, fromJid, isVideo } = offer || {};
    if (!callId || !fromJid) return;
    if (markOfferHandled(state, callId)) return;

    const anticall = getAnticallMode(sessionKey);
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

    const incomingMode = getIncomingCallMode(sessionKey);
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
                sessionKey,
                peerJid: fromJid,
                peerDisplay: callerTarget.display,
                isVideo: Boolean(isVideo),
                videoConfig: isVideo ? { width: 1080, height: 1920, frameRate: 24 } : null,
                status: 'connected',
                chatId: ownerDm,
                startedAt: Date.now(),
                connectedAt: Date.now(),
                durationMs: 120000,
                muted: false,
                screenSharing: false,
                handRaised: false,
                micTalkback: false,
                tempFiles: [],
            };
            state.activeCall = activeRecord;
            attachActiveCallEvents(sock, state, activeRecord);
            emitStateUpdate(sock, sessionKey);
            await sendCallControlMenu(sock, ownerDm, activeRecord, '🤖 *Auto-Answered Incoming Call!*');
        } catch (err) {
            console.warn('[voip] Auto-answer failed:', err?.message || err);
        }
        return;
    }

    state.pendingIncoming.set(callId, {
        callId,
        fromJid,
        peerDisplay: callerTarget.display,
        isVideo: Boolean(isVideo),
        receivedAt: Date.now(),
    });
    emitStateUpdate(sock, sessionKey);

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
                    const st = getSessionState(cleanNumber || sock);
                    if (info?.callId) st.pendingIncoming.delete(info.callId);
                    emitStateUpdate(sock, cleanNumber);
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
        const st = getSessionState(cleanNumber || sock);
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
                emitStateUpdate(sock, cleanNumber);
            }
        }
    });
}

/**
 * Web Settings Live Call Studio: Start custom audio/video call from uploaded file, URL, or default audio.
 */
async function startCustomWebCall(sock, cleanNumber, {
    phoneNumber,
    isVideo = false,
    durationSeconds = 120,
    orientation = 'portrait',
    mediaUrl = '',
    mediaBuffer = null,
    mediaFileName = '',
    mimeType = '',
} = {}) {
    if (!sock || !sock.user?.id) {
        throw new Error('WhatsApp bot is not currently connected.');
    }
    const target = normalizePhoneTarget(phoneNumber);
    if (!target) {
        throw new Error('Enter a valid target phone number (e.g. +923001234567 or 03001234567).');
    }

    let staged = null;
    if (mediaBuffer && mediaBuffer.length > 0) {
        ensureTmpDir();
        const ext = path.extname(mediaFileName || '').toLowerCase()
            || (mimeType.startsWith('video/') ? '.mp4' : '.mp3');
        const kind = /\.(mp4|mov|webm|mkv|avi|m4v|3gp)$/i.test(ext) || mimeType.startsWith('video/')
            ? 'video'
            : 'audio';
        const outPath = path.join(
            VOIP_TMP_DIR,
            `web_${Date.now()}_${Math.random().toString(36).slice(2, 7)}${ext}`
        );
        fs.writeFileSync(outPath, mediaBuffer);
        staged = { filePath: outPath, kind, label: mediaFileName || 'Uploaded Media', isTemp: true };
    } else if (mediaUrl && String(mediaUrl).trim()) {
        staged = await downloadUrlMediaToTemp(String(mediaUrl).trim(), Boolean(isVideo));
    } else if (!isVideo) {
        staged = {
            filePath: fs.existsSync(DEFAULT_AUDIO_PATH) ? DEFAULT_AUDIO_PATH : 'silence',
            kind: 'audio',
            label: 'Bot Default Audio',
            isTemp: false,
        };
    }

    if (isVideo && (!staged || staged.kind !== 'video')) {
        if (staged?.filePath && staged.isTemp) cleanupTempFiles([staged.filePath]);
        throw new Error('Video calls require uploading a video file or pasting a Video/YouTube URL.');
    }

    await placeCallFromStagedMedia(sock, {
        target,
        isVideo: Boolean(isVideo),
        durationSeconds,
        staged,
        orientation,
        chatId: 'web_studio',
    });

    return getCallStateSnapshot(sock, cleanNumber);
}

/**
 * Web Settings Live Call Studio: Control active/incoming call state and talkback mic.
 */
async function performActiveCallAction(sock, cleanNumber, action, payload = {}) {
    const sessionKey = String(cleanNumber || getSessionKey(sock)).replace(/\D/g, '') || 'main';
    const state = getSessionState(sessionKey);

    if (action === 'set_incoming_mode') {
        setIncomingCallMode(sessionKey, payload?.mode);
        emitStateUpdate(sock, sessionKey);
        return getCallStateSnapshot(sock, sessionKey);
    }

    if (action === 'accept_audio' || action === 'accept_video' || action === 'reject') {
        let targetCallId = payload?.callId;
        if (!targetCallId && state.pendingIncoming.size > 0) {
            targetCallId = [...state.pendingIncoming.keys()].pop();
        }
        if (!targetCallId) throw new Error('No ringing incoming call to handle.');

        const pending = state.pendingIncoming.get(targetCallId);
        state.pendingIncoming.delete(targetCallId);

        if (action === 'reject') {
            const client = await sock.call.client();
            if (client?.coordinator?.getCall?.(targetCallId)) {
                await client.coordinator.rejectCall(targetCallId);
            } else if (pending?.fromJid && typeof sock.rejectCall === 'function') {
                await sock.rejectCall(targetCallId, pending.fromJid);
            }
            emitStateUpdate(sock, sessionKey);
            return getCallStateSnapshot(sock, sessionKey);
        }

        const asVideo = action === 'accept_video';
        const client = await sock.call.client();
        const info = client?.coordinator?.getCall?.(targetCallId);
        if (!info || !info.canAccept) {
            emitStateUpdate(sock, sessionKey);
            throw new Error('Incoming call already ended.');
        }
        const audioSource = fs.existsSync(DEFAULT_AUDIO_PATH) ? DEFAULT_AUDIO_PATH : 'silence';
        const activeCallObj = await client.answer(targetCallId, {
            audioSource,
            durationMs: 120000,
        });
        const activeRecord = {
            callId: activeCallObj.callId || targetCallId,
            activeCallObj,
            sessionKey,
            peerJid: pending?.fromJid || info.peerJid,
            peerDisplay: pending?.peerDisplay || info.peerJid,
            isVideo: asVideo || Boolean(pending?.isVideo),
            videoConfig: (asVideo || Boolean(pending?.isVideo)) ? { width: 1080, height: 1920, frameRate: 24 } : null,
            status: 'connected',
            chatId: 'web_studio',
            startedAt: Date.now(),
            connectedAt: Date.now(),
            durationMs: 120000,
            muted: false,
            screenSharing: false,
            handRaised: false,
            micTalkback: false,
            tempFiles: [],
        };
        state.activeCall = activeRecord;
        attachActiveCallEvents(sock, state, activeRecord);
        emitStateUpdate(sock, sessionKey);
        return getCallStateSnapshot(sock, sessionKey);
    }

    const active = state.activeCall;
    if (!active || active.activeCallObj?.ended) {
        state.activeCall = null;
        emitStateUpdate(sock, sessionKey);
        throw new Error('No active call right now.');
    }

    const callObj = active.activeCallObj;

    switch (action) {
        case 'mute':
            callObj.setMute(true);
            active.muted = true;
            break;
        case 'unmute':
            callObj.setMute(false);
            active.muted = false;
            break;
        case 'screenshare_on':
            if (!active.isVideo) throw new Error('Screen Share requires an active video call.');
            await callObj.shareScreen(true);
            active.screenSharing = true;
            break;
        case 'screenshare_off':
            await callObj.shareScreen(false);
            active.screenSharing = false;
            break;
        case 'upgrade_video':
            await callObj.upgradeToVideo();
            active.isVideo = true;
            active.videoConfig = { width: 1080, height: 1920, frameRate: 24 };
            break;
        case 'hand_on':
            await callObj.raiseHand(true);
            active.handRaised = true;
            break;
        case 'hand_off':
            await callObj.raiseHand(false);
            active.handRaised = false;
            break;
        case 'react':
            callObj.react(String(payload?.emoji || '❤️'));
            break;
        case 'mic_on': {
            const client = await sock.call.client();
            client.coordinator.setExternalAudioMode(active.callId, true);
            active.micTalkback = true;
            break;
        }
        case 'mic_off': {
            const client = await sock.call.client();
            client.coordinator.setExternalAudioMode(active.callId, false);
            active.micTalkback = false;
            break;
        }
        case 'end':
            await callObj.end();
            cleanupTempFiles(active.tempFiles);
            state.activeCall = null;
            break;
        default:
            throw new Error(`Unknown call action: ${action}`);
    }

    emitStateUpdate(sock, sessionKey);
    return getCallStateSnapshot(sock, sessionKey);
}

/**
 * Push live 16kHz Int16 PCM microphone audio from browser into active call.
 */
async function feedWebMicAudio(sock, cleanNumber, pcmInt16Buffer) {
    const sessionKey = String(cleanNumber || getSessionKey(sock)).replace(/\D/g, '') || 'main';
    const state = getSessionState(sessionKey);
    const active = state.activeCall;
    if (!active || active.activeCallObj?.ended) {
        return { ok: false, bufferMs: 0 };
    }
    const client = await sock.call.client();
    if (!active.micTalkback) {
        client.coordinator.setExternalAudioMode(active.callId, true);
        active.micTalkback = true;
        emitStateUpdate(sock, sessionKey);
    }

    const int16 = new Int16Array(
        pcmInt16Buffer.buffer,
        pcmInt16Buffer.byteOffset,
        Math.floor(pcmInt16Buffer.byteLength / 2)
    );
    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
        float32[i] = int16[i] / 32768.0;
    }
    const bufferMs = client.coordinator.feedLiveAudio(active.callId, float32);
    return { ok: true, bufferMs };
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
    const sessionNumber = sock?._sessionNumber || getSessionKey(sock);
    const state = getSessionState(sessionNumber);

    if (cmd === 'callmode') {
        const mode = arg1.toLowerCase();
        if (!['menu', 'auto', 'outgoing'].includes(mode)) {
            await sendVoipIdleMenu(sock, chatId, message, false);
            return true;
        }
        setIncomingCallMode(sessionNumber, mode);
        emitStateUpdate(sock, sessionNumber);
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
        try {
            const mappedAction = cmd === 'voip_reject' ? 'reject' : (cmd === 'voip_accept_video' ? 'accept_video' : 'accept_audio');
            await performActiveCallAction(sock, sessionNumber, mappedAction, { callId: targetCallId });
            if (mappedAction === 'reject') {
                await sock.sendMessage(chatId, { text: `❌ *Call Rejected:* \`${targetCallId}\`` }, { quoted: message });
            } else if (state.activeCall) {
                state.activeCall.chatId = chatId;
                await sendCallControlMenu(sock, chatId, state.activeCall, '✅ *Incoming Call Accepted!*', message);
            }
        } catch (err) {
            await sock.sendMessage(chatId, { text: `⚠️ Call action error: ${err.message}` }, { quoted: message });
        }
        return true;
    }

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
            emitStateUpdate(sock, sessionNumber);
            await sendCallControlMenu(sock, chatId, active, '🔇 *Call Audio Muted*', message);
        } else if (cmd === 'voip_unmute' || cmd === 'unmutecall') {
            callObj.setMute(false);
            active.muted = false;
            emitStateUpdate(sock, sessionNumber);
            await sendCallControlMenu(sock, chatId, active, '🔊 *Call Audio Unmuted*', message);
        } else if (cmd === 'voip_screenshare_on' || cmd === 'screenshare') {
            if (!active.isVideo) {
                throw new Error('Screen Share requires an active video call (.vcall or Upgrade to Video first).');
            }
            await callObj.shareScreen(true);
            active.screenSharing = true;
            emitStateUpdate(sock, sessionNumber);
            await sendCallControlMenu(sock, chatId, active, '🖥️ *Screen Share Started*', message);
        } else if (cmd === 'voip_screenshare_off' || cmd === 'stopscreenshare') {
            await callObj.shareScreen(false);
            active.screenSharing = false;
            emitStateUpdate(sock, sessionNumber);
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
            emitStateUpdate(sock, sessionNumber);
            await sendCallControlMenu(sock, chatId, active, '🎥 *Upgraded Call to Video!*', message);
        } else if (cmd === 'voip_hand_on') {
            await callObj.raiseHand(true);
            active.handRaised = true;
            emitStateUpdate(sock, sessionNumber);
            await sendCallControlMenu(sock, chatId, active, '✋ *Hand Raised*', message);
        } else if (cmd === 'voip_hand_off') {
            await callObj.raiseHand(false);
            active.handRaised = false;
            emitStateUpdate(sock, sessionNumber);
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
            emitStateUpdate(sock, sessionNumber);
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
    probeMediaInfo,
    resolveVoipVideoConfig,
    getCallStateSnapshot,
    subscribeCallEvents,
    startCustomWebCall,
    performActiveCallAction,
    feedWebMicAudio,
};
