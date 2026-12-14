'use strict';

/**
 * Unified Interactive Menu & Button Helper (@udmodz0/baileys nativeFlow + AIRich)
 * Supports all 5 configurable styles (.bset / .button1 / .button2 / .button3 / .button4 / .button5):
 *   Style 1 (.button1): Interactive quick_reply tap buttons (<=3) + single_select overflow
 *   Style 2 (.button2): Native "Menu" bottom-sheet radio selector (single_select, default)
 *   Style 3 (.button3): Bottom-sheet interactive buttons (nativeFlow messageParamsJson.bottom_sheet)
 *   Style 4 (.buttonmode off): Plain text fallback
 *   Style 5 (.button5): Rich AI Card / AIRich + menurich Menu Style
 */

const { loadConfig } = require('./config');

const MAX_ROWS_PER_SECTION = 10;
const MAX_INTERACTIVE_BODY_CHARS = 950;

function getButtonConfig(sessionNumber) {
    const cfg = loadConfig(sessionNumber);
    const mode = String(cfg?.BUTTONMODE ?? 'on').toLowerCase().trim();
    if (!cfg || mode === 'off' || mode === 'false' || String(cfg.BUTTON_STYLE) === '4') {
        return { enabled: false, style: '4', cfg };
    }
    const rawStyle = String(cfg.BUTTON_STYLE || '2').trim();
    const style = ['1', '2', '3', '5'].includes(rawStyle) ? rawStyle : '2';
    return { enabled: true, style, cfg };
}

