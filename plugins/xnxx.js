'use strict';

// Meta-style Swipeable Album Search & Audio/Video Downloader for .xnxx
const axios = require('axios');
const cheerio = require('cheerio');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { sendButtonMessage } = require('../lib/buttonHelper');
const { sendFlowInputPrompt } = require('../lib/flowInputHelper');
const { getMenuImageBuffer } = require('../lib/menuMediaService');
const { readRandomBrandImage } = require('../lib/imagePicker');
const { bot } = require('../lib/pluginLoader');

const BASE_HOST = 'https://www.xnxx.com';
const MAX_RESULTS = 8;
const MAX_MEDIA_BYTES = 60 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 400;

const ALLOWED_MEDIA_HOST_PATTERNS = [
    /(^|\.)xnxx\.com$/i,
    /(^|\.)xnxx-cdn\.com$/i,
    /(^|\.)xvideos\.com$/i,
    /(^|\.)xvideos-cdn\.com$/i,
    /(^|\.)cdn77\.org$/i,
    /(^|\.)gold-cdn\.com$/i,
    /(^|\.)xvideos-cdn\.net$/i,
];

const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

// Short-ID in-memory cache so button callback payloads stay compact & safe
const xnxxCache = new Map();

function isSafeHttpUrl(rawUrl, requireAllowedHost = false) {
    try {
        const parsed = new URL(String(rawUrl || ''));
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
        const host = parsed.hostname.toLowerCase();
        if (
            host === 'localhost' ||
            host === '127.0.0.1' ||
            host === '::1' ||
            host.startsWith('10.') ||
            host.startsWith('192.168.') ||
            host.startsWith('169.254.') ||
            /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
        ) {
            return false;
        }
        if (requireAllowedHost) {
            return ALLOWED_MEDIA_HOST_PATTERNS.some((rx) => rx.test(host));
        }
        return true;
    } catch (_) {
        return false;
    }
}

function storeResult(meta) {
    const id = crypto.randomBytes(4).toString('hex');
    xnxxCache.set(id, { ...meta, id, cachedAt: Date.now() });
    if (xnxxCache.size > MAX_CACHE_ENTRIES) {
        const oldestKey = xnxxCache.keys().next().value;
        xnxxCache.delete(oldestKey);
    }
    return id;
}

function getRawCommandText(message) {
    let m = message?.message || {};
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    if (m.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson) {
        try {
            const p = JSON.parse(m.interactiveResponseMessage.nativeFlowResponseMessage.paramsJson);
            const val = p.id || p.selectedRowId || p.selectedId || p.display_text || p.title;
            if (val) return String(val).trim();
        } catch (_) {}
    }
    return (
        m.conversation ||
        m.extendedTextMessage?.text ||
        m.imageMessage?.caption ||
        m.videoMessage?.caption ||
        m.buttonsResponseMessage?.selectedButtonId ||
        m.buttonsResponseMessage?.selectedDisplayText ||
        m.listResponseMessage?.singleSelectReply?.selectedRowId ||
        ''
    ).trim();
}

function getFallbackThumb(sessionNumber = null) {
    try {
        const buf = getMenuImageBuffer(sessionNumber);
        if (Buffer.isBuffer(buf) && buf.length > 0) return buf;
    } catch (_) {}
    try {
        const brand = readRandomBrandImage();
        if (Buffer.isBuffer(brand) && brand.length > 0) return brand;
    } catch (_) {}
    return null;
}

async function fetchThumbBuffer(url, sessionNumber = null) {
    if (isSafeHttpUrl(url, true)) {
        try {
            const res = await axios.get(url, {
                responseType: 'arraybuffer',
                timeout: 6500,
                maxContentLength: 6 * 1024 * 1024,
                headers: { 'User-Agent': USER_AGENT, Referer: `${BASE_HOST}/` },
            });
            const buf = Buffer.from(res.data);
            if (buf.length > 256) return buf;
        } catch (_) {}
    }
    return getFallbackThumb(sessionNumber);
}

