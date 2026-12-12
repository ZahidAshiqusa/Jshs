'use strict';

/**
 * Unified Interactive Menu & Button Helper (@udmodz0/baileys nativeFlow single_select)
 * Renders menus & option selectors as WhatsApp's native "Menu" bottom-sheet radio selector
 * with "Send" button (single_select), while supporting action buttons (cta_copy, cta_url, cta_call).
 */

const { loadConfig } = require('./config');

function isButtonModeOn(sessionNumber) {
    const cfg = loadConfig(sessionNumber);
    if (cfg.BUTTONMODE === 'off' || cfg.BUTTON_STYLE === '4') return false;
    return true;
}

function normalizeButtonsToNativeFlow(opts = {}) {
    const {
        buttons,
        sections,
        menuTitle = 'Menu',
        buttonText,
        sectionTitle = 'Select an option',
    } = opts;

    const nativeFlow = [];
    const selectRows = [];

    if (Array.isArray(sections) && sections.length > 0) {
        const sanitizedSections = sections
            .filter(s => s && Array.isArray(s.rows) && s.rows.length > 0)
            .map(s => ({
                title: String(s.title || sectionTitle).slice(0, 72),
                rows: s.rows.map(r => ({
                    title: String(r.title || r.text || r.id || 'Option').slice(0, 72),
                    ...(r.description ? { description: String(r.description).slice(0, 72) } : {}),
                    id: String(r.id || r.rowId || r.title || r.text || '')
                }))
            }));

        if (sanitizedSections.length > 0) {
            nativeFlow.push({
                text: String(buttonText || menuTitle || 'Menu'),
                sections: sanitizedSections
            });
        }
    }

    const inputButtons = Array.isArray(buttons) ? buttons : [];
    for (const btn of inputButtons) {
        if (!btn || typeof btn !== 'object') continue;

        if (Array.isArray(btn.sections) && btn.sections.length > 0) {
            nativeFlow.push({
                text: String(btn.text || btn.title || menuTitle || 'Menu'),
                sections: btn.sections
            });
            continue;
        }

        if (btn.name === 'single_select' && btn.buttonParamsJson) {
            try {
                const parsed = JSON.parse(btn.buttonParamsJson);
                if (Array.isArray(parsed.sections) && parsed.sections.length > 0) {
                    nativeFlow.push({
                        text: String(parsed.title || btn.text || menuTitle || 'Menu'),
                        sections: parsed.sections
                    });
                    continue;
                }
            } catch (_) {}
        }

        if (btn.copy || btn.name === 'cta_copy') {
            let displayText = btn.text || '📋 Copy';
            let copyCode = btn.copy;
            if (!copyCode && btn.buttonParamsJson) {
                try {
                    const parsed = JSON.parse(btn.buttonParamsJson);
                    displayText = parsed.display_text || displayText;
                    copyCode = parsed.copy_code;
                } catch (_) {}
            }
            if (copyCode) {
                nativeFlow.push({ text: String(displayText), copy: String(copyCode) });
                continue;
            }
        }

        if (btn.url || btn.name === 'cta_url') {
            let displayText = btn.text || '🌐 Visit';
            let targetUrl = btn.url;
            if (!targetUrl && btn.buttonParamsJson) {
                try {
                    const parsed = JSON.parse(btn.buttonParamsJson);
                    displayText = parsed.display_text || displayText;
                    targetUrl = parsed.url || parsed.merchant_url;
                } catch (_) {}
            }
            if (targetUrl) {
                nativeFlow.push({ text: String(displayText), url: String(targetUrl) });
                continue;
            }
        }

        if (btn.call || btn.name === 'cta_call') {
            let displayText = btn.text || '📞 Call';
            let phone = btn.call;
            if (!phone && btn.buttonParamsJson) {
                try {
                    const parsed = JSON.parse(btn.buttonParamsJson);
                    displayText = parsed.display_text || displayText;
                    phone = parsed.phone_number;
                } catch (_) {}
            }
            if (phone) {
                nativeFlow.push({ text: String(displayText), call: String(phone) });
                continue;
            }
        }

        if (btn.name === 'quick_reply' && btn.buttonParamsJson) {
            try {
                const parsed = JSON.parse(btn.buttonParamsJson);
                if (parsed.id || parsed.display_text) {
                    selectRows.push({
                        title: String(parsed.display_text || parsed.id).slice(0, 72),
                        ...(btn.description ? { description: String(btn.description).slice(0, 72) } : {}),
                        id: String(parsed.id || parsed.display_text)
                    });
                    continue;
                }
            } catch (_) {}
        }

        const rowId = btn.id || btn.buttonId || btn.rowId || '';
        const rowTitle = btn.title || btn.text || btn.buttonText?.displayText || rowId;
        if (rowId || rowTitle) {
            selectRows.push({
                title: String(rowTitle).slice(0, 72),
                ...(btn.description ? { description: String(btn.description).slice(0, 72) } : {}),
                id: String(rowId || rowTitle)
            });
        }
    }

    if (selectRows.length > 0) {
        nativeFlow.unshift({
            text: String(buttonText || menuTitle || 'Menu'),
            sections: [
                {
                    title: String(sectionTitle || 'Select an option').slice(0, 72),
                    rows: selectRows
                }
            ]
        });
    }

    if (nativeFlow.length === 0) {
        nativeFlow.push({
            text: String(buttonText || menuTitle || 'Menu'),
            sections: [
                {
                    title: String(sectionTitle || 'Navigation').slice(0, 72),
                    rows: [
                        { title: '📋 Main Menu', id: '.menu' },
                        { title: '📥 Download Menu', id: '.help download' }
                    ]
                }
            ]
        });
    }

    return nativeFlow;
}

