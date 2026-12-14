'use strict';

/**
 * ZAID MD — Rich AI & Interactive Card Message Builder (@udmodz0/baileys)
 * Wraps AIRich, conn.menurich, ai: true, aiDisclaimer, code, table, album, and richResponse.
 */

const fs = require('fs');
const { AIRich } = require('@udmodz0/baileys/lib/Utils/MessageBuilder');

function resolveImageInput(imageInput) {
    if (!imageInput) return null;
    if (Buffer.isBuffer(imageInput)) return imageInput;
    if (typeof imageInput === 'string') {
        const trimmed = imageInput.trim();
        if (!trimmed) return null;
        if (/^https?:\/\//i.test(trimmed)) return trimmed;
        if (fs.existsSync(trimmed)) return fs.readFileSync(trimmed);
        return null;
    }
    if (typeof imageInput === 'object') {
        if (imageInput.url) return String(imageInput.url);
        if (Buffer.isBuffer(imageInput.buffer)) return imageInput.buffer;
    }
    return null;
}

/**
 * Implements conn.menurich(jid, opts, extraOpts):
 * Generates a high-fidelity WhatsApp AI Rich Card layout with optional header image,
 * scrollable interactive widget button groups with toast feedback, and URL footer actions.
 */
async function sendRichMenu(sock, jid, opts = {}, extraOpts = {}) {
    if (!sock) {
        throw new Error('WhatsApp socket is not ready');
    }

    const rich = new AIRich(sock);
    const title = String(opts.title || 'ZAID MD').trim();
    const subtitle = String(opts.subtitle || opts.body || opts.text || '').trim();
    const footer = String(opts.footer || '').trim();

    rich.setTitle(title);

    const imgSource = resolveImageInput(opts.imageUrl || opts.image);
    if (imgSource) {
        rich.addImage(imgSource, { id: 'menurich_banner' });
    }

    if (subtitle) {
        rich.addText(subtitle, { id: 'menurich_subtitle' });
    }

    if (Array.isArray(opts.tables)) {
        for (let i = 0; i < opts.tables.length; i++) {
            const t = opts.tables[i];
            if (Array.isArray(t?.data) && t.data.length > 0) {
                rich.addTable(t.data, { id: `menurich_table_${i}` });
            }
        }
    } else if (Array.isArray(opts.table) && opts.table.length > 0) {
        rich.addTable(opts.table, { id: 'menurich_table' });
    }

    if (opts.code) {
        rich.addCode(opts.language || 'javascript', opts.code, { id: 'menurich_code' });
    }

    const menus = Array.isArray(opts.menus) ? opts.menus : [];
    const suggestionLabels = [];

    if (menus.length > 0) {
        const widgets = menus.map((menu) => ({
            title: String(menu.title || 'MENU').slice(0, 60),
            actions: (Array.isArray(menu.buttons) ? menu.buttons : []).map((btn, idx) => {
                const label = String(btn.label || btn.text || btn.title || `Option ${idx + 1}`).slice(0, 40);
                const id = String(btn.id || btn.rowId || label);
                suggestionLabels.push(id.startsWith('.') ? id : label);
                return {
                    label,
                    id,
                    ...(btn.toast
                        ? { toast: typeof btn.toast === 'string' ? { label: btn.toast } : btn.toast }
                        : {}),
                };
            }),
        }));

        try {
            rich.addWidget(widgets.length === 1 ? widgets[0] : widgets, {
                id: 'menurich_widgets',
                layout: widgets.length > 1 ? 'HScroll' : 'Single',
            });
        } catch (_) {
            if (suggestionLabels.length > 0) {
                rich.addSuggest(suggestionLabels.slice(0, 6), { id: 'menurich_suggest' });
            }
        }
    }

    if (Array.isArray(opts.suggest) && opts.suggest.length > 0) {
        rich.addSuggest(opts.suggest.map((s) => String(s)), { id: 'menurich_pills' });
    }

    const footerLinks = Array.isArray(opts.footerLinks) ? opts.footerLinks : [];
    if (footerLinks.length > 0) {
        const mappedLinks = footerLinks
            .filter((l) => l && (l.url || l.cta_url) && (l.label || l.text || l.cta_text))
            .map((l) => ({
                text: String(l.label || l.text || l.cta_text),
                url: String(l.url || l.cta_url),
                type: 'OPEN_URL',
            }));
        if (mappedLinks.length > 0) {
            rich.addFooterAction(mappedLinks.length === 1 ? mappedLinks[0] : mappedLinks, {
                id: 'menurich_footer_links',
            });
        }
    }

    if (footer) {
        rich.setFooter(footer);
    }

    if (extraOpts?.quoted) {
        rich.setQuoted(extraOpts.quoted);
    }

    const sendOptions = {
        bypassDownload: opts.bypassDownload !== false,
        forwarded: opts.forwarded !== false,
        notification: Boolean(opts.notification),
        ...extraOpts,
    };

    const isGroupOrChannel = typeof jid === 'string' && (jid.endsWith('@g.us') || jid.endsWith('@newsletter'));

    try {
        if (!isGroupOrChannel && typeof sock.relayMessage === 'function') {
            return await rich.send(jid, sendOptions);
        }
        throw new Error(isGroupOrChannel ? 'Group/Channel chat uses interactive selector fallback' : 'relayMessage unavailable');
    } catch (richErr) {
        // Fallback if group/relay rejects botForwardedMessage
        if (typeof sock.sendMessage === 'function') {
            const buttons = [];
            for (const menu of menus) {
                if (!Array.isArray(menu.buttons)) continue;
                for (const b of menu.buttons) {
                    buttons.push({
                        id: String(b.id || b.label || ''),
                        text: String(b.label || b.id || 'Open').slice(0, 24),
                        description: menu.title ? String(menu.title).slice(0, 48) : undefined,
                    });
                }
            }
            for (const link of footerLinks) {
                if (link?.url) {
                    buttons.push({
                        text: String(link.label || 'Open Link').slice(0, 24),
                        url: String(link.url),
                    });
                }
            }
            const { sendButtonMessage } = require('./buttonHelper');
            return await sendButtonMessage(
                sock,
                jid,
                {
                    image: imgSource || undefined,
                    title,
                    text: subtitle || title,
                    footer: footer || 'Powered By ZAID LTD.',
                    buttons: buttons.length ? buttons : undefined,
                    menuTitle: 'Menu',
                    buttonStyle: '2',
                },
                extraOpts?.quoted
            );
        }
        throw richErr;
    }

    return await rich.build(jid, sendOptions);
}

/**
 * Build rich response payload helpers compatible with @udmodz0/baileys sendMessage:
 * ai, aiDisclaimer, code, table, album, richResponse.
 */
function buildRichMessagePayload(opts = {}) {
    if (Array.isArray(opts.album) && opts.album.length > 0) {
        return { album: opts.album };
    }
    if (Array.isArray(opts.richResponse) && opts.richResponse.length > 0) {
        return {
            richResponse: opts.richResponse,
            ...(opts.aiDisclaimer ? { aiDisclaimer: opts.aiDisclaimer } : {}),
        };
    }
    if (opts.code) {
        return {
            contentText: opts.contentText || opts.text || 'Code Snippet:',
            code: opts.code,
            language: opts.language || 'javascript',
            ...(opts.aiDisclaimer ? { aiDisclaimer: opts.aiDisclaimer } : {}),
        };
    }
    if (Array.isArray(opts.table)) {
        return {
            contentText: opts.contentText || opts.text || 'Summary:',
            title: opts.title || 'Data Table',
            table: opts.table,
            ...(opts.noHeading ? { noHeading: true } : {}),
            ...(opts.aiDisclaimer ? { aiDisclaimer: opts.aiDisclaimer } : {}),
        };
    }
    return {
        text: String(opts.text || ''),
        ...(opts.ai ? { ai: true } : {}),
        ...(opts.aiDisclaimer ? { aiDisclaimer: opts.aiDisclaimer } : {}),
    };
}

module.exports = {
    AIRich,
    sendRichMenu,
    buildRichMessagePayload,
    resolveImageInput,
};
