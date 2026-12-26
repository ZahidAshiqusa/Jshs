'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AdmZip = require('adm-zip');
const { DATA_DIR } = require('../storagePaths');

const TEMPLATES_DIR = path.join(DATA_DIR, 'templates');
const TEMPLATES_DB_PATH = path.join(DATA_DIR, 'web_templates.json');
const REQUESTS_DB_PATH = path.join(DATA_DIR, 'web_deploy_requests.json');

const MAX_ZIP_FILES = 300;
const MAX_ZIP_TOTAL_BYTES = 25 * 1024 * 1024; // 25 MB uncompressed
const MAX_SINGLE_FILE_BYTES = 5 * 1024 * 1024; // 5 MB per file
const MAX_REQUEST_HISTORY = 200;

const RESERVED_SLUGS = new Set([
    'www', 'api', 'app', 'admin', 'vercel', 'github', 'mail', 'ftp',
    'settings', 'login', 'logout', 'signup', 'auth', 'static', 'assets',
    'cdn', 'dashboard', 'status', 'docs', 'blog', 'help', 'support',
]);

const SKIP_DIRS = new Set(['node_modules', '.git', '__MACOSX', '.next', '.turbo', '.vercel']);
const SKIP_FILES = new Set(['.DS_Store', 'Thumbs.db', '.env', '.env.local', '.env.production', '.env.development']);

function ensureDirs() {
    for (const dir of [DATA_DIR, TEMPLATES_DIR]) {
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
    }
}

function readJsonArray(filePath) {
    try {
        if (!fs.existsSync(filePath)) return [];
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
        return [];
    }
}

function writeJsonArrayAtomic(filePath, data) {
    ensureDirs();
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
}

function toValidSlug(raw) {
    const cleaned = String(raw || '')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9\s-]/g, '')
        .trim()
        .replace(/[\s_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 50)
        .replace(/-+$/g, '');
    return cleaned;
}

function validateSiteSlug(rawName) {
    const displayName = String(rawName || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 60);
    if (!displayName) {
        return { ok: false, error: 'Please enter a website name.' };
    }
    const slug = toValidSlug(displayName);
    if (!slug || slug.length < 3) {
        return {
            ok: false,
            error: 'Website name must contain at least 3 letters or numbers (e.g. "Ali Coffee Shop").',
        };
    }
    if (!/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(slug)) {
        return {
            ok: false,
            error: 'Website name must produce a valid lowercase letters, numbers, and hyphens domain.',
        };
    }
    if (RESERVED_SLUGS.has(slug)) {
        return {
            ok: false,
            error: `"${slug}" is a reserved name. Please choose a more unique website name.`,
        };
    }
    return { ok: true, displayName, slug, targetDomain: `${slug}.vercel.app` };
}

function parseGitHubRepoUrl(rawInput) {
    const raw = String(rawInput || '').trim();
    if (!raw) return null;

    // Allow shorthand owner/repo
    if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(raw)) {
        const [owner, repoRaw] = raw.split('/');
        const repo = repoRaw.replace(/\.git$/i, '');
        if (!owner || !repo || owner === '.' || owner === '..' || repo === '.' || repo === '..') return null;
        return {
            owner,
            repo,
            fullName: `${owner}/${repo}`,
            url: `https://github.com/${owner}/${repo}`,
        };
    }

    let parsed;
    try {
        parsed = new URL(raw);
    } catch (_) {
        return null;
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') return null;
    if (parsed.username || parsed.password) return null;

    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return null;
    const owner = parts[0];
    const repo = parts[1].replace(/\.git$/i, '');
    if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) return null;
    if (owner === '.' || owner === '..' || repo === '.' || repo === '..') return null;

    return {
        owner,
        repo,
        fullName: `${owner}/${repo}`,
        url: `https://github.com/${owner}/${repo}`,
    };
}

function shouldSkipRelativePath(relPath) {
    const normalized = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalized) return true;
    const parts = normalized.split('/');
    for (const part of parts.slice(0, -1)) {
        if (!part || part === '.' || part === '..' || SKIP_DIRS.has(part)) return true;
    }
    const base = parts[parts.length - 1];
    if (!base || base === '.' || base === '..' || SKIP_FILES.has(base)) return true;
    if (/^\.env\..+/i.test(base) && base.toLowerCase() !== '.env.example') return true;
    return false;
}