function buildFallbackText(text, nativeFlow) {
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
        } else if (item.url) {
            lines.push(`• ${item.text}: ${item.url}`);
        }
    }
    return lines.filter(Boolean).join('\n');
}

/**
 * Send a message using @udmodz0/baileys nativeFlow single_select Menu selector.
 *
 * @param {object} sock
 * @param {string} jid
 * @param {object} opts - { text, caption, footer, buttons, sections, menuTitle, sectionTitle, title, subtitle, image, video, contextInfo, clean }
 * @param {object} quotedOrOpts - either raw quoted message or `{ quoted }` send options
 */
async function sendButtonMessage(sock, jid, opts = {}, quotedOrOpts = undefined) {
    if (!sock || typeof sock.sendMessage !== 'function') {
        throw new Error('WhatsApp socket is not ready');
    }

    const bodyText = String(opts?.text ?? opts?.caption ?? '').trim() || 'Select an option:';
    const hasFooterProp = Object.prototype.hasOwnProperty.call(opts || {}, 'footer');
    const footerText = opts?.clean
        ? ''
        : (hasFooterProp ? String(opts.footer || '') : 'Powered By Dani Joiya');

    let sendOptions;
    if (quotedOrOpts && typeof quotedOrOpts === 'object') {
        if ('quoted' in quotedOrOpts || 'statusJidList' in quotedOrOpts) {
            sendOptions = quotedOrOpts;
        } else if (quotedOrOpts.key) {
            sendOptions = { quoted: quotedOrOpts };
        }
    }

    const rawInputButtons = Array.isArray(opts?.buttons) ? opts.buttons : [];
    const hasSections = Array.isArray(opts?.sections) && opts.sections.length > 0;
    const isSimpleButtons = !hasSections && rawInputButtons.length > 0 && rawInputButtons.length <= 3 && rawInputButtons.every(b => !b.sections && !b.name);

    // Try sending classic buttonsMessage first if 1-3 simple buttons
    if (isSimpleButtons) {
        const classicButtons = rawInputButtons.map(b => ({
            buttonId: String(b.id || b.buttonId || b.rowId || b.text || ''),
            buttonText: { displayText: String(b.text || b.title || 'Click').slice(0, 20) },
            type: 1
        })).filter(b => b.buttonId);

        if (classicButtons.length > 0) {
            try {
                const payload = {
                    text: bodyText,
                    footer: footerText,
                    buttons: classicButtons,
                    headerType: 1,
                };
                if (opts?.image) {
                    payload.image = opts.image;
                    payload.caption = bodyText;
                    payload.headerType = 4;
                    delete payload.text;
                } else if (opts?.video) {
                    payload.video = opts.video;
                    payload.caption = bodyText;
                    payload.headerType = 5;
                    delete payload.text;
                }
                if (opts?.contextInfo) payload.contextInfo = opts.contextInfo;
                if (opts?.clean) payload._skipChannelForward = true;

                return await sock.sendMessage(jid, payload, sendOptions);
            } catch (_) {
                // Fall through to nativeFlow / interactiveMessage
            }
        }
    }

    const nativeFlow = normalizeButtonsToNativeFlow(opts);

    const buildPayload = (includeMedia) => {
        const payload = {
            nativeFlow,
        };

        if (includeMedia && opts?.image) {
            payload.image = opts.image;
            payload.caption = bodyText;
            payload._skipAutoCaption = true;
        } else if (includeMedia && opts?.video) {
            payload.video = opts.video;
            payload.caption = bodyText;
            payload._skipAutoCaption = true;
        } else {
            payload.text = bodyText;
        }

        if (opts?.title) payload.title = String(opts.title);
        if (opts?.subtitle) payload.subtitle = String(opts.subtitle);
        if (footerText) payload.footer = footerText;
        if (opts?.contextInfo) payload.contextInfo = opts.contextInfo;
        if (opts?.clean) payload._skipChannelForward = true;

        return payload;
    };

    const prevFlag = Boolean(sock._sendingInteractiveButtons);
    sock._sendingInteractiveButtons = true;
    try {
        try {
            return await sock.sendMessage(jid, buildPayload(true), sendOptions);
        } catch (mediaErr) {
            if (opts?.image || opts?.video) {
                try {
                    return await sock.sendMessage(jid, buildPayload(false), sendOptions);
                } catch (_) {}
            }
            const fallbackPayload = { text: buildFallbackText(bodyText, nativeFlow) };
            if (opts?.contextInfo) fallbackPayload.contextInfo = opts.contextInfo;
            return await sock.sendMessage(jid, fallbackPayload, sendOptions);
        }
    } finally {
        sock._sendingInteractiveButtons = prevFlag;
    }
}

module.exports = {
    isButtonModeOn,
    normalizeButtonsToNativeFlow,
    sendButtonMessage,
    sendMenuSelector: sendButtonMessage,
};
