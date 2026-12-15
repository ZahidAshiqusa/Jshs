'use strict';

/**
 * Unified Interactive Button & Menu Helper (baileys + kango-wa nativeFlow + AIRich)
 * Supports all configurable styles (.bset / .button1 / .button2 / .button3 / .button4 / .button5):
 *   Style 1 (.button1 - Default): Stacked Interactive quick_reply Tap Buttons (chunked <= 12 per card)
 *   Style 2 (.button2): Native single_select Selector List Menu
 *   Style 3 (.button3): Bottom-Sheet Interactive Tap Buttons
 *   Style 4 (.buttonmode off): Plain text fallback (no buttons)
 *   Style 5 (.button5): Rich AI Card / AIRich + menurich Menu Style
 */

const { sendButtons } = require('kango-wa');
const { getContentType, normalizeMessageContent } = require('baileys');
const { loadConfig } = require('./config');

const MAX_QUICK_REPLY_PER_CARD = 12;
const MAX_ROWS_PER_SECTION = 10;
const MAX_INTERACTIVE_BODY_CHARS = 950;

function getButtonConfig(sessionNumber) {
    const cfg = loadConfig(sessionNumber);
    const mode = String(cfg?.BUTTONMODE ?? 'on').toLowerCase().trim();
    if (!cfg || mode === 'off' || mode === 'false' || String(cfg.BUTTON_STYLE) === '4') {
        return { enabled: false, style: '4', cfg };
    }
    const rawStyle = String(cfg.BUTTON_STYLE || '1').trim();
    const style = ['1', '2', '3', '5'].includes(rawStyle) ? rawStyle : '1';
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

function makeActionButton(meta) {
    if (meta.copy) {
        return {
            name: 'cta_copy',
            buttonParamsJson: JSON.stringify({
                display_text: String(meta.text || 'Copy').slice(0, 24),
                id: String(meta.id || 'copy_btn'),
                copy_code: String(meta.copy),
            }),
        };
    }
    if (meta.url) {
        return {
            name: 'cta_url',
            buttonParamsJson: JSON.stringify({
                display_text: String(meta.text || 'Open').slice(0, 24),
                url: String(meta.url),
                merchant_url: String(meta.url),
            }),
        };
    }
    if (meta.call) {
        return {
            name: 'cta_call',
            buttonParamsJson: JSON.stringify({
                display_text: String(meta.text || 'Call').slice(0, 24),
                phone_number: String(meta.call),
            }),
        };
    }
    return null;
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
    const actionNativeButtons = [];
    const quickReplyCandidates = [];
    const seenQuickIds = new Set();
    const collectedSections = [];
    const looseRows = [];
    const selectorButtonLabel = String(buttonText || menuTitle || 'Menu').slice(0, 24);

    const pushQuickReply = (rawId, rawText, description) => {
        const id = String(rawId || rawText || '').trim();
        const text = String(rawText || rawId || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 24);
        if (!id || !text) return;
        let uniqId = id;
        if (seenQuickIds.has(uniqId)) {
            uniqId = `${id} `; // keep unique within card while preserving command trim behavior
        }
        seenQuickIds.add(uniqId);
        quickReplyCandidates.push({
            id: id,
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
                const meta = { id: btnId, text: String(displayText).slice(0, 24), copy: String(copyCode) };
                actionMeta.push(meta);
                actionNativeButtons.push(makeActionButton(meta));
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
                const meta = { text: String(displayText).slice(0, 24), url: String(targetUrl) };
                actionMeta.push(meta);
                actionNativeButtons.push(makeActionButton(meta));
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
                const meta = { text: String(displayText).slice(0, 24), call: String(phone) };
                actionMeta.push(meta);
                actionNativeButtons.push(makeActionButton(meta));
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

    if (looseRows.length > 0) {
        collectedSections.unshift({
            title: String(sectionTitle || 'Select an option').slice(0, 24),
            rows: looseRows,
        });
    }

    const chunkedSections = chunkSections(collectedSections, sectionTitle);

    if (quickReplyCandidates.length === 0 && chunkedSections.length === 0 && actionNativeButtons.length === 0) {
        chunkedSections.push({
            title: String(sectionTitle || 'Navigation').slice(0, 24),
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
        actionMeta,
        actionNativeButtons,
        quickReplyCandidates,
        chunkedSections,
    };
}

function normalizeButtonsToNativeFlow(opts = {}, style = '1') {
    const {
        selectorButtonLabel,
        sectionTitle,
        actionMeta,
        actionNativeButtons,
        quickReplyCandidates,
        chunkedSections,
    } = extractStructuredInputs(opts);

    const kangoButtons = [];

    // Style 1 (.button1 - Default) & Style 3 (.button3):
    // Stacked directly-tappable interactive quick_reply buttons (NO single_select dropdown!).
    if (style === '1' || style === '3') {
        for (const q of quickReplyCandidates) {
            kangoButtons.push({
                id: String(q.id),
                text: String(q.text).slice(0, 24),
            });
        }
        kangoButtons.push(...actionNativeButtons);
        return {
            nativeFlow: kangoButtons,
            extraParams: style === '3'
                ? {
                    optionText: selectorButtonLabel,
                    optionTitle: String(sectionTitle || 'Select an option').slice(0, 24),
                }
                : {},
            actionMeta,
            actionNativeButtons,
            quickReplyCandidates,
            chunkedSections,
            selectorButtonLabel,
        };
    }

    // Style 2 (.button2): Legacy selector list fallback
    if (chunkedSections.length > 0) {
        kangoButtons.push({
            name: 'single_select',
            buttonParamsJson: JSON.stringify({
                title: selectorButtonLabel,
                sections: chunkedSections,
            }),
        });
    } else {
        for (const q of quickReplyCandidates) {
            kangoButtons.push({ id: String(q.id), text: String(q.text).slice(0, 24) });
        }
    }
    kangoButtons.push(...actionNativeButtons);

    return {
        nativeFlow: kangoButtons,
        extraParams: {},
        actionMeta,
        actionNativeButtons,
        quickReplyCandidates,
        chunkedSections,
        selectorButtonLabel,
    };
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

function chunkQuickReplies(quickReplyCandidates, actionNativeButtons) {
    const maxQuick = Math.max(1, MAX_QUICK_REPLY_PER_CARD - Math.min(actionNativeButtons.length, 4));
    if (quickReplyCandidates.length === 0) {
        return actionNativeButtons.length > 0 ? [actionNativeButtons] : [];
    }
    const cards = [];
    for (let i = 0; i < quickReplyCandidates.length; i += maxQuick) {
        const chunk = quickReplyCandidates.slice(i, i + maxQuick).map((q) => ({
            id: String(q.id),
            text: String(q.text).slice(0, 24),
        }));
        const isLast = i + maxQuick >= quickReplyCandidates.length;
        if (isLast && actionNativeButtons.length > 0) {
            chunk.push(...actionNativeButtons);
        }
        cards.push(chunk);
    }
    return cards;
}

/**
 * Send interactive tap buttons (quick_reply / cta_copy / cta_url / cta_call) via kango-wa sendButtons.
 * Always keeps Style 1 as directly-tappable stacked buttons in chat bubbles (never list dropdowns).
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

    const {
        nativeFlow,
        actionMeta,
        actionNativeButtons,
        quickReplyCandidates,
        chunkedSections,
    } = normalizeButtonsToNativeFlow(opts, activeStyle);

    // Style 4 / Buttonmode OFF -> Clean plain text or media
    if (!enabled && !opts?.forceButtons) {
        const plainText = buildFallbackText(bodyText, quickReplyCandidates, actionMeta);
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

    // Style 5 (.button5 / Rich Msg Menu Style): Send AIRich / menurich card when in private DM without copy/call requirements
    const hasSpecialAction = actionMeta.some((a) => Boolean(a.copy || a.call));
    const isPrivateChat = !String(jid || '').endsWith('@g.us') && !String(jid || '').endsWith('@newsletter');
    if (activeStyle === '5' && !hasSpecialAction && !opts?.forceNativeFlow && isPrivateChat) {
        try {
            const { sendRichMenu } = require('./richMenuHelper');
            const urlLinks = actionMeta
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
            console.warn('[buttonHelper] Style 5 Rich fallback to Interactive Buttons:', richErr?.message || richErr);
        }
    }

    const prevFlag = Boolean(sock._sendingInteractiveButtons);
    sock._sendingInteractiveButtons = true;
    try {
        let dispatchedMediaOrLongText = false;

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
            ? String(opts?.compactText || `📋 *${opts?.sectionTitle || 'Tap an option below'}:*`).slice(0, 400)
            : bodyText;

        // Style 2 explicit list selector OR Style 1/3 stacked quick_reply tap cards
        const buttonCards = activeStyle === '2'
            ? [nativeFlow]
            : chunkQuickReplies(quickReplyCandidates, actionNativeButtons);

        const safeQuoted = (
            quotedMsg &&
            quotedMsg.key &&
            quotedMsg.key.id &&
            quotedMsg.message &&
            getContentType(normalizeMessageContent(quotedMsg.message))
        ) ? quotedMsg : undefined;

        try {
            let lastRes = null;
            for (let idx = 0; idx < buttonCards.length; idx++) {
                const cardButtons = buttonCards[idx];
                const cardText = idx === 0
                    ? interactiveBodyText
                    : `📂 *More Options (${idx + 1}/${buttonCards.length}):*`;
                const cardPayload = {
                    text: cardText,
                    buttons: cardButtons,
                    ...(opts?.title && idx === 0 ? { title: String(opts.title).slice(0, 60) } : {}),
                    ...(footerText ? { footer: footerText } : {}),
                    ...(!dispatchedMediaOrLongText && idx === 0 && safeQuoted ? { quoted: safeQuoted } : {}),
                };
                lastRes = await sendButtons(sock, jid, cardPayload);
                if (idx + 1 < buttonCards.length) {
                    await new Promise((r) => setTimeout(r, 120));
                }
            }
            return lastRes;
        } catch (nativeErr) {
            console.warn('[buttonHelper] kango-wa sendButtons fallback:', nativeErr?.message || nativeErr);
            // Final guaranteed plain-text interactive command directory fallback
            const fallbackPayload = {
                text: buildFallbackText(
                    dispatchedMediaOrLongText ? interactiveBodyText : bodyText,
                    quickReplyCandidates,
                    actionMeta
                ),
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
    normalizeButtonsToNativeFlow: (opts, style = '1') => normalizeButtonsToNativeFlow(opts, style).nativeFlow,
    normalizeButtonsConfig: normalizeButtonsToNativeFlow,
    sendButtonMessage,
    sendMenuSelector: sendButtonMessage,
};