async function searchXnxx(query, limit = MAX_RESULTS) {
    const searchUrl = `${BASE_HOST}/search/${encodeURIComponent(query)}`;
    const res = await axios.get(searchUrl, {
        timeout: 15000,
        headers: {
            'User-Agent': USER_AGENT,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
        },
    });

    const $ = cheerio.load(String(res.data || ''));
    const results = [];
    const seen = new Set();

    $('.mozaique .thumb-block, div[id^="video_"]').each((_, el) => {
        if (results.length >= limit) return false;
        const block = $(el);
        const linkEl = block.find('.thumb-under a[href^="/video-"]').first().length
            ? block.find('.thumb-under a[href^="/video-"]').first()
            : block.find('a[href^="/video-"]').first();

        const href = linkEl.attr('href');
        if (!href) return;
        const fullUrl = `${BASE_HOST}${href.startsWith('/') ? '' : '/'}${href}`;
        if (!isSafeHttpUrl(fullUrl, true) || seen.has(fullUrl)) return;
        seen.add(fullUrl);

        const title =
            linkEl.attr('title') ||
            linkEl.text().trim() ||
            block.find('p.title a').first().text().trim() ||
            'Video Result';

        const imgEl = block.find('.thumb img, img').first();
        const thumb =
            imgEl.attr('data-src') ||
            imgEl.attr('src') ||
            '';

        const metaText = block.find('p.metadata').text().replace(/\s+/g, ' ').trim();
        const durationMatch = metaText.match(/(\d+(?:min|sec|h(?:\s*\d+min)?)|\d{1,2}:\d{2})/i);
        const viewsMatch = metaText.match(/([\d.,]+[kmb]?)\s*(?:\d+%)?/i);
        const duration = durationMatch ? durationMatch[1] : 'N/A';
        const views = viewsMatch ? viewsMatch[1] : '';

        results.push({
            title: title.replace(/\s+/g, ' ').trim().slice(0, 120),
            url: fullUrl,
            thumbnail: thumb,
            duration,
            views,
        });
    });

    return results;
}

async function resolveVideoStreamUrl(pageUrl) {
    if (!isSafeHttpUrl(pageUrl, true)) {
        throw new Error('Invalid or unsupported video page URL');
    }

    const res = await axios.get(pageUrl, {
        timeout: 15000,
        headers: {
            'User-Agent': USER_AGENT,
            Referer: `${BASE_HOST}/`,
        },
    });
    const html = String(res.data || '');

    const highMatch = html.match(/html5player\.setVideoUrlHigh\(['"]([^'"]+)['"]\)/i);
    const lowMatch = html.match(/html5player\.setVideoUrlLow\(['"]([^'"]+)['"]\)/i);
    const titleMatch = html.match(/html5player\.setVideoTitle\(['"]([^'"]+)['"]\)/i);

    const lowUrl = lowMatch?.[1] || null;
    const highUrl = highMatch?.[1] || null;
    const chosenUrl = lowUrl || highUrl;

    if (!chosenUrl || !isSafeHttpUrl(chosenUrl, true)) {
        throw new Error('Unable to locate a direct MP4 stream for this video');
    }

    return {
        streamUrl: chosenUrl,
        altUrl: lowUrl && highUrl && lowUrl !== highUrl && isSafeHttpUrl(highUrl, true) ? highUrl : null,
        title: titleMatch?.[1] || null,
    };
}

function convertVideoToMp3(inputPath, outputPath) {
    return new Promise((resolve, reject) => {
        const proc = spawn('ffmpeg', [
            '-y',
            '-i', inputPath,
            '-vn',
            '-acodec', 'libmp3lame',
            '-ab', '128k',
            '-ar', '44100',
            outputPath,
        ]);
        proc.on('error', reject);
        proc.on('close', (code) => {
            if (code === 0) resolve();
            else reject(new Error(`ffmpeg exited with code ${code}`));
        });
    });
}

