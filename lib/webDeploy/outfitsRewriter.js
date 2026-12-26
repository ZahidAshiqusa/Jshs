'use strict';

const TEXT_FILE_RE = /\.(ts|tsx|js|jsx|mjs|cjs|json|css|md|txt|html?)$/i;
const SKIP_REWRITE_RE = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lock)$/i;

function sanitizeBrandText(raw, maxLen = 48) {
    return String(raw || '')
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/[\u0000-\u001F\u007F]/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim()
        .slice(0, maxLen);
}

function toHandleSegment(raw, fallback = 'store') {
    const seg = String(raw || '')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '')
        .slice(0, 24);
    return seg || fallback;
}

function escapeForSingleQuotedJs(str) {
    return String(str || '')
        .replace(/\\/g, '\\\\')
        .replace(/'/g, "\\'")
        .replace(/[\r\n]+/g, ' ');
}

function escapeForDoubleQuotedJs(str) {
    return String(str || '')
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/[\r\n]+/g, ' ');
}

function escapeForJsxText(str) {
    return String(str || '')
        .replace(/[<>]/g, '')
        .replace(/[{}]/g, '');
}

function applySafeBrandReplacements(text, ctx, { quoteMode = 'auto' } = {}) {
    const {
        siteName,
        siteNameUpper,
        location,
        locationUpper,
        handle,
        slugCombined,
    } = ctx;

    const jsxName = escapeForJsxText(siteName);
    const jsxLoc = escapeForJsxText(location);

    const encDoubleName = quoteMode === 'double' ? escapeForDoubleQuotedJs(siteName) : jsxName;
    const encDoubleLoc = quoteMode === 'double' ? escapeForDoubleQuotedJs(location) : jsxLoc;
    const encSingleName = quoteMode === 'single' ? escapeForSingleQuotedJs(siteName) : jsxName;
    const encSingleLoc = quoteMode === 'single' ? escapeForSingleQuotedJs(location) : jsxLoc;

    // For general mixed TS/TSX files, avoid breaking identifiers like __sbOutfitSessionSecret
    let out = text;

    // Combined phrases first
    out = out.replace(/SBOutfit\s+Hasilpur/g, `${encDoubleName} ${encDoubleLoc}`);
    out = out.replace(/SB\s+Outfit\s+Hasilpur/g, `${encDoubleName} ${encDoubleLoc}`);
    out = out.replace(/SB\s+OUTFIT\s+HASILPUR/g, `${encDoubleName.toUpperCase()} ${encDoubleLoc.toUpperCase()}`);

    // Social handles & slugs
    out = out.replace(/@sboutfit\.hasilpur/gi, handle);
    out = out.replace(/sboutfit\.hasilpur/gi, slugCombined);
    out = out.replace(/hasilpur-edition/gi, `${toHandleSegment(location, 'city')}-edition`);

    // Brand names (exact word/phrase boundaries so camelCase variable names like __sbOutfitSessionSecret stay intact!)
    out = out.replace(/\bSB\s+Outfit\b/g, quoteMode === 'single' ? encSingleName : encDoubleName);
    out = out.replace(/\bSB\s+OUTFIT\b/g, quoteMode === 'single' ? escapeForSingleQuotedJs(siteNameUpper) : escapeForDoubleQuotedJs(siteNameUpper));
    out = out.replace(/\bSBOutfit\b/g, quoteMode === 'single' ? encSingleName : encDoubleName);
    out = out.replace(/\bSBOUTFIT\b/g, quoteMode === 'single' ? escapeForSingleQuotedJs(siteNameUpper) : escapeForDoubleQuotedJs(siteNameUpper));

    // City / location words
    out = out.replace(/\bHASILPUR\b/g, quoteMode === 'single' ? escapeForSingleQuotedJs(locationUpper) : escapeForDoubleQuotedJs(locationUpper));
    out = out.replace(/\bHasilpur\b/g, quoteMode === 'single' ? encSingleLoc : encDoubleLoc);

    return out;
}

function rewriteStoreJson(rawText, ctx) {
    const parsed = JSON.parse(rawText);
    const originalWhatsapp = parsed?.settings?.whatsappNumber;

    if (parsed && typeof parsed === 'object' && parsed.settings && typeof parsed.settings === 'object') {
        const s = parsed.settings;
        const replaceCopy = (val) => {
            if (typeof val !== 'string') return val;
            return applySafeBrandReplacements(val, ctx, { quoteMode: 'plain' });
        };

        s.brandName = ctx.siteName;
        s.brandSubtitle = ctx.locationUpper;
        s.storeCity = ctx.location;
        s.instagramHandle = ctx.handle;
        if (typeof s.storeAddress === 'string' && s.storeAddress.trim()) {
            s.storeAddress = s.storeAddress.includes('Hasilpur')
                ? replaceCopy(s.storeAddress)
                : `${ctx.location}, Pakistan`;
        }
        if (typeof s.tagline === 'string') s.tagline = replaceCopy(s.tagline);
        if (typeof s.announcementText === 'string') s.announcementText = replaceCopy(s.announcementText);
        if (typeof s.heroDescription === 'string') s.heroDescription = replaceCopy(s.heroDescription);
        if (typeof s.customerCountLabel === 'string') s.customerCountLabel = replaceCopy(s.customerCountLabel);
        s.enablePreloader = true;

        // Strictly preserve original WhatsApp number untouched
        if (originalWhatsapp !== undefined) {
            s.whatsappNumber = originalWhatsapp;
        }
    }

    // Rewrite any copy references inside products while preserving whatsappNumber
    if (Array.isArray(parsed?.products)) {
        for (const p of parsed.products) {
            if (typeof p?.description === 'string') {
                p.description = applySafeBrandReplacements(p.description, ctx, { quoteMode: 'plain' });
            }
            if (typeof p?.name === 'string') {
                p.name = applySafeBrandReplacements(p.name, ctx, { quoteMode: 'plain' });
            }
            if (typeof p?.slug === 'string') {
                p.slug = p.slug.replace(/hasilpur/gi, toHandleSegment(ctx.location, 'city'));
            }
        }
    }

    // Safety assertion
    if (originalWhatsapp !== undefined && parsed?.settings?.whatsappNumber !== originalWhatsapp) {
        parsed.settings.whatsappNumber = originalWhatsapp;
    }

    return {
        text: JSON.stringify(parsed, null, 2) + '\n',
        preservedWhatsapp: originalWhatsapp !== undefined ? String(originalWhatsapp) : null,
    };
}

function rewritePreloaderTsx(rawText, ctx) {
    const safeSingle = escapeForSingleQuotedJs(escapeForJsxText(ctx.siteName));
    const safeDoubleAria = escapeForDoubleQuotedJs(escapeForJsxText(`${ctx.siteName} ${ctx.location}`));
    const safeJsxLoc = escapeForJsxText(ctx.location);

    let out = rawText;
    // Update animated BRAND_LETTERS array used on the curtain loading screen
    out = out.replace(
        /const\s+BRAND_LETTERS\s*=\s*['"][^'"]*['"]\.split\(['"]{2}\);/,
        `const BRAND_LETTERS = '${safeSingle}'.split('');`
    );
    // Update aria-label="Loading ..."
    out = out.replace(
        /aria-label="Loading [^"]*"/,
        `aria-label="Loading ${safeDoubleAria}"`
    );
    // Update subtitle inside preloader
    out = out.replace(/Hasilpur\s+Atelier/g, `${safeJsxLoc} Atelier`);
    // Catch any remaining brand/city strings inside Preloader copy
    out = applySafeBrandReplacements(out, ctx, { quoteMode: 'double' });
    return out;
}

function rewriteSeedTs(rawText, ctx) {
    // Protect whatsappNumber value strictly using a placeholder before replacing text
    const waMatches = [];
    let protectedText = rawText.replace(/(whatsappNumber\s*:\s*['"][^'"]*['"])/g, (match) => {
        const token = `__PRESERVE_WA_${waMatches.length}__`;
        waMatches.push(match);
        return token;
    });

    // Replace brand/location copy using single-quote-safe escaping
    protectedText = protectedText.replace(
        /(brandName\s*:\s*)'[^']*'/g,
        `$1'${escapeForSingleQuotedJs(ctx.siteName)}'`
    );
    protectedText = protectedText.replace(
        /(brandSubtitle\s*:\s*)'[^']*'/g,
        `$1'${escapeForSingleQuotedJs(ctx.locationUpper)}'`
    );
    protectedText = protectedText.replace(
        /(storeCity\s*:\s*)'[^']*'/g,
        `$1'${escapeForSingleQuotedJs(ctx.location)}'`
    );
    protectedText = protectedText.replace(
        /(instagramHandle\s*:\s*)'[^']*'/g,
        `$1'${escapeForSingleQuotedJs(ctx.handle)}'`
    );
    protectedText = applySafeBrandReplacements(protectedText, ctx, { quoteMode: 'single' });

    // Restore original whatsappNumber verbatim
    waMatches.forEach((orig, idx) => {
        protectedText = protectedText.replace(`__PRESERVE_WA_${idx}__`, orig);
    });
    return protectedText;
}

function rewriteLayoutTsx(rawText, ctx) {
    const safeName = escapeForDoubleQuotedJs(escapeForJsxText(ctx.siteName));
    const safeLoc = escapeForDoubleQuotedJs(escapeForJsxText(ctx.location));
    let out = rawText;
    out = out.replace(/SBOutfit\s+Hasilpur/g, `${safeName} ${safeLoc}`);
    out = out.replace(/SB\s+Outfit/g, safeName);
    out = out.replace(/SBOutfit/g, safeName);
    out = out.replace(/\bHasilpur\b/g, safeLoc);
    return out;
}

function rewriteOutfitsTemplateFiles(files, { siteName, location }) {
    const cleanName = sanitizeBrandText(siteName, 48);
    const cleanLoc = sanitizeBrandText(location, 40);
    if (!cleanName || cleanName.length < 3) {
        throw new Error('Website name must be at least 3 characters.');
    }
    if (!cleanLoc || cleanLoc.length < 2) {
        throw new Error('Location must be at least 2 characters.');
    }

    const nameSeg = toHandleSegment(cleanName, 'outfits');
    const locSeg = toHandleSegment(cleanLoc, 'pk');
    const ctx = {
        siteName: cleanName,
        siteNameUpper: cleanName.toUpperCase(),
        location: cleanLoc,
        locationUpper: cleanLoc.toUpperCase(),
        handle: `@${nameSeg}.${locSeg}`,
        slugCombined: `${nameSeg}.${locSeg}`,
    };

    let preservedWhatsapp = null;
    const rewritten = [];

    for (const file of files) {
        const relPath = String(file.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
        const rawBuf = Buffer.isBuffer(file.content)
            ? file.content
            : Buffer.from(String(file.content || ''), 'utf8');

        if (!TEXT_FILE_RE.test(relPath) || SKIP_REWRITE_RE.test(relPath) || rawBuf.length > 2 * 1024 * 1024) {
            rewritten.push({ path: relPath, content: rawBuf });
            continue;
        }

        const rawText = rawBuf.toString('utf8');
        let nextText = rawText;

        if (relPath === 'data/store.json') {
            try {
                const res = rewriteStoreJson(rawText, ctx);
                nextText = res.text;
                if (res.preservedWhatsapp !== null) preservedWhatsapp = res.preservedWhatsapp;
            } catch (_) {
                nextText = rawText;
            }
        } else if (relPath === 'components/storefront/Preloader.tsx') {
            nextText = rewritePreloaderTsx(rawText, ctx);
        } else if (relPath === 'lib/server/seed.ts') {
            nextText = rewriteSeedTs(rawText, ctx);
        } else if (relPath === 'app/layout.tsx') {
            nextText = rewriteLayoutTsx(rawText, ctx);
        } else {
            // General TSX/TS/MD files: protect any whatsappNumber property literals
            const waTokens = [];
            let safeSrc = rawText.replace(/(['"]?whatsappNumber['"]?\s*[:=]\s*['"][^'"]*['"])/g, (m) => {
                const tok = `__WA_KEEP_${waTokens.length}__`;
                waTokens.push(m);
                return tok;
            });
            safeSrc = applySafeBrandReplacements(safeSrc, ctx, { quoteMode: 'auto' });
            waTokens.forEach((orig, idx) => {
                safeSrc = safeSrc.replace(`__WA_KEEP_${idx}__`, orig);
            });
            nextText = safeSrc;
        }

        rewritten.push({
            path: relPath,
            content: Buffer.from(nextText, 'utf8'),
        });
    }

    return { files: rewritten, preservedWhatsapp, context: ctx };
}

module.exports = {
    sanitizeBrandText,
    rewriteOutfitsTemplateFiles,
};