function detectFrameworkFromPackageJson(pkgObj) {
    if (!pkgObj || typeof pkgObj !== 'object') return 'static';
    const deps = { ...(pkgObj.dependencies || {}), ...(pkgObj.devDependencies || {}) };
    if (deps.next) return 'nextjs';
    if (deps.astro) return 'astro';
    if (deps['@sveltejs/kit']) return 'svelte';
    if (deps.vite) return 'vite';
    if (deps['react-scripts']) return 'create-react-app';
    if (deps.vue) return 'vue';
    return 'static';
}

function detectFrameworkFromFiles(fileEntries) {
    const pkgEntry = (fileEntries || []).find((f) => {
        const p = String(f.path || '').replace(/\\/g, '/').toLowerCase();
        return p === 'package.json';
    });
    if (!pkgEntry) return 'static';
    try {
        const text = Buffer.isBuffer(pkgEntry.content)
            ? pkgEntry.content.toString('utf8')
            : String(pkgEntry.content || '');
        return detectFrameworkFromPackageJson(JSON.parse(text));
    } catch (_) {
        return 'static';
    }
}

function stripCommonTopFolder(pathsList) {
    if (!Array.isArray(pathsList) || pathsList.length === 0) return '';
    const firstParts = pathsList.map((p) => String(p).replace(/\\/g, '/').split('/')[0]);
    const candidate = firstParts[0];
    if (!candidate) return '';
    const allShare = pathsList.every((p) => {
        const norm = String(p).replace(/\\/g, '/');
        return norm.startsWith(`${candidate}/`);
    });
    return allShare ? `${candidate}/` : '';
}

function extractZipTemplate(zipFilePath, templateSlug) {
    ensureDirs();
    const safeSlug = toValidSlug(templateSlug) || `tpl-${Date.now()}`;
    const destDir = path.resolve(TEMPLATES_DIR, safeSlug);
    const resolvedBase = path.resolve(TEMPLATES_DIR);
    if (!destDir.startsWith(resolvedBase + path.sep)) {
        throw new Error('Invalid template destination path.');
    }

    if (fs.existsSync(destDir)) {
        fs.rmSync(destDir, { recursive: true, force: true });
    }
    fs.mkdirSync(destDir, { recursive: true });

    const zip = new AdmZip(zipFilePath);
    const entries = zip.getEntries().filter((e) => !e.isDirectory);
    if (entries.length === 0) {
        fs.rmSync(destDir, { recursive: true, force: true });
        throw new Error('The uploaded ZIP archive is empty.');
    }

    const rawPaths = entries.map((e) => String(e.entryName || '').replace(/\\/g, '/').replace(/^\/+/, ''));
    const prefixToStrip = stripCommonTopFolder(rawPaths);

    let fileCount = 0;
    let totalBytes = 0;
    const extractedFiles = [];

    for (const entry of entries) {
        let rel = String(entry.entryName || '').replace(/\\/g, '/').replace(/^\/+/, '');
        if (prefixToStrip && rel.startsWith(prefixToStrip)) {
            rel = rel.slice(prefixToStrip.length);
        }
        if (rel.split('/').some((seg) => seg === '..')) {
            fs.rmSync(destDir, { recursive: true, force: true });
            throw new Error(`Unsafe path traversal detected inside ZIP archive: ${rel}`);
        }
        if (shouldSkipRelativePath(rel)) continue;

        const targetPath = path.resolve(destDir, rel);
        if (!targetPath.startsWith(destDir + path.sep)) {
            fs.rmSync(destDir, { recursive: true, force: true });
            throw new Error(`Unsafe path detected inside ZIP archive: ${rel}`);
        }

        const buf = entry.getData();
        if (buf.length > MAX_SINGLE_FILE_BYTES) {
            fs.rmSync(destDir, { recursive: true, force: true });
            throw new Error(`File "${rel}" exceeds the 5 MB single-file limit.`);
        }

        fileCount++;
        totalBytes += buf.length;
        if (fileCount > MAX_ZIP_FILES) {
            fs.rmSync(destDir, { recursive: true, force: true });
            throw new Error(`Template exceeds the maximum limit of ${MAX_ZIP_FILES} files.`);
        }
        if (totalBytes > MAX_ZIP_TOTAL_BYTES) {
            fs.rmSync(destDir, { recursive: true, force: true });
            throw new Error('Template uncompressed size exceeds the 25 MB limit.');
        }

        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.writeFileSync(targetPath, buf);
        extractedFiles.push({ path: rel, content: buf, size: buf.length });
    }

    if (extractedFiles.length === 0) {
        fs.rmSync(destDir, { recursive: true, force: true });
        throw new Error('No usable project files were found in the ZIP archive.');
    }

    return {
        destDir,
        fileCount: extractedFiles.length,
        totalBytes,
        framework: detectFrameworkFromFiles(extractedFiles),
    };
}

