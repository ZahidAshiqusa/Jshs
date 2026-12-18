'use strict';

/**
 * Per-Session Custom Menu Image & Video Media Store
 *
 * Persists custom menu header images (`jpg/png/webp`) and header videos (`mp4/webm/mov`)
 * per connected WhatsApp session under `${DATA_DIR}/menu_media/<sessionId>/` and syncs to
 * Supabase PostgreSQL (`custom_menu_media`), with clean fallback to bundled brand banners.
 */

const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./storagePaths');
const { loadConfig } = require('./config');
const { readRandomBrandImage } = require('./imagePicker');
const {
    syncCustomMenuMediaWithDiagnostics,
    getCustomMenuMediaFromSupabase,
    clearCustomMenuMediaFromSupabase,
} = require('./authState');

const MENU_MEDIA_BASE_DIR = path.join(DATA_DIR, 'menu_media');
const DEFAULT_MENU_IMAGE_CANDIDATES = [
    path.resolve(__dirname, '../public/assets/aistudio/IMG-20261214-WA1696_7fb65aad.jpg'),
    path.resolve(__dirname, '../public/assets/aistudio/IMG-20261201-WA0015_9aa1294f.jpg'),
    path.resolve(__dirname, '../media/dani_md.jpg'),
];
const DEFAULT_MENU_IMAGE_PATH = DEFAULT_MENU_IMAGE_CANDIDATES.find((p) => fs.existsSync(p)) || DEFAULT_MENU_IMAGE_CANDIDATES[1];
const DEFAULT_MENU_VIDEO_PATH = path.resolve(__dirname, '../public/assets/aistudio/VID-20261214-WA0018_4814feea.mp4');

const MAX_MENU_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_MENU_VIDEO_BYTES = 50 * 1024 * 1024;

function cleanSessionKey(sessionNumber = null) {
    if (!sessionNumber) return 'main';
    const digits = String(sessionNumber).split(':')[0].split('@')[0].replace(/\D/g, '');
    return digits || 'main';
}

function getSessionMediaDir(sessionNumber = null) {
    const dir = path.join(MENU_MEDIA_BASE_DIR, cleanSessionKey(sessionNumber));
    fs.mkdirSync(dir, { recursive: true });
    return dir;
}

function getMetaPath(sessionNumber = null) {
    return path.join(getSessionMediaDir(sessionNumber), 'metadata.json');
}

function readMeta(sessionNumber = null) {
    const metaPath = getMetaPath(sessionNumber);
    try {
        if (fs.existsSync(metaPath)) {
            const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
            if (parsed && typeof parsed === 'object') return parsed;
        }
    } catch (_) {}
    return {};
}

function writeMeta(sessionNumber, meta) {
    const metaPath = getMetaPath(sessionNumber);
    fs.mkdirSync(path.dirname(metaPath), { recursive: true });
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');
}

function safeExtForImage(fileName = '', mimeType = '') {
    const lowerMime = String(mimeType || '').toLowerCase();
    const ext = path.extname(String(fileName || '')).toLowerCase();
    if (lowerMime.includes('png') || ext === '.png') return '.png';
    if (lowerMime.includes('webp') || ext === '.webp') return '.webp';
    return '.jpg';
}

function safeExtForVideo(fileName = '', mimeType = '') {
    const lowerMime = String(mimeType || '').toLowerCase();
    const ext = path.extname(String(fileName || '')).toLowerCase();
    if (lowerMime.includes('webm') || ext === '.webm') return '.webm';
    if (lowerMime.includes('quicktime') || ext === '.mov') return '.mov';
    return '.mp4';
}

function mimeFromExt(ext = '', kind = 'image') {
    const clean = String(ext || '').toLowerCase();
    if (kind === 'video') {
        if (clean === '.webm') return 'video/webm';
        if (clean === '.mov') return 'video/quicktime';
        return 'video/mp4';
    }
    if (clean === '.png') return 'image/png';
    if (clean === '.webp') return 'image/webp';
    return 'image/jpeg';
}

