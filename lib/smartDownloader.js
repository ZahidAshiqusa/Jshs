'use strict';

const dns = require('dns').promises;
const net = require('net');
const path = require('path');

let ruhend = null;
try {
    ruhend = require('ruhend-scraper');
} catch (_) {
    ruhend = null;
}

let ytdl = null;
try {
    ytdl = require('youtubedl-core');
} catch (_) {
    ytdl = null;
}

const MAX_DOWNLOAD_BYTES = 45 * 1024 * 1024; // 45 MB safe cap
const FETCH_TIMEOUT_MS = 25000;

const DIRECT_MEDIA_EXT = /\.(mp4|mov|m4v|webm|mkv|avi|mp3|m4a|ogg|opus|wav|aac|jpg|jpeg|png|webp|gif|pdf|zip|docx?|xlsx?|pptx?|txt)(?:$|[?#])/i;

function isPrivateOrBlockedIp(ip) {
    if (!ip || typeof ip !== 'string') return true;
    const lower = ip.toLowerCase().trim();
    if (lower === '::1' || lower === '0.0.0.0' || lower === '::') return true;
    if (lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('::ffff:')) {
        return isPrivateOrBlockedIp(lower.slice(7));
    }
    if (net.isIPv4(lower)) {
        const parts = lower.split('.').map(Number);
        const [a, b] = parts;
        if (a === 0 || a === 10 || a === 127) return true;
        if (a === 169 && b === 254) return true;
        if (a === 172 && b >= 16 && b <= 31) return true;
        if (a === 192 && b === 168) return true;
        if (a === 100 && b >= 64 && b <= 127) return true;
        if (a >= 224) return true;
        return false;
    }
    return false;
}

async function assertSafePublicUrl(rawUrl) {
    const str = String(rawUrl || '').trim();
    if (!str) throw new Error('Please enter a valid URL.');
    let parsed;
    try {
        parsed = new URL(str);
    } catch (_) {
        throw new Error('Invalid URL format.');
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('Only http:// and https:// links are allowed.');
    }
    const hostname = parsed.hostname.toLowerCase();
    if (!hostname || hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
        throw new Error('Local or private network URLs are not permitted.');
    }
    if (net.isIP(hostname) && isPrivateOrBlockedIp(hostname)) {
        throw new Error('Private IP addresses are not permitted.');
    }
    try {
        const addrs = await dns.lookup(hostname, { all: true });
        if (!addrs.length) throw new Error('Host could not be resolved.');
        for (const entry of addrs) {
            if (isPrivateOrBlockedIp(entry.address)) {
                throw new Error('Resolved address points to a private or restricted network.');
            }
        }
    } catch (err) {
        if (/not permitted|restricted/i.test(err?.message || '')) throw err;
        // DNS failure will also fail cleanly during fetch
    }
    return parsed.toString();
}

function detectPlatform(rawUrl) {
    const str = String(rawUrl || '').trim();
    let host = '';
    try {
        host = new URL(str).hostname.toLowerCase().replace(/^www\./, '');
    } catch (_) {
        return { platform: 'unknown', label: 'Unknown' };
    }
    if (/(^|\.)youtube\.com$|(^|\.)youtu\.be$|(^|\.)music\.youtube\.com$/.test(host)) {
        return { platform: 'youtube', label: 'YouTube' };
    }
    if (/(^|\.)tiktok\.com$|(^|\.)vm\.tiktok\.com$|(^|\.)vt\.tiktok\.com$/.test(host)) {
        return { platform: 'tiktok', label: 'TikTok' };
    }
    if (/(^|\.)instagram\.com$|(^|\.)instagr\.am$/.test(host)) {
        return { platform: 'instagram', label: 'Instagram' };
    }
    if (/(^|\.)facebook\.com$|(^|\.)fb\.watch$|(^|\.)fb\.com$/.test(host)) {
        return { platform: 'facebook', label: 'Facebook' };
    }
    if (/(^|\.)twitter\.com$|(^|\.)x\.com$|(^|\.)t\.co$/.test(host)) {
        return { platform: 'twitter', label: 'X / Twitter' };
    }
    if (/(^|\.)pinterest\.com$|(^|\.)pin\.it$/.test(host)) {
        return { platform: 'pinterest', label: 'Pinterest' };
    }
    if (/(^|\.)snapchat\.com$|(^|\.)t\.snapchat\.com$/.test(host)) {
        return { platform: 'snapchat', label: 'Snapchat' };
    }
    if (DIRECT_MEDIA_EXT.test(str)) {
        return { platform: 'direct', label: 'Direct Media' };
    }
    return { platform: 'direct', label: 'Web Link' };
}

function classifyMimeToMediaType(mimeType = '', url = '') {
    const mime = String(mimeType || '').toLowerCase().split(';')[0].trim();
    if (mime.startsWith('image/')) return mime.includes('webp') ? 'sticker' : 'image';
    if (mime.startsWith('video/')) return 'video';
    if (mime.startsWith('audio/')) return 'audio';
    if (/\.(jpe?g|png|gif)$/i.test(url)) return 'image';
    if (/\.webp$/i.test(url)) return 'image';
    if (/\.(mp4|mov|m4v|webm|mkv)$/i.test(url)) return 'video';
    if (/\.(mp3|m4a|ogg|opus|wav|aac)$/i.test(url)) return 'audio';
    return 'document';
}

function defaultExtForMime(mimeType = '', mediaType = 'document') {
    const m = String(mimeType || '').toLowerCase();
    if (m.includes('png')) return '.png';
    if (m.includes('webp')) return '.webp';
    if (m.includes('gif')) return '.gif';
    if (m.includes('jpeg') || m.includes('jpg')) return '.jpg';
    if (m.includes('mp4')) return '.mp4';
    if (m.includes('webm')) return '.webm';
    if (m.includes('mpeg') || m.includes('mp3')) return '.mp3';
    if (m.includes('ogg') || m.includes('opus')) return '.ogg';
    if (m.includes('wav')) return '.wav';
    if (m.includes('pdf')) return '.pdf';
    if (mediaType === 'image') return '.jpg';
    if (mediaType === 'video') return '.mp4';
    if (mediaType === 'audio') return '.mp3';
    return '.bin';
}

async function fetchMediaBufferSafe(rawUrl) {
    const safeUrl = await assertSafePublicUrl(rawUrl);
    const res = await fetch(safeUrl, {
        redirect: 'follow',
        headers: {
            'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
            'Accept': '*/*',
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (res.url && res.url !== safeUrl) {
        await assertSafePublicUrl(res.url);
    }
    if (!res.ok) {
        throw new Error(`Could not fetch media (HTTP ${res.status}).`);
    }

    const contentLength = Number(res.headers.get('content-length') || 0);
    if (contentLength > MAX_DOWNLOAD_BYTES) {
        throw new Error('Media exceeds the 45 MB limit.');
    }

    const arr = await res.arrayBuffer();
    const buffer = Buffer.from(arr);
    if (buffer.length === 0) {
        throw new Error('Downloaded file was empty.');
    }
    if (buffer.length > MAX_DOWNLOAD_BYTES) {
        throw new Error('Media exceeds the 45 MB limit.');
    }

    const rawMime = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (rawMime === 'text/html') {
        throw new Error('That link returned a webpage instead of a direct media file.');
    }
    const mediaType = classifyMimeToMediaType(rawMime, res.url || safeUrl);
    const mimeType = rawMime && rawMime !== 'application/octet-stream'
        ? rawMime
        : mediaType === 'image' ? 'image/jpeg'
            : mediaType === 'video' ? 'video/mp4'
                : mediaType === 'audio' ? 'audio/mpeg'
                    : 'application/octet-stream';

    let fileName = 'media';
    try {
        const base = path.basename(new URL(res.url || safeUrl).pathname);
        if (base && base !== '/' && base.length <= 80) {
            fileName = base.replace(/[^a-zA-Z0-9._-]/g, '_');
        }
    } catch (_) {}
    if (!path.extname(fileName)) {
        fileName += defaultExtForMime(mimeType, mediaType);
    }

    return {
        buffer,
        mimeType,
        mediaType: mediaType === 'sticker' ? 'image' : mediaType,
        fileName,
        size: buffer.length,
        resolvedUrl: res.url || safeUrl,
    };
}

function pickFirstUrl(candidates) {
    for (const item of candidates) {
        if (typeof item === 'string' && /^https?:\/\//i.test(item.trim())) {
            return item.trim();
        }
        if (item && typeof item === 'object') {
            for (const key of ['url', 'hd', 'sd', 'nowm', 'wm', 'download_url', 'video', 'audio', 'image', 'link']) {
                const v = item[key];
                if (typeof v === 'string' && /^https?:\/\//i.test(v.trim())) {
                    return v.trim();
                }
            }
        }
    }
    return '';
}

async function resolvePlatformMedia(rawUrl, preferredFormat = 'auto') {
    const safeUrl = await assertSafePublicUrl(rawUrl);
    const info = detectPlatform(safeUrl);
    const format = preferredFormat === 'audio' ? 'audio' : 'video';

    if (info.platform === 'direct') {
        const media = await fetchMediaBufferSafe(safeUrl);
        return {
            ok: true,
            platform: info.platform,
            platformLabel: info.label,
            title: media.fileName,
            downloadUrl: media.resolvedUrl,
            ...media,
        };
    }

    let extractedUrl = '';
    let title = `${info.label} Media`;
    let forcedMediaType = format === 'audio' ? 'audio' : null;

    if (ruhend) {
        try {
            if (info.platform === 'tiktok' && typeof ruhend.ttdl === 'function') {
                const data = await ruhend.ttdl(safeUrl);
                title = data?.title || title;
                extractedUrl = format === 'audio'
                    ? pickFirstUrl([data?.audio, data?.music, data?.video])
                    : pickFirstUrl([data?.video, data?.nowm, data?.hd, data?.sd, data?.audio]);
            } else if (info.platform === 'instagram' && typeof ruhend.igdl === 'function') {
                const data = await ruhend.igdl(safeUrl);
                const list = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [data];
                extractedUrl = pickFirstUrl(list);
                title = data?.title || 'Instagram Media';
            } else if (info.platform === 'facebook' && typeof ruhend.fbdl === 'function') {
                const data = await ruhend.fbdl(safeUrl);
                const list = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [data];
                extractedUrl = pickFirstUrl(list);
                title = data?.title || 'Facebook Media';
            } else if (info.platform === 'twitter' && typeof ruhend.twitter === 'function') {
                const data = await ruhend.twitter(safeUrl);
                const list = Array.isArray(data?.media) ? data.media : Array.isArray(data?.data) ? data.data : [data];
                extractedUrl = pickFirstUrl(list);
                title = data?.title || data?.description || 'X Media';
            }
        } catch (_) {}
    }

    if (!extractedUrl && info.platform === 'youtube' && ytdl) {
        try {
            const meta = await ytdl.getInfo(safeUrl);
            title = meta?.videoDetails?.title || title;
            const chosen = format === 'audio'
                ? ytdl.chooseFormat(meta.formats, { quality: 'highestaudio', filter: 'audioonly' })
                : ytdl.chooseFormat(meta.formats, { quality: 'highest', filter: 'audioandvideo' });
            extractedUrl = chosen?.url || '';
        } catch (_) {}
    }

    if (!extractedUrl) {
        // Fallback: check if the URL itself serves direct media
        try {
            const direct = await fetchMediaBufferSafe(safeUrl);
            return {
                ok: true,
                platform: info.platform,
                platformLabel: info.label,
                title: direct.fileName,
                downloadUrl: direct.resolvedUrl,
                ...direct,
            };
        } catch (_) {
            throw new Error(`Could not extract downloadable media from ${info.label}. Try a direct media URL or another link.`);
        }
    }

    const media = await fetchMediaBufferSafe(extractedUrl);
    return {
        ok: true,
        platform: info.platform,
        platformLabel: info.label,
        title: String(title).slice(0, 120),
        downloadUrl: media.resolvedUrl,
        ...media,
        mediaType: forcedMediaType || media.mediaType,
    };
}

module.exports = {
    detectPlatform,
    assertSafePublicUrl,
    isPrivateOrBlockedIp,
    fetchMediaBufferSafe,
    resolvePlatformMedia,
    MAX_DOWNLOAD_BYTES,
};