function readZipTemplateFiles(template) {
    if (!template || template.sourceType !== 'zip' || !template.storageKey) {
        throw new Error('Template files are not stored locally.');
    }
    const baseDir = path.resolve(TEMPLATES_DIR);
    const tplDir = path.resolve(TEMPLATES_DIR, template.storageKey);
    if (!tplDir.startsWith(baseDir + path.sep) || !fs.existsSync(tplDir)) {
        throw new Error(`Stored ZIP files for template "${template.name}" are missing.`);
    }

    const files = [];
    const walk = (current) => {
        const items = fs.readdirSync(current, { withFileTypes: true });
        for (const item of items) {
            const full = path.join(current, item.name);
            const rel = path.relative(tplDir, full).replace(/\\/g, '/');
            if (item.isDirectory()) {
                if (SKIP_DIRS.has(item.name)) continue;
                walk(full);
            } else if (item.isFile()) {
                if (shouldSkipRelativePath(rel)) continue;
                const buf = fs.readFileSync(full);
                files.push({ path: rel, content: buf });
            }
        }
    };
    walk(tplDir);
    return files;
}

const BUILTIN_OUTFITS_TEMPLATE = {
    id: 'tpl_outfits_cwf',
    slug: 'outfits-store',
    name: 'Outfits Store',
    description: 'Streetwear & outfits e-commerce store with /admin & custom loading curtain',
    sourceType: 'github',
    sourceRepo: 'ZahidAshiqusa/Cwf',
    sourceUrl: 'https://github.com/ZahidAshiqusa/Cwf',
    branch: 'main',
    rootDir: '',
    framework: 'nextjs',
    wizardType: 'outfits',
    instantDeploy: true,
    builtIn: true,
    storageKey: null,
    fileCount: null,
    enabled: true,
    createdAt: '2026-12-25T00:00:00.000Z',
    updatedAt: '2026-12-25T00:00:00.000Z',
};

function mergeBuiltInTemplates(list) {
    const arr = Array.isArray(list) ? list : [];
    const hasOutfits = arr.some(
        (t) => t && (String(t.id).toLowerCase() === BUILTIN_OUTFITS_TEMPLATE.id || String(t.slug).toLowerCase() === BUILTIN_OUTFITS_TEMPLATE.slug)
    );
    return hasOutfits ? arr : [BUILTIN_OUTFITS_TEMPLATE, ...arr];
}

// ── Template CRUD ──────────────────────────────────────────────────────────

function listTemplates({ onlyEnabled = false } = {}) {
    const all = mergeBuiltInTemplates(readJsonArray(TEMPLATES_DB_PATH));
    return onlyEnabled ? all.filter((t) => t.enabled !== false) : all;
}

function getTemplate(idOrSlug) {
    const key = String(idOrSlug || '').trim().toLowerCase();
    if (!key) return null;
    const all = mergeBuiltInTemplates(readJsonArray(TEMPLATES_DB_PATH));
    return (
        all.find((t) => String(t.id).toLowerCase() === key) ||
        all.find((t) => String(t.slug).toLowerCase() === key) ||
        null
    );
}