function safeUnlink(filePath) {
    try {
        if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch (_) {}
}

function getFileSizeSafe(filePath) {
    try {
        if (filePath && fs.existsSync(filePath)) {
            return fs.statSync(filePath).size;
        }
    } catch (_) {}
    return 0;
}

function resolveDefaultImagePath() {
    for (const candidate of DEFAULT_MENU_IMAGE_CANDIDATES) {
        if (fs.existsSync(candidate)) return candidate;
    }
    return null;
}

function getMenuMediaInfo(sessionNumber = null) {
    const key = cleanSessionKey(sessionNumber);
    const dir = getSessionMediaDir(key);
    const meta = readMeta(key);
    const cfg = loadConfig(key === 'main' ? null : key);
    const mediaMode = ['both', 'video', 'image'].includes(String(cfg?.MENU_MEDIA_MODE || 'both').toLowerCase())
        ? String(cfg.MENU_MEDIA_MODE).toLowerCase()
        : 'both';

    const customImgPath = meta.imageFile ? path.join(dir, meta.imageFile) : null;
    const hasCustomImage = Boolean(customImgPath && fs.existsSync(customImgPath));
    const imageSize = hasCustomImage ? getFileSizeSafe(customImgPath) : 0;

    const customVidPath = meta.videoFile ? path.join(dir, meta.videoFile) : null;
    const hasCustomVideo = Boolean(customVidPath && fs.existsSync(customVidPath));
    const videoSize = hasCustomVideo ? getFileSizeSafe(customVidPath) : 0;

    const resolvedDefaultImg = resolveDefaultImagePath();
    const defaultImageSize = getFileSizeSafe(resolvedDefaultImg);
    const defaultVideoSize = getFileSizeSafe(DEFAULT_MENU_VIDEO_PATH);

    return {
        hasCustomImage,
        imageName: hasCustomImage ? (meta.imageName || meta.imageFile) : null,
        imageMime: hasCustomImage ? (meta.imageMime || mimeFromExt(path.extname(customImgPath), 'image')) : 'image/jpeg',
        imageSize,
        hasDefaultImage: defaultImageSize > 0,
        defaultImageName: resolvedDefaultImg ? path.basename(resolvedDefaultImg) : 'Default Banner',
        defaultImageSize,
        hasCustomVideo,
        videoName: hasCustomVideo ? (meta.videoName || meta.videoFile) : null,
        videoMime: hasCustomVideo ? (meta.videoMime || mimeFromExt(path.extname(customVidPath), 'video')) : 'video/mp4',
        videoSize,
        hasDefaultVideo: defaultVideoSize > 0,
        defaultVideoName: defaultVideoSize > 0 ? path.basename(DEFAULT_MENU_VIDEO_PATH) : 'Not uploaded yet',
        defaultVideoSize,
        mediaMode,
        updatedAt: meta.updatedAt || null,
        syncedToSupabase: Boolean(meta.syncedToSupabase),
        supabaseConfigured: meta.supabaseConfigured ?? undefined,
        supabaseError: meta.supabaseError || null,
    };
}

function getMenuImageDescriptor(sessionNumber = null) {
    const key = cleanSessionKey(sessionNumber);
    const dir = getSessionMediaDir(key);
    const meta = readMeta(key);
    if (meta.imageFile) {
        const candidate = path.join(dir, meta.imageFile);
        if (fs.existsSync(candidate)) {
            return {
                filePath: candidate,
                fileName: meta.imageName || meta.imageFile,
                mimeType: meta.imageMime || mimeFromExt(path.extname(candidate), 'image'),
                isCustom: true,
            };
        }
    }
    const resolvedDefaultImg = resolveDefaultImagePath();
    if (resolvedDefaultImg) {
        return {
            filePath: resolvedDefaultImg,
            fileName: path.basename(resolvedDefaultImg),
            mimeType: mimeFromExt(path.extname(resolvedDefaultImg), 'image'),
            isCustom: false,
        };
    }
    return null;
}

function getMenuVideoDescriptor(sessionNumber = null) {
    const key = cleanSessionKey(sessionNumber);
    const dir = getSessionMediaDir(key);
    const meta = readMeta(key);
    if (meta.videoFile) {
        const candidate = path.join(dir, meta.videoFile);
        if (fs.existsSync(candidate)) {
            return {
                filePath: candidate,
                fileName: meta.videoName || meta.videoFile,
                mimeType: meta.videoMime || mimeFromExt(path.extname(candidate), 'video'),
                isCustom: true,
            };
        }
    }
    if (fs.existsSync(DEFAULT_MENU_VIDEO_PATH)) {
        return {
            filePath: DEFAULT_MENU_VIDEO_PATH,
            fileName: path.basename(DEFAULT_MENU_VIDEO_PATH),
            mimeType: 'video/mp4',
            isCustom: false,
        };
    }
    return null;
}

function getMenuImageBuffer(sessionNumber = null) {
    const desc = getMenuImageDescriptor(sessionNumber);
    if (desc?.filePath && fs.existsSync(desc.filePath)) {
        try {
            return fs.readFileSync(desc.filePath);
        } catch (_) {}
    }
    return readRandomBrandImage();
}

function getMenuVideoBuffer(sessionNumber = null) {
    const desc = getMenuVideoDescriptor(sessionNumber);
    if (desc?.filePath && fs.existsSync(desc.filePath)) {
        try {
            return fs.readFileSync(desc.filePath);
        } catch (_) {}
    }
    return null;
}

async function saveCustomMenuMediaFile(sessionNumber, kind, buffer, fileName = '', mimeType = '') {
    const targetKind = String(kind || '').toLowerCase();
    if (targetKind !== 'image' && targetKind !== 'video') {
        throw new Error('Menu media kind must be "image" or "video".');
    }
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        throw new Error(`Uploaded menu ${targetKind} file is empty.`);
    }

    if (targetKind === 'image') {
        if (buffer.length > MAX_MENU_IMAGE_BYTES) {
            throw new Error('Menu image exceeds 15 MB limit.');
        }
        const lowerMime = String(mimeType || '').toLowerCase();
        const ext = safeExtForImage(fileName, mimeType);
        if (lowerMime && !lowerMime.startsWith('image/') && !['.jpg', '.jpeg', '.png', '.webp'].includes(path.extname(fileName || '').toLowerCase())) {
            throw new Error('Menu cover must be a JPG, PNG, or WebP image.');
        }

        const key = cleanSessionKey(sessionNumber);
        const dir = getSessionMediaDir(key);
        const meta = readMeta(key);
        if (meta.imageFile) safeUnlink(path.join(dir, meta.imageFile));

        const diskFile = `menu_image${ext}`;
        const diskPath = path.join(dir, diskFile);
        fs.writeFileSync(diskPath, buffer);

        meta.imageFile = diskFile;
        meta.imageName = path.basename(String(fileName || diskFile)).slice(0, 120) || diskFile;
        meta.imageMime = mimeFromExt(ext, 'image');
        meta.updatedAt = Date.now();

        const syncPayload = {
            imageName: meta.imageName,
            imageMime: meta.imageMime,
            imageData: buffer.toString('base64'),
        };
        if (meta.videoFile && fs.existsSync(path.join(dir, meta.videoFile))) {
            syncPayload.videoName = meta.videoName || meta.videoFile;
            syncPayload.videoMime = meta.videoMime || 'video/mp4';
            syncPayload.videoData = fs.readFileSync(path.join(dir, meta.videoFile)).toString('base64');
        }

        const diag = await syncCustomMenuMediaWithDiagnostics(key, syncPayload).catch((err) => ({
            ok: false,
            configured: true,
            error: err?.message || 'Supabase sync error',
        }));

        meta.syncedToSupabase = Boolean(diag?.ok);
        meta.supabaseConfigured = Boolean(diag?.configured);
        meta.supabaseError = diag?.error || null;
        writeMeta(key, meta);

        return getMenuMediaInfo(key);
    }

    // Video branch
    if (buffer.length > MAX_MENU_VIDEO_BYTES) {
        throw new Error('Menu video exceeds 50 MB limit.');
    }
    const lowerMime = String(mimeType || '').toLowerCase();
    const ext = safeExtForVideo(fileName, mimeType);
    if (lowerMime && !lowerMime.startsWith('video/') && !['.mp4', '.mov', '.webm'].includes(path.extname(fileName || '').toLowerCase())) {
        throw new Error('Menu video must be an MP4, MOV, or WebM video.');
    }

    const key = cleanSessionKey(sessionNumber);
    const dir = getSessionMediaDir(key);
    const meta = readMeta(key);
    if (meta.videoFile) safeUnlink(path.join(dir, meta.videoFile));

    const diskFile = `menu_video${ext}`;
    const diskPath = path.join(dir, diskFile);
    fs.writeFileSync(diskPath, buffer);

    meta.videoFile = diskFile;
    meta.videoName = path.basename(String(fileName || diskFile)).slice(0, 120) || diskFile;
    meta.videoMime = mimeFromExt(ext, 'video');
    meta.updatedAt = Date.now();

    const syncPayload = {
        videoName: meta.videoName,
        videoMime: meta.videoMime,
        videoData: buffer.toString('base64'),
    };
    if (meta.imageFile && fs.existsSync(path.join(dir, meta.imageFile))) {
        syncPayload.imageName = meta.imageName || meta.imageFile;
        syncPayload.imageMime = meta.imageMime || 'image/jpeg';
        syncPayload.imageData = fs.readFileSync(path.join(dir, meta.imageFile)).toString('base64');
    }

    const diag = await syncCustomMenuMediaWithDiagnostics(key, syncPayload).catch((err) => ({
        ok: false,
        configured: true,
        error: err?.message || 'Supabase sync error',
    }));

    meta.syncedToSupabase = Boolean(diag?.ok);
    meta.supabaseConfigured = Boolean(diag?.configured);
    meta.supabaseError = diag?.error || null;
    writeMeta(key, meta);

    return getMenuMediaInfo(key);
}