async function downloadStreamBuffer(url) {
    if (!isSafeHttpUrl(url, true)) {
        throw new Error('Blocked unsafe download URL');
    }
    const res = await axios.get(url, {
        responseType: 'arraybuffer',
        timeout: 90000,
        maxContentLength: MAX_MEDIA_BYTES,
        headers: {
            'User-Agent': USER_AGENT,
            Referer: `${BASE_HOST}/`,
        },
    });
    const buf = Buffer.from(res.data);
    if (buf.length < 1024) {
        throw new Error('Downloaded media is empty');
    }
    return buf;
}

async function xnxxSearchCommand(sock, chatId, message, args, query) {
    try {
        const rawText = getRawCommandText(message);
        const searchQuery =
            (query && String(query).trim()) ||
            (Array.isArray(args) && args.length ? args.join(' ').trim() : '') ||
            rawText.split(/\s+/).slice(1).join(' ').trim();

        if (!searchQuery) {
            return await sendFlowInputPrompt(sock, chatId, {
                command: 'xnxx',
                headerTitle: 'Media Search',
                heading: 'Enter Search Keyword',
                description: 'Type a keyword below and tap Search to browse results.',
                bodyText: 'Tap *Enter Keyword* below to open the popup and fetch results directly in this chat.',
                ctaLabel: 'Enter Keyword',
                fieldLabel: 'Search Keyword',
                helperText: 'Enter keyword (no links)',
                submitLabel: 'Search Now',
                example: 'keyword',
                footer: 'Powered By ZAID LTD.',
            }, message);
        }

        if (/^https?:\/\//i.test(searchQuery)) {
            return await sock.sendMessage(
                chatId,
                { text: 'Please use search keywords instead of direct URLs.' },
                { quoted: message }
            );
        }

        await sock.sendMessage(chatId, { react: { text: '🔍', key: message.key } });

        const results = await searchXnxx(searchQuery, MAX_RESULTS);
        if (!results.length) {
            await sock.sendMessage(chatId, { react: { text: '❌', key: message.key } });
            return await sock.sendMessage(
                chatId,
                { text: `No results found for: ${searchQuery}` },
                { quoted: message }
            );
        }

        const sessionNumber = sock?._sessionNumber || null;
        const thumbSettled = await Promise.allSettled(
            results.map((r) => fetchThumbBuffer(r.thumbnail, sessionNumber))
        );

        const cards = results.map((r, i) => {
            const shortId = storeResult(r);
            const thumbBuf = thumbSettled[i]?.status === 'fulfilled' ? thumbSettled[i].value : null;
            const metaLine = [r.duration && r.duration !== 'N/A' ? `Duration: ${r.duration}` : '', r.views ? `Views: ${r.views}` : '']
                .filter(Boolean)
                .join(' • ');

            return {
                title: String(r.title || `Result #${i + 1}`).slice(0, 60),
                ...(metaLine ? { subtitle: metaLine.slice(0, 60) } : {}),
                ...(thumbBuf ? { image: thumbBuf } : {}),
                body:
                    `*${i + 1}. ${r.title}*\n` +
                    (metaLine ? `\n${metaLine}\n` : '\n') +
                    `\nChoose Audio MP3 or Video MP4 below:`,
                footer: 'Powered By Zaid LTD.',
                buttons: [
                    { id: `.xnxx_dl audio ${shortId}`, text: 'Audio MP3' },
                    { id: `.xnxx_dl video ${shortId}`, text: 'Video MP4' },
                ],
            };
        });

        await sock.sendMessage(chatId, { react: { text: '✅', key: message.key } });

        return await sendButtonMessage(sock, chatId, {
            forceStyle: '5',
            forceButtons: true,
            carouselBody: `*Search Results:* ${searchQuery}\nSwipe cards to choose Audio MP3 or Video MP4.`,
            footer: 'Powered By Zaid LTD.',
            cards,
        }, { quoted: message });
    } catch (err) {
        console.error('[xnxx.js] Search error:', err.message);
        try {
            await sock.sendMessage(chatId, { react: { text: '❌', key: message.key } });
            await sock.sendMessage(chatId, { text: `Search failed: ${err.message}` }, { quoted: message });
        } catch (_) {}
    }
}