function addGitHubTemplate({ name, description = '', repoUrl, branch = 'main', rootDir = '', framework = 'auto' }) {
    const cleanName = String(name || '').trim().slice(0, 60);
    if (!cleanName) throw new Error('Template name is required.');
    const parsedRepo = parseGitHubRepoUrl(repoUrl);
    if (!parsedRepo) {
        throw new Error('Provide a valid GitHub repository URL (https://github.com/owner/repo).');
    }
    const cleanBranch = String(branch || 'main').trim().replace(/[^\w./-]/g, '').slice(0, 60) || 'main';
    const cleanRoot = String(rootDir || '').trim().replace(/^\/+|\/+$/g, '').replace(/\.\./g, '').slice(0, 80);

    const templates = readJsonArray(TEMPLATES_DB_PATH);
    let slug = toValidSlug(cleanName) || `tpl-${Date.now().toString(36)}`;
    if (templates.some((t) => t.slug === slug)) {
        slug = `${slug}-${crypto.randomBytes(2).toString('hex')}`;
    }

    const now = new Date().toISOString();
    const record = {
        id: `tpl_${crypto.randomBytes(4).toString('hex')}`,
        slug,
        name: cleanName,
        description: String(description || '').trim().slice(0, 180),
        sourceType: 'github',
        sourceRepo: parsedRepo.fullName,
        sourceUrl: parsedRepo.url,
        branch: cleanBranch,
        rootDir: cleanRoot,
        framework: framework && framework !== 'auto' ? String(framework).toLowerCase().slice(0, 24) : 'auto',
        storageKey: null,
        fileCount: null,
        enabled: true,
        createdAt: now,
        updatedAt: now,
    };

    templates.unshift(record);
    writeJsonArrayAtomic(TEMPLATES_DB_PATH, templates);
    return record;
}

function addZipTemplate({ name, description = '', zipFilePath, framework = 'auto' }) {
    const cleanName = String(name || '').trim().slice(0, 60);
    if (!cleanName) throw new Error('Template name is required.');
    const templates = readJsonArray(TEMPLATES_DB_PATH);
    let slug = toValidSlug(cleanName) || `tpl-${Date.now().toString(36)}`;
    if (templates.some((t) => t.slug === slug)) {
        slug = `${slug}-${crypto.randomBytes(2).toString('hex')}`;
    }
    const storageKey = `${slug}-${crypto.randomBytes(2).toString('hex')}`;
    const extracted = extractZipTemplate(zipFilePath, storageKey);

    const now = new Date().toISOString();
    const record = {
        id: `tpl_${crypto.randomBytes(4).toString('hex')}`,
        slug,
        name: cleanName,
        description: String(description || '').trim().slice(0, 180),
        sourceType: 'zip',
        sourceRepo: null,
        sourceUrl: null,
        branch: 'main',
        rootDir: '',
        framework: framework && framework !== 'auto' ? String(framework).toLowerCase().slice(0, 24) : extracted.framework,
        storageKey,
        fileCount: extracted.fileCount,
        totalBytes: extracted.totalBytes,
        enabled: true,
        createdAt: now,
        updatedAt: now,
    };

    templates.unshift(record);
    writeJsonArrayAtomic(TEMPLATES_DB_PATH, templates);
    return record;
}

function updateTemplate(id, patch = {}) {
    const templates = readJsonArray(TEMPLATES_DB_PATH);
    const idx = templates.findIndex((t) => t.id === id);
    if (idx === -1) return null;
    const current = templates[idx];
    const next = {
        ...current,
        ...(patch.name !== undefined ? { name: String(patch.name).trim().slice(0, 60) || current.name } : {}),
        ...(patch.description !== undefined ? { description: String(patch.description).trim().slice(0, 180) } : {}),
        ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
        updatedAt: new Date().toISOString(),
    };
    templates[idx] = next;
    writeJsonArrayAtomic(TEMPLATES_DB_PATH, templates);
    return next;
}

function deleteTemplate(id) {
    const templates = readJsonArray(TEMPLATES_DB_PATH);
    const idx = templates.findIndex((t) => t.id === id);
    if (idx === -1) return false;
    const [removed] = templates.splice(idx, 1);
    writeJsonArrayAtomic(TEMPLATES_DB_PATH, templates);

    if (removed?.sourceType === 'zip' && removed?.storageKey) {
        const baseDir = path.resolve(TEMPLATES_DIR);
        const tplDir = path.resolve(TEMPLATES_DIR, removed.storageKey);
        if (tplDir.startsWith(baseDir + path.sep) && fs.existsSync(tplDir)) {
            fs.rmSync(tplDir, { recursive: true, force: true });
        }
    }
    return true;
}

