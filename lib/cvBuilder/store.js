'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AdmZip = require('adm-zip');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(PROJECT_ROOT, 'data'));
const CUSTOM_STYLES_DIR = path.join(DATA_DIR, 'cv_styles');
const REGISTRY_FILE = path.join(DATA_DIR, 'cv_styles.json');
const BUILTIN_PREVIEWS_DIR = path.join(PROJECT_ROOT, 'media', 'cv-previews');

const MAX_ZIP_BYTES = 25 * 1024 * 1024;
const MAX_UNCOMPRESSED_BYTES = 40 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 250;
const MAX_SINGLE_IMAGE_BYTES = 8 * 1024 * 1024;

const ALLOWED_IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const BLOCKED_SCRIPT_EXTS = new Set([
    '.exe', '.dll', '.so', '.dylib', '.sh', '.bat', '.cmd', '.ps1', '.vbs',
    '.msi', '.apk', '.jar', '.php', '.py', '.rb', '.pl', '.com', '.scr',
]);

const LAYOUT_ARCHETYPES = ['sidebar', 'classic', 'accent', 'minimal', 'corporate', 'tech'];

const BUILTIN_STYLES = [
    {
        id: 'modern-executive',
        name: 'Modern Executive',
        tagline: 'Dark slate sidebar, circular photo & cyan accents',
        layout: 'sidebar',
        source: 'builtin',
        packId: null,
        previewFile: 'modern-executive.jpg',
        colors: {
            primary: '#2B4257',
            accent: '#38BDF8',
            ink: '#1E293B',
            muted: '#64748B',
            surface: '#F1F5F9',
            sidebarText: '#F8FAFC',
        },
        enabled: true,
    },
    {
        id: 'classic-serif',
        name: 'Classic Serif',
        tagline: 'Traditional centered letterhead with brushed gold rule',
        layout: 'classic',
        source: 'builtin',
        packId: null,
        previewFile: 'classic-serif.jpg',
        colors: {
            primary: '#1F2937',
            accent: '#B08D57',
            ink: '#1F2937',
            muted: '#6B7280',
            surface: '#FAF8F5',
            sidebarText: '#FFFFFF',
        },
        enabled: true,
    },
    {
        id: 'creative-accent',
        name: 'Creative Accent',
        tagline: 'Bold emerald edge bar & structured timeline layout',
        layout: 'accent',
        source: 'builtin',
        packId: null,
        previewFile: 'creative-accent.jpg',
        colors: {
            primary: '#0F172A',
            accent: '#10B981',
            ink: '#1E293B',
            muted: '#64748B',
            surface: '#ECFDF5',
            sidebarText: '#0F172A',
        },
        enabled: true,
    },
    {
        id: 'minimalist-grid',
        name: 'Minimalist Grid',
        tagline: 'Crisp monochrome Swiss grid with 2-column skills',
        layout: 'minimal',
        source: 'builtin',
        packId: null,
        previewFile: 'minimalist-grid.jpg',
        colors: {
            primary: '#111111',
            accent: '#404040',
            ink: '#171717',
            muted: '#525252',
            surface: '#F5F5F5',
            sidebarText: '#111111',
        },
        enabled: true,
    },
    {
        id: 'corporate-sidebar',
        name: 'Corporate Sidebar',
        tagline: 'Deep navy top banner, portrait ring & soft left panel',
        layout: 'corporate',
        source: 'builtin',
        packId: null,
        previewFile: 'corporate-sidebar.jpg',
        colors: {
            primary: '#0F2942',
            accent: '#2563EB',
            ink: '#1E293B',
            muted: '#64748B',
            surface: '#EDF2F7',
            sidebarText: '#FFFFFF',
        },
        enabled: true,
    },
    {
        id: 'clean-tech',
        name: 'Clean Tech',
        tagline: 'Balanced software layout with teal skill pill tags',
        layout: 'tech',
        source: 'builtin',
        packId: null,
        previewFile: 'clean-tech.jpg',
        colors: {
            primary: '#0F4C5C',
            accent: '#0D9488',
            ink: '#1E293B',
            muted: '#64748B',
            surface: '#E6F4F1',
            sidebarText: '#FFFFFF',
        },
        enabled: true,
    },
];

function ensureDirs() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.mkdirSync(CUSTOM_STYLES_DIR, { recursive: true });
}