async function clearCustomMenuMedia(sessionNumber, kind = 'all') {
    const key = cleanSessionKey(sessionNumber);
    const target = ['image', 'video', 'all'].includes(String(kind || 'all').toLowerCase())
        ? String(kind || 'all').toLowerCase()
        : 'all';
    const dir = getSessionMediaDir(key);
    const meta = readMeta(key);

    if (target === 'image' || target === 'all') {
        if (meta.imageFile) safeUnlink(path.join(dir, meta.imageFile));
        delete meta.imageFile;
        delete meta.imageName;
        delete meta.imageMime;
    }
    if (target === 'video' || target === 'all') {
        if (meta.videoFile) safeUnlink(path.join(dir, meta.videoFile));
        delete meta.videoFile;
        delete meta.videoName;
        delete meta.videoMime;
    }
    meta.updatedAt = Date.now();
    writeMeta(key, meta);

    await clearCustomMenuMediaFromSupabase(key, target).catch(() => false);
    return getMenuMediaInfo(key);
}

async function restoreCustomMenuMediaFromSupabase(sessionNumber) {
    const key = cleanSessionKey(sessionNumber);
    const dir = getSessionMediaDir(key);
    const meta = readMeta(key);
    const hasImgOnDisk = Boolean(meta.imageFile && fs.existsSync(path.join(dir, meta.imageFile)));
    const hasVidOnDisk = Boolean(meta.videoFile && fs.existsSync(path.join(dir, meta.videoFile)));
    if (hasImgOnDisk && hasVidOnDisk) {
        return getMenuMediaInfo(key);
    }

    try {
        const remote = await getCustomMenuMediaFromSupabase(key);
        if (!remote) return getMenuMediaInfo(key);

        let updated = false;
        if (!hasImgOnDisk && remote.imageData) {
            const buf = Buffer.from(remote.imageData, 'base64');
            if (buf.length > 0) {
                const ext = safeExtForImage(remote.imageName, remote.imageMime);
                const diskFile = `menu_image${ext}`;
                fs.writeFileSync(path.join(dir, diskFile), buf);
                meta.imageFile = diskFile;
                meta.imageName = remote.imageName || diskFile;
                meta.imageMime = remote.imageMime || mimeFromExt(ext, 'image');
                updated = true;
            }
        }
        if (!hasVidOnDisk && remote.videoData) {
            const buf = Buffer.from(remote.videoData, 'base64');
            if (buf.length > 0) {
                const ext = safeExtForVideo(remote.videoName, remote.videoMime);
                const diskFile = `menu_video${ext}`;
                fs.writeFileSync(path.join(dir, diskFile), buf);
                meta.videoFile = diskFile;
                meta.videoName = remote.videoName || diskFile;
                meta.videoMime = remote.videoMime || mimeFromExt(ext, 'video');
                updated = true;
            }
        }
        if (updated) {
            meta.syncedToSupabase = true;
            meta.supabaseConfigured = true;
            meta.supabaseError = null;
            meta.updatedAt = Date.now();
            writeMeta(key, meta);
        }
    } catch (_) {}

    return getMenuMediaInfo(key);
}

module.exports = {
    cleanSessionKey,
    DEFAULT_MENU_IMAGE_PATH,
    DEFAULT_MENU_VIDEO_PATH,
    MAX_MENU_IMAGE_BYTES,
    MAX_MENU_VIDEO_BYTES,
    getMenuMediaInfo,
    getMenuImageDescriptor,
    getMenuVideoDescriptor,
    getMenuImageBuffer,
    getMenuVideoBuffer,
    saveCustomMenuMediaFile,
    clearCustomMenuMedia,
    restoreCustomMenuMediaFromSupabase,
};