// ── Deploy Request Queue CRUD ──────────────────────────────────────────────

function generateRequestId(existing) {
    for (let i = 0; i < 12; i++) {
        const candidate = `WD${Math.floor(1000 + Math.random() * 9000)}`;
        if (!existing.some((r) => r.id === candidate)) return candidate;
    }
    return `WD${Date.now().toString(36).toUpperCase().slice(-5)}`;
}

function listDeployRequests({ status = null, limit = 50 } = {}) {
    const all = readJsonArray(REQUESTS_DB_PATH);
    const filtered = status ? all.filter((r) => r.status === status) : all;
    return filtered.slice(0, Math.max(1, Math.min(200, Number(limit) || 50)));
}

function getDeployRequest(id) {
    const key = String(id || '').trim().toUpperCase();
    if (!key) return null;
    const all = readJsonArray(REQUESTS_DB_PATH);
    return all.find((r) => String(r.id).toUpperCase() === key) || null;
}

function createDeployRequest(data = {}) {
    const requests = readJsonArray(REQUESTS_DB_PATH);
    const now = new Date().toISOString();
    const record = {
        id: generateRequestId(requests),
        templateId: String(data.templateId || ''),
        templateName: String(data.templateName || ''),
        siteName: String(data.siteName || ''),
        siteSlug: String(data.siteSlug || ''),
        targetDomain: `${String(data.siteSlug || '')}.vercel.app`,
        requesterJid: String(data.requesterJid || ''),
        requesterChatJid: String(data.requesterChatJid || data.requesterJid || ''),
        requesterNumber: String(data.requesterNumber || ''),
        sessionNumber: String(data.sessionNumber || ''),
        status: data.status || 'pending_approval',
        githubRepoFullName: null,
        githubRepoUrl: null,
        vercelProjectId: null,
        vercelDeploymentId: null,
        deploymentState: null,
        liveUrl: null,
        error: null,
        approvedBy: data.approvedBy || null,
        rejectedReason: null,
        createdAt: now,
        updatedAt: now,
    };

    requests.unshift(record);
    if (requests.length > MAX_REQUEST_HISTORY) {
        requests.length = MAX_REQUEST_HISTORY;
    }
    writeJsonArrayAtomic(REQUESTS_DB_PATH, requests);
    return record;
}

function updateDeployRequest(id, patch = {}) {
    const key = String(id || '').trim().toUpperCase();
    const requests = readJsonArray(REQUESTS_DB_PATH);
    const idx = requests.findIndex((r) => String(r.id).toUpperCase() === key);
    if (idx === -1) return null;
    const next = {
        ...requests[idx],
        ...patch,
        updatedAt: new Date().toISOString(),
    };
    requests[idx] = next;
    writeJsonArrayAtomic(REQUESTS_DB_PATH, requests);
    return next;
}

function tryTransitionRequestStatus(id, expectedStatuses, nextStatus, patch = {}) {
    const allowed = Array.isArray(expectedStatuses) ? expectedStatuses : [expectedStatuses];
    const key = String(id || '').trim().toUpperCase();
    const requests = readJsonArray(REQUESTS_DB_PATH);
    const idx = requests.findIndex((r) => String(r.id).toUpperCase() === key);
    if (idx === -1) return { ok: false, reason: 'not_found', record: null };
    const current = requests[idx];
    if (!allowed.includes(current.status)) {
        return { ok: false, reason: 'invalid_state', record: current };
    }
    const next = {
        ...current,
        ...patch,
        status: nextStatus,
        updatedAt: new Date().toISOString(),
    };
    requests[idx] = next;
    writeJsonArrayAtomic(REQUESTS_DB_PATH, requests);
    return { ok: true, record: next };
}

module.exports = {
    TEMPLATES_DIR,
    toValidSlug,
    validateSiteSlug,
    parseGitHubRepoUrl,
    shouldSkipRelativePath,
    detectFrameworkFromFiles,
    detectFrameworkFromPackageJson,
    readZipTemplateFiles,
    listTemplates,
    getTemplate,
    addGitHubTemplate,
    addZipTemplate,
    updateTemplate,
    deleteTemplate,
    listDeployRequests,
    getDeployRequest,
    createDeployRequest,
    updateDeployRequest,
    tryTransitionRequestStatus,
};