function sanitizeSlug(raw, fallback = 'style') {
    const cleaned = String(raw || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40);
    return cleaned || fallback;
}

function sanitizeHexColor(raw, fallback) {
    const s = String(raw || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toUpperCase();
    if (/^#[0-9a-fA-F]{3}$/.test(s)) {
        return ('#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toUpperCase();
    }
    return fallback;
}

function toDisplayName(raw) {
    const base = String(raw || '')
        .replace(/\.[a-z0-9]+$/i, '')
        .replace(/[_-]+/g, ' ')
        .replace(/\b(preview|thumb|thumbnail|sample|cv|resume)\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!base) return 'Custom Style';
    return base
        .split(' ')
        .slice(0, 4)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join(' ');
}

function validateSafeZipEntryName(rawEntryName) {
    const normalized = String(rawEntryName || '').replace(/\\/g, '/');
    if (!normalized) throw new Error('Invalid empty archive entry name.');
    if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
        throw new Error(`Unsafe absolute path in ZIP archive: ${normalized}`);
    }
    if (normalized.includes('\0')) {
        throw new Error('Unsafe null byte in ZIP entry name.');
    }
    const parts = normalized.split('/');
    for (const part of parts) {
        if (part === '..') {
            throw new Error(`Unsafe path traversal detected in ZIP archive: ${normalized}`);
        }
    }
    return normalized;
}

function readRegistry() {
    ensureDirs();
    try {
        if (!fs.existsSync(REGISTRY_FILE)) return { packs: [], customStyles: [] };
        const parsed = JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8'));
        return {
            packs: Array.isArray(parsed?.packs) ? parsed.packs : [],
            customStyles: Array.isArray(parsed?.customStyles) ? parsed.customStyles : [],
        };
    } catch (_) {
        return { packs: [], customStyles: [] };
    }
}

function writeRegistry(registry) {
    ensureDirs();
    const tmp = `${REGISTRY_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({
        packs: Array.isArray(registry?.packs) ? registry.packs : [],
        customStyles: Array.isArray(registry?.customStyles) ? registry.customStyles : [],
    }, null, 2), 'utf8');
    fs.renameSync(tmp, REGISTRY_FILE);
}

function listAllStyles({ includeDisabled = false } = {}) {
    const registry = readRegistry();
    const combined = [
        ...BUILTIN_STYLES.map((s) => ({ ...s, hasPreview: Boolean(resolvePreviewPath(s)) })),
        ...registry.customStyles.map((s) => ({ ...s, hasPreview: Boolean(resolvePreviewPath(s)) })),
    ];
    return includeDisabled ? combined : combined.filter((s) => s.enabled !== false);
}

function getStyleById(styleId) {
    const needle = String(styleId || '').trim().toLowerCase();
    if (!needle) return null;
    return listAllStyles({ includeDisabled: true }).find((s) => String(s.id).toLowerCase() === needle) || null;
}

function listPacks() {
    const registry = readRegistry();
    return registry.packs.map((p) => ({
        ...p,
        styleCount: registry.customStyles.filter((s) => s.packId === p.id).length,
    }));
}

function resolvePreviewPath(style) {
    if (!style) return null;
    if (style.source === 'builtin' && style.previewFile) {
        const candidate = path.resolve(BUILTIN_PREVIEWS_DIR, path.basename(style.previewFile));
        if (candidate.startsWith(BUILTIN_PREVIEWS_DIR + path.sep) && fs.existsSync(candidate)) {
            return candidate;
        }
    }
    if (style.source === 'zip' && style.packId && style.previewFile) {
        const packDir = path.resolve(CUSTOM_STYLES_DIR, path.basename(style.packId));
        const candidate = path.resolve(packDir, path.basename(style.previewFile));
        if (
            candidate.startsWith(CUSTOM_STYLES_DIR + path.sep) &&
            candidate.startsWith(packDir + path.sep) &&
            fs.existsSync(candidate)
        ) {
            return candidate;
        }
    }
    // Safe fallback to built-in style matching layout archetype
    const layoutMatch = BUILTIN_STYLES.find((b) => b.layout === style.layout) || BUILTIN_STYLES[0];
    const fallback = path.resolve(BUILTIN_PREVIEWS_DIR, layoutMatch.previewFile);
    return fs.existsSync(fallback) ? fallback : null;
}

function getStylePreviewBuffer(style) {
    try {
        const p = resolvePreviewPath(style);
        if (!p) return null;
        return fs.readFileSync(p);
    } catch (_) {
        return null;
    }
}

function extractPaletteFromText(text, fallbackColors) {
    const found = String(text || '').match(/#[0-9a-fA-F]{6}\b/g) || [];
    const unique = [];
    for (const hex of found) {
        const up = hex.toUpperCase();
        if (up === '#FFFFFF' || up === '#FEFEFE' || up === '#FAFAFA') continue;
        if (!unique.includes(up)) unique.push(up);
        if (unique.length >= 4) break;
    }
    return {
        primary: unique[0] || fallbackColors.primary,
        accent: unique[1] || fallbackColors.accent,
        ink: fallbackColors.ink,
        muted: fallbackColors.muted,
        surface: fallbackColors.surface,
        sidebarText: fallbackColors.sidebarText,
    };
}

function guessLayout(nameHint, idx) {
    const lower = String(nameHint || '').toLowerCase();
    if (/classic|serif|trad|royal|gold/.test(lower)) return 'classic';
    if (/creative|bold|design|emerald|green|art/.test(lower)) return 'accent';
    if (/min|swiss|mono|clean-white|simple/.test(lower)) return 'minimal';
    if (/corp|navy|banner|exec|finance|consult/.test(lower)) return 'corporate';
    if (/tech|dev|soft|teal|engineer|code/.test(lower)) return 'tech';
    if (/side|modern|blue|slate/.test(lower)) return 'sidebar';
    return LAYOUT_ARCHETYPES[idx % LAYOUT_ARCHETYPES.length];
}

function stripTopWrapperFolder(entries) {
    const nonMeta = entries.filter((e) => !e.isDirectory && !e.safeName.startsWith('__MACOSX/'));
    if (!nonMeta.length) return '';
    const firstParts = nonMeta.map((e) => e.safeName.split('/')[0]);
    const allHaveFolder = nonMeta.every((e) => e.safeName.includes('/'));
    if (allHaveFolder && firstParts.every((p) => p === firstParts[0])) {
        return firstParts[0] + '/';
    }
    return '';
}

function importStylesFromZipBuffer(zipBuffer, originalFilename = 'cv-styles.zip') {
    if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length === 0) {
        throw new Error('ZIP file is empty.');
    }
    if (zipBuffer.length > MAX_ZIP_BYTES) {
        throw new Error('ZIP file exceeds the 25 MB limit.');
    }

    let zip;
    try {
        zip = new AdmZip(zipBuffer);
    } catch (_) {
        throw new Error('Invalid or corrupted ZIP archive.');
    }

    const rawEntries = zip.getEntries();
    if (!Array.isArray(rawEntries) || rawEntries.length === 0) {
        throw new Error('ZIP archive contains no files.');
    }
    if (rawEntries.length > MAX_ZIP_ENTRIES) {
        throw new Error(`ZIP archive has too many entries (max ${MAX_ZIP_ENTRIES}).`);
    }

    let totalUncompressed = 0;
    const validatedEntries = [];

    for (const entry of rawEntries) {
        const safeName = validateSafeZipEntryName(entry.entryName);
        if (entry.isDirectory) continue;

        const baseName = path.posix.basename(safeName);
        if (!baseName || baseName.startsWith('.') || safeName.startsWith('__MACOSX/') || safeName.includes('/__MACOSX/')) {
            continue;
        }
        const ext = path.posix.extname(baseName).toLowerCase();
        if (BLOCKED_SCRIPT_EXTS.has(ext)) {
            continue;
        }

        const headerSize = Number(entry.header?.size || 0);
        if (headerSize < 0) throw new Error('Invalid file size in ZIP archive.');
        totalUncompressed += headerSize;
        if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) {
            throw new Error('ZIP uncompressed content exceeds the 40 MB safety limit.');
        }

        validatedEntries.push({ entry, safeName, baseName, ext });
    }

    if (validatedEntries.length === 0) {
        throw new Error('No supported style configs or preview images found inside the ZIP.');
    }

    const wrapperPrefix = stripTopWrapperFolder(validatedEntries);
    const normalizedMap = new Map();
    for (const item of validatedEntries) {
        const rel = wrapperPrefix && item.safeName.startsWith(wrapperPrefix)
            ? item.safeName.slice(wrapperPrefix.length)
            : item.safeName;
        normalizedMap.set(rel.toLowerCase(), { ...item, rel });
    }

    ensureDirs();
    const packId = `pack-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
    const packDir = path.join(CUSTOM_STYLES_DIR, packId);
    fs.mkdirSync(packDir, { recursive: true });

    const registry = readRegistry();
    const existingIds = new Set(listAllStyles({ includeDisabled: true }).map((s) => s.id));
    const addedStyles = [];

    const saveImageFromEntry = (item, preferredSlug) => {
        if (!item || !ALLOWED_IMAGE_EXTS.has(item.ext)) return null;
        const buf = item.entry.getData();
        if (!Buffer.isBuffer(buf) || buf.length === 0 || buf.length > MAX_SINGLE_IMAGE_BYTES) return null;
        const safeOut = `${sanitizeSlug(preferredSlug, 'preview')}-${crypto.randomBytes(2).toString('hex')}${item.ext}`;
        const outPath = path.resolve(packDir, safeOut);
        if (!outPath.startsWith(packDir + path.sep)) {
            throw new Error('Unsafe preview image output path.');
        }
        fs.writeFileSync(outPath, buf);
        return safeOut;
    };

    const makeUniqueId = (rawId, fallbackIdx) => {
        let base = sanitizeSlug(rawId, `zip-style-${fallbackIdx + 1}`);
        if (!existingIds.has(base)) {
            existingIds.add(base);
            return base;
        }
        let n = 2;
        while (existingIds.has(`${base}-${n}`)) n++;
        const finalId = `${base}-${n}`;
        existingIds.add(finalId);
        return finalId;
    };

    // 1. Check for explicit manifest (styles.json / manifest.json / templates.json)
    const manifestItem = ['styles.json', 'manifest.json', 'templates.json', 'cv-styles.json']
        .map((name) => normalizedMap.get(name))
        .find(Boolean);

    if (manifestItem) {
        try {
            const parsed = JSON.parse(manifestItem.entry.getData().toString('utf8'));
            const manifestList = Array.isArray(parsed)
                ? parsed
                : (Array.isArray(parsed?.styles) ? parsed.styles : (Array.isArray(parsed?.templates) ? parsed.templates : []));

            manifestList.forEach((raw, idx) => {
                if (!raw || typeof raw !== 'object') return;
                const name = String(raw.name || raw.title || raw.id || `Style ${idx + 1}`).trim().slice(0, 40);
                const id = makeUniqueId(raw.id || name, idx);
                const rawLayout = String(raw.layout || '').toLowerCase();
                const layout = LAYOUT_ARCHETYPES.includes(rawLayout) ? rawLayout : guessLayout(name, idx);
                const fallbackColors = (BUILTIN_STYLES.find((b) => b.layout === layout) || BUILTIN_STYLES[0]).colors;
                const rawPreview = String(raw.preview || raw.image || raw.thumbnail || '').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
                const previewEntry = rawPreview ? normalizedMap.get(rawPreview) : null;
                const previewFile = previewEntry ? saveImageFromEntry(previewEntry, id) : null;

                addedStyles.push({
                    id,
                    name,
                    tagline: String(raw.tagline || raw.description || 'Custom ZIP CV style').trim().slice(0, 72),
                    layout,
                    source: 'zip',
                    packId,
                    previewFile,
                    colors: {
                        primary: sanitizeHexColor(raw.colors?.primary || raw.primaryColor, fallbackColors.primary),
                        accent: sanitizeHexColor(raw.colors?.accent || raw.accentColor, fallbackColors.accent),
                        ink: sanitizeHexColor(raw.colors?.ink, fallbackColors.ink),
                        muted: sanitizeHexColor(raw.colors?.muted, fallbackColors.muted),
                        surface: sanitizeHexColor(raw.colors?.surface, fallbackColors.surface),
                        sidebarText: sanitizeHexColor(raw.colors?.sidebarText, fallbackColors.sidebarText),
                    },
                    enabled: true,
                    createdAt: new Date().toISOString(),
                });
            });
        } catch (_) {
            // Fall through to auto-detection if manifest JSON is malformed
        }
    }

    // 2. Auto-detect styles from folders / preview images / HTML / CSS files when no manifest styles were parsed
    if (addedStyles.length === 0) {
        const items = Array.from(normalizedMap.values());
        const byFolder = new Map();
        const rootImages = [];
        const rootConfigTexts = [];

        for (const item of items) {
            const slashIdx = item.rel.lastIndexOf('/');
            if (slashIdx > 0) {
                const folder = item.rel.slice(0, slashIdx);
                if (!byFolder.has(folder)) byFolder.set(folder, []);
                byFolder.get(folder).push(item);
            } else if (ALLOWED_IMAGE_EXTS.has(item.ext)) {
                rootImages.push(item);
            } else if (['.css', '.html', '.htm', '.json'].includes(item.ext)) {
                rootConfigTexts.push(item);
            }
        }

        // Folder-based styles
        let idx = 0;
        for (const [folder, folderItems] of byFolder.entries()) {
            const imgItem = folderItems.find((i) => ALLOWED_IMAGE_EXTS.has(i.ext));
            const jsonItem = folderItems.find((i) => i.ext === '.json');
            const cssOrHtml = folderItems.find((i) => ['.css', '.html', '.htm'].includes(i.ext));
            if (!imgItem && !jsonItem && !cssOrHtml) continue;

            const folderName = path.posix.basename(folder);
            if (/^(assets|images|img|fonts|css|js|icons)$/i.test(folderName)) {
                // Treat loose images inside assets/images folder as individual styles
                for (const subImg of folderItems.filter((i) => ALLOWED_IMAGE_EXTS.has(i.ext))) {
                    const name = toDisplayName(subImg.baseName);
                    const id = makeUniqueId(name, idx);
                    const layout = guessLayout(name, idx);
                    const baseColors = (BUILTIN_STYLES.find((b) => b.layout === layout) || BUILTIN_STYLES[0]).colors;
                    const previewFile = saveImageFromEntry(subImg, id);
                    addedStyles.push({
                        id,
                        name,
                        tagline: 'Imported from CV Builder ZIP',
                        layout,
                        source: 'zip',
                        packId,
                        previewFile,
                        colors: { ...baseColors },
                        enabled: true,
                        createdAt: new Date().toISOString(),
                    });
                    idx++;
                }
                continue;
            }

            let meta = {};
            if (jsonItem) {
                try { meta = JSON.parse(jsonItem.entry.getData().toString('utf8')) || {}; } catch (_) {}
            }
            const name = String(meta.name || meta.title || toDisplayName(folderName)).trim().slice(0, 40);
            const id = makeUniqueId(meta.id || folderName, idx);
            const rawLayout = String(meta.layout || '').toLowerCase();
            const layout = LAYOUT_ARCHETYPES.includes(rawLayout) ? rawLayout : guessLayout(name, idx);
            const baseColors = (BUILTIN_STYLES.find((b) => b.layout === layout) || BUILTIN_STYLES[0]).colors;
            let colors = { ...baseColors };
            if (cssOrHtml) {
                try {
                    const rawTxt = cssOrHtml.entry.getData().toString('utf8').slice(0, 20000);
                    colors = extractPaletteFromText(rawTxt, baseColors);
                } catch (_) {}
            }
            if (meta.colors && typeof meta.colors === 'object') {
                colors.primary = sanitizeHexColor(meta.colors.primary, colors.primary);
                colors.accent = sanitizeHexColor(meta.colors.accent, colors.accent);
            }
            const previewFile = imgItem ? saveImageFromEntry(imgItem, id) : null;
            addedStyles.push({
                id,
                name,
                tagline: String(meta.tagline || meta.description || 'Imported from CV Builder ZIP').trim().slice(0, 72),
                layout,
                source: 'zip',
                packId,
                previewFile,
                colors,
                enabled: true,
                createdAt: new Date().toISOString(),
            });
            idx++;
        }

        // Root preview images
        for (const imgItem of rootImages) {
            const name = toDisplayName(imgItem.baseName);
            const id = makeUniqueId(name, idx);
            const layout = guessLayout(name, idx);
            const baseColors = (BUILTIN_STYLES.find((b) => b.layout === layout) || BUILTIN_STYLES[0]).colors;
            const previewFile = saveImageFromEntry(imgItem, id);
            addedStyles.push({
                id,
                name,
                tagline: 'Imported from CV Builder ZIP',
                layout,
                source: 'zip',
                packId,
                previewFile,
                colors: { ...baseColors },
                enabled: true,
                createdAt: new Date().toISOString(),
            });
            idx++;
        }

        // Root HTML/CSS only (no images)
        if (addedStyles.length === 0 && rootConfigTexts.length > 0) {
            for (const cfgItem of rootConfigTexts.filter((i) => ['.html', '.htm', '.css'].includes(i.ext))) {
                const name = toDisplayName(cfgItem.baseName);
                const id = makeUniqueId(name, idx);
                const layout = guessLayout(name, idx);
                const baseColors = (BUILTIN_STYLES.find((b) => b.layout === layout) || BUILTIN_STYLES[0]).colors;
                let colors = { ...baseColors };
                try {
                    const txt = cfgItem.entry.getData().toString('utf8').slice(0, 20000);
                    colors = extractPaletteFromText(txt, baseColors);
                } catch (_) {}
                addedStyles.push({
                    id,
                    name,
                    tagline: 'Imported theme from CV Builder ZIP',
                    layout,
                    source: 'zip',
                    packId,
                    previewFile: null,
                    colors,
                    enabled: true,
                    createdAt: new Date().toISOString(),
                });
                idx++;
            }
        }
    }

    if (addedStyles.length === 0) {
        fs.rmSync(packDir, { recursive: true, force: true });
        throw new Error('Could not detect any CV styles inside the ZIP. Include preview images (.jpg/.png), style folders, or a styles.json manifest.');
    }

    const pack = {
        id: packId,
        name: toDisplayName(originalFilename).slice(0, 48) || 'Custom CV Pack',
        originalFilename: path.basename(String(originalFilename || 'cv-styles.zip')).slice(0, 80),
        uploadedAt: new Date().toISOString(),
        styleCount: addedStyles.length,
    };

    registry.packs.push(pack);
    registry.customStyles.push(...addedStyles);
    writeRegistry(registry);

    return { pack, addedStyles };
}

function removeStylePack(packId) {
    const cleanId = path.basename(String(packId || '').trim());
    if (!cleanId) return false;
    const registry = readRegistry();
    const beforePacks = registry.packs.length;
    registry.packs = registry.packs.filter((p) => p.id !== cleanId);
    registry.customStyles = registry.customStyles.filter((s) => s.packId !== cleanId);
    if (registry.packs.length === beforePacks) return false;

    const packDir = path.resolve(CUSTOM_STYLES_DIR, cleanId);
    if (packDir.startsWith(CUSTOM_STYLES_DIR + path.sep) && fs.existsSync(packDir)) {
        fs.rmSync(packDir, { recursive: true, force: true });
    }
    writeRegistry(registry);
    return true;
}

function deleteCustomStyle(styleId) {
    const cleanId = String(styleId || '').trim();
    const registry = readRegistry();
    const target = registry.customStyles.find((s) => s.id === cleanId);
    if (!target) return false;

    registry.customStyles = registry.customStyles.filter((s) => s.id !== cleanId);
    if (target.packId && target.previewFile) {
        const packDir = path.resolve(CUSTOM_STYLES_DIR, path.basename(target.packId));
        const imgPath = path.resolve(packDir, path.basename(target.previewFile));
        if (imgPath.startsWith(CUSTOM_STYLES_DIR + path.sep) && fs.existsSync(imgPath)) {
            try { fs.unlinkSync(imgPath); } catch (_) {}
        }
    }
    // Remove empty pack entry
    if (target.packId && !registry.customStyles.some((s) => s.packId === target.packId)) {
        registry.packs = registry.packs.filter((p) => p.id !== target.packId);
        const packDir = path.resolve(CUSTOM_STYLES_DIR, path.basename(target.packId));
        if (packDir.startsWith(CUSTOM_STYLES_DIR + path.sep) && fs.existsSync(packDir)) {
            fs.rmSync(packDir, { recursive: true, force: true });
        }
    }
    writeRegistry(registry);
    return true;
}

module.exports = {
    BUILTIN_STYLES,
    LAYOUT_ARCHETYPES,
    MAX_ZIP_BYTES,
    listAllStyles,
    getStyleById,
    listPacks,
    getStylePreviewBuffer,
    resolvePreviewPath,
    importStylesFromZipBuffer,
    removeStylePack,
    deleteCustomStyle,
    validateSafeZipEntryName,
};
