'use strict';

/**
 * Unified Single-Message Interactive Button & Menu Helper (`baileys@7.2.2` + `kango-wa`)
 *
 * Strictly dispatches ONE message matching the session's active button style:
 *   Style 1 (.button1 / .bset 1 — Default): Native Flow Interactive Quick-Reply Cards (`interactive.nativeFlow`)
 *   Style 2 (.button2 / .bset 2): Classic Sectioned Drawer List (`listMessage`)
 *   Style 3 (.button3 / .bset 3): Classic Legacy Reply Pill Buttons (`buttonsMessage` / `templateMessage`)
 *   Style 4 (.button4 / .bset 4 / .buttonmode off): Plain Text Only (no interactive widgets)
 *   Style 5 (.button5 / .bset 5 / .richmenu): Swipeable Rich Multi-Card Carousel (`interactive.carousel`)
 *   Style 6 (.button6 / .bset 6 / .richbtn): Rich Media-Header Interactive Card & Native Buttons (`interactive.nativeFlow`)
 */

const { AsyncLocalStorage } = require('async_hooks');
const { sendButtons } = require('kango-wa');
const { getContentType, normalizeMessageContent } = require('baileys');
const { loadConfig } = require('./config');
const { readRandomBrandImage } = require('./imagePicker');

const MAX_NATIVE_QUICK_REPLY = 10;
const MAX_ROWS_PER_SECTION = 10;
const MAX_CAROUSEL_CARDS = 10;
const MAX_INTERACTIVE_BODY_CHARS = 1800;

const sessionContextStorage = new AsyncLocalStorage();

function runWithSessionContext(sessionNumber, fn) {
    const clean = sessionNumber ? String(sessionNumber).replace(/\D/g, '') || null : null;
    return sessionContextStorage.run(clean, fn);
}

function resolveSessionNumber(sockOrSessionNumber = null) {
    if (typeof sockOrSessionNumber === 'string' || typeof sockOrSessionNumber === 'number') {
        const cleaned = String(sockOrSessionNumber).replace(/\D/g, '');
        if (cleaned) return cleaned;
    }
    if (sockOrSessionNumber && typeof sockOrSessionNumber === 'object') {
        if (sockOrSessionNumber._sessionNumber) {
            return String(sockOrSessionNumber._sessionNumber).replace(/\D/g, '') || null;
        }
        const uid = String(sockOrSessionNumber.user?.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
        if (uid) return uid;
    }
    return sessionContextStorage.getStore() || null;
}

function getButtonConfig(sockOrSessionNumber = null) {
    const sessionNumber = resolveSessionNumber(sockOrSessionNumber);
    const cfg = loadConfig(sessionNumber);
    const mode = String(cfg?.BUTTONMODE ?? 'on').toLowerCase().trim();
    if (!cfg || mode === 'off' || mode === 'false' || String(cfg.BUTTON_STYLE) === '4') {
        return { enabled: false, style: '4', cfg, sessionNumber };
    }
    const rawStyle = String(cfg.BUTTON_STYLE || '1').trim();
    const style = ['1', '2', '3', '5', '6'].includes(rawStyle) ? rawStyle : '1';
    return { enabled: true, style, cfg, sessionNumber };
}

function isButtonModeOn(sockOrSessionNumber = null) {
    return getButtonConfig(sockOrSessionNumber).enabled;
}

function resolveMediaBuffer(input) {
    if (!input) return null;
    if (Buffer.isBuffer(input)) return input;
    if (typeof input === 'string') {
        const trimmed = input.trim();
        if (!trimmed) return null;
        if (/^https?:\/\//i.test(trimmed)) return { url: trimmed };
        try {
            const fs = require('fs');
            if (fs.existsSync(trimmed)) return fs.readFileSync(trimmed);
        } catch (_) {}
        return null;
    }
    if (typeof input === 'object') {
        if (input.url) return { url: String(input.url) };
        if (Buffer.isBuffer(input.buffer)) return input.buffer;
    }
    return null;
}

function sanitizeRow(row, idx) {
    const id = String(row?.id || row?.rowId || row?.buttonId || row?.title || row?.text || `opt_${idx + 1}`).trim();
    const title = String(row?.title || row?.text || row?.buttonText?.displayText || id || `Option ${idx + 1}`)
        .replace(/[\r\n]+/g, ' ')
        .trim()
        .slice(0, 24);
    const desc = row?.description
        ? String(row.description).replace(/[\r\n]+/g, ' ').trim().slice(0, 72)
        : '';
    return {
        id: id || `opt_${idx + 1}`,
        title: title || `Option ${idx + 1}`,
        ...(desc ? { description: desc } : {}),
    };
}

function chunkSections(sections, defaultSectionTitle = 'Select an option') {
    const result = [];
    let globalIdx = 0;

    for (const sec of sections) {
        if (!sec || !Array.isArray(sec.rows) || sec.rows.length === 0) continue;
        const fullTitle = String(sec.title || defaultSectionTitle).trim() || 'Options';
        const seenIds = new Set();
        const cleanedRows = [];
        for (const r of sec.rows) {
            if (!r) continue;
            const norm = sanitizeRow(r, globalIdx++);
            let uniqueId = norm.id;
            if (seenIds.has(uniqueId)) {
                uniqueId = `${norm.id}_${globalIdx}`;
            }
            seenIds.add(uniqueId);
            cleanedRows.push({ ...norm, id: uniqueId });
        }

        if (cleanedRows.length <= MAX_ROWS_PER_SECTION) {
            result.push({
                title: fullTitle.slice(0, 24),
                rows: cleanedRows,
            });
            continue;
        }

        const baseTitle = fullTitle.slice(0, 20) || 'Options';
        for (let i = 0; i < cleanedRows.length; i += MAX_ROWS_PER_SECTION) {
            const slice = cleanedRows.slice(i, i + MAX_ROWS_PER_SECTION);
            const partSuffix = i === 0 ? '' : ` (${Math.floor(i / MAX_ROWS_PER_SECTION) + 1})`;
            result.push({
                title: `${baseTitle}${partSuffix}`.slice(0, 24),
                rows: slice,
            });
        }
    }
    return result;
}

function extractStructuredInputs(opts = {}) {
    const {
        buttons,
        sections,
        menuTitle = 'Menu',
        buttonText,
        sectionTitle = 'Select an option',
    } = opts;

    const actionMeta = [];
    const quickReplyCandidates = [];
    const seenQuickIds = new Set();
    const collectedSections = [];
    const looseRows = [];
    const selectorButtonLabel = String(buttonText || menuTitle || 'Select Option').slice(0, 20);

    const pushQuickReply = (rawId, rawText, description) => {
        const id = String(rawId || rawText || '').trim();
        const text = String(rawText || rawId || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 24);
        if (!id || !text) return;
        let uniqId = id;
        if (seenQuickIds.has(uniqId)) {
            uniqId = `${id}_${seenQuickIds.size + 1}`;
        }
        seenQuickIds.add(uniqId);
        quickReplyCandidates.push({
            id,
            text,
            ...(description ? { description: String(description).slice(0, 72) } : {}),
        });
    };

    const inputButtons = Array.isArray(buttons) ? buttons : [];
    for (const btn of inputButtons) {
        if (!btn || typeof btn !== 'object') continue;

        if (Array.isArray(btn.sections) && btn.sections.length > 0) {
            if (!Array.isArray(sections) || sections.length === 0) {
                for (const sec of btn.sections) {
                    if (sec && Array.isArray(sec.rows) && sec.rows.length > 0) {
                        collectedSections.push(sec);
                        for (const r of sec.rows) {
                            const norm = sanitizeRow(r, quickReplyCandidates.length);
                            pushQuickReply(norm.id, norm.title, norm.description);
                        }
                    }
                }
            }
            continue;
        }

        if (btn.name === 'single_select' && btn.buttonParamsJson) {
            try {
                const parsed = JSON.parse(btn.buttonParamsJson);
                if (Array.isArray(parsed.sections) && parsed.sections.length > 0) {
                    if (!Array.isArray(sections) || sections.length === 0) {
                        for (const sec of parsed.sections) {
                            if (sec && Array.isArray(sec.rows) && sec.rows.length > 0) {
                                collectedSections.push(sec);
                                for (const r of sec.rows) {
                                    const norm = sanitizeRow(r, quickReplyCandidates.length);
                                    pushQuickReply(norm.id, norm.title, norm.description);
                                }
                            }
                        }
                    }
                    continue;
                }
            } catch (_) {}
        }

        if (btn.copy || btn.name === 'cta_copy') {
            let displayText = btn.text || 'Copy';
            let copyCode = btn.copy;
            let btnId = btn.id || 'copy_code_btn';
            if (!copyCode && btn.buttonParamsJson) {
                try {
                    const parsed = JSON.parse(btn.buttonParamsJson);
                    displayText = parsed.display_text || displayText;
                    copyCode = parsed.copy_code;
                    btnId = parsed.id || btnId;
                } catch (_) {}
            }
            if (copyCode) {
                actionMeta.push({ id: btnId, text: String(displayText).slice(0, 24), copy: String(copyCode) });
                continue;
            }
        }

        if (btn.url || btn.name === 'cta_url') {
            let displayText = btn.text || 'Open';
            let targetUrl = btn.url;
            if (!targetUrl && btn.buttonParamsJson) {
                try {
                    const parsed = JSON.parse(btn.buttonParamsJson);
                    displayText = parsed.display_text || displayText;
                    targetUrl = parsed.url || parsed.merchant_url;
                } catch (_) {}
            }
            if (targetUrl) {
                actionMeta.push({ text: String(displayText).slice(0, 24), url: String(targetUrl) });
                continue;
            }
        }

        if (btn.call || btn.name === 'cta_call') {
            let displayText = btn.text || 'Call';
            let phone = btn.call;
            if (!phone && btn.buttonParamsJson) {
                try {
                    const parsed = JSON.parse(btn.buttonParamsJson);
                    displayText = parsed.display_text || displayText;
                    phone = parsed.phone_number;
                } catch (_) {}
            }
            if (phone) {
                actionMeta.push({ text: String(displayText).slice(0, 24), call: String(phone) });
                continue;
            }
        }

        if (btn.name === 'quick_reply' && btn.buttonParamsJson) {
            try {
                const parsed = JSON.parse(btn.buttonParamsJson);
                if (parsed.id || parsed.display_text) {
                    const id = String(parsed.id || parsed.display_text);
                    const text = String(parsed.display_text || parsed.id).slice(0, 24);
                    pushQuickReply(id, text, btn.description);
                    looseRows.push({ id, title: text, description: btn.description });
                    continue;
                }
            } catch (_) {}
        }

        const rowId = btn.id || btn.buttonId || btn.rowId || '';
        const rowTitle = btn.title || btn.text || btn.buttonText?.displayText || rowId;
        if (rowId || rowTitle) {
            const id = String(rowId || rowTitle);
            const title = String(rowTitle).slice(0, 24);
            pushQuickReply(id, title, btn.description);
            looseRows.push({ id, title, description: btn.description });
        }
    }

    if (Array.isArray(sections) && sections.length > 0) {
        for (const sec of sections) {
            if (sec && Array.isArray(sec.rows) && sec.rows.length > 0) {
                collectedSections.push(sec);
                for (const r of sec.rows) {
                    const norm = sanitizeRow(r, quickReplyCandidates.length);
                    pushQuickReply(norm.id, norm.title, norm.description);
                }
            }
        }
    }

    if (looseRows.length > 0 && (!Array.isArray(sections) || sections.length === 0)) {
        collectedSections.unshift({
            title: String(sectionTitle || 'Select an option').slice(0, 24),
            rows: looseRows,
        });
    }

    const chunkedSections = chunkSections(collectedSections, sectionTitle);

    if (quickReplyCandidates.length === 0 && chunkedSections.length === 0 && actionMeta.length === 0) {
        chunkedSections.push({
            title: String(sectionTitle || 'Navigation').slice(0, 24),
            rows: [
                { title: 'Main Menu', id: '.menu' },
                { title: 'Calling Menu', id: '.help calling' },
            ],
        });
        quickReplyCandidates.push(
            { id: '.menu', text: 'Main Menu' },
            { id: '.help calling', text: 'Calling Menu' }
        );
    }

    return {
        selectorButtonLabel,
        sectionTitle: String(sectionTitle || 'Select an option').slice(0, 64),
        actionMeta,
        quickReplyCandidates,
        chunkedSections,
    };
}

function buildBaileysNativeFlowButtons(quickReplyCandidates = [], actionMeta = []) {
    // WhatsApp Web drops nativeFlow messages that mix quick_reply with cta_* buttons.
    if (quickReplyCandidates.length > 0) {
        return quickReplyCandidates.slice(0, MAX_NATIVE_QUICK_REPLY).map((q) => ({
            type: 'quick_reply',
            id: String(q.id),
            text: String(q.text).slice(0, 24),
        }));
    }
    const ctas = [];
    for (const a of actionMeta.slice(0, 3)) {
        if (a.copy) ctas.push({ type: 'cta_copy', text: a.text, code: a.copy });
        else if (a.url) ctas.push({ type: 'cta_url', text: a.text, url: a.url, merchantUrl: a.url });
        else if (a.call) ctas.push({ type: 'cta_call', text: a.text, phoneNumber: a.call });
    }
    return ctas;
}

function buildFallbackText(text, quickReplyCandidates = [], actionMeta = []) {
    const lines = [String(text || '').trim()];
    for (const q of quickReplyCandidates) {
        lines.push(`• ${q.text} (\`${q.id}\`)`);
    }
    for (const a of actionMeta) {
        if (a.copy) lines.push(`• ${a.text}: \`${a.copy}\``);
        else if (a.url) lines.push(`• ${a.text}: ${a.url}`);
        else if (a.call) lines.push(`• ${a.text}: ${a.call}`);
    }
    return lines.filter(Boolean).join('\n');
}

function appendLinksToBody(bodyText, actionMeta = []) {
    const links = actionMeta.filter((a) => a.url || a.copy || a.call);
    if (!links.length) return bodyText;
    const extra = links.map((a) => {
        if (a.copy) return `🔑 *${a.text}:* \`${a.copy}\``;
        if (a.url) return `🔗 *${a.text}:* ${a.url}`;
        return `📞 *${a.text}:* ${a.call}`;
    });
    return `${bodyText}\n\n${extra.join('\n')}`;
}

function normalizeComparisonText(str) {
    return String(str || '')
        .replace(/[*_~`]/g, '')
        .replace(/\(\d+\)\s*$/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

function stripDuplicateTitleAndFooter(rawText, titleText, footerText) {
    let lines = String(rawText || '').split('\n');
    const normFooter = normalizeComparisonText(footerText);
    if (normFooter) {
        while (lines.length > 1) {
            const lastNorm = normalizeComparisonText(lines[lines.length - 1]);
            if (!lastNorm) {
                lines.pop();
                continue;
            }
            if (lastNorm === normFooter) {
                lines.pop();
                continue;
            }
            break;
        }
    }
    const normTitle = normalizeComparisonText(titleText);
    if (normTitle && lines.length > 1) {
        const firstNorm = normalizeComparisonText(lines[0]);
        if (firstNorm && (firstNorm === normTitle || firstNorm.startsWith(normTitle))) {
            lines.shift();
            while (lines.length > 1 && !lines[0].trim()) lines.shift();
        }
    }
    return lines.join('\n').trim() || String(rawText || '').trim();
}

/**
 * Style 1: Native Flow Interactive Card (`interactive.nativeFlow`)
 */
async function sendNativeFlowStyle(sock, jid, ctx, sendOptions) {
    const { opts, compactBodyText, footerText, headerMedia, headerVideo, quickReplyCandidates, actionMeta, preferVideo } = ctx;
    const nativeBtns = buildBaileysNativeFlowButtons(quickReplyCandidates, actionMeta);
    const cleanBody = stripDuplicateTitleAndFooter(compactBodyText, opts?.title, footerText);
    const bodyWithExtraLinks = quickReplyCandidates.length > 0
        ? appendLinksToBody(cleanBody, actionMeta)
        : cleanBody;

    const header = {
        ...(opts?.title ? { title: String(opts.title).slice(0, 60) } : {}),
        ...(opts?.subtitle ? { subtitle: String(opts.subtitle).slice(0, 60) } : {}),
    };
    const chosenVideo = (preferVideo && headerVideo) ? headerVideo : (!headerMedia && headerVideo ? headerVideo : null);
    if (chosenVideo) {
        header.video = chosenVideo;
    } else if (headerMedia) {
        header.image = headerMedia;
    }

    return await sock.sendMessage(
        jid,
        {
            interactive: {
                ...(Object.keys(header).length > 0 ? { header } : {}),
                body: bodyWithExtraLinks,
                ...(footerText ? { footer: footerText } : {}),
                nativeFlow: {
                    buttons: nativeBtns,
                    messageVersion: 1,
                },
            },
        },
        sendOptions
    );
}

/**
 * Style 2: Classic Sectioned Drawer List (`listMessage`)
 */
async function sendClassicListDrawerStyle(sock, jid, ctx, sendOptions) {
    const { opts, compactBodyText, footerText, selectorButtonLabel, chunkedSections, actionMeta, quickReplyCandidates } = ctx;

    // Pure CTA-only messages (e.g. only cta_copy) cannot be represented as list rows -> use nativeFlow CTA
    if (quickReplyCandidates.length === 0 && actionMeta.length > 0) {
        return await sendNativeFlowStyle(sock, jid, ctx, sendOptions);
    }

    const listTitle = String(opts?.title || opts?.menuTitle || 'ZAID LTD.').slice(0, 60);
    const cleanBody = stripDuplicateTitleAndFooter(compactBodyText, listTitle, footerText);
    const bodyWithLinks = appendLinksToBody(cleanBody, actionMeta);

    try {
        return await sock.sendMessage(
            jid,
            {
                list: {
                    title: listTitle,
                    body: bodyWithLinks,
                    buttonText: selectorButtonLabel || 'Select Option',
                    ...(footerText ? { footer: footerText } : {}),
                    sections: chunkedSections.map((sec) => ({
                        title: String(sec.title || 'Options').slice(0, 24),
                        rows: (sec.rows || []).map((r) => ({
                            id: String(r.id),
                            title: String(r.title).slice(0, 24),
                            ...(r.description ? { description: String(r.description).slice(0, 72) } : {}),
                        })),
                    })),
                },
            },
            sendOptions
        );
    } catch (listErr) {
        console.warn('[buttonHelper] Classic listMessage fallback to nativeFlow single_select:', listErr?.message || listErr);
        return await sock.sendMessage(
            jid,
            {
                interactive: {
                    header: { title: listTitle },
                    body: bodyWithLinks,
                    ...(footerText ? { footer: footerText } : {}),
                    nativeFlow: {
                        buttons: [
                            {
                                type: 'single_select',
                                title: selectorButtonLabel || 'Select Option',
                                sections: chunkedSections.map((sec) => ({
                                    title: String(sec.title || 'Options').slice(0, 24),
                                    rows: (sec.rows || []).map((r) => ({
                                        id: String(r.id),
                                        title: String(r.title).slice(0, 24),
                                        description: r.description ? String(r.description).slice(0, 72) : '',
                                    })),
                                })),
                            },
                        ],
                        messageVersion: 1,
                    },
                },
            },
            sendOptions
        );
    }
}

/**
 * Style 3: Classic Legacy Reply Pill Buttons (`buttonsMessage` / `templateMessage`)
 */
async function sendClassicReplyButtonsStyle(sock, jid, ctx, sendOptions) {
    const { opts, compactBodyText, footerText, headerMedia, headerVideo, preferVideo, quickReplyCandidates, actionMeta } = ctx;

    // Special CTA-only (copy code) -> nativeFlow CTA
    if (actionMeta.some((a) => a.copy)) {
        return await sendNativeFlowStyle(sock, jid, ctx, sendOptions);
    }

    const cleanBody = stripDuplicateTitleAndFooter(compactBodyText, opts?.title, footerText);
    const chosenVideo = (preferVideo && headerVideo) ? headerVideo : (!headerMedia && headerVideo ? headerVideo : null);
    const singleHeaderAttach = chosenVideo
        ? { video: chosenVideo }
        : (headerMedia ? { image: headerMedia } : {});

    // If URL / Call buttons exist alongside quick replies -> Hydrated Template Buttons
    if (actionMeta.some((a) => a.url || a.call)) {
        const tplButtons = [];
        for (const a of actionMeta.slice(0, 2)) {
            if (a.url) tplButtons.push({ type: 'url', text: a.text.slice(0, 24), url: a.url });
            else if (a.call) tplButtons.push({ type: 'call', text: a.text.slice(0, 24), phoneNumber: a.call });
        }
        for (const q of quickReplyCandidates) {
            if (tplButtons.length >= 3) break;
            tplButtons.push({ type: 'quick_reply', id: q.id, text: q.text.slice(0, 24) });
        }
        const overflow = quickReplyCandidates.slice(Math.max(0, 3 - actionMeta.length));
        const bodyText = overflow.length > 0
            ? `${cleanBody}\n\n_More:_ ${overflow.slice(0, 8).map((q) => `\`${q.id}\``).join(', ')}${overflow.length > 8 ? ` (+${overflow.length - 8})` : ''}`
            : cleanBody;
        const tplHeader = {
            ...(opts?.title ? { title: String(opts.title).slice(0, 60) } : {}),
            ...singleHeaderAttach,
        };
        try {
            return await sock.sendMessage(
                jid,
                {
                    template: {
                        ...(Object.keys(tplHeader).length ? { header: tplHeader } : {}),
                        body: bodyText,
                        ...(footerText ? { footer: footerText } : {}),
                        buttons: tplButtons,
                    },
                },
                sendOptions
            );
        } catch (tplErr) {
            console.warn('[buttonHelper] Hydrated template fallback:', tplErr?.message || tplErr);
        }
    }

    // Classic 3-Pill Reply Buttons (`buttonsMessage`)
    const topThree = quickReplyCandidates.slice(0, 3).map((q) => ({
        id: String(q.id),
        text: String(q.text).slice(0, 20),
    }));
    const overflow = quickReplyCandidates.slice(3);
    const bodyText = overflow.length > 0
        ? `${cleanBody}\n\n_More:_ ${overflow.slice(0, 8).map((q) => `\`${q.id}\``).join(', ')}${overflow.length > 8 ? ` (+${overflow.length - 8})` : ''}`
        : cleanBody;

    const btnHeader = {
        ...(opts?.title && !singleHeaderAttach.image && !singleHeaderAttach.video ? { title: String(opts.title).slice(0, 60) } : {}),
        ...singleHeaderAttach,
    };

    try {
        return await sock.sendMessage(
            jid,
            {
                replyButtons: {
                    ...(Object.keys(btnHeader).length ? { header: btnHeader } : {}),
                    body: bodyText,
                    ...(footerText ? { footer: footerText } : {}),
                    buttons: topThree,
                },
            },
            sendOptions
        );
    } catch (btnErr) {
        console.warn('[buttonHelper] Classic buttonsMessage fallback to template:', btnErr?.message || btnErr);
        return await sock.sendMessage(
            jid,
            {
                template: {
                    ...(Object.keys(btnHeader).length ? { header: btnHeader } : {}),
                    body: bodyText,
                    ...(footerText ? { footer: footerText } : {}),
                    buttons: topThree.map((b) => ({ type: 'quick_reply', id: b.id, text: b.text })),
                },
            },
            sendOptions
        );
    }
}

/**
 * Build swipeable carousel cards from explicit `opts.cards`, `chunkedSections`, or `quickReplyCandidates`.
 * Supports mixing Video header cards (`card.video`) alongside Image header cards (`card.image`) in ONE carousel.
 */
function buildCarouselCards(opts, ctx, fallbackBanner) {
    const defaultImg = ctx.headerMedia || fallbackBanner;
    const defaultVid = ctx.headerVideo || null;
    const defaultFooter = String(ctx.footerText || ctx.branding?.caption || 'Powered By ZAID LTD.').slice(0, 60);
    const defaultTitle = String(opts?.title || ctx.branding?.botName || 'ZAID MD');

    if (!defaultImg && !defaultVid && (!Array.isArray(opts?.cards) || opts.cards.length === 0)) {
        return [];
    }

    // 1. Explicit rich cards passed from plugins/help.js, plugins/richsheets.js, or lib/richMenuHelper.js
    if (Array.isArray(opts?.cards) && opts.cards.length > 0) {
        return opts.cards.slice(0, MAX_CAROUSEL_CARDS).map((card, idx) => {
            const explicitVid = resolveMediaBuffer(card.video);
            const explicitImg = resolveMediaBuffer(card.image);
            let cardMedia = null;
            if (explicitVid) {
                cardMedia = { video: explicitVid };
            } else if (explicitImg) {
                cardMedia = { image: explicitImg };
            } else if (idx === 0 && defaultVid && ctx.mediaMode !== 'image') {
                cardMedia = { video: defaultVid };
            } else if (defaultImg) {
                cardMedia = { image: defaultImg };
            } else if (defaultVid) {
                cardMedia = { video: defaultVid };
            }

            const rawBtns = Array.isArray(card.buttons) ? card.buttons : [];
            const cardFlowBtns = rawBtns
                .filter((b) => b && (b.id || b.url || b.copy || b.call))
                .slice(0, 3)
                .map((b) => {
                    if (b.url) return { type: 'cta_url', text: String(b.text || b.label || 'Open').slice(0, 24), url: String(b.url), merchantUrl: String(b.url) };
                    if (b.copy) return { type: 'cta_copy', text: String(b.text || b.label || 'Copy').slice(0, 24), code: String(b.copy) };
                    if (b.call) return { type: 'cta_call', text: String(b.text || b.label || 'Call').slice(0, 24), phoneNumber: String(b.call) };
                    return { type: 'quick_reply', id: String(b.id), text: String(b.text || b.label || b.id).slice(0, 24) };
                });

            // Never mix quick_reply with cta_* on the same card
            const hasQuick = cardFlowBtns.some((b) => b.type === 'quick_reply');
            const filteredBtns = hasQuick
                ? cardFlowBtns.filter((b) => b.type === 'quick_reply')
                : cardFlowBtns;

            if (filteredBtns.length === 0) {
                filteredBtns.push({ type: 'quick_reply', id: '.menu', text: '📋 Main Menu' });
            }

            return {
                header: {
                    title: String(card.title || defaultTitle || `Card ${idx + 1}`).slice(0, 60),
                    ...(card.subtitle ? { subtitle: String(card.subtitle).slice(0, 60) } : {}),
                    ...(cardMedia || {}),
                },
                body: String(card.body || card.description || opts?.title || 'Tap a button below').slice(0, 1024),
                footer: String(card.footer || defaultFooter).slice(0, 60),
                buttons: filteredBtns,
            };
        });
    }

    // 2. Auto-partition quickReplyCandidates into swipeable rich cards (up to 3 buttons per card)
    const { quickReplyCandidates, actionMeta, compactBodyText } = ctx;
    const cards = [];

    if (quickReplyCandidates.length > 0) {
        const perCard = quickReplyCandidates.length > 6 ? 3 : 2;
        for (let i = 0; i < quickReplyCandidates.length && cards.length < MAX_CAROUSEL_CARDS; i += perCard) {
            const group = quickReplyCandidates.slice(i, i + perCard);
            const cardIdx = cards.length + 1;
            const totalCardsEstimate = Math.min(MAX_CAROUSEL_CARDS, Math.ceil(quickReplyCandidates.length / perCard));
            const groupSummary = group.map((g) => `• *${g.text}*${g.description ? ` — ${g.description}` : ''}`).join('\n');
            const useVidFirst = cardIdx === 1 && defaultVid && ctx.mediaMode !== 'image';
            const cardMedia = useVidFirst
                ? { video: defaultVid }
                : (defaultImg ? { image: defaultImg } : (defaultVid ? { video: defaultVid } : {}));

            cards.push({
                header: {
                    title: cardIdx === 1
                        ? defaultTitle.slice(0, 60)
                        : `${defaultTitle.slice(0, 42)} (${cardIdx}/${totalCardsEstimate})`,
                    ...cardMedia,
                },
                body: cardIdx === 1 && quickReplyCandidates.length <= 3
                    ? compactBodyText.slice(0, 1024)
                    : `${cardIdx === 1 ? `${compactBodyText.slice(0, 320)}\n\n` : ''}${groupSummary}`.slice(0, 1024),
                footer: defaultFooter,
                buttons: group.map((g) => ({
                    type: 'quick_reply',
                    id: String(g.id),
                    text: String(g.text).slice(0, 24),
                })),
            });
        }
    }

    // Add CTA card if actionMeta contains URLs/copy/calls (or single navigation card)
    if (actionMeta.length > 0 && cards.length < MAX_CAROUSEL_CARDS) {
        cards.push({
            header: {
                title: 'Quick Actions & Links',
                ...(defaultImg ? { image: defaultImg } : (defaultVid ? { video: defaultVid } : {})),
            },
            body: actionMeta.map((a) => `• ${a.text}`).join('\n').slice(0, 1024),
            footer: defaultFooter,
            buttons: actionMeta.slice(0, 3).map((a) => {
                if (a.copy) return { type: 'cta_copy', text: a.text, code: a.copy };
                if (a.url) return { type: 'cta_url', text: a.text, url: a.url, merchantUrl: a.url };
                return { type: 'cta_call', text: a.text, phoneNumber: a.call };
            }),
        });
    } else if (cards.length === 1 && !cards[0].buttons.some((b) => b.id === '.menu')) {
        cards.push({
            header: {
                title: `${ctx.branding?.ownerName || 'ZAID LTD.'} • Navigation`.slice(0, 60),
                ...(defaultImg ? { image: defaultImg } : (defaultVid ? { video: defaultVid } : {})),
            },
            body: 'Open full command menu or switch your active WhatsApp button style anytime.',
            footer: defaultFooter,
            buttons: [
                { type: 'quick_reply', id: '.menu', text: '📋 Main Menu' },
                { type: 'quick_reply', id: '.bset', text: '🎛️ Button Styles' },
            ],
        });
    }

    return cards;
}

/**
 * Style 5: Swipeable Rich Multi-Card Carousel (`interactive.carousel`)
 */
async function sendRichCarouselStyle(sock, jid, ctx, sendOptions) {
    const { opts, compactBodyText, footerText } = ctx;
    const fallbackBanner = readRandomBrandImage();
    const cards = buildCarouselCards(opts, ctx, fallbackBanner);

    // Carousel requires at least 1 card with a valid media header
    if (cards.length >= 1) {
        try {
            return await sock.sendMessage(
                jid,
                {
                    interactive: {
                        body: String(opts?.carouselBody || compactBodyText || 'Swipe cards to explore commands').slice(0, 1024),
                        ...(footerText ? { footer: footerText } : {}),
                        carousel: {
                            cards,
                            messageVersion: 1,
                        },
                    },
                },
                sendOptions
            );
        } catch (carouselErr) {
            console.warn('[buttonHelper] Rich carousel fallback to nativeFlow card:', carouselErr?.message || carouselErr);
        }
    }

    return await sendNativeFlowStyle(sock, jid, ctx, sendOptions);
}

/**
 * Style 6: Rich Media-Header Interactive Card & Rich Buttons (`interactive.nativeFlow`)
 * Respects session MENU_MEDIA_MODE (`video` | `image` | `both`) cleanly without ever mixing video + image in 1 header.
 */
async function sendRichButtonsStyle(sock, jid, ctx, sendOptions) {
    const {
        opts,
        compactBodyText,
        footerText,
        headerMedia,
        headerVideo,
        preferVideo,
        branding,
        selectorButtonLabel,
        chunkedSections,
        quickReplyCandidates,
        actionMeta,
    } = ctx;

    const chosenVideo = preferVideo && headerVideo ? headerVideo : (!headerMedia && headerVideo ? headerVideo : null);
    const resolvedRichImage = chosenVideo ? null : (headerMedia || (!opts?.clean ? resolveMediaBuffer(readRandomBrandImage()) : null));
    const richTitle = String(opts?.title || branding?.botName || 'ZAID MD').slice(0, 60);
    const richSubtitle = opts?.clean
        ? ''
        : String(opts?.subtitle || `${branding?.ownerName || 'ZAID LTD.'} • Rich Interactive Card`).slice(0, 60);

    const cleanBody = stripDuplicateTitleAndFooter(compactBodyText, richTitle, footerText);
    const totalSectionRows = chunkedSections.reduce((sum, s) => sum + (Array.isArray(s.rows) ? s.rows.length : 0), 0);
    const useRichDrawer = totalSectionRows > 4 && chunkedSections.length > 0 && actionMeta.length === 0;

    let nativeBtns;
    if (useRichDrawer) {
        nativeBtns = [
            {
                type: 'single_select',
                title: String(opts?.richMenuTitle || selectorButtonLabel || '✨ Open Menu').slice(0, 20),
                sections: chunkedSections.map((sec) => ({
                    title: String(sec.title || 'Options').slice(0, 24),
                    rows: (sec.rows || []).map((r) => ({
                        id: String(r.id),
                        title: String(r.title).slice(0, 24),
                        description: r.description ? String(r.description).slice(0, 72) : '',
                    })),
                })),
            },
        ];
    } else {
        nativeBtns = buildBaileysNativeFlowButtons(quickReplyCandidates, actionMeta);
    }

    const bodyWithExtraLinks = quickReplyCandidates.length > 0
        ? appendLinksToBody(cleanBody, actionMeta)
        : cleanBody;

    const header = {
        title: richTitle,
        ...(richSubtitle ? { subtitle: richSubtitle } : {}),
        ...(chosenVideo ? { video: chosenVideo } : (resolvedRichImage ? { image: resolvedRichImage } : {})),
    };

    return await sock.sendMessage(
        jid,
        {
            interactive: {
                header,
                body: bodyWithExtraLinks,
                ...(footerText ? { footer: footerText } : {}),
                nativeFlow: {
                    buttons: nativeBtns,
                    messageVersion: 1,
                },
            },
        },
        sendOptions
    );
}

/**
 * Send strictly ONE message matching the session's active style (1..6):
 *   - Style 1: Native Flow Quick-Reply Card (`interactive.nativeFlow`)
 *   - Style 2: Classic Sectioned List Drawer (`listMessage`)
 *   - Style 3: Classic Legacy Reply Pill Buttons (`buttonsMessage` / `templateMessage`)
 *   - Style 4 / OFF: Single Plain Text (or single media + caption)
 *   - Style 5: Swipeable Rich Multi-Card Carousel (`interactive.carousel`)
 *   - Style 6: Rich Media-Header Interactive Card & Native Buttons (`interactive.nativeFlow`)
 */
async function sendButtonMessage(sock, jid, opts = {}, quotedOrOpts = undefined) {
    if (!sock || typeof sock.sendMessage !== 'function') {
        throw new Error('WhatsApp socket is not ready');
    }

    const { enabled, style: configuredStyle, cfg } = getButtonConfig(sock);
    const activeStyle = opts?.forceStyle ? String(opts.forceStyle) : configuredStyle;
    const effectiveEnabled = opts?.forceButtons ? true : (activeStyle !== '4' && enabled);

    const dynamicBotName = String(cfg?.BOT_NAME || 'ZAID MD').trim() || 'ZAID MD';
    const dynamicOwnerName = String(cfg?.BOT_OWNER || 'ZAID LTD.').trim() || 'ZAID LTD.';
    const dynamicCaption = String(cfg?.CAPTION || `Powered By ${dynamicOwnerName}`).trim() || 'Powered By ZAID LTD.';
    const mediaMode = ['both', 'video', 'image'].includes(String(opts?.mediaMode || cfg?.MENU_MEDIA_MODE || 'both').toLowerCase())
        ? String(opts?.mediaMode || cfg?.MENU_MEDIA_MODE || 'both').toLowerCase()
        : 'both';

    const bodyText = String(opts?.text ?? opts?.caption ?? '').trim() || 'Select an option:';
    const hasFooterProp = Object.prototype.hasOwnProperty.call(opts || {}, 'footer');
    const footerText = opts?.clean
        ? ''
        : (hasFooterProp ? String(opts.footer || '') : dynamicCaption);

    let quotedMsg;
    let sendOptions;
    if (quotedOrOpts && typeof quotedOrOpts === 'object') {
        if ('quoted' in quotedOrOpts) {
            quotedMsg = quotedOrOpts.quoted;
            sendOptions = quotedOrOpts;
        } else if ('statusJidList' in quotedOrOpts) {
            sendOptions = quotedOrOpts;
        } else if (quotedOrOpts.key) {
            quotedMsg = quotedOrOpts;
            sendOptions = { quoted: quotedOrOpts };
        }
    }

    const safeQuoted = (
        quotedMsg &&
        quotedMsg.key &&
        quotedMsg.key.id &&
        quotedMsg.message &&
        getContentType(normalizeMessageContent(quotedMsg.message))
    ) ? quotedMsg : undefined;

    const effectiveSendOpts = safeQuoted
        ? { ...(sendOptions || {}), quoted: safeQuoted }
        : (sendOptions?.statusJidList ? sendOptions : undefined);

    const structured = extractStructuredInputs(opts);
    const { actionMeta, quickReplyCandidates, chunkedSections, selectorButtonLabel } = structured;

    // Style 4 / Buttonmode OFF -> Single Plain Text or Media message (no interactive widgets)
    if (!effectiveEnabled) {
        const plainText = opts?.preserveText
            ? bodyText
            : buildFallbackText(bodyText, quickReplyCandidates, actionMeta);
        const preferVidPlain = Boolean(opts?.preferVideo || (mediaMode === 'video' && opts?.video));
        if (preferVidPlain && opts?.video) {
            return await sock.sendMessage(jid, {
                video: opts.video,
                caption: plainText,
                mimetype: 'video/mp4',
                ...(opts?.contextInfo ? { contextInfo: opts.contextInfo } : {}),
                ...(opts?.clean ? { _skipAutoCaption: true, _skipChannelForward: true } : {}),
            }, effectiveSendOpts);
        }
        if (opts?.image) {
            return await sock.sendMessage(jid, {
                image: opts.image,
                caption: plainText,
                ...(opts?.contextInfo ? { contextInfo: opts.contextInfo } : {}),
                ...(opts?.clean ? { _skipAutoCaption: true, _skipChannelForward: true } : {}),
            }, effectiveSendOpts);
        }
        if (opts?.video) {
            return await sock.sendMessage(jid, {
                video: opts.video,
                caption: plainText,
                mimetype: 'video/mp4',
                ...(opts?.contextInfo ? { contextInfo: opts.contextInfo } : {}),
                ...(opts?.clean ? { _skipAutoCaption: true, _skipChannelForward: true } : {}),
            }, effectiveSendOpts);
        }
        return await sock.sendMessage(jid, {
            text: plainText,
            ...(opts?.contextInfo ? { contextInfo: opts.contextInfo } : {}),
        }, effectiveSendOpts);
    }

    const preferredCompact = typeof opts?.compactText === 'string' && opts.compactText.trim()
        ? opts.compactText.trim()
        : '';
    const rawInteractiveBody = preferredCompact || bodyText;
    const compactBodyText = rawInteractiveBody.length > MAX_INTERACTIVE_BODY_CHARS
        ? `${rawInteractiveBody.slice(0, MAX_INTERACTIVE_BODY_CHARS - 20)}...`.trim()
        : rawInteractiveBody;

    const headerMedia = resolveMediaBuffer(opts?.image);
    const headerVideo = resolveMediaBuffer(opts?.video);
    const preferVideo = Boolean(opts?.preferVideo || mediaMode === 'video');
    const ctx = {
        opts,
        compactBodyText,
        footerText,
        headerMedia,
        headerVideo,
        preferVideo,
        mediaMode,
        branding: {
            botName: dynamicBotName,
            ownerName: dynamicOwnerName,
            caption: dynamicCaption,
        },
        selectorButtonLabel,
        actionMeta,
        quickReplyCandidates,
        chunkedSections,
    };

    const prevFlag = Boolean(sock._sendingInteractiveButtons);
    sock._sendingInteractiveButtons = true;
    try {
        try {
            if (activeStyle === '2') {
                return await sendClassicListDrawerStyle(sock, jid, ctx, effectiveSendOpts);
            }
            if (activeStyle === '3') {
                return await sendClassicReplyButtonsStyle(sock, jid, ctx, effectiveSendOpts);
            }
            if (activeStyle === '5') {
                return await sendRichCarouselStyle(sock, jid, ctx, effectiveSendOpts);
            }
            if (activeStyle === '6') {
                return await sendRichButtonsStyle(sock, jid, ctx, effectiveSendOpts);
            }
            // Default Style 1: Native Flow Quick-Reply Cards
            return await sendNativeFlowStyle(sock, jid, ctx, effectiveSendOpts);
        } catch (primaryErr) {
            console.warn(`[buttonHelper] Style ${activeStyle} native send failed, trying kango-wa safe fallback:`, primaryErr?.message || primaryErr);
            try {
                const kangoFallbackButtons = quickReplyCandidates.slice(0, MAX_NATIVE_QUICK_REPLY).map((q) => ({
                    id: String(q.id),
                    text: String(q.text).slice(0, 24),
                }));
                return await sendButtons(sock, jid, {
                    text: appendLinksToBody(compactBodyText, actionMeta),
                    buttons: kangoFallbackButtons.length ? kangoFallbackButtons : [{ id: '.menu', text: 'Main Menu' }],
                    ...(footerText ? { footer: footerText } : {}),
                    ...(safeQuoted ? { quoted: safeQuoted } : {}),
                });
            } catch (secondErr) {
                console.warn('[buttonHelper] Fallback sendButtons failed, sending plain text:', secondErr?.message || secondErr);
                const fallbackText = buildFallbackText(compactBodyText, quickReplyCandidates, actionMeta);
                return await sock.sendMessage(jid, {
                    text: fallbackText,
                    _skipInteractiveUpgrade: true,
                    ...(opts?.contextInfo ? { contextInfo: opts.contextInfo } : {}),
                }, effectiveSendOpts);
            }
        }
    } finally {
        sock._sendingInteractiveButtons = prevFlag;
    }
}

module.exports = {
    runWithSessionContext,
    resolveSessionNumber,
    getButtonConfig,
    isButtonModeOn,
    extractStructuredInputs,
    sendButtonMessage,
    sendMenuSelector: sendButtonMessage,
};