function isButtonModeOn(sessionNumber) {
    return getButtonConfig(sessionNumber).enabled;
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
        const baseTitle = String(sec.title || defaultSectionTitle).trim().slice(0, 20) || 'Options';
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

    const actionButtons = [];
    const quickReplyCandidates = [];
    const collectedSections = [];
    const looseRows = [];
    const selectorButtonLabel = String(buttonText || menuTitle || 'Menu').slice(0, 24);

    if (Array.isArray(sections) && sections.length > 0) {
        for (const sec of sections) {
            if (sec && Array.isArray(sec.rows) && sec.rows.length > 0) {
                collectedSections.push(sec);
                for (const r of sec.rows) {
                    const norm = sanitizeRow(r, quickReplyCandidates.length);
                    quickReplyCandidates.push({ id: norm.id, text: norm.title, description: norm.description });
                }
            }
        }
    }

    const inputButtons = Array.isArray(buttons) ? buttons : [];
    for (const btn of inputButtons) {
        if (!btn || typeof btn !== 'object') continue;

        if (Array.isArray(btn.sections) && btn.sections.length > 0) {
            if (!Array.isArray(sections) || sections.length === 0) {
                for (const sec of btn.sections) {
                    if (sec && Array.isArray(sec.rows) && sec.rows.length > 0) {
                        collectedSections.push(sec);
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
            if (!copyCode && btn.buttonParamsJson) {
                try {
                    const parsed = JSON.parse(btn.buttonParamsJson);
                    displayText = parsed.display_text || displayText;
                    copyCode = parsed.copy_code;
                } catch (_) {}
            }
            if (copyCode) {
                actionButtons.push({ text: String(displayText).slice(0, 24), copy: String(copyCode) });
                continue;
            }
        }

        if (btn.url || btn.name === 'cta_url') {
            let displayText = btn.text || 'Visit';
            let targetUrl = btn.url;
            if (!targetUrl && btn.buttonParamsJson) {
                try {
                    const parsed = JSON.parse(btn.buttonParamsJson);
                    displayText = parsed.display_text || displayText;
                    targetUrl = parsed.url || parsed.merchant_url;
                } catch (_) {}
            }
            if (targetUrl) {
                actionButtons.push({ text: String(displayText).slice(0, 24), url: String(targetUrl) });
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
                actionButtons.push({ text: String(displayText).slice(0, 24), call: String(phone) });
                continue;
            }
        }

        if (btn.name === 'quick_reply' && btn.buttonParamsJson) {
            try {
                const parsed = JSON.parse(btn.buttonParamsJson);
                if (parsed.id || parsed.display_text) {
                    const id = String(parsed.id || parsed.display_text);
                    const text = String(parsed.display_text || parsed.id).slice(0, 72);
                    quickReplyCandidates.push({ id, text, description: btn.description });
                    looseRows.push({ id, title: text, description: btn.description });
                    continue;
                }
            } catch (_) {}
        }

        const rowId = btn.id || btn.buttonId || btn.rowId || '';
        const rowTitle = btn.title || btn.text || btn.buttonText?.displayText || rowId;
        if (rowId || rowTitle) {
            const id = String(rowId || rowTitle);
            const title = String(rowTitle).slice(0, 72);
            quickReplyCandidates.push({ id, text: title, description: btn.description });
            looseRows.push({ id, title, description: btn.description });
        }
    }

    if (looseRows.length > 0) {
        collectedSections.unshift({
            title: String(sectionTitle || 'Select an option').slice(0, 72),
            rows: looseRows,
        });
    }

    const chunkedSections = chunkSections(collectedSections, sectionTitle);

    if (chunkedSections.length === 0 && actionButtons.length === 0) {
        chunkedSections.push({
            title: String(sectionTitle || 'Navigation').slice(0, 72),
            rows: [
                { title: 'Main Menu', id: '.menu' },
                { title: 'Download Menu', id: '.help download' },
            ],
        });
        quickReplyCandidates.push(
            { id: '.menu', text: 'Main Menu' },
            { id: '.help download', text: 'Download Menu' }
        );
    }

    return {
        selectorButtonLabel,
        sectionTitle: String(sectionTitle || 'Select an option').slice(0, 64),
        actionButtons,
        quickReplyCandidates,
        chunkedSections,
    };
}

function normalizeButtonsToNativeFlow(opts = {}, style = '2') {
    const {
        selectorButtonLabel,
        sectionTitle,
        actionButtons,
        quickReplyCandidates,
        chunkedSections,
    } = extractStructuredInputs(opts);

    const nativeFlow = [];

    // Style 1 (.button1): Interactive tap buttons (quick_reply) + overflow selector if >3
    if (style === '1') {
        if (quickReplyCandidates.length > 0 && quickReplyCandidates.length <= 3) {
            for (const q of quickReplyCandidates) {
                nativeFlow.push({
                    id: String(q.id),
                    text: String(q.text).slice(0, 24),
                });
            }
        } else if (quickReplyCandidates.length > 3) {
            for (const q of quickReplyCandidates.slice(0, 2)) {
                nativeFlow.push({
                    id: String(q.id),
                    text: String(q.text).slice(0, 24),
                });
            }
            if (chunkedSections.length > 0) {
                nativeFlow.push({
                    text: selectorButtonLabel,
                    sections: chunkedSections,
                });
            }
        } else if (chunkedSections.length > 0) {
            nativeFlow.push({
                text: selectorButtonLabel,
                sections: chunkedSections,
            });
        }

        nativeFlow.push(...actionButtons);
        return { nativeFlow, extraParams: {}, quickReplyCandidates, chunkedSections, selectorButtonLabel };
    }

    // Style 3 (.button3): Bottom-Sheet Interactive Style (quick_reply buttons inside native bottom_sheet)
    if (style === '3') {
        if (quickReplyCandidates.length > 0) {
            for (const q of quickReplyCandidates.slice(0, 10)) {
                nativeFlow.push({
                    id: String(q.id),
                    text: String(q.text).slice(0, 24),
                });
            }
        } else if (chunkedSections.length > 0) {
            nativeFlow.push({
                text: selectorButtonLabel,
                sections: chunkedSections,
            });
        }
        nativeFlow.push(...actionButtons);
        return {
            nativeFlow,
            extraParams: {
                optionText: selectorButtonLabel,
                optionTitle: String(sectionTitle || 'Select an option').slice(0, 24),
            },
            quickReplyCandidates,
            chunkedSections,
            selectorButtonLabel,
        };
    }

    // Style 2 (.button2 - Default): Native single_select Selector List Menu
    if (chunkedSections.length > 0) {
        nativeFlow.push({
            text: selectorButtonLabel,
            sections: chunkedSections,
        });
    }
    nativeFlow.push(...actionButtons);
    return { nativeFlow, extraParams: {}, quickReplyCandidates, chunkedSections, selectorButtonLabel };
}

function buildFallbackText(text, nativeFlow = []) {
    const lines = [String(text || '').trim()];
    for (const item of nativeFlow) {
        if (Array.isArray(item.sections)) {
            for (const sec of item.sections) {
                if (sec.title) lines.push(`\n*${sec.title}*`);
                if (Array.isArray(sec.rows)) {
                    sec.rows.forEach((row, idx) => {
                        lines.push(`${idx + 1}. ${row.title}${row.description ? ` — ${row.description}` : ''}`);
                    });
                }
            }
        } else if (item.id) {
            lines.push(`• ${item.text} (\`${item.id}\`)`);
        } else if (item.copy) {
            lines.push(`• ${item.text}: \`${item.copy}\``);
        } else if (item.url) {
            lines.push(`• ${item.text}: ${item.url}`);
        } else if (item.call) {
            lines.push(`• ${item.text}: ${item.call}`);
        }
    }
    return lines.filter(Boolean).join('\n');
}

/**
 * Send an interactive menu/button message using @udmodz0/baileys nativeFlow.
 * Strategy optimized for maximum Android/iOS/Web delivery:
 *   1. If media (image/video) is provided, always deliver it cleanly FIRST as a standard media message,
 *      then send a clean text-header `nativeFlow` interactive Menu/Buttons card right beneath it
 *      (avoids `hasMediaAttachment: true` header rejections on personal WhatsApp clients).
 *   2. If text exceeds 950 chars, deliver full text first, then crisp interactive selector card below.
 *   3. Multi-tier fallback: nativeFlow -> legacy listMessage/buttonsMessage -> clean numbered text.
 */
async function sendButtonMessage(sock, jid, opts = {}, quotedOrOpts = undefined) {
    if (!sock || typeof sock.sendMessage !== 'function') {
        throw new Error('WhatsApp socket is not ready');
    }

    const sessionNumber = sock?._sessionNumber || null;
    const { enabled, style: configuredStyle } = getButtonConfig(sessionNumber);
    const activeStyle = opts?.buttonStyle ? String(opts.buttonStyle) : configuredStyle;

    const bodyText = String(opts?.text ?? opts?.caption ?? '').trim() || 'Select an option:';
    const hasFooterProp = Object.prototype.hasOwnProperty.call(opts || {}, 'footer');
    const footerText = opts?.clean
        ? ''
        : (hasFooterProp ? String(opts.footer || '') : 'Powered By ZAID LTD.');

    let sendOptions;
    if (quotedOrOpts && typeof quotedOrOpts === 'object') {
        if ('quoted' in quotedOrOpts || 'statusJidList' in quotedOrOpts) {
            sendOptions = quotedOrOpts;
        } else if (quotedOrOpts.key) {
            sendOptions = { quoted: quotedOrOpts };
        }
    }

    const { nativeFlow, extraParams, quickReplyCandidates, chunkedSections, selectorButtonLabel } =
        normalizeButtonsToNativeFlow(opts, activeStyle);

    // Style 4 / Buttonmode OFF -> Clean text (or captioned media) without interactive buttons
    if (!enabled && !opts?.forceButtons) {
        const plainText = buildFallbackText(bodyText, nativeFlow);
        if (opts?.image) {
            return await sock.sendMessage(jid, {
                image: opts.image,
                caption: plainText,
                ...(opts?.contextInfo ? { contextInfo: opts.contextInfo } : {}),
                ...(opts?.clean ? { _skipAutoCaption: true, _skipChannelForward: true } : {}),
            }, sendOptions);
        }
        if (opts?.video) {
            return await sock.sendMessage(jid, {
                video: opts.video,
                caption: plainText,
                ...(opts?.contextInfo ? { contextInfo: opts.contextInfo } : {}),
                ...(opts?.clean ? { _skipAutoCaption: true, _skipChannelForward: true } : {}),
            }, sendOptions);
        }
        return await sock.sendMessage(jid, {
            text: plainText,
            ...(opts?.contextInfo ? { contextInfo: opts.contextInfo } : {}),
        }, sendOptions);
    }

    // Style 5 (.button5 / Rich Msg Menu Style): Send AIRich / menurich card when in private DM without copy/call nativeFlow requirements
    const hasSpecialAction = actionButtons.some((a) => Boolean(a.copy || a.call));
    const isPrivateChat = !String(jid || '').endsWith('@g.us') && !String(jid || '').endsWith('@newsletter');
    if (activeStyle === '5' && !hasSpecialAction && !opts?.forceNativeFlow && isPrivateChat) {
        try {
            const { sendRichMenu } = require('./richMenuHelper');
            const urlLinks = actionButtons
                .filter((a) => Boolean(a.url))
                .map((a) => ({ label: a.text, url: a.url }));
            const groupedMenus = chunkedSections.map((sec) => ({
                title: sec.title || 'MENU',
                buttons: (sec.rows || []).map((r) => ({
                    label: r.title,
                    id: r.id,
                    toast: 'ZAID LTD.',
                })),
            }));
            return await sendRichMenu(sock, jid, {
                title: opts?.title || 'ZAID LTD.',
                subtitle: bodyText,
                image: opts?.image || undefined,
                menus: groupedMenus,
                footerLinks: urlLinks,
                footer: footerText || 'POWERED BY ZAID ASHIQ',
            }, sendOptions);
        } catch (richErr) {
            console.warn('[buttonHelper] Style 5 Rich fallback to Selector:', richErr?.message || richErr);
        }
    }

    const buildTextInteractivePayload = (overrideText = null) => {
        const effectiveText = String(overrideText !== null ? overrideText : bodyText).slice(0, MAX_INTERACTIVE_BODY_CHARS);
        const payload = {
            nativeFlow,
            ...extraParams,
            text: effectiveText,
            _skipInteractiveUpgrade: true,
        };

        if (opts?.title) payload.title = String(opts.title).slice(0, 60);
        if (opts?.subtitle) payload.subtitle = String(opts.subtitle).slice(0, 60);
        if (footerText) payload.footer = footerText;
        if (opts?.contextInfo) payload.contextInfo = opts.contextInfo;
        if (opts?.clean) payload._skipChannelForward = true;

        return payload;
    };

    const prevFlag = Boolean(sock._sendingInteractiveButtons);
    sock._sendingInteractiveButtons = true;
    try {
        let dispatchedMediaOrLongText = false;

        // 1. Deliver media (banner image/video) OR oversized body first as a standard reliable WhatsApp message
        if (opts?.image) {
            await sock.sendMessage(jid, {
                image: opts.image,
                caption: bodyText,
                _skipAutoCaption: true,
                _skipInteractiveUpgrade: true,
                ...(opts?.contextInfo ? { contextInfo: opts.contextInfo } : {}),
                ...(opts?.clean ? { _skipChannelForward: true } : {}),
            }, sendOptions);
            dispatchedMediaOrLongText = true;
        } else if (opts?.video) {
            await sock.sendMessage(jid, {
                video: opts.video,
                caption: bodyText,
                _skipAutoCaption: true,
                _skipInteractiveUpgrade: true,
                ...(opts?.contextInfo ? { contextInfo: opts.contextInfo } : {}),
                ...(opts?.clean ? { _skipChannelForward: true } : {}),
            }, sendOptions);
            dispatchedMediaOrLongText = true;
        } else if (bodyText.length > MAX_INTERACTIVE_BODY_CHARS) {
            await sock.sendMessage(jid, {
                text: bodyText,
                _skipInteractiveUpgrade: true,
                ...(opts?.contextInfo ? { contextInfo: opts.contextInfo } : {}),
                ...(opts?.clean ? { _skipChannelForward: true } : {}),
            }, sendOptions);
            dispatchedMediaOrLongText = true;
        }

        const interactiveBodyText = dispatchedMediaOrLongText
            ? String(opts?.compactText || `📋 *${opts?.sectionTitle || 'Select an option below'}:*`).slice(0, 400)
            : bodyText;

        // 2. Send clean text-header nativeFlow interactive card (hasMediaAttachment: false)
        try {
            return await sock.sendMessage(jid, buildTextInteractivePayload(interactiveBodyText), dispatchedMediaOrLongText ? undefined : sendOptions);
        } catch (_nativeErr) {
            // 3. Legacy listMessage / buttonsMessage fallback if nativeFlow throws
            try {
                if (activeStyle === '1' && quickReplyCandidates.length > 0 && quickReplyCandidates.length <= 3) {
                    return await sock.sendMessage(jid, {
                        text: interactiveBodyText,
                        footer: footerText || 'Powered By ZAID LTD.',
                        buttons: quickReplyCandidates.slice(0, 3).map((q) => ({
                            buttonId: String(q.id),
                            buttonText: { displayText: String(q.text).slice(0, 20) },
                            type: 1,
                        })),
                        headerType: 1,
                        _skipInteractiveUpgrade: true,
                    }, dispatchedMediaOrLongText ? undefined : sendOptions);
                }
                if (chunkedSections.length > 0) {
                    return await sock.sendMessage(jid, {
                        text: interactiveBodyText,
                        footer: footerText || 'Powered By ZAID LTD.',
                        title: opts?.title ? String(opts.title).slice(0, 60) : 'ZAID MD Menu',
                        buttonText: selectorButtonLabel || 'Menu',
                        sections: chunkedSections,
                        _skipInteractiveUpgrade: true,
                    }, dispatchedMediaOrLongText ? undefined : sendOptions);
                }
            } catch (_) {}

            // 4. Final guaranteed plain-text interactive command directory fallback
            const fallbackPayload = {
                text: buildFallbackText(dispatchedMediaOrLongText ? interactiveBodyText : bodyText, nativeFlow),
                _skipInteractiveUpgrade: true,
            };
            if (opts?.contextInfo) fallbackPayload.contextInfo = opts.contextInfo;
            return await sock.sendMessage(jid, fallbackPayload, dispatchedMediaOrLongText ? undefined : sendOptions);
        }
    } finally {
        sock._sendingInteractiveButtons = prevFlag;
    }
}

module.exports = {
    getButtonConfig,
    isButtonModeOn,
    normalizeButtonsToNativeFlow: (opts, style = '2') => normalizeButtonsToNativeFlow(opts, style).nativeFlow,
    normalizeButtonsConfig: normalizeButtonsToNativeFlow,
    sendButtonMessage,
    sendMenuSelector: sendButtonMessage,
};