async function xnxxDownloadCallback(sock, chatId, message, args, query) {
    let tempVideoPath = null;
    let tempAudioPath = null;
    try {
        const rawText = getRawCommandText(message);
        const rest =
            (query && String(query).trim()) ||
            (Array.isArray(args) && args.length ? args.join(' ').trim() : '') ||
            rawText.split(/\s+/).slice(1).join(' ').trim();

        const parts = rest.split(/\s+/).filter(Boolean);
        const mode = String(parts[0] || 'video').toLowerCase();
        const shortId = String(parts[1] || '').trim();

        const entry = xnxxCache.get(shortId);
        if (!entry) {
            return await sock.sendMessage(
                chatId,
                { text: 'That result has expired. Please run `.xnxx <keyword>` again.' },
                { quoted: message }
            );
        }

        await sock.sendMessage(chatId, { react: { text: '⏳', key: message.key } });

        const { streamUrl, title } = await resolveVideoStreamUrl(entry.url);
        const videoBuffer = await downloadStreamBuffer(streamUrl);
        const finalTitle = (title || entry.title || 'Media').replace(/[<>:"/\\|?*]+/g, '').trim().slice(0, 80);

        if (mode === 'audio' || mode === 'mp3') {
            const stamp = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
            tempVideoPath = path.join(os.tmpdir(), `zaid_xnxx_${stamp}.mp4`);
            tempAudioPath = path.join(os.tmpdir(), `zaid_xnxx_${stamp}.mp3`);
            fs.writeFileSync(tempVideoPath, videoBuffer);
            await convertVideoToMp3(tempVideoPath, tempAudioPath);
            const audioBuffer = fs.readFileSync(tempAudioPath);

            await sock.sendMessage(
                chatId,
                {
                    audio: audioBuffer,
                    mimetype: 'audio/mpeg',
                    fileName: `${finalTitle || 'audio'}.mp3`,
                    ptt: false,
                },
                { quoted: message }
            );
            await sock.sendMessage(chatId, { react: { text: '🎶', key: message.key } });
            return;
        }

        await sock.sendMessage(
            chatId,
            {
                video: videoBuffer,
                mimetype: 'video/mp4',
                fileName: `${finalTitle || 'video'}.mp4`,
                caption: `*${finalTitle}*\n\nPowered By Zaid LTD.`,
            },
            { quoted: message }
        );
        await sock.sendMessage(chatId, { react: { text: '✅', key: message.key } });
    } catch (err) {
        console.error('[xnxx.js] Download error:', err.message);
        try {
            await sock.sendMessage(chatId, { react: { text: '❌', key: message.key } });
            const msg = String(err.message || '').includes('maxContentLength')
                ? 'This video exceeds WhatsApp size limit. Please choose a shorter clip.'
                : `Download failed: ${err.message}`;
            await sock.sendMessage(chatId, { text: msg }, { quoted: message });
        } catch (_) {}
    } finally {
        try { if (tempVideoPath && fs.existsSync(tempVideoPath)) fs.unlinkSync(tempVideoPath); } catch (_) {}
        try { if (tempAudioPath && fs.existsSync(tempAudioPath)) fs.unlinkSync(tempAudioPath); } catch (_) {}
    }
}

bot({
    command: ['xnxx', 'xnxxsearch'],
    menuCommands: ['xnxx'],
    description: 'Search videos as swipeable thumbnail album with Audio MP3 and Video MP4 buttons',
    category: 'download',
}, async (sock, chatId, message, args, query) => {
    await xnxxSearchCommand(sock, chatId, message, args, query);
});

bot({
    command: ['xnxx_dl'],
    hidden: true,
    description: 'Internal callback for .xnxx album Audio/Video buttons',
    category: 'download',
}, async (sock, chatId, message, args, query) => {
    await xnxxDownloadCallback(sock, chatId, message, args, query);
});