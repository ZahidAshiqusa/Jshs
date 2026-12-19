'use strict';

/**
 * ZAID MD — VoIP Voice & Video Call Service (baileys@7.2.2 + baileys-voip@0.1.2)
 *
 * Capabilities:
 * - Outgoing 1-on-1 Audio (.call) and HD Portrait/Landscape Video (.vcall) calls via baileys-voip CallManager
 * - Native ffprobe stream & rotation detection -> crisp CFR H.264 Baseline streaming (no frame-1 stalls)
 * - Incoming Anti-Call Engine:
 *     - decline (.anticall reject): Forcibly rejects incoming calls immediately (no ring on owner phone)
 *     - block (.anticall block): Forcibly rejects & blocks caller
 *     - custom (.anticall custom): Forcibly stops call from ringing owner & auto-plays ONE single saved audio file
 *       for BOTH incoming audio calls AND incoming video calls (looped continuously until hangup/timeout)
 *     - off: Interactive owner DM quick_reply menu, auto-answer, or outgoing-only
 * - Live Call Studio SSE (16kHz peer PCM stream + browser mic talkback via PassThrough StreamType.Raw)
 * - Persistent storage on disk + Supabase sync (custom_call_media & bot_session_settings)
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { EventEmitter } = require('events');
const { PassThrough } = require('stream');
const { downloadContentFromMessage } = require('baileys');
const {
    createCallManager,
    createAudioPlayer,
    createAudioResource,
    createVideoPlayer,
    createVideoResource,
    VideoStreamType,
    AudioPlayerStatus,
    CallStatus,
    StreamType,
    entersState,
} = require('baileys-voip');
const { sendButtonMessage } = require('./buttonHelper');
const { loadConfig, saveConfig } = require('./config');
const { DATA_DIR, SESSIONS_DIR } = require('./storagePaths');
const isOwnerHelper = require('./isOwner');
const { isLinkedSessionOwner } = require('./statusService');
const {
    syncCustomCallMediaToSupabase,
    syncCustomCallMediaWithDiagnostics,
    getCustomCallMediaFromSupabase,
    clearCustomCallMediaFromSupabase,
} = require('./authState');

const VOIP_TMP_DIR = path.join(os.tmpdir(), 'zaid-md-voip');
const CUSTOM_CALL_MEDIA_BASE_DIR = path.join(DATA_DIR, 'voip_custom_media');
const CAPTURE_SESSION_DURATION_MS = 2 * 60 * 1000;
const DEFAULT_DURATION_SECONDS = 120;
const MIN_DURATION_SECONDS = 5;
const MAX_DURATION_SECONDS = 3600;
const MAX_MEDIA_BYTES = 100 * 1024 * 1024;
const PRELOADED_CUSTOM_AUDIO_PATH = path.resolve(
    __dirname,
    '../public/assets/aistudio/CERTIFIED_HIT__FULL_VIDEO___Tarna__Blamo__Byg_Byrd__Punjabi_Songs__BrownBoysForever_-_Brown_Boys_Records_c6191f85.mp3'
);
const PRELOADED_CUSTOM_AUDIO_NAME = 'CERTIFIED HIT - Tarna (Blamo, Byg Byrd).mp3';
const PRELOADED_TRACK_ID = 'tarna_certified_hit_v1';
const PRELOADED_ANTICALL_VIDEO_IMAGE_PATH = path.resolve(
    __dirname,
    '../public/assets/aistudio/IMG-20261218-WA6141_c821f3b7.jpg'
);
const ANTICALL_FULL_HD_VIDEO_CLIP = path.join(CUSTOM_CALL_MEDIA_BASE_DIR, 'anticall_fullhd_1080x1920.h264');
const ANTICALL_FULL_HD_VIDEO_CONFIG = { width: 1080, height: 1920, frameRate: 15, bitrate: 1_800_000 };
const DEFAULT_AUDIO_PATH = fs.existsSync(PRELOADED_CUSTOM_AUDIO_PATH)
    ? PRELOADED_CUSTOM_AUDIO_PATH
    : path.join(__dirname, '../media/menu.mp3');

const sessionStates = new Map(); // sessionKey -> { activeCall, pendingIncoming: Map<callId, { offer, ... }>, handledOffers: Set, history: [] }
const captureSessions = new Map(); // cleanNumber -> { active, timer, startedAt, expiresAt, chatId, capturedVoice }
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
    const digits = sessionDigits || userDigits || envDigits || '923299931199';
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
    if (raw === 'custom' || raw === 'media') return 'custom';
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

function getCallAutoRecordEnabled(sessionNumber) {
    const cfg = loadConfig(sessionNumber);
    return String(cfg?.CALL_AUTO_RECORD ?? 'true').toLowerCase() !== 'false';
}

function setCallAutoRecordEnabled(sessionNumber, enabled) {
    const cfg = loadConfig(sessionNumber);
    cfg.CALL_AUTO_RECORD = Boolean(enabled) ? 'true' : 'false';
    saveConfig(cfg, sessionNumber);
    return cfg.CALL_AUTO_RECORD === 'true';
}

function getVideoCallUseSavedAudio(sessionNumber) {
    const cfg = loadConfig(sessionNumber);
    return String(cfg?.VIDEO_CALL_USE_SAVED_AUDIO ?? 'false').toLowerCase() === 'true';
}

function setVideoCallUseSavedAudio(sessionNumber, enabled) {
    const cfg = loadConfig(sessionNumber);
    cfg.VIDEO_CALL_USE_SAVED_AUDIO = Boolean(enabled) ? 'true' : 'false';
    saveConfig(cfg, sessionNumber);
    return cfg.VIDEO_CALL_USE_SAVED_AUDIO === 'true';
}

async function extractAudioFromVideoIfPresent(videoPath, outAudioPath) {
    try {
        const probe = await probeMediaInfo(videoPath);
        if (!probe?.hasAudio) return false;
        await new Promise((resolve, reject) => {
            execFile(
                'ffmpeg',
                [
                    '-hide_banner', '-loglevel', 'error', '-y',
                    '-i', videoPath,
                    '-vn',
                    '-ac', '1',
                    '-ar', '16000',
                    '-c:a', 'libmp3lame',
                    '-b:a', '96k',
                    outAudioPath,
                ],
                { timeout: 60000 },
                (err, _o, stderr) => {
                    if (err || !fs.existsSync(outAudioPath) || fs.statSync(outAudioPath).size < 256) {
                        reject(new Error(String(stderr || err?.message || 'Audio extraction failed.')));
                    } else {
                        resolve();
                    }
                }
            );
        });
        return true;
    } catch (_) {
        cleanupTempFiles([outAudioPath]);
        return false;
    }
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
 * Resolution tuned for smooth real-time baileys-voip H.264 Baseline WebRTC streaming (15 fps).
 */
function resolveVoipVideoConfig(probe, orientation = 'auto') {
    const mode = String(orientation || 'auto').toLowerCase();
    const isPortraitSource = probe && probe.width > 0 && probe.height > 0
        ? probe.height >= probe.width
        : true;
    const usePortrait = mode === 'portrait' ? true : (mode === 'landscape' ? false : isPortraitSource);

    if (usePortrait) {
        return { width: 720, height: 1280, frameRate: 15 };
    }
    return { width: 1280, height: 720, frameRate: 15 };
}

let pendingFullHdClipBuild = null;

function getReadyAnticallFullHdVideoPath() {
    try {
        if (!fs.existsSync(ANTICALL_FULL_HD_VIDEO_CLIP) || !fs.existsSync(PRELOADED_ANTICALL_VIDEO_IMAGE_PATH)) {
            return null;
        }
        const clipStat = fs.statSync(ANTICALL_FULL_HD_VIDEO_CLIP);
        const imgStat = fs.statSync(PRELOADED_ANTICALL_VIDEO_IMAGE_PATH);
        if (clipStat.size > 16384 && clipStat.mtimeMs >= imgStat.mtimeMs) {
            return ANTICALL_FULL_HD_VIDEO_CLIP;
        }
    } catch (_) {}
    return null;
}

async function ensureAnticallFullHdVideoClip() {
    const existing = getReadyAnticallFullHdVideoPath();
    if (existing) return existing;
    if (!fs.existsSync(PRELOADED_ANTICALL_VIDEO_IMAGE_PATH)) {
        return null;
    }
    if (pendingFullHdClipBuild) {
        return await pendingFullHdClipBuild;
    }

    pendingFullHdClipBuild = new Promise((resolve) => {
        try {
            fs.mkdirSync(CUSTOM_CALL_MEDIA_BASE_DIR, { recursive: true });
            const tmpOut = path.join(
                CUSTOM_CALL_MEDIA_BASE_DIR,
                `anticall_fullhd_1080x1920.${Date.now()}.tmp.h264`
            );
            execFile(
                'ffmpeg',
                [
                    '-y',
                    '-loop', '1',
                    '-i', PRELOADED_ANTICALL_VIDEO_IMAGE_PATH,
                    '-t', '2',
                    '-vf', 'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=15,format=yuv420p',
                    '-an',
                    '-c:v', 'libx264',
                    '-profile:v', 'baseline',
                    '-level:v', '3.1',
                    '-preset', 'veryfast',
                    '-tune', 'zerolatency',
                    '-pix_fmt', 'yuv420p',
                    '-g', '15',
                    '-keyint_min', '15',
                    '-sc_threshold', '0',
                    '-bf', '0',
                    '-b:v', '1800k',
                    '-maxrate', '1800k',
                    '-bufsize', '900k',
                    '-x264-params', 'repeat-headers=1',
                    '-bsf:v', 'h264_metadata=aud=insert',
                    '-f', 'h264',
                    tmpOut,
                ],
                { timeout: 45000 },
                (err) => {
                    if (err || !fs.existsSync(tmpOut)) {
                        console.warn('[voip] Full HD anti-call portrait H264 bake failed:', err?.message || err);
                        try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut); } catch (_) {}
                        resolve(null);
                        return;
                    }
                    try {
                        fs.renameSync(tmpOut, ANTICALL_FULL_HD_VIDEO_CLIP);
                        resolve(ANTICALL_FULL_HD_VIDEO_CLIP);
                    } catch (_) {
                        resolve(tmpOut);
                    }
                }
            );
        } catch (err) {
            console.warn('[voip] ensureAnticallFullHdVideoClip error:', err?.message || err);
            resolve(null);
        }
    }).finally(() => {
        pendingFullHdClipBuild = null;
    });

    return await pendingFullHdClipBuild;
}

/**
 * Bake an uploaded image or video into a crisp 1080x1920 H.264 Baseline looping clip for anti-call custom video answers.
 */
async function bakeVisualToAnticallH264(inputPath, outH264Path, isImage = false) {
    return new Promise((resolve, reject) => {
        const inputArgs = isImage
            ? ['-y', '-loop', '1', '-i', inputPath, '-t', '2']
            : ['-y', '-i', inputPath, '-t', '30'];
        execFile(
            'ffmpeg',
            [
                '-hide_banner', '-loglevel', 'error',
                ...inputArgs,
                '-vf', 'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1,fps=15,format=yuv420p',
                '-an',
                '-c:v', 'libx264',
                '-profile:v', 'baseline',
                '-level:v', '3.1',
                '-preset', 'veryfast',
                '-tune', 'zerolatency',
                '-pix_fmt', 'yuv420p',
                '-g', '15',
                '-keyint_min', '15',
                '-sc_threshold', '0',
                '-bf', '0',
                '-b:v', '1800k',
                '-maxrate', '1800k',
                '-bufsize', '900k',
                '-x264-params', 'repeat-headers=1',
                '-bsf:v', 'h264_metadata=aud=insert',
                '-f', 'h264',
                outH264Path,
            ],
            { timeout: 60000 },
            (err, _stdout, stderr) => {
                if (err || !fs.existsSync(outH264Path) || fs.statSync(outH264Path).size < 4096) {
                    reject(new Error(String(stderr || err?.message || 'Failed to encode anti-call visual clip.').trim()));
                } else {
                    resolve(outH264Path);
                }
            }
        );
    });
}

/**
 * Convert a still image into a short H.264 Baseline MP4 loop for seamless mid-call video swaps.
 */
async function convertImageToLoopMp4(imagePath, outMp4Path, vCfg = { width: 720, height: 1280, frameRate: 15 }) {
    const outW = vCfg.width || 720;
    const outH = vCfg.height || 1280;
    const fps = vCfg.frameRate || 15;
    return new Promise((resolve, reject) => {
        execFile(
            'ffmpeg',
            [
                '-hide_banner', '-loglevel', 'error',
                '-y',
                '-loop', '1',
                '-i', imagePath,
                '-t', '2',
                '-vf', `scale=${outW}:${outH}:force_original_aspect_ratio=increase,crop=${outW}:${outH},setsar=1,fps=${fps},format=yuv420p`,
                '-an',
                '-c:v', 'libx264',
                '-profile:v', 'baseline',
                '-level:v', '3.1',
                '-preset', 'ultrafast',
                '-crf', '22',
                '-g', String(fps),
                '-bf', '0',
                '-pix_fmt', 'yuv420p',
                '-movflags', '+faststart',
                outMp4Path,
            ],
            { timeout: 30000 },
            (err, _stdout, stderr) => {
                if (err || !fs.existsSync(outMp4Path) || fs.statSync(outMp4Path).size < 1000) {
                    reject(new Error(String(stderr || err?.message || 'Image to video conversion failed.').trim()));
                } else {
                    resolve(outMp4Path);
                }
            }
        );
    });
}

function createLoopingH264Readable(filePath) {
    const { Readable } = require('stream');
    const data = fs.readFileSync(filePath);
    const chunkSize = 64 * 1024;
    let offset = 0;
    return new Readable({
        read() {
            if (!data.length) {
                this.push(null);
                return;
            }
            const end = Math.min(offset + chunkSize, data.length);
            const slice = data.subarray(offset, end);
            offset = end >= data.length ? 0 : end;
            this.push(slice);
        },
    });
}

function createCompatibleVideoStreamResource(videoPath, vCfg = {}) {
    const width = vCfg.width || 720;
    const height = vCfg.height || 1280;
    const fps = vCfg.frameRate || 15;
    if (/\.h264$/i.test(String(videoPath || ''))) {
        const stream = createLoopingH264Readable(videoPath);
        return createVideoResource(stream, {
            width,
            height,
            fps,
            inputType: VideoStreamType.H264,
        });
    }
    const { spawn } = require('child_process');
    const ff = spawn(
        'ffmpeg',
        [
            '-hide_banner',
            '-loglevel', 'error',
            '-stream_loop', '-1',
            '-i', videoPath,
            '-an',
            '-vf', `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,fps=${fps},format=yuv420p`,
            '-c:v', 'libx264',
            '-profile:v', 'baseline',
            '-level:v', '3.1',
            '-preset', 'veryfast',
            '-tune', 'zerolatency',
            '-pix_fmt', 'yuv420p',
            '-g', String(Math.max(1, Math.round(fps * 2))),
            '-keyint_min', String(Math.max(1, Math.round(fps * 2))),
            '-sc_threshold', '0',
            '-bf', '0',
            '-b:v', String(vCfg.bitrate || 900_000),
            '-maxrate', String(vCfg.bitrate || 900_000),
            '-bufsize', String(Math.round((vCfg.bitrate || 900_000) / 2)),
            '-x264-params', 'repeat-headers=1',
            '-bsf:v', 'h264_metadata=aud=insert',
            '-vsync', 'passthrough',
            '-f', 'h264',
            'pipe:1',
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    ff.stdout.once('close', () => {
        try { if (ff.exitCode === null) ff.kill('SIGKILL'); } catch (_) {}
    });
    return createVideoResource(ff.stdout, {
        width,
        height,
        fps,
        inputType: VideoStreamType.H264,
    });
}

/**
 * Pre-normalize oversized (>1280px), non-H.264, 10-bit, high-fps, or ultra-short clips so
 * baileys-voip createVideoResource feeds clean keyframes smoothly with zero lag.
 */
async function prepareFastVideoSource(inputPath, probe, videoConfig = null) {
    if (!inputPath || !fs.existsSync(inputPath)) {
        return inputPath;
    }
    const maxDim = Math.max(probe?.width || 0, probe?.height || 0);
    const nonH264 = Boolean(probe?.codec && probe.codec !== 'h264');
    const nonStandardPix = Boolean(probe?.pixFmt && probe.pixFmt !== 'yuv420p');
    const highFps = Boolean(probe?.fps && probe.fps > 30);
    const tooShort = Boolean(probe?.duration && probe.duration > 0 && probe.duration < 1.5);

    if (maxDim <= 1280 && !nonH264 && !nonStandardPix && !highFps && !tooShort && !probe?.needsRemux) {
        return inputPath;
    }

    ensureTmpDir();
    const outPath = path.join(VOIP_TMP_DIR, `voip_hd_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.mp4`);
    const outW = videoConfig?.width || ((probe?.height || 0) >= (probe?.width || 0) ? 720 : 1280);
    const outH = videoConfig?.height || ((probe?.height || 0) >= (probe?.width || 0) ? 1280 : 720);
    const targetScale = `scale=${outW}:${outH}:force_original_aspect_ratio=increase,crop=${outW}:${outH},fps=15,setsar=1`;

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
                '-c:v', 'libx264', '-profile:v', 'baseline', '-level', '3.1',
                '-preset', 'ultrafast', '-crf', '22', '-g', '15', '-bf', '0', '-pix_fmt', 'yuv420p',
                ...(probe?.hasAudio ? ['-c:a', 'aac', '-b:a', '96k'] : ['-an']),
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

async function extractAudioTrackToFile(inputPath, outPath) {
    const probe = await probeMediaInfo(inputPath);
    if (probe && probe.hasVideo && !probe.hasAudio) {
        throw new Error('The uploaded video has no audio track. Upload an audio/voice note or a video that contains sound.');
    }
    return new Promise((resolve, reject) => {
        execFile(
            'ffmpeg',
            [
                '-hide_banner', '-loglevel', 'error',
                '-i', inputPath,
                '-vn',
                '-ac', '1',
                '-ar', '16000',
                '-c:a', 'libmp3lame',
                '-b:a', '96k',
                '-y', outPath,
            ],
            { timeout: 30000 },
            (err, _stdout, stderr) => {
                if (err || !fs.existsSync(outPath) || fs.statSync(outPath).size < 256) {
                    const detail = String(stderr || err?.message || '').trim();
                    reject(new Error(detail ? `Audio extraction failed: ${detail}` : 'Failed to extract audio stream from media.'));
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
    if (m.videoMessage) {
        return {
            kind: 'video',
            type: 'video',
            node: m.videoMessage,
            ext: '.mp4',
            mimetype: String(m.videoMessage.mimetype || 'video/mp4'),
            fileName: 'custom_video.mp4',
        };
    }
    if (m.ptvMessage) {
        return {
            kind: 'video',
            type: 'ptv',
            node: m.ptvMessage,
            ext: '.mp4',
            mimetype: String(m.ptvMessage.mimetype || 'video/mp4'),
            fileName: 'custom_video_note.mp4',
        };
    }
    if (m.audioMessage) {
        const mime = String(m.audioMessage.mimetype || 'audio/ogg').toLowerCase();
        const ext = mime.includes('mpeg') || mime.includes('mp3') ? '.mp3' : (mime.includes('mp4') || mime.includes('m4a') ? '.m4a' : '.ogg');
        return {
            kind: 'audio',
            type: 'audio',
            node: m.audioMessage,
            ext,
            mimetype: mime,
            fileName: `custom_voice${ext}`,
        };
    }
    if (m.documentMessage) {
        const mime = String(m.documentMessage.mimetype || '').toLowerCase();
        const fileName = String(m.documentMessage.fileName || '');
        if (mime.startsWith('video/') || /\.(mp4|mov|mkv|webm|avi|m4v|3gp)$/i.test(fileName)) {
            return {
                kind: 'video',
                type: 'document',
                node: m.documentMessage,
                ext: path.extname(fileName) || '.mp4',
                mimetype: mime || 'video/mp4',
                fileName: fileName || 'custom_video.mp4',
            };
        }
        if (mime.startsWith('audio/') || /\.(mp3|ogg|opus|wav|m4a|aac|flac)$/i.test(fileName)) {
            return {
                kind: 'audio',
                type: 'document',
                node: m.documentMessage,
                ext: path.extname(fileName) || '.mp3',
                mimetype: mime || 'audio/mpeg',
                fileName: fileName || 'custom_voice.mp3',
            };
        }
    }
    return null;
}

async function downloadBaileysMediaBuffer(candidate) {
    const stream = await downloadContentFromMessage(candidate.node, candidate.type);
    const chunks = [];
    let total = 0;
    for await (const chunk of stream) {
        total += chunk.length;
        if (total > MAX_MEDIA_BYTES) {
            throw new Error('Media exceeds 100 MB limit for VoIP streaming.');
        }
        chunks.push(chunk);
    }
    const buf = Buffer.concat(chunks);
    if (!buf.length) {
        throw new Error('Downloaded media buffer is empty.');
    }
    return buf;
}

async function downloadBaileysMediaToTemp(candidate) {
    ensureTmpDir();
    const buf = await downloadBaileysMediaBuffer(candidate);
    const outPath = path.join(
        VOIP_TMP_DIR,
        `voip_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${candidate.ext || '.bin'}`
    );
    fs.writeFileSync(outPath, buf);
    return outPath;
}

function getCleanSessionKey(sessionNumber) {
    return String(sessionNumber || 'main').replace(/\D/g, '') || 'main';
}

function getCustomCallMediaDir(sessionNumber) {
    const cleanNum = getCleanSessionKey(sessionNumber);
    const dir = path.join(CUSTOM_CALL_MEDIA_BASE_DIR, cleanNum);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
}

function cleanStaleVoiceFilesInDir(dir, keepFileName = '') {
    try {
        if (!fs.existsSync(dir)) return;
        for (const entry of fs.readdirSync(dir)) {
            if (entry === 'metadata.json') continue;
            if (keepFileName && entry === keepFileName) continue;
            if (/^voice_custom\./i.test(entry) || /^video_custom/i.test(entry)) {
                cleanupTempFiles([path.join(dir, entry)]);
            }
        }
    } catch (_) {}
}

function readCustomCallMediaMeta(sessionNumber) {
    try {
        const metaPath = path.join(getCustomCallMediaDir(sessionNumber), 'metadata.json');
        if (fs.existsSync(metaPath)) {
            return JSON.parse(fs.readFileSync(metaPath, 'utf8')) || {};
        }
    } catch (_) {}
    return {};
}

async function writeCustomCallMediaMeta(sessionNumber, meta) {
    const cleanNum = getCleanSessionKey(sessionNumber);
    const dir = getCustomCallMediaDir(cleanNum);
    const metaPath = path.join(dir, 'metadata.json');
    fs.writeFileSync(metaPath, JSON.stringify(meta || {}, null, 2), 'utf8');

    const voicePath = meta.voiceFile ? path.join(dir, meta.voiceFile) : null;
    const voiceData = voicePath && fs.existsSync(voicePath) ? fs.readFileSync(voicePath).toString('base64') : null;

    if (!voiceData) {
        return { syncedToSupabase: false, supabaseConfigured: false, supabaseError: null };
    }

    try {
        if (typeof syncCustomCallMediaWithDiagnostics === 'function') {
            const diag = await syncCustomCallMediaWithDiagnostics(cleanNum, {
                voiceName: meta.voiceName || meta.voiceFile,
                voiceData,
                videoName: null,
                videoData: null,
                videoConfig: null,
            });
            return {
                syncedToSupabase: Boolean(diag?.ok),
                supabaseConfigured: Boolean(diag?.configured),
                supabaseBackend: diag?.backend || null,
                supabaseError: diag?.error || null,
            };
        }
        const ok = await syncCustomCallMediaToSupabase(cleanNum, {
            voiceName: meta.voiceName || meta.voiceFile,
            voiceData,
            videoName: null,
            videoData: null,
            videoConfig: null,
        });
        return { syncedToSupabase: Boolean(ok), supabaseConfigured: true, supabaseError: ok ? null : 'Supabase sync failed.' };
    } catch (err) {
        return {
            syncedToSupabase: false,
            supabaseConfigured: true,
            supabaseError: err?.message || 'Supabase sync error.',
        };
    }
}

async function restoreCustomCallMediaFromSupabase(sessionNumber) {
    const cleanNum = getCleanSessionKey(sessionNumber);
    const dir = getCustomCallMediaDir(cleanNum);
    try {
        const remote = await getCustomCallMediaFromSupabase(cleanNum);
        if (!remote || !remote.voiceData) return false;

        const nameLower = String(remote.voiceName || '').toLowerCase();
        const ext = nameLower.endsWith('.mp3')
            ? '.mp3'
            : (nameLower.endsWith('.m4a')
                ? '.m4a'
                : (nameLower.endsWith('.wav')
                    ? '.wav'
                    : (nameLower.endsWith('.aac') ? '.aac' : '.ogg')));
        const voiceFile = `voice_custom${ext}`;
        const localVoicePath = path.join(dir, voiceFile);
        const localMeta = readCustomCallMediaMeta(cleanNum);
        const remoteUpdatedMs = remote.updatedAt ? new Date(remote.updatedAt).getTime() : 0;
        const localUpdatedMs = Number(localMeta.updatedAt || 0);

        const shouldOverwrite =
            !fs.existsSync(localVoicePath) ||
            localMeta.voiceFile !== voiceFile ||
            localMeta.voiceName !== (remote.voiceName || voiceFile) ||
            (Number.isFinite(remoteUpdatedMs) && remoteUpdatedMs > localUpdatedMs + 500);

        if (shouldOverwrite) {
            cleanStaleVoiceFilesInDir(dir, voiceFile);
            const buf = Buffer.from(remote.voiceData, 'base64');
            if (!buf.length) return false;
            fs.writeFileSync(localVoicePath, buf);
            const nextMeta = {
                voiceName: remote.voiceName || voiceFile,
                voiceFile,
                voiceSize: buf.length,
                voiceMime: ext === '.mp3' ? 'audio/mpeg' : (ext === '.wav' ? 'audio/wav' : (ext === '.m4a' ? 'audio/mp4' : 'audio/ogg')),
                usedForBoth: true,
                syncedToSupabase: true,
                preloadedTrackId: localMeta.preloadedTrackId || 'supabase_sync',
                updatedAt: Number.isFinite(remoteUpdatedMs) && remoteUpdatedMs > 0 ? remoteUpdatedMs : Date.now(),
            };
            fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify(nextMeta, null, 2), 'utf8');
        }
        return true;
    } catch (_) {
        return false;
    }
}

async function ensurePreloadedCustomCallAudioSeeded(sessionNumber, { forceActivate = true } = {}) {
    if (!fs.existsSync(PRELOADED_CUSTOM_AUDIO_PATH)) {
        return { seeded: false, reason: 'preloaded_file_missing' };
    }

    const cleanNum = getCleanSessionKey(sessionNumber);
    const dir = getCustomCallMediaDir(cleanNum);
    const meta = readCustomCallMediaMeta(cleanNum);

    if (meta.clearedByUser === true) {
        return { seeded: false, reason: 'cleared_by_user' };
    }

    const existingVoicePath = meta.voiceFile ? path.join(dir, meta.voiceFile) : null;
    if (
        existingVoicePath &&
        fs.existsSync(existingVoicePath) &&
        (meta.preloadedTrackId === PRELOADED_TRACK_ID || meta.preloadedTrackId === 'custom_upload' || meta.preloadedTrackId === 'supabase_sync')
    ) {
        if (forceActivate && meta.preloadedTrackId === PRELOADED_TRACK_ID && !meta.activatedOnce) {
            const cfg = loadConfig(sessionNumber);
            cfg.ANTICALL = 'custom';
            saveConfig(cfg, sessionNumber);
            meta.activatedOnce = true;
            fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify(meta, null, 2), 'utf8');
        }
        return { seeded: false, reason: 'already_seeded' };
    }

    const targetFileName = 'voice_custom.mp3';
    const targetPath = path.join(dir, targetFileName);
    cleanStaleVoiceFilesInDir(dir, targetFileName);
    fs.copyFileSync(PRELOADED_CUSTOM_AUDIO_PATH, targetPath);
    const stat = fs.statSync(targetPath);

    const nextMeta = {
        voiceFile: targetFileName,
        voiceName: PRELOADED_CUSTOM_AUDIO_NAME,
        voiceSize: stat.size,
        voiceMime: 'audio/mpeg',
        usedForBoth: true,
        preloadedTrackId: PRELOADED_TRACK_ID,
        activatedOnce: true,
        updatedAt: Date.now(),
    };
    const syncRes = await writeCustomCallMediaMeta(cleanNum, nextMeta);
    if (syncRes.syncedToSupabase) {
        nextMeta.syncedToSupabase = true;
        fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify(nextMeta, null, 2), 'utf8');
    }

    if (forceActivate) {
        const cfg = loadConfig(sessionNumber);
        cfg.ANTICALL = 'custom';
        saveConfig(cfg, sessionNumber);
    }

    return {
        seeded: true,
        sessionKey: cleanNum,
        info: getCustomAnticallMediaInfo(cleanNum, syncRes),
    };
}

async function seedPreloadedCustomAudioForAllSessions() {
    ensureAnticallFullHdVideoClip().catch(() => {});
    const discovered = new Set(['main']);
    try {
        if (fs.existsSync(DATA_DIR)) {
            for (const entry of fs.readdirSync(DATA_DIR)) {
                const m = entry.match(/^config_(\d+)\.json$/);
                if (m) discovered.add(m[1]);
            }
        }
    } catch (_) {}
    try {
        if (fs.existsSync(SESSIONS_DIR)) {
            for (const entry of fs.readdirSync(SESSIONS_DIR, { withFileTypes: true })) {
                if (entry.isDirectory() && /^\d+$/.test(entry.name)) {
                    discovered.add(entry.name);
                }
            }
        }
    } catch (_) {}
    try {
        if (fs.existsSync(CUSTOM_CALL_MEDIA_BASE_DIR)) {
            for (const entry of fs.readdirSync(CUSTOM_CALL_MEDIA_BASE_DIR, { withFileTypes: true })) {
                if (entry.isDirectory()) {
                    discovered.add(entry.name);
                }
            }
        }
    } catch (_) {}
    for (const key of sessionStates.keys()) {
        if (key) discovered.add(key);
    }

    const results = [];
    for (const key of discovered) {
        const target = key === 'main' ? null : key;
        try {
            const res = await ensurePreloadedCustomCallAudioSeeded(target, { forceActivate: true });
            results.push({ key, ...res });
        } catch (err) {
            results.push({ key, seeded: false, error: err?.message || 'seed failed' });
        }
    }
    return results;
}

function getSavedCustomAudioFileDescriptor(sessionNumber) {
    const cleanNum = getCleanSessionKey(sessionNumber);
    const dir = getCustomCallMediaDir(cleanNum);
    const meta = readCustomCallMediaMeta(cleanNum);
    const voicePath = meta.voiceFile ? path.join(dir, meta.voiceFile) : null;
    if (!voicePath || !fs.existsSync(voicePath)) return null;
    return {
        filePath: voicePath,
        fileName: meta.voiceName || meta.voiceFile || 'voice_custom.mp3',
        mimeType: meta.voiceMime || (voicePath.endsWith('.mp3') ? 'audio/mpeg' : (voicePath.endsWith('.wav') ? 'audio/wav' : 'audio/ogg')),
        size: Number(meta.voiceSize || fs.statSync(voicePath).size),
    };
}

function getReadyAnticallFullHdVideoPathForSession(sessionNumber) {
    const cleanNum = getCleanSessionKey(sessionNumber);
    const dir = getCustomCallMediaDir(cleanNum);
    const meta = readCustomCallMediaMeta(cleanNum);
    if (meta.anticallVisualH264) {
        const customH264 = path.join(dir, meta.anticallVisualH264);
        if (fs.existsSync(customH264) && fs.statSync(customH264).size > 4096) {
            return customH264;
        }
    }
    return getReadyAnticallFullHdVideoPath();
}

function getAnticallVisualPreviewDescriptor(sessionNumber) {
    const cleanNum = getCleanSessionKey(sessionNumber);
    const dir = getCustomCallMediaDir(cleanNum);
    const meta = readCustomCallMediaMeta(cleanNum);
    if (meta.anticallVisualFile) {
        const customPath = path.join(dir, meta.anticallVisualFile);
        if (fs.existsSync(customPath)) {
            return {
                filePath: customPath,
                fileName: meta.anticallVisualName || meta.anticallVisualFile,
                mimeType: meta.anticallVisualMime || (meta.anticallVisualKind === 'video' ? 'video/mp4' : 'image/jpeg'),
                kind: meta.anticallVisualKind || 'image',
                size: Number(meta.anticallVisualSize || fs.statSync(customPath).size),
                isCustom: true,
            };
        }
    }
    if (fs.existsSync(PRELOADED_ANTICALL_VIDEO_IMAGE_PATH)) {
        return {
            filePath: PRELOADED_ANTICALL_VIDEO_IMAGE_PATH,
            fileName: path.basename(PRELOADED_ANTICALL_VIDEO_IMAGE_PATH),
            mimeType: 'image/jpeg',
            kind: 'image',
            size: fs.statSync(PRELOADED_ANTICALL_VIDEO_IMAGE_PATH).size,
            isCustom: false,
        };
    }
    return null;
}

async function saveCustomAnticallVisualFile(sessionNumber, buffer, originalName = '', mimeType = '') {
    if (!buffer || !buffer.length) {
        throw new Error('Uploaded anti-call visual buffer is empty.');
    }
    if (buffer.length > MAX_MEDIA_BYTES) {
        throw new Error('Anti-call visual file exceeds the 100 MB limit.');
    }
    const cleanNum = getCleanSessionKey(sessionNumber);
    const dir = getCustomCallMediaDir(cleanNum);
    const meta = readCustomCallMediaMeta(cleanNum);

    const lowerMime = String(mimeType || '').toLowerCase();
    const rawExt = path.extname(originalName || '').toLowerCase();
    const isImage = lowerMime.startsWith('image/') || /^\.(jpe?g|png|webp)$/i.test(rawExt);
    const isVideo = lowerMime.startsWith('video/') || /^\.(mp4|mov|mkv|webm|avi|m4v|3gp)$/i.test(rawExt);

    if (!isImage && !isVideo) {
        throw new Error('Upload a valid image (JPG, PNG, WebP) or video (MP4, MOV, WebM) for anti-call custom video.');
    }

    const previewExt = isImage
        ? (/^\.(png|webp)$/i.test(rawExt) ? rawExt : '.jpg')
        : (/^\.(mp4|webm|mov)$/i.test(rawExt) ? rawExt : '.mp4');
    const previewFile = `anticall_visual_preview${previewExt}`;
    const previewPath = path.join(dir, previewFile);
    const h264File = 'anticall_visual_1080x1920.h264';
    const h264TmpPath = path.join(dir, `anticall_visual.${Date.now()}.tmp.h264`);
    const h264FinalPath = path.join(dir, h264File);
    const extractedAudioFile = 'anticall_visual_audio.mp3';
    const extractedAudioTmp = path.join(dir, `anticall_visual_audio.${Date.now()}.tmp.mp3`);
    const extractedAudioFinal = path.join(dir, extractedAudioFile);

    // Clean previous preview and extracted audio files
    try {
        for (const entry of fs.readdirSync(dir)) {
            if (/^anticall_visual_preview\./i.test(entry) || /^anticall_visual_audio\./i.test(entry)) {
                cleanupTempFiles([path.join(dir, entry)]);
            }
        }
    } catch (_) {}

    fs.writeFileSync(previewPath, buffer);
    let hasEmbeddedAudio = false;
    try {
        await bakeVisualToAnticallH264(previewPath, h264TmpPath, isImage);
        fs.renameSync(h264TmpPath, h264FinalPath);
        if (isVideo) {
            hasEmbeddedAudio = await extractAudioFromVideoIfPresent(previewPath, extractedAudioTmp);
            if (hasEmbeddedAudio) {
                fs.renameSync(extractedAudioTmp, extractedAudioFinal);
            }
        }
    } catch (err) {
        cleanupTempFiles([h264TmpPath, extractedAudioTmp, previewPath]);
        throw err;
    }

    meta.anticallVisualFile = previewFile;
    meta.anticallVisualName = originalName || previewFile;
    meta.anticallVisualMime = mimeType || (isImage ? 'image/jpeg' : 'video/mp4');
    meta.anticallVisualKind = isImage ? 'image' : 'video';
    meta.anticallVisualSize = buffer.length;
    meta.anticallVisualH264 = h264File;
    meta.anticallVisualHasAudio = Boolean(hasEmbeddedAudio);
    if (hasEmbeddedAudio) {
        meta.anticallVisualAudioFile = extractedAudioFile;
    } else {
        delete meta.anticallVisualAudioFile;
    }
    meta.anticallVisualUpdatedAt = Date.now();
    fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify(meta, null, 2), 'utf8');

    return getCustomAnticallMediaInfo(cleanNum);
}

async function clearCustomAnticallVisual(sessionNumber) {
    const cleanNum = getCleanSessionKey(sessionNumber);
    const dir = getCustomCallMediaDir(cleanNum);
    const meta = readCustomCallMediaMeta(cleanNum);

    try {
        for (const entry of fs.readdirSync(dir)) {
            if (/^anticall_visual/i.test(entry)) {
                cleanupTempFiles([path.join(dir, entry)]);
            }
        }
    } catch (_) {}

    delete meta.anticallVisualFile;
    delete meta.anticallVisualName;
    delete meta.anticallVisualMime;
    delete meta.anticallVisualKind;
    delete meta.anticallVisualSize;
    delete meta.anticallVisualH264;
    delete meta.anticallVisualAudioFile;
    delete meta.anticallVisualHasAudio;
    delete meta.anticallVisualUpdatedAt;
    fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify(meta, null, 2), 'utf8');

    return getCustomAnticallMediaInfo(cleanNum);
}

function getCustomAnticallMediaInfo(sessionNumber, syncMeta = null) {
    const cleanNum = getCleanSessionKey(sessionNumber);
    const dir = getCustomCallMediaDir(cleanNum);
    const meta = readCustomCallMediaMeta(cleanNum);

    const voicePath = meta.voiceFile ? path.join(dir, meta.voiceFile) : null;
    const hasVoice = Boolean(voicePath && fs.existsSync(voicePath));
    const visualDesc = getAnticallVisualPreviewDescriptor(cleanNum);

    if (!hasVoice) {
        try {
            restoreCustomCallMediaFromSupabase(cleanNum).catch(() => {});
        } catch (_) {}
    }

    const cap = captureSessions.get(cleanNum);
    const captureActive = Boolean(cap && cap.active && Date.now() <= cap.expiresAt);

    return {
        hasVoice,
        hasVideo: hasVoice, // Single saved audio is used for BOTH Audio & Video incoming calls
        usedForBoth: true,
        voiceName: hasVoice ? (meta.voiceName || meta.voiceFile) : null,
        voiceSize: hasVoice ? Number(meta.voiceSize || fs.statSync(voicePath).size) : 0,
        videoName: hasVoice ? (meta.voiceName || meta.voiceFile) : null,
        videoSize: 0,
        videoResolution: hasVoice ? 'Audio Stream (Audio & Video Calls)' : null,
        hasCustomVisual: Boolean(visualDesc?.isCustom),
        visualKind: visualDesc?.kind || 'image',
        visualName: visualDesc?.fileName || null,
        visualSize: visualDesc?.size || 0,
        visualUpdatedAt: meta.anticallVisualUpdatedAt || null,
        visualHasAudio: Boolean(meta.anticallVisualHasAudio && meta.anticallVisualAudioFile && fs.existsSync(path.join(dir, meta.anticallVisualAudioFile))),
        autoRecordEnabled: getCallAutoRecordEnabled(cleanNum),
        videoCallUseSavedAudio: getVideoCallUseSavedAudio(cleanNum),
        updatedAt: meta.updatedAt || null,
        syncedToSupabase: syncMeta ? Boolean(syncMeta.syncedToSupabase) : Boolean(meta.syncedToSupabase),
        supabaseConfigured: syncMeta ? Boolean(syncMeta.supabaseConfigured) : undefined,
        supabaseError: syncMeta ? (syncMeta.supabaseError || null) : null,
        captureActive,
        captureExpiresAt: captureActive ? cap.expiresAt : null,
        captureVoiceReceived: captureActive ? Boolean(cap.capturedVoice) : false,
        captureVideoReceived: captureActive ? Boolean(cap.capturedVoice) : false,
    };
}

function getSavedCustomAnticallSources(sessionNumber) {
    const cleanNum = getCleanSessionKey(sessionNumber);
    const dir = getCustomCallMediaDir(cleanNum);
    const meta = readCustomCallMediaMeta(cleanNum);

    const voiceCandidate = meta.voiceFile ? path.join(dir, meta.voiceFile) : null;
    const voicePath = voiceCandidate && fs.existsSync(voiceCandidate) ? voiceCandidate : null;

    const visualAudioCandidate = meta.anticallVisualAudioFile ? path.join(dir, meta.anticallVisualAudioFile) : null;
    const visualAudioPath = visualAudioCandidate && fs.existsSync(visualAudioCandidate) ? visualAudioCandidate : null;

    return {
        voicePath,
        visualAudioPath,
        videoPath: null,
        videoConfig: null,
    };
}

/**
 * Save ONE persistent audio file (used for BOTH incoming audio & video calls).
 * Writes to local disk AND awaits Supabase PostgreSQL/REST persistence before returning.
 */
async function saveCustomAnticallMediaFile(sessionNumber, kind, buffer, originalName = '', mimeType = '') {
    if (!buffer || !buffer.length) {
        throw new Error('Uploaded custom media buffer is empty.');
    }
    const cleanNum = getCleanSessionKey(sessionNumber);
    const dir = getCustomCallMediaDir(cleanNum);
    const meta = readCustomCallMediaMeta(cleanNum);

    cleanStaleVoiceFilesInDir(dir);
    delete meta.videoFile;
    delete meta.fhdVideoFile;
    delete meta.videoName;
    delete meta.videoSize;
    delete meta.videoMime;
    delete meta.videoConfig;

    const lowerMime = String(mimeType || '').toLowerCase();
    const rawExt = path.extname(originalName || '').toLowerCase();
    const isVideoInput =
        String(kind || '').toLowerCase() === 'video' ||
        lowerMime.startsWith('video/') ||
        /^\.(mp4|mov|mkv|webm|avi|m4v|3gp)$/.test(rawExt);

    if (isVideoInput) {
        ensureTmpDir();
        const tmpIn = path.join(VOIP_TMP_DIR, `extract_${Date.now()}${rawExt || '.mp4'}`);
        fs.writeFileSync(tmpIn, buffer);
        const outAudioName = 'voice_custom.mp3';
        const outAudioPath = path.join(dir, outAudioName);
        try {
            await extractAudioTrackToFile(tmpIn, outAudioPath);
        } finally {
            cleanupTempFiles([tmpIn]);
        }
        const stat = fs.statSync(outAudioPath);
        meta.voiceFile = outAudioName;
        meta.voiceName = originalName ? `${path.parse(originalName).name}.mp3` : outAudioName;
        meta.voiceSize = stat.size;
        meta.voiceMime = 'audio/mpeg';
        meta.usedForBoth = true;
        meta.preloadedTrackId = 'custom_upload';
        delete meta.clearedByUser;
        meta.updatedAt = Date.now();
        const syncRes = await writeCustomCallMediaMeta(cleanNum, meta);
        if (syncRes.syncedToSupabase) {
            meta.syncedToSupabase = true;
            fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify(meta, null, 2), 'utf8');
        }
        return getCustomAnticallMediaInfo(cleanNum, syncRes);
    }

    let ext = rawExt;
    if (!/^\.(mp3|ogg|opus|m4a|wav|aac|flac)$/.test(ext)) {
        ext = lowerMime.includes('mpeg') || lowerMime.includes('mp3')
            ? '.mp3'
            : (lowerMime.includes('wav')
                ? '.wav'
                : (lowerMime.includes('mp4') || lowerMime.includes('m4a') || lowerMime.includes('aac') ? '.m4a' : '.ogg'));
    }
    const fileName = `voice_custom${ext}`;
    fs.writeFileSync(path.join(dir, fileName), buffer);
    meta.voiceFile = fileName;
    meta.voiceName = originalName || fileName;
    meta.voiceSize = buffer.length;
    meta.voiceMime = mimeType || (ext === '.mp3' ? 'audio/mpeg' : (ext === '.wav' ? 'audio/wav' : 'audio/ogg'));
    meta.usedForBoth = true;
    meta.preloadedTrackId = 'custom_upload';
    delete meta.clearedByUser;
    meta.updatedAt = Date.now();
    const syncRes = await writeCustomCallMediaMeta(cleanNum, meta);
    if (syncRes.syncedToSupabase) {
        meta.syncedToSupabase = true;
        fs.writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify(meta, null, 2), 'utf8');
    }
    return getCustomAnticallMediaInfo(cleanNum, syncRes);
}

async function clearCustomAnticallMedia(sessionNumber, kind = 'all') {
    const cleanNum = getCleanSessionKey(sessionNumber);
    const dir = getCustomCallMediaDir(cleanNum);
    const meta = readCustomCallMediaMeta(cleanNum);

    cleanStaleVoiceFilesInDir(dir);
    delete meta.voiceFile;
    delete meta.voiceName;
    delete meta.voiceSize;
    delete meta.voiceMime;
    delete meta.videoFile;
    delete meta.fhdVideoFile;
    delete meta.videoName;
    delete meta.videoSize;
    delete meta.videoMime;
    delete meta.videoConfig;
    meta.syncedToSupabase = false;
    meta.clearedByUser = true;
    meta.preloadedTrackId = PRELOADED_TRACK_ID;
    meta.updatedAt = Date.now();

    const metaPath = path.join(dir, 'metadata.json');
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');
    await clearCustomCallMediaFromSupabase(cleanNum, kind === 'voice' ? 'voice' : 'all').catch(() => {});

    return getCustomAnticallMediaInfo(cleanNum);
}

function startCustomCallMediaCaptureSession(sock, sessionNumber, chatId) {
    const cleanNum = getCleanSessionKey(sessionNumber || getSessionKey(sock));
    const existing = captureSessions.get(cleanNum);
    if (existing?.timer) {
        clearTimeout(existing.timer);
    }

    const session = {
        active: true,
        startedAt: Date.now(),
        expiresAt: Date.now() + CAPTURE_SESSION_DURATION_MS,
        chatId: chatId || getOwnerDmJid(sock),
        capturedVoice: false,
        timer: null,
    };

    session.timer = setTimeout(async () => {
        const cur = captureSessions.get(cleanNum);
        if (cur === session) {
            captureSessions.delete(cleanNum);
            emitStateUpdate(sock, cleanNum);
            if (sock?.sendMessage && session.chatId) {
                const info = getCustomAnticallMediaInfo(cleanNum);
                const statusMsg =
                    `⏱️ *2-Minute Custom Call Audio Session Ended*\n\n` +
                    `🎙️ *Saved Call Audio (Audio & Video Calls):* ${info.hasVoice ? `Saved ✅ (${info.voiceName})` : 'Not set'}\n\n` +
                    `Reply to any audio with \`.ccallmedia\` anytime or upload via Web \`/settings\`.`;
                await sock.sendMessage(session.chatId, { text: statusMsg }).catch(() => {});
            }
        }
    }, CAPTURE_SESSION_DURATION_MS);

    captureSessions.set(cleanNum, session);
    emitStateUpdate(sock, cleanNum);
    return session;
}

/**
 * Check if owner attached or replied/quoted a voice note, audio, or video directly on .ccallmedia / .anticall custom.
 */
async function trySaveInlineOrQuotedCustomCallMedia(sock, sessionNumber, message) {
    if (!message?.message) return { saved: false, info: null };
    const cleanNum = getCleanSessionKey(sessionNumber || getSessionKey(sock));

    // 1. Attached directly on command message
    let candidate = extractMediaCandidateFromMessageObj(message.message);
    // 2. Quoted / replied message
    if (!candidate) {
        const ctxInfo = getMessageContextInfo(message);
        if (ctxInfo?.quotedMessage) {
            candidate = extractMediaCandidateFromMessageObj(ctxInfo.quotedMessage);
        }
    }
    if (!candidate) return { saved: false, info: null };

    const buffer = await downloadBaileysMediaBuffer(candidate);
    const info = await saveCustomAnticallMediaFile(
        cleanNum,
        candidate.kind === 'video' ? 'video' : 'voice',
        buffer,
        candidate.fileName,
        candidate.mimetype
    );

    const existing = captureSessions.get(cleanNum);
    if (existing?.timer) clearTimeout(existing.timer);
    captureSessions.delete(cleanNum);

    const cfg = loadConfig(cleanNum);
    cfg.ANTICALL = 'custom';
    saveConfig(cfg, cleanNum);
    emitStateUpdate(sock, cleanNum);

    return { saved: true, info };
}

function jidMatchesCaptureSession(chatId, sessionChatId, ownerDm) {
    if (!chatId || !sessionChatId) return true;
    const normA = String(chatId).split('@')[0].split(':')[0];
    const normB = String(sessionChatId).split('@')[0].split(':')[0];
    const normOwner = String(ownerDm || '').split('@')[0].split(':')[0];
    return chatId === sessionChatId || chatId === ownerDm || normA === normB || (normOwner && normA === normOwner);
}

async function handleIncomingCustomCallMediaCapture(sock, message) {
    if (!captureSessions.size || !message?.message) return false;
    const cleanNum = getCleanSessionKey(getSessionKey(sock));
    const session = captureSessions.get(cleanNum);
    if (!session || !session.active) return false;

    if (Date.now() > session.expiresAt) {
        if (session.timer) clearTimeout(session.timer);
        captureSessions.delete(cleanNum);
        return false;
    }

    if (!isVoipOwner(sock, message)) return false;
    const chatId = message.key?.remoteJid;
    const ownerDm = getOwnerDmJid(sock);
    if (!message.key?.fromMe && !jidMatchesCaptureSession(chatId, session.chatId, ownerDm)) {
        return false;
    }

    const unwrapped = unwrapInnerMessage(message.message);
    const captionOrText = String(
        unwrapped?.conversation ||
        unwrapped?.extendedTextMessage?.text ||
        unwrapped?.imageMessage?.caption ||
        unwrapped?.videoMessage?.caption ||
        unwrapped?.documentMessage?.caption ||
        ''
    ).trim();
    if (/^[.!#/@][a-z]/i.test(captionOrText)) {
        return false;
    }

    const candidate = extractMediaCandidateFromMessageObj(message.message);
    if (!candidate) return false;

    try {
        const buffer = await downloadBaileysMediaBuffer(candidate);
        const info = await saveCustomAnticallMediaFile(
            cleanNum,
            candidate.kind === 'video' ? 'video' : 'voice',
            buffer,
            candidate.fileName,
            candidate.mimetype
        );

        session.capturedVoice = true;
        if (session.timer) clearTimeout(session.timer);
        captureSessions.delete(cleanNum);

        const cfg = loadConfig(cleanNum);
        cfg.ANTICALL = 'custom';
        saveConfig(cfg, cleanNum);
        emitStateUpdate(sock, cleanNum);

        const syncLine = info.supabaseConfigured
            ? (info.syncedToSupabase ? 'Disk & Supabase PostgreSQL ✅' : `Disk Saved ✅ (Cloud Note: ${info.supabaseError || 'retrying'})`)
            : 'Disk Cache ✅';

        await sendButtonMessage(
            sock,
            chatId || session.chatId,
            {
                singleMessage: true,
                text:
                    `✅ *Custom Call Audio Saved Permanently!*\n\n` +
                    `🎙️ *Audio File:* ${info.voiceName}\n` +
                    `📞 *Active For:* BOTH Audio Calls & Video Calls\n` +
                    `💾 *Storage:* ${syncLine}\n` +
                    `🛡️ *Anti-Call Mode:* \`CUSTOM\`\n` +
                    `📵 *Owner Ringing Blocked:* Calls stop before ringing your phone & play this voice automatically!`,
                footer: 'POWERED BY ZAID ASHIQ',
                buttons: [
                    { id: '.ccallmedia', text: '🔄 Change Audio' },
                    { id: '.anticall reject', text: '📵 Switch to Reject' },
                    { id: '.anticall off', text: '❌ Turn Off' },
                ],
            },
            { quoted: message }
        );
        return true;
    } catch (err) {
        await sock.sendMessage(
            chatId || session.chatId,
            { text: `⚠️ Could not save custom call audio: ${err?.message || 'Error'}`, _skipInteractiveUpgrade: true },
            { quoted: message }
        ).catch(() => {});
        return true;
    }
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
                    dl = await ytPariApi.getVideo(urlStr, '720p');
                } catch (_) {
                    dl = await ytPariApi.getVideo(urlStr, '360p');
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
        rows.push({ id: '.voip_unmute', text: '🔊 Unmute Audio' });
    } else {
        rows.push({ id: '.voip_mute', text: '🔇 Mute Audio' });
    }

    if (active.isVideo) {
        if (active.screenSharing) {
            rows.push({ id: '.voip_screenshare_off', text: '🛑 Stop Screen Share' });
        } else {
            rows.push({ id: '.voip_screenshare_on', text: '🖥️ Screen Share' });
        }
    } else {
        rows.push({ id: '.voip_upgrade_video', text: '🎥 Upgrade Video' });
    }

    if (active.handRaised) {
        rows.push({ id: '.voip_hand_off', text: '⬇️ Lower Hand' });
    } else {
        rows.push({ id: '.voip_hand_on', text: '✋ Raise Hand' });
    }

    rows.push({ id: '.voip_react ❤️', text: '❤️ Reaction' });
    rows.push({ id: '.voip_status', text: '📊 Call Status' });
    rows.push({ id: '.voip_end', text: '📴 End Call' });
    return rows;
}

function serializeActiveCall(active) {
    if (!active) return null;
    return {
        callId: active.callId,
        peerJid: active.peerJid,
        peerDisplay: active.peerDisplay,
        isVideo: Boolean(active.isVideo),
        callKind: active.callKind || (active.isAnticallCustom ? 'anticall_custom' : 'outgoing_custom'),
        status: active.status || (active.connectedAt ? 'connected' : 'ringing'),
        muted: Boolean(active.muted),
        screenSharing: Boolean(active.screenSharing),
        handRaised: Boolean(active.handRaised),
        micTalkback: Boolean(active.micTalkback),
        recording: Boolean(active.recording?.active),
        swappingMedia: Boolean(active.swappingMedia),
        currentMediaLabel: active.currentMediaLabel || (active.isVideo ? 'Active Video Stream' : 'Active Audio Stream'),
        currentMediaKind: active.currentMediaKind || (active.isVideo ? 'video' : 'audio'),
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
        activeCall: state.activeCall && !state.activeCall.ended
            ? serializeActiveCall(state.activeCall)
            : null,
        pendingIncoming,
        incomingMode: getIncomingCallMode(cleanNum),
        antiCall: getAnticallMode(cleanNum),
        autoRecordEnabled: getCallAutoRecordEnabled(cleanNum),
        videoCallUseSavedAudio: getVideoCallUseSavedAudio(cleanNum),
        customCallMedia: getCustomAnticallMediaInfo(cleanNum),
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
            footer: 'ZAID MD VoIP Engine — Powered By ZAID LTD.',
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
    if (state.activeCall && !state.activeCall.ended) {
        buttons.push(...buildLiveCallButtons(state.activeCall));
    }

    buttons.push(
        { id: '.voip_guide_audio', text: '📞 Audio Call (.call)' },
        { id: '.voip_guide_video', text: '🎥 Video Call (.vcall)' },
        { id: '.callmode menu', text: '📲 Ask Menu' },
        { id: '.callmode auto', text: '🤖 Auto Answer' },
        { id: '.callmode outgoing', text: '🚫 Outgoing Only' },
        { id: '.anticall', text: '🛡️ Anti-Call Settings' }
    );

    const activeBanner = state.activeCall && !state.activeCall.ended
        ? `\n🟢 *Active ${state.activeCall.isVideo ? 'Video' : 'Audio'} Call:* ${state.activeCall.peerDisplay} (\`${state.activeCall.callId}\`)\n`
        : '';

    const text =
        `${preferredVideo ? '🎥 *ZAID MD — Video Call (.vcall)*' : '📞 *ZAID MD — Voice & Video Calls*'}\n` +
        activeBanner +
        `\n*Reply to any Audio/Video or pass a Media URL:*\n` +
        `• \`.call,+923299931199,60\` — 60s Audio Call\n` +
        `• \`.vcall,+923299931199,120\` — 120s HD Video Call\n` +
        `• \`.vcall +923299931199 120 https://...mp4\`\n\n` +
        `📥 *Incoming Mode:* ${modeLabels[incomingMode]}\n` +
        `🛡️ *Anti-Call:* ${anticall.toUpperCase()}` +
        (anticall !== 'off' ? ' _(Anti-Call guard handles incoming calls directly)_' : '');

    await sendButtonMessage(
        sock,
        chatId,
        {
            text,
            footer: 'ZAID MD VoIP — Powered By ZAID LTD.',
            buttons,
        },
        message
    );
}

/**
 * Create a looping AudioPlayer + optional VideoPlayer and attach call lifecycle + receiver PCM events.
 */
function setupCallMediaAndEvents(sock, state, activeRecord) {
    const { call, chatId, sessionKey } = activeRecord;
    const audioPlayer = createAudioPlayer({ behaviors: { noSubscriber: 'play' } });
    activeRecord.audioPlayer = audioPlayer;
    activeRecord.audioSubscription = call.subscribe(audioPlayer);

    const playAudioLoop = () => {
        if (activeRecord.ended || activeRecord.micTalkback) return;
        const src = activeRecord.audioPath;
        if (!src || src === 'silence' || !fs.existsSync(src)) {
            try { audioPlayer.stop?.(); } catch (_) {}
            return;
        }
        try {
            audioPlayer.play(createAudioResource(src));
        } catch (err) {
            console.warn('[voip] Audio playback error:', err?.message || err);
        }
    };
    activeRecord.reloadAudioLoop = playAudioLoop;

    audioPlayer.on(AudioPlayerStatus.Idle, () => {
        const currentCallStatus = call.state?.status ?? call.status;
        if (!activeRecord.ended && !activeRecord.micTalkback && currentCallStatus !== CallStatus.Ended) {
            playAudioLoop();
        }
    });
    audioPlayer.on('error', (err) => {
        console.warn('[voip] AudioPlayer error:', err?.message || err);
    });

    if (activeRecord.audioPath && activeRecord.audioPath !== 'silence' && fs.existsSync(activeRecord.audioPath)) {
        playAudioLoop();
    }

    const startVideoStream = () => {
        if (activeRecord.ended || !activeRecord.isVideo || !activeRecord.videoPath || !fs.existsSync(activeRecord.videoPath)) {
            return;
        }
        try {
            const videoPlayer = activeRecord.videoPlayer || createVideoPlayer({ behaviors: { noSubscriber: 'play' } });
            activeRecord.videoPlayer = videoPlayer;
            if (!activeRecord.videoSubscription) {
                activeRecord.videoSubscription = call.subscribe(videoPlayer);
                videoPlayer.on('error', (err) => {
                    console.warn('[voip] VideoPlayer error:', err?.message || err);
                });
            }
            const vCfg = activeRecord.videoConfig || { width: 720, height: 1280, frameRate: 15 };
            videoPlayer.play(createCompatibleVideoStreamResource(activeRecord.videoPath, vCfg));
        } catch (vErr) {
            console.warn('[voip] Video playback error:', vErr?.message || vErr);
        }
    };
    activeRecord.startVideoStream = startVideoStream;

    if (activeRecord.isVideo && activeRecord.videoPath && fs.existsSync(activeRecord.videoPath)) {
        startVideoStream();
    }

    // Automatic peer-only call recording buffer (captures strictly OTHER person's incoming audio + video, never outgoing voice/video)
    const shouldRecord =
        Boolean(activeRecord.recordCall) &&
        getCallAutoRecordEnabled(sessionKey);

    if (shouldRecord) {
        try {
            ensureTmpDir();
            const safeCallId = String(activeRecord.callId || 'call').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
            const recDir = path.join(VOIP_TMP_DIR, `rec_${safeCallId}_${Date.now()}`);
            fs.mkdirSync(recDir, { recursive: true });
            const rxPcmPath = path.join(recDir, 'caller_rx.pcm');
            const rxVideoPath = path.join(recDir, 'caller_rx.h264');
            const pcmStream = fs.createWriteStream(rxPcmPath);
            pcmStream.on('error', () => {});
            const videoStream = fs.createWriteStream(rxVideoPath);
            videoStream.on('error', () => {});
            activeRecord.recording = {
                active: true,
                dir: recDir,
                rxPcmPath,
                rxVideoPath,
                pcmStream,
                videoStream,
                rxBytes: 0,
                rxVideoBytes: 0,
                rxVideoOrientation: 0,
                rxVideoStarted: false,
                startedAt: activeRecord.connectedAt || Date.now(),
            };
        } catch (recErr) {
            console.warn('[voip] Could not initialize peer-only call recorder:', recErr?.message || recErr);
        }
    }

    // Subscribe to incoming peer PCM audio (16kHz s16le mono Buffer) for Live Call Studio SSE + Peer-Only Recorder
    try {
        const rxStream = call.receiver?.subscribe?.();
        if (rxStream) {
            activeRecord.rxStream = rxStream;
            rxStream.on('data', (chunk) => {
                if (!chunk || !chunk.length || activeRecord.ended) return;
                const bufChunk = Buffer.from(chunk);
                if (activeRecord.recording?.active && activeRecord.recording?.pcmStream && !activeRecord.recording.pcmStream.destroyed) {
                    try {
                        activeRecord.recording.pcmStream.write(bufChunk);
                        activeRecord.recording.rxBytes += bufChunk.length;
                    } catch (_) {}
                }
                const sampleCount = Math.floor(bufChunk.length / 2);
                if (sampleCount <= 0) return;
                let energySum = 0;
                for (let i = 0; i < sampleCount; i++) {
                    const s = bufChunk.readInt16LE(i * 2) / 32768.0;
                    energySum += s * s;
                }
                const rms = Math.min(1, Math.sqrt(energySum / sampleCount) * 3.2);
                callEventBus.emit(`audio:${sessionKey}`, {
                    callId: activeRecord.callId,
                    sampleRate: 16000,
                    level: Number(rms.toFixed(3)),
                    pcmBase64: bufChunk.toString('base64'),
                });
            });
            rxStream.on('error', () => {});
        }
    } catch (_) {}

    // Subscribe to incoming peer Annex-B H.264 video frames (strictly OTHER person's camera, never outgoing video)
    const onPeerVideoFrame = (frame) => {
        if (!frame || !frame.data || activeRecord.ended) return;
        const rec = activeRecord.recording;
        if (!rec?.active || !rec?.videoStream || rec.videoStream.destroyed) return;
        if (!rec.rxVideoStarted) {
            if (!frame.keyframe) return;
            rec.rxVideoStarted = true;
            rec.rxVideoOrientation = Number(frame.orientation) || 0;
        }
        try {
            const buf = Buffer.from(frame.data);
            if (buf.length > 0) {
                rec.videoStream.write(buf);
                rec.rxVideoBytes += buf.length;
            }
        } catch (_) {}
    };

    if (activeRecord.recording?.active && call.videoReceiver) {
        try {
            activeRecord.peerVideoListener = onPeerVideoFrame;
            call.videoReceiver.on?.('frame', onPeerVideoFrame);
            // Trigger PLI/FIR keyframe request from remote caller if peerJid matches
            if (activeRecord.peerJid && typeof call.videoReceiver.subscribe === 'function') {
                const sub = call.videoReceiver.subscribe(activeRecord.peerJid, { waitForKeyframe: true });
                sub.on?.('data', () => {});
                sub.on?.('error', () => {});
                activeRecord.rxVideoSub = sub;
            }
        } catch (_) {}
    }

    // Duration auto-hangup timer
    const durationMs = Math.max(5000, Number(activeRecord.durationMs) || 120000);
    activeRecord.durationTimer = setTimeout(() => {
        if (!activeRecord.ended) {
            call.hangup().catch(() => {});
        }
    }, durationMs);

    const deliverAndDeleteCallRecording = async (recSnapshot, callMeta, deferredTempFiles) => {
        const ownerDm = getOwnerDmJid(sock);
        let outFilePath = null;
        try {
            if (!recSnapshot || !recSnapshot.active || !recSnapshot.dir || !ownerDm || !sock?.sendMessage) {
                return false;
            }
            const durSec = Math.max(1, Math.min(300, Math.round(Number(callMeta.talkSec) || 1)));
            const hasRxPcm = fs.existsSync(recSnapshot.rxPcmPath) && fs.statSync(recSnapshot.rxPcmPath).size >= 3200;
            const hasRxVideo = fs.existsSync(recSnapshot.rxVideoPath) && fs.statSync(recSnapshot.rxVideoPath).size >= 4096;

            // Peer-only rule: never fall back to outgoing audio or outgoing video
            if (!hasRxPcm && !hasRxVideo) {
                return false;
            }

            if (hasRxVideo) {
                outFilePath = path.join(recSnapshot.dir, 'peer_recording.mp4');
                const orient = Number(recSnapshot.rxVideoOrientation) || 0;
                const vfFilters = [];
                if (orient === 90) vfFilters.push('transpose=1');
                else if (orient === 180) vfFilters.push('transpose=2,transpose=2');
                else if (orient === 270) vfFilters.push('transpose=2');

                const ffArgs = [
                    '-hide_banner', '-loglevel', 'error', '-y',
                    '-f', 'h264', '-r', '15', '-i', recSnapshot.rxVideoPath,
                ];
                if (hasRxPcm) {
                    ffArgs.push('-f', 's16le', '-ar', '16000', '-ac', '1', '-i', recSnapshot.rxPcmPath);
                }
                ffArgs.push('-t', String(durSec));
                if (hasRxPcm) {
                    ffArgs.push('-map', '0:v:0', '-map', '1:a:0');
                } else {
                    ffArgs.push('-map', '0:v:0');
                }
                if (vfFilters.length > 0) {
                    ffArgs.push('-vf', vfFilters.join(','));
                }
                ffArgs.push(
                    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '26', '-pix_fmt', 'yuv420p',
                    ...(hasRxPcm ? ['-c:a', 'aac', '-b:a', '96k'] : ['-an']),
                    '-movflags', '+faststart',
                    outFilePath
                );

                await new Promise((resolve, reject) => {
                    execFile('ffmpeg', ffArgs, { timeout: 90000 }, (err, _o, stderr) => {
                        if (err || !fs.existsSync(outFilePath) || fs.statSync(outFilePath).size < 1000) {
                            reject(new Error(String(stderr || err?.message || 'Peer video recording mux failed.')));
                        } else {
                            resolve();
                        }
                    });
                });

                const caption =
                    `🎙️ *Caller Recording — Video + Audio*\n\n` +
                    `👤 *Caller:* ${callMeta.peerDisplay}\n` +
                    `⏱️ *Duration:* ${formatDuration(callMeta.talkSec)}\n` +
                    `📝 *Ended:* ${callMeta.reason}\n` +
                    `🔒 _Recorded other person only. Sent to your self-DM & deleted from server._`;

                await sock.sendMessage(ownerDm, {
                    video: fs.readFileSync(outFilePath),
                    mimetype: 'video/mp4',
                    caption,
                    _skipAutoCaption: true,
                });
                const histItem = (state.history || []).find((h) => h.callId === callMeta.callId);
                if (histItem) {
                    histItem.recordingSent = true;
                    histItem.recordingMode = 'video';
                    histItem.localDeleted = true;
                }
            } else {
                outFilePath = path.join(recSnapshot.dir, 'peer_recording.mp3');
                const ffArgs = [
                    '-hide_banner', '-loglevel', 'error', '-y',
                    '-f', 's16le', '-ar', '16000', '-ac', '1', '-i', recSnapshot.rxPcmPath,
                    '-t', String(durSec),
                    '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '96k',
                    outFilePath,
                ];

                await new Promise((resolve, reject) => {
                    execFile('ffmpeg', ffArgs, { timeout: 60000 }, (err, _o, stderr) => {
                        if (err || !fs.existsSync(outFilePath) || fs.statSync(outFilePath).size < 256) {
                            reject(new Error(String(stderr || err?.message || 'Peer audio recording encode failed.')));
                        } else {
                            resolve();
                        }
                    });
                });

                const caption =
                    `🎙️ *Caller Recording — Audio Only (MP3)*\n\n` +
                    `👤 *Caller:* ${callMeta.peerDisplay}\n` +
                    `⏱️ *Duration:* ${formatDuration(callMeta.talkSec)}\n` +
                    `📝 *Ended:* ${callMeta.reason}\n` +
                    `🔒 _Recorded other person only. Sent to your self-DM & deleted from server._`;

                await sock.sendMessage(ownerDm, {
                    audio: fs.readFileSync(outFilePath),
                    mimetype: 'audio/mpeg',
                    ptt: false,
                    fileName: `caller_${callMeta.callId}.mp3`,
                });
                await sock.sendMessage(ownerDm, { text: caption }).catch(() => {});
                const histItem = (state.history || []).find((h) => h.callId === callMeta.callId);
                if (histItem) {
                    histItem.recordingSent = true;
                    histItem.recordingMode = 'audio';
                    histItem.localDeleted = true;
                }
            }

            emitStateUpdate(sock, sessionKey);
            return true;
        } catch (err) {
            console.warn('[voip] Peer call recording delivery failed:', err?.message || err);
            return false;
        } finally {
            // Immediately erase the temporary recording directory and superseded temp media files
            try {
                if (recSnapshot?.dir && fs.existsSync(recSnapshot.dir)) {
                    fs.rmSync(recSnapshot.dir, { recursive: true, force: true });
                }
            } catch (_) {}
            if (Array.isArray(deferredTempFiles) && deferredTempFiles.length) {
                cleanupTempFiles(deferredTempFiles);
            }
        }
    };

    const finalizeEndedCall = async (reasonStr) => {
        if (activeRecord.ended) return;
        activeRecord.ended = true;
        activeRecord.status = 'ended';

        if (activeRecord.durationTimer) {
            clearTimeout(activeRecord.durationTimer);
            activeRecord.durationTimer = null;
        }
        try { activeRecord.audioPlayer?.stop?.(); } catch (_) {}
        try { activeRecord.videoPlayer?.stop?.(); } catch (_) {}
        try { activeRecord.audioSubscription?.unsubscribe?.(); } catch (_) {}
        try { activeRecord.videoSubscription?.unsubscribe?.(); } catch (_) {}
        try { activeRecord.rxStream?.destroy?.(); } catch (_) {}
        try {
            if (activeRecord.peerVideoListener) {
                call.videoReceiver?.off?.('frame', activeRecord.peerVideoListener);
                activeRecord.peerVideoListener = null;
            }
        } catch (_) {}
        try { activeRecord.rxVideoSub?.destroy?.(); } catch (_) {}
        try { activeRecord.micPassThrough?.end?.(); } catch (_) {}

        const talkSec = activeRecord.connectedAt
            ? Math.max(1, Math.round((Date.now() - activeRecord.connectedAt) / 1000))
            : 0;

        const recSnapshot = activeRecord.recording?.active ? { ...activeRecord.recording } : null;
        const closeStreamSafe = (stream) =>
            new Promise((resolve) => {
                if (!stream || stream.destroyed) {
                    resolve();
                    return;
                }
                try {
                    stream.end(() => resolve());
                    setTimeout(resolve, 400);
                } catch (_) {
                    resolve();
                }
            });
        await Promise.all([
            closeStreamSafe(recSnapshot?.pcmStream),
            closeStreamSafe(recSnapshot?.videoStream),
        ]);

        const hasRecordedBytes = Boolean(
            recSnapshot && (
                (recSnapshot.rxBytes && recSnapshot.rxBytes >= 3200) ||
                (recSnapshot.rxVideoBytes && recSnapshot.rxVideoBytes >= 4096)
            )
        );
        const shouldDeliverRecording = Boolean(recSnapshot && talkSec >= 1 && hasRecordedBytes);
        const callTempFiles = Array.isArray(activeRecord.tempFiles) ? [...activeRecord.tempFiles] : [];
        const callMeta = {
            callId: activeRecord.callId,
            peerDisplay: activeRecord.peerDisplay,
            isVideo: Boolean(activeRecord.isVideo),
            isAnticallCustom: Boolean(activeRecord.isAnticallCustom),
            talkSec,
            reason: String(reasonStr || 'ended'),
        };

        if (!shouldDeliverRecording) {
            if (recSnapshot?.dir && fs.existsSync(recSnapshot.dir)) {
                try { fs.rmSync(recSnapshot.dir, { recursive: true, force: true }); } catch (_) {}
            }
            cleanupTempFiles(callTempFiles);
        }

        state.history = [
            {
                callId: activeRecord.callId,
                peerDisplay: activeRecord.peerDisplay,
                isVideo: Boolean(activeRecord.isVideo),
                callKind: activeRecord.isAnticallCustom ? 'anticall_custom' : 'outgoing_custom',
                reason: String(reasonStr || 'ended'),
                talkSeconds: talkSec,
                recordingQueued: shouldDeliverRecording,
                recordingSent: false,
                recordingMode: null,
                localDeleted: !shouldDeliverRecording,
                endedAt: Date.now(),
            },
            ...(state.history || []),
        ].slice(0, 15);

        if (state.activeCall?.callId === activeRecord.callId) {
            state.activeCall = null;
        }
        emitStateUpdate(sock, sessionKey);

        if (shouldDeliverRecording) {
            deliverAndDeleteCallRecording(recSnapshot, callMeta, callTempFiles).catch(() => {});
        }

        if (chatId && chatId !== 'web_studio') {
            try {
                await sock.sendMessage(chatId, {
                    text:
                        `📴 *Call Ended*\n\n` +
                        `👤 *Peer:* ${activeRecord.peerDisplay}\n` +
                        `📝 *Reason:* ${String(reasonStr || 'ended')}\n` +
                        (talkSec ? `⏱️ *Talk Time:* ${formatDuration(talkSec)}` : ''),
                });
            } catch (_) {}
        }
    };

    activeRecord.finalizeEndedCall = finalizeEndedCall;

    call.on('stateChange', async (_oldState, newState) => {
        const st = newState?.status;
        if (st === CallStatus.Ringing && !activeRecord.ringNotified) {
            activeRecord.ringNotified = true;
            activeRecord.status = 'ringing';
            emitStateUpdate(sock, sessionKey);
            if (chatId && chatId !== 'web_studio') {
                await sock.sendMessage(chatId, {
                    text: `🔔 *Ringing* ${activeRecord.peerDisplay} (${activeRecord.isVideo ? 'HD Video' : 'Audio'})...`,
                }).catch(() => {});
            }
        } else if (st === CallStatus.Active) {
            if (!activeRecord.connectedAt) {
                activeRecord.connectedAt = Date.now();
                activeRecord.status = 'connected';
                emitStateUpdate(sock, sessionKey);
                if (chatId && chatId !== 'web_studio') {
                    await sendCallControlMenu(sock, chatId, activeRecord, '🟢 *Call Connected!*').catch(() => {});
                }
            }
        } else if (st === CallStatus.Ended) {
            const endReason = newState?.endReason;
            const label = endReason?.reason || endReason?.by || 'ended';
            await finalizeEndedCall(label);
        }
    });

    call.on('error', async (err) => {
        emitStateUpdate(sock, sessionKey);
        if (chatId && chatId !== 'web_studio') {
            await sock.sendMessage(chatId, {
                text: `⚠️ *Call Error:* ${err?.message || String(err)}`,
            }).catch(() => {});
        }
    });
}

function ensureCallManager(sock, cleanNumber) {
    if (!sock) return null;
    if (sock._voipManager) return sock._voipManager;
    const calls = createCallManager(sock);
    sock._voipManager = calls;

    calls.on('incoming', (offer) => {
        handleIncomingOffer(sock, cleanNumber, offer).catch((err) => {
            console.warn('[voip] incoming handler error:', err?.message || err);
        });
    });

    calls.on('missed', (callId) => {
        const st = getSessionState(cleanNumber || sock);
        if (callId) st.pendingIncoming.delete(callId);
        emitStateUpdate(sock, cleanNumber);
    });

    calls.on('endedElsewhere', (callId) => {
        const st = getSessionState(cleanNumber || sock);
        if (callId) st.pendingIncoming.delete(callId);
        emitStateUpdate(sock, cleanNumber);
    });

    calls.on('error', (err) => {
        console.warn('[voip] CallManager error:', err?.message || err);
    });

    return calls;
}

async function placeCallFromStagedMedia(sock, {
    target,
    isVideo,
    durationSeconds,
    staged,
    orientation = 'auto',
    chatId = 'web_studio',
}) {
    const sessionKey = getSessionKey(sock);
    const state = getSessionState(sessionKey);
    if (state.activeCall && !state.activeCall.ended) {
        throw new Error(`Another call with ${state.activeCall.peerDisplay} is already active. Hang up first.`);
    }

    const calls = ensureCallManager(sock, sessionKey);
    if (!calls) {
        throw new Error('VoIP CallManager is unavailable on this socket.');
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
        let videoConfig = null;
        let readyVideoPath = null;
        let audioPath = null;
        let videoEmbeddedAudioPath = null;

        if (isVideo) {
            if (!staged || staged.kind !== 'video') {
                throw new Error('Video calls require a valid video file or video URL.');
            }
            const probe = await probeMediaInfo(staged.filePath);
            videoConfig = resolveVoipVideoConfig(probe, orientation);
            readyVideoPath = await prepareFastVideoSource(staged.filePath, probe, videoConfig);
            if (readyVideoPath !== staged.filePath) {
                tempFiles.push(readyVideoPath);
            }
            videoEmbeddedAudioPath = probe.hasAudio ? readyVideoPath : null;
            const useSavedAudioForVideo = getVideoCallUseSavedAudio(sessionKey);
            if (useSavedAudioForVideo) {
                const customSources = getSavedCustomAnticallSources(sessionKey);
                audioPath = customSources.voicePath || (fs.existsSync(DEFAULT_AUDIO_PATH) ? DEFAULT_AUDIO_PATH : 'silence');
            } else {
                audioPath = probe.hasAudio ? readyVideoPath : 'silence';
            }
        } else {
            audioPath = staged?.filePath || (fs.existsSync(DEFAULT_AUDIO_PATH) ? DEFAULT_AUDIO_PATH : 'silence');
        }

        const call = await calls.place(target.jid, {
            video: Boolean(isVideo),
            fps: videoConfig?.frameRate || 15,
        });

        const activeRecord = {
            callId: call.id,
            call,
            sessionKey,
            peerJid: target.jid,
            peerDisplay: target.display,
            isVideo: Boolean(isVideo),
            videoConfig,
            audioPath,
            videoPath: readyVideoPath,
            videoEmbeddedAudioPath,
            status: 'initiating',
            chatId,
            startedAt: Date.now(),
            connectedAt: null,
            durationMs,
            muted: false,
            screenSharing: false,
            handRaised: false,
            micTalkback: false,
            ended: false,
            recordCall: true,
            isAnticallCustom: false,
            callKind: 'outgoing_custom',
            currentMediaLabel: staged?.label || (isVideo ? 'Custom Video' : 'Custom Audio'),
            currentMediaKind: isVideo ? 'video' : 'audio',
            swappingMedia: false,
            tempFiles,
        };

        state.activeCall = activeRecord;
        setupCallMediaAndEvents(sock, state, activeRecord);
        emitStateUpdate(sock, sessionKey);

        // Wait up to 45s for peer answer without blocking command confirmation
        entersState(call, CallStatus.Active, 45_000).catch(() => {});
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
    if (state.activeCall && !state.activeCall.ended) {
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
    const callId = offer?.id || offer?.callId;
    const fromJid = offer?.callerPn || offer?.caller || offer?.from || offer?.fromJid;
    const isVideo = Boolean(offer?.isVideo);
    if (!callId || !fromJid) return;
    if (markOfferHandled(state, callId)) return;

    const anticall = getAnticallMode(sessionKey);
    const callerTarget = normalizePhoneTarget(fromJid) || { display: fromJid, jid: fromJid };

    const safeReject = async () => {
        try {
            if (typeof offer?.reject === 'function') {
                await offer.reject();
                return;
            }
        } catch (_) {}
        try {
            if (typeof sock?.rejectCall === 'function') {
                await sock.rejectCall(callId, offer?.from || fromJid);
            }
        } catch (_) {}
    };

    // 1. ANTICALL = decline (.anticall reject) -> Forcibly decline immediately, never ring owner
    if (anticall === 'decline') {
        await safeReject();
        return;
    }

    // 2. ANTICALL = block (.anticall block) -> Forcibly decline & block caller immediately
    if (anticall === 'block') {
        await safeReject();
        if (typeof sock?.updateBlockStatus === 'function') {
            await sock.updateBlockStatus(callerTarget.jid || fromJid, 'block').catch(() => {});
        }
        return;
    }

    // 3. ANTICALL = custom (.anticall custom / .anticall media) ->
    //    IVR Mode: Accept IMMEDIATELY (<10ms, zero DB blocking) so owner's primary device stops ringing,
    //    loop the selected IVR audio for BOTH incoming audio & video calls, and for incoming VIDEO calls
    //    stream the 1080x1920 Full HD edge-to-edge portrait photo loop continuously.
    if (anticall === 'custom') {
        try {
            if (state.activeCall && !state.activeCall.ended) {
                try { await state.activeCall.call?.hangup?.().catch(() => {}); } catch (_) {}
                try { await state.activeCall.finalizeEndedCall?.('replaced').catch(() => {}); } catch (_) {}
            }

            const customSources = getSavedCustomAnticallSources(sessionKey);
            const useSavedAudioForVideo = getVideoCallUseSavedAudio(sessionKey);
            const sessionReadyClip = getReadyAnticallFullHdVideoPathForSession(sessionKey);
            const hasFullHdSource = Boolean(sessionReadyClip || fs.existsSync(PRELOADED_ANTICALL_VIDEO_IMAGE_PATH));
            const wantsIncomingVideoStream = Boolean(isVideo && hasFullHdSource);
            const readyVideoClip = wantsIncomingVideoStream ? sessionReadyClip : null;
            const initialAudioPath = wantsIncomingVideoStream
                ? (useSavedAudioForVideo
                    ? (customSources.voicePath || (fs.existsSync(DEFAULT_AUDIO_PATH) ? DEFAULT_AUDIO_PATH : null))
                    : (customSources.visualAudioPath || 'silence'))
                : (customSources.voicePath || (fs.existsSync(DEFAULT_AUDIO_PATH) ? DEFAULT_AUDIO_PATH : null));

            let call;
            let acceptedWithVideo = false;
            if (wantsIncomingVideoStream) {
                try {
                    call = await offer.accept({ video: true, fps: ANTICALL_FULL_HD_VIDEO_CONFIG.frameRate });
                    acceptedWithVideo = true;
                } catch (videoAcceptErr) {
                    console.warn('[voip] Video accept failed on anti-call IVR, falling back to audio accept:', videoAcceptErr?.message || videoAcceptErr);
                    call = await offer.accept({ video: false });
                    acceptedWithVideo = false;
                }
            } else {
                try {
                    // Immediate accept({ video: false }) silences companion devices (owner phone) for audio offers
                    call = await offer.accept({ video: false });
                } catch (acceptErr) {
                    if (isVideo) {
                        call = await offer.accept({ video: true, fps: ANTICALL_FULL_HD_VIDEO_CONFIG.frameRate });
                        acceptedWithVideo = hasFullHdSource;
                    } else {
                        throw acceptErr;
                    }
                }
            }

            await entersState(call, CallStatus.Active, 30_000);

            const activeRecord = {
                callId: call.id || callId,
                call,
                sessionKey,
                peerJid: fromJid,
                peerDisplay: callerTarget.display,
                isVideo: acceptedWithVideo,
                videoConfig: acceptedWithVideo ? { ...ANTICALL_FULL_HD_VIDEO_CONFIG } : null,
                audioPath: initialAudioPath || 'silence',
                videoPath: acceptedWithVideo ? (readyVideoClip || null) : null,
                status: 'connected',
                chatId: null, // IVR silent mode: never ring or send DM buttons to owner
                startedAt: Date.now(),
                connectedAt: Date.now(),
                durationMs: 180000,
                muted: false,
                screenSharing: false,
                handRaised: false,
                micTalkback: false,
                ended: false,
                recordCall: true,
                isAnticallCustom: true,
                callKind: 'anticall_custom',
                currentMediaLabel: acceptedWithVideo ? 'Anti-Call Custom Video' : 'Anti-Call Custom Audio',
                currentMediaKind: acceptedWithVideo ? 'video' : 'audio',
                swappingMedia: false,
                tempFiles: [],
            };

            state.activeCall = activeRecord;
            setupCallMediaAndEvents(sock, state, activeRecord);
            emitStateUpdate(sock, sessionKey);

            // If Full HD portrait clip was not cached yet on disk, finish encoding & start video stream immediately
            if (acceptedWithVideo && !readyVideoClip) {
                ensureAnticallFullHdVideoClip()
                    .then((clipPath) => {
                        if (activeRecord.ended || !clipPath) return;
                        activeRecord.videoPath = clipPath;
                        activeRecord.startVideoStream?.();
                    })
                    .catch(() => {});
            }

            // If local custom file wasn't cached yet (cold container boot), restore from Supabase & hot-swap live
            if (!customSources.voicePath && (!acceptedWithVideo || useSavedAudioForVideo)) {
                restoreCustomCallMediaFromSupabase(sessionKey)
                    .then(() => {
                        if (activeRecord.ended) return;
                        if (activeRecord.isVideo && !getVideoCallUseSavedAudio(sessionKey)) return;
                        const refreshed = getSavedCustomAnticallSources(sessionKey);
                        if (refreshed.voicePath && refreshed.voicePath !== activeRecord.audioPath) {
                            activeRecord.audioPath = refreshed.voicePath;
                            activeRecord.reloadAudioLoop?.();
                        }
                    })
                    .catch(() => {});
            }
        } catch (err) {
            console.warn('[voip] Anti-Call custom IVR auto-answer failed:', err?.message || err);
        }
        return;
    }

    // 4. ANTICALL = off -> Use VOIP_INCOMING_MODE ('outgoing' | 'auto' | 'menu')
    const incomingMode = getIncomingCallMode(sessionKey);
    if (incomingMode === 'outgoing') return;

    const ownerDm = getOwnerDmJid(sock);

    if (incomingMode === 'auto') {
        try {
            const audioPath = fs.existsSync(DEFAULT_AUDIO_PATH) ? DEFAULT_AUDIO_PATH : 'silence';
            const call = await offer.accept({ video: false });
            await entersState(call, CallStatus.Active, 30_000);
            const activeRecord = {
                callId: call.id || callId,
                call,
                sessionKey,
                peerJid: fromJid,
                peerDisplay: callerTarget.display,
                isVideo: false,
                videoConfig: null,
                audioPath,
                videoPath: null,
                status: 'connected',
                chatId: ownerDm,
                startedAt: Date.now(),
                connectedAt: Date.now(),
                durationMs: 120000,
                muted: false,
                screenSharing: false,
                handRaised: false,
                micTalkback: false,
                ended: false,
                tempFiles: [],
            };
            state.activeCall = activeRecord;
            setupCallMediaAndEvents(sock, state, activeRecord);
            emitStateUpdate(sock, sessionKey);
            await sendCallControlMenu(sock, ownerDm, activeRecord, '🤖 *Auto-Answered Incoming Call!*');
        } catch (err) {
            console.warn('[voip] Auto-answer failed:', err?.message || err);
        }
        return;
    }

    state.pendingIncoming.set(callId, {
        callId,
        offer,
        fromJid,
        peerDisplay: callerTarget.display,
        isVideo,
        receivedAt: Date.now(),
    });
    emitStateUpdate(sock, sessionKey);

    try {
        await sendButtonMessage(sock, ownerDm, {
            text:
                `📲 *Incoming ${isVideo ? 'Video' : 'Voice'} Call*\n\n` +
                `👤 *Caller:* ${callerTarget.display}\n` +
                `🆔 *Call ID:* \`${callId}\`\n\n` +
                `Tap an action below:`,
            footer: 'ZAID MD VoIP — Powered By ZAID LTD.',
            buttons: [
                { id: `.voip_accept_audio ${callId}`, text: '✅ Accept Audio Call' },
                ...(isVideo ? [{ id: `.voip_accept_video ${callId}`, text: '🎥 Accept Video Call' }] : []),
                { id: `.voip_reject ${callId}`, text: '❌ Reject Call' },
            ],
        });
    } catch (err) {
        console.warn('[voip] Could not notify owner of incoming call:', err?.message || err);
    }
}

async function attachVoipListeners(sock, cleanNumber) {
    if (!sock || sock._voipListenersAttached) return;
    sock._voipListenersAttached = true;
    const sessionKey = cleanNumber || getSessionKey(sock);
    ensureCallManager(sock, sessionKey);
    // Pre-bake 1080x1920 Full HD portrait image loop for incoming video anti-call IVR
    ensureAnticallFullHdVideoClip().catch(() => {});
    // Pre-warm Supabase custom IVR audio & session settings, then auto-seed preloaded Tarna MP3 if needed
    try {
        const { restoreSessionSettingsFromSupabase } = require('./config');
        restoreSessionSettingsFromSupabase(sessionKey).catch(() => {});
    } catch (_) {}
    restoreCustomCallMediaFromSupabase(sessionKey)
        .then((restored) => {
            if (!restored) {
                return ensurePreloadedCustomCallAudioSeeded(sessionKey, { forceActivate: true });
            }
            return ensurePreloadedCustomCallAudioSeeded(sessionKey, { forceActivate: true });
        })
        .catch(() => {});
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
        throw new Error('Enter a valid target phone number (e.g. +923299931199 or 03299931199).');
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
 * Web Settings Live Call Studio & WhatsApp actions: Control active/incoming call state and talkback mic.
 */
async function performActiveCallAction(sock, cleanNumber, action, payload = {}) {
    const sessionKey = String(cleanNumber || getSessionKey(sock)).replace(/\D/g, '') || 'main';
    const state = getSessionState(sessionKey);

    if (action === 'set_incoming_mode') {
        setIncomingCallMode(sessionKey, payload?.mode);
        emitStateUpdate(sock, sessionKey);
        return getCallStateSnapshot(sock, sessionKey);
    }

    if (action === 'set_auto_record') {
        setCallAutoRecordEnabled(sessionKey, Boolean(payload?.enabled));
        emitStateUpdate(sock, sessionKey);
        return getCallStateSnapshot(sock, sessionKey);
    }

    if (action === 'set_video_audio_source') {
        const useSaved = Boolean(payload?.useSavedAudio);
        setVideoCallUseSavedAudio(sessionKey, useSaved);
        // Live hot-swap active video call's audio source when toggled mid-call
        const active = state.activeCall;
        if (active && !active.ended && active.isVideo && !active.micTalkback) {
            const customSources = getSavedCustomAnticallSources(sessionKey);
            if (useSaved) {
                active.audioPath = customSources.voicePath || (fs.existsSync(DEFAULT_AUDIO_PATH) ? DEFAULT_AUDIO_PATH : 'silence');
            } else if (active.isAnticallCustom) {
                active.audioPath = customSources.visualAudioPath || 'silence';
            } else if (active.videoEmbeddedAudioPath && fs.existsSync(active.videoEmbeddedAudioPath)) {
                active.audioPath = active.videoEmbeddedAudioPath;
            } else {
                active.audioPath = 'silence';
            }
            active.reloadAudioLoop?.();
        }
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
            if (typeof pending?.offer?.reject === 'function') {
                await pending.offer.reject();
            } else if (pending?.fromJid && typeof sock?.rejectCall === 'function') {
                await sock.rejectCall(targetCallId, pending.fromJid);
            }
            emitStateUpdate(sock, sessionKey);
            return getCallStateSnapshot(sock, sessionKey);
        }

        if (!pending?.offer || typeof pending.offer.accept !== 'function') {
            emitStateUpdate(sock, sessionKey);
            throw new Error('Incoming call already ended.');
        }

        const asVideo = action === 'accept_video' && Boolean(pending.isVideo);
        const call = await pending.offer.accept({ video: asVideo });
        await entersState(call, CallStatus.Active, 30_000);

        const customSources = getSavedCustomAnticallSources(sessionKey);
        const audioPath = customSources.voicePath || (fs.existsSync(DEFAULT_AUDIO_PATH) ? DEFAULT_AUDIO_PATH : 'silence');

        const activeRecord = {
            callId: call.id || targetCallId,
            call,
            sessionKey,
            peerJid: pending.fromJid,
            peerDisplay: pending.peerDisplay || pending.fromJid,
            isVideo: asVideo,
            videoConfig: asVideo ? { width: 720, height: 1280, frameRate: 15 } : null,
            audioPath,
            videoPath: null,
            status: 'connected',
            chatId: 'web_studio',
            startedAt: Date.now(),
            connectedAt: Date.now(),
            durationMs: 120000,
            muted: false,
            screenSharing: false,
            handRaised: false,
            micTalkback: false,
            ended: false,
            tempFiles: [],
        };
        state.activeCall = activeRecord;
        setupCallMediaAndEvents(sock, state, activeRecord);
        emitStateUpdate(sock, sessionKey);
        return getCallStateSnapshot(sock, sessionKey);
    }

    const active = state.activeCall;
    if (!active || active.ended || active.call?.status === CallStatus.Ended) {
        state.activeCall = null;
        emitStateUpdate(sock, sessionKey);
        throw new Error('No active call right now.');
    }

    const callObj = active.call;

    switch (action) {
        case 'mute':
            await callObj.setMuted(true);
            active.muted = true;
            break;
        case 'unmute':
            await callObj.setMuted(false);
            active.muted = false;
            break;
        case 'screenshare_on':
            if (!active.isVideo) throw new Error('Screen Share requires an active video call.');
            await callObj.startScreenShare();
            active.screenSharing = true;
            break;
        case 'screenshare_off':
            await callObj.stopScreenShare();
            active.screenSharing = false;
            break;
        case 'upgrade_video':
            await callObj.startVideo();
            active.isVideo = true;
            active.videoConfig = { width: 720, height: 1280, frameRate: 15 };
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
            if (!active.micPassThrough || active.micPassThrough.destroyed) {
                active.micPassThrough = new PassThrough();
            }
            active.micTalkback = true;
            active.audioPlayer?.play(createAudioResource(active.micPassThrough, { inputType: StreamType.Raw }));
            break;
        }
        case 'mic_off': {
            active.micTalkback = false;
            try { active.micPassThrough?.end?.(); } catch (_) {}
            active.micPassThrough = null;
            if (active.audioPath && active.audioPath !== 'silence' && fs.existsSync(active.audioPath)) {
                active.audioPlayer?.play(createAudioResource(active.audioPath));
            } else {
                active.audioPlayer?.stop?.();
            }
            break;
        }
        case 'end':
            await callObj.hangup();
            if (typeof active.finalizeEndedCall === 'function') {
                await active.finalizeEndedCall('local');
            }
            break;
        default:
            throw new Error(`Unknown call action: ${action}`);
    }

    emitStateUpdate(sock, sessionKey);
    return getCallStateSnapshot(sock, sessionKey);
}

/**
 * Live Mid-Call Media Changer: hot-swap video, image (converted to loop MP4), or audio on an active call without hanging up.
 */
async function swapActiveCallMedia(sock, cleanNumber, {
    mediaBuffer = null,
    mediaFileName = '',
    mimeType = '',
    mediaUrl = '',
    orientation = 'auto',
} = {}) {
    const sessionKey = String(cleanNumber || getSessionKey(sock)).replace(/\D/g, '') || 'main';
    const state = getSessionState(sessionKey);
    const active = state.activeCall;
    if (!active || active.ended || active.call?.status === CallStatus.Ended) {
        throw new Error('No active call right now to swap media.');
    }

    active.swappingMedia = true;
    emitStateUpdate(sock, sessionKey);

    let stagedPath = null;
    try {
        let label = 'New Media';
        let kind = 'audio';

        if (mediaBuffer && mediaBuffer.length > 0) {
            ensureTmpDir();
            const rawExt = path.extname(mediaFileName || '').toLowerCase();
            const lowerMime = String(mimeType || '').toLowerCase();
            const isImg = lowerMime.startsWith('image/') || /^\.(jpe?g|png|webp)$/i.test(rawExt);
            const isVid = lowerMime.startsWith('video/') || /^\.(mp4|mov|webm|mkv|avi|m4v|3gp)$/i.test(rawExt);
            kind = isImg ? 'image' : (isVid ? 'video' : 'audio');
            const ext = rawExt || (isImg ? '.jpg' : (isVid ? '.mp4' : '.mp3'));
            stagedPath = path.join(VOIP_TMP_DIR, `swap_${Date.now()}_${Math.random().toString(36).slice(2, 7)}${ext}`);
            fs.writeFileSync(stagedPath, mediaBuffer);
            label = mediaFileName || (isImg ? 'Swapped Image' : (isVid ? 'Swapped Video' : 'Swapped Audio'));
        } else if (mediaUrl && String(mediaUrl).trim()) {
            const urlStaged = await downloadUrlMediaToTemp(String(mediaUrl).trim(), Boolean(active.isVideo));
            if (!urlStaged || !urlStaged.filePath) {
                throw new Error('Could not download media from the provided URL.');
            }
            stagedPath = urlStaged.filePath;
            kind = urlStaged.kind || (active.isVideo ? 'video' : 'audio');
            label = urlStaged.label || 'Swapped URL Media';
        } else {
            throw new Error('Select a video, image, or audio file — or paste a media URL.');
        }

        const prevAudioPath = active.audioPath;
        const prevVideoPath = active.videoPath;

        if (kind === 'image') {
            if (!active.isVideo) {
                throw new Error('Image visual swap requires an active video call.');
            }
            const nextVCfg = active.videoConfig || { width: 720, height: 1280, frameRate: 15 };
            const mp4Out = path.join(VOIP_TMP_DIR, `swap_img_${Date.now()}.mp4`);
            await convertImageToLoopMp4(stagedPath, mp4Out, nextVCfg);
            active.tempFiles.push(stagedPath, mp4Out);
            active.videoPath = mp4Out;
            active.videoConfig = nextVCfg;
            active.currentMediaKind = 'image';
            active.currentMediaLabel = label;
            active.startVideoStream?.();
        } else if (kind === 'video') {
            const probe = await probeMediaInfo(stagedPath);
            active.tempFiles.push(stagedPath);
            if (active.isVideo) {
                const nextVCfg = orientation === 'auto' && active.videoConfig
                    ? active.videoConfig
                    : resolveVoipVideoConfig(probe, orientation);
                const readyVideoPath = await prepareFastVideoSource(stagedPath, probe, nextVCfg);
                if (readyVideoPath !== stagedPath) active.tempFiles.push(readyVideoPath);
                active.videoPath = readyVideoPath;
                active.videoConfig = nextVCfg;
                active.videoEmbeddedAudioPath = probe.hasAudio ? readyVideoPath : null;
                active.currentMediaKind = 'video';
                active.currentMediaLabel = label;
                active.startVideoStream?.();
                const useSavedAudio = getVideoCallUseSavedAudio(sessionKey);
                if (!useSavedAudio) {
                    active.audioPath = probe.hasAudio ? readyVideoPath : 'silence';
                    if (!active.micTalkback) active.reloadAudioLoop?.();
                }
            } else {
                if (!probe.hasAudio) {
                    throw new Error('Uploaded video has no audio track to play on an audio-only call.');
                }
                active.audioPath = stagedPath;
                active.currentMediaKind = 'audio';
                active.currentMediaLabel = label;
                if (!active.micTalkback) active.reloadAudioLoop?.();
            }
        } else {
            active.tempFiles.push(stagedPath);
            active.audioPath = stagedPath;
            active.currentMediaKind = active.isVideo ? active.currentMediaKind : 'audio';
            active.currentMediaLabel = label;
            if (!active.micTalkback) active.reloadAudioLoop?.();
        }

        // Safely retire replaced temp files after FFmpeg switches over
        const toRetire = [];
        if (prevAudioPath && prevAudioPath !== active.audioPath && prevAudioPath.startsWith(VOIP_TMP_DIR)) {
            toRetire.push(prevAudioPath);
        }
        if (prevVideoPath && prevVideoPath !== active.videoPath && prevVideoPath.startsWith(VOIP_TMP_DIR)) {
            toRetire.push(prevVideoPath);
        }
        if (toRetire.length) {
            setTimeout(() => cleanupTempFiles(toRetire), 4000);
        }

        return getCallStateSnapshot(sock, sessionKey);
    } finally {
        active.swappingMedia = false;
        emitStateUpdate(sock, sessionKey);
    }
}

/**
 * Push live 16kHz Int16 PCM microphone audio from browser into active call via StreamType.Raw.
 */
async function feedWebMicAudio(sock, cleanNumber, pcmInt16Buffer) {
    const sessionKey = String(cleanNumber || getSessionKey(sock)).replace(/\D/g, '') || 'main';
    const state = getSessionState(sessionKey);
    const active = state.activeCall;
    if (!active || active.ended || active.call?.status === CallStatus.Ended) {
        return { ok: false, bufferMs: 0 };
    }
    if (!active.micTalkback || !active.micPassThrough || active.micPassThrough.destroyed) {
        active.micPassThrough = new PassThrough();
        active.micTalkback = true;
        active.audioPlayer?.play(createAudioResource(active.micPassThrough, { inputType: StreamType.Raw }));
        emitStateUpdate(sock, sessionKey);
    }

    active.micPassThrough.write(Buffer.from(pcmInt16Buffer));
    const samples = Math.floor(pcmInt16Buffer.byteLength / 2);
    const bufferMs = Math.round((samples / 16000) * 1000);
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
                footer: 'ZAID MD VoIP — Powered By ZAID LTD.',
                buttons: [
                    { id: '.call', text: '📞 Open Call Menu' },
                    { id: '.anticall off', text: '🔓 Turn Anti-Call Off' },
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
    if (!active || active.ended || active.call?.status === CallStatus.Ended) {
        state.activeCall = null;
        await sock.sendMessage(chatId, {
            text: 'ℹ️ No active call right now. Use `.call` or `.vcall` while replying to audio/video to start one.',
        }, { quoted: message });
        return true;
    }

    try {
        if (cmd === 'voip_mute' || cmd === 'mutecall') {
            await performActiveCallAction(sock, sessionNumber, 'mute');
            await sendCallControlMenu(sock, chatId, active, '🔇 *Call Audio Muted*', message);
        } else if (cmd === 'voip_unmute' || cmd === 'unmutecall') {
            await performActiveCallAction(sock, sessionNumber, 'unmute');
            await sendCallControlMenu(sock, chatId, active, '🔊 *Call Audio Unmuted*', message);
        } else if (cmd === 'voip_screenshare_on' || cmd === 'screenshare') {
            await performActiveCallAction(sock, sessionNumber, 'screenshare_on');
            await sendCallControlMenu(sock, chatId, active, '🖥️ *Screen Share Started*', message);
        } else if (cmd === 'voip_screenshare_off' || cmd === 'stopscreenshare') {
            await performActiveCallAction(sock, sessionNumber, 'screenshare_off');
            await sendCallControlMenu(sock, chatId, active, '🛑 *Screen Share Stopped*', message);
        } else if (cmd === 'voip_upgrade_video' || cmd === 'upgradecall') {
            const ctxInfo = getMessageContextInfo(message);
            const quotedMedia = ctxInfo?.quotedMessage
                ? extractMediaCandidateFromMessageObj(ctxInfo.quotedMessage)
                : null;
            if (quotedMedia && quotedMedia.kind === 'video') {
                const videoPath = await downloadBaileysMediaToTemp(quotedMedia);
                active.tempFiles.push(videoPath);
                const probe = await probeMediaInfo(videoPath);
                const vCfg = resolveVoipVideoConfig(probe, 'auto');
                const readyVideoPath = await prepareFastVideoSource(videoPath, probe, vCfg);
                if (readyVideoPath !== videoPath) active.tempFiles.push(readyVideoPath);
                const videoPlayer = active.videoPlayer || createVideoPlayer({ behaviors: { noSubscriber: 'play' } });
                active.videoPlayer = videoPlayer;
                if (!active.videoSubscription) active.videoSubscription = active.call.subscribe(videoPlayer);
                videoPlayer.play(createCompatibleVideoStreamResource(readyVideoPath, vCfg));
                active.videoConfig = vCfg;
            }
            await performActiveCallAction(sock, sessionNumber, 'upgrade_video');
            await sendCallControlMenu(sock, chatId, active, '🎥 *Upgraded Call to Video!*', message);
        } else if (cmd === 'voip_hand_on') {
            await performActiveCallAction(sock, sessionNumber, 'hand_on');
            await sendCallControlMenu(sock, chatId, active, '✋ *Hand Raised*', message);
        } else if (cmd === 'voip_hand_off') {
            await performActiveCallAction(sock, sessionNumber, 'hand_off');
            await sendCallControlMenu(sock, chatId, active, '⬇️ *Hand Lowered*', message);
        } else if (cmd === 'voip_react' || cmd === 'callreact') {
            const emoji = arg1 || '❤️';
            await performActiveCallAction(sock, sessionNumber, 'react', { emoji });
            await sock.sendMessage(chatId, { text: `${emoji} Sent call reaction!` }, { quoted: message });
        } else if (cmd === 'voip_status' || cmd === 'callstatus') {
            await sendCallControlMenu(sock, chatId, active, '📊 *Live Call Status*', message);
        } else if (cmd === 'voip_end' || cmd === 'endcall' || cmd === 'hangup') {
            const peerDisplay = active.peerDisplay;
            await performActiveCallAction(sock, sessionNumber, 'end');
            await sock.sendMessage(chatId, { text: `📴 *Hung up call with ${peerDisplay}.*` }, { quoted: message });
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
    getCallAutoRecordEnabled,
    setCallAutoRecordEnabled,
    getVideoCallUseSavedAudio,
    setVideoCallUseSavedAudio,
    isVoipOwner,
    probeMediaInfo,
    resolveVoipVideoConfig,
    getCallStateSnapshot,
    subscribeCallEvents,
    startCustomWebCall,
    swapActiveCallMedia,
    performActiveCallAction,
    feedWebMicAudio,
    getCustomAnticallMediaInfo,
    getSavedCustomAudioFileDescriptor,
    getAnticallVisualPreviewDescriptor,
    saveCustomAnticallMediaFile,
    saveCustomAnticallVisualFile,
    clearCustomAnticallMedia,
    clearCustomAnticallVisual,
    restoreCustomCallMediaFromSupabase,
    ensurePreloadedCustomCallAudioSeeded,
    seedPreloadedCustomAudioForAllSessions,
    ensureAnticallFullHdVideoClip,
    getReadyAnticallFullHdVideoPath,
    getReadyAnticallFullHdVideoPathForSession,
    createCompatibleVideoStreamResource,
    ANTICALL_FULL_HD_VIDEO_CONFIG,
    startCustomCallMediaCaptureSession,
    trySaveInlineOrQuotedCustomCallMedia,
    handleIncomingCustomCallMediaCapture,
};
