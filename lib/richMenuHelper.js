'use strict';

/**
 * Rich Swipeable Carousel, Meta-Style Rich Sheet & AI Card Builder (`baileys@7.2.2`)
 *
 * Capabilities:
 * - AIRich fluent builder supporting simultaneous Video + Image cards, aligned Tables, Syntax Code Blocks,
 *   Quick Suggestions, and CTA Copy / URL Actions inside a single interactive WhatsApp message.
 * - sendRichMenu (`conn.menurich`) supporting mixed Video + Image cards inside Style 5 Carousel.
 * - sendRichSheet helper for `.metamenu`, `.richsheet`, `.codesheet`.
 */

const fs = require('fs');
const { readRandomBrandImage } = require('./imagePicker');
const { getBotBranding } = require('./brandingCaption');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Meta-style animated typewriter loading sequence using WhatsApp native message edits.
 * Returns a cleanup callback to delete the temporary loader frame once the rich card lands.
 */
async function playTypewriterLoader(sock, jid, { title = '', subtitle = '', kind = 'rich', quoted = undefined } = {}) {
    if (!sock || typeof sock.sendMessage !== 'function' || !jid) {
        return async () => {};
    }
    const branding = getBotBranding(sock?._sessionNumber || null);
    if (!branding.menuTypewriter) {
        return async () => {};
    }
    const label = String(title || branding.botName || 'ZAID MD').trim().slice(0, 48);
    const sub = String(subtitle || (kind === 'code' ? 'Formatting code sheet…' : (kind === 'sheet' ? 'Building structured sheet…' : 'Loading interactive menu…'))).trim().slice(0, 64);

    const frameTexts = [
        `✦ *${label.slice(0, Math.max(4, Math.ceil(label.length * 0.45)))}* ▍`,
        `✦ *${label}* ▍\n_${sub.slice(0, Math.max(8, Math.ceil(sub.length * 0.55)))}_`,
        `✦ *${label}*\n_${sub}_\n▱▱▰▰▰▰ 65%`,
        `✦ *${label}*\n_${sub}_\n▰▰▰▰▰▰ 100%`,
    ];

    let loaderMsg = null;
    try {
        loaderMsg = await sock.sendMessage(
            jid,
            { text: frameTexts[0], _skipInteractiveUpgrade: true },
            quoted ? { quoted } : undefined
        );
        const key = loaderMsg?.key;
        if (key?.id) {
            for (let i = 1; i < frameTexts.length; i++) {
                await sleep(220);
                await sock.sendMessage(jid, {
                    text: frameTexts[i],
                    edit: key,
                    _skipInteractiveUpgrade: true,
                }).catch(() => {});
            }
            await sleep(160);
        }
    } catch (_) {
        return async () => {};
    }

    return async () => {
        try {
            if (loaderMsg?.key?.id) {
                await sock.sendMessage(jid, { delete: loaderMsg.key }).catch(() => {});
            }
        } catch (_) {}
    };
}

function resolveMediaInput(mediaInput) {
    if (!mediaInput) return null;
    if (Buffer.isBuffer(mediaInput)) return mediaInput;
    if (typeof mediaInput === 'string') {
        const trimmed = mediaInput.trim();
        if (!trimmed) return null;
        if (/^https?:\/\//i.test(trimmed)) return trimmed;
        if (fs.existsSync(trimmed)) return fs.readFileSync(trimmed);
        return null;
    }
    if (typeof mediaInput === 'object') {
        if (mediaInput.url) return String(mediaInput.url);
        if (Buffer.isBuffer(mediaInput.buffer)) return mediaInput.buffer;
    }
    return null;
}

function formatTableBlock(rowsInput) {
    if (!Array.isArray(rowsInput) || rowsInput.length === 0) return '';
    const rows = rowsInput.map((row) =>
        Array.isArray(row) ? row.map((c) => String(c ?? '').trim()) : [String(row ?? '').trim()]
    );
    const colCount = rows.reduce((max, r) => Math.max(max, r.length), 0);
    if (colCount <= 1) {
        return rows.map((r) => `• ${r[0] || ''}`).join('\n');
    }

    const widths = Array.from({ length: colCount }, (_, colIdx) =>
        Math.min(22, rows.reduce((max, r) => Math.max(max, (r[colIdx] || '').length), 0))
    );

    const lines = rows.map((r, rIdx) => {
        const padded = widths.map((w, idx) => {
            const val = String(r[idx] || '');
            return val.length > w ? `${val.slice(0, Math.max(1, w - 1))}…` : val.padEnd(w, ' ');
        });
        return padded.join(' │ ').trimEnd();
    });

    if (lines.length > 1) {
        const sep = widths.map((w) => '─'.repeat(Math.max(1, w))).join('─┼─');
        lines.splice(1, 0, sep);
    }

    return `\`\`\`\n${lines.join('\n')}\n\`\`\``;
}

class AIRich {
    constructor(sock) {
        this.sock = sock;
        const branding = getBotBranding(sock?._sessionNumber || null);
        this._title = branding.botName;
        this._subtitle = branding.ownerName;
        this._footer = branding.caption;
        this._quoted = undefined;
        this._nodes = [];
        this._buttons = [];
        this._ctaButtons = [];
        this._image = null;
        this._video = null;
        this._lastSentMsg = null;
        this._lastChatId = null;
    }

    setTitle(title) {
        this._title = String(title || '').trim();
        return this;
    }

    setSubtitle(subtitle) {
        this._subtitle = String(subtitle || '').trim();
        return this;
    }

    setFooter(footer) {
        this._footer = String(footer || '').trim();
        return this;
    }

    setQuoted(quoted) {
        this._quoted = quoted;
        return this;
    }

    _upsertNode(type, payload, opts = {}) {
        const node = { id: opts.id || `node_${this._nodes.length + 1}`, type, payload, meta: opts };
        if (opts.replace) {
            const idx = this._nodes.findIndex((n) => n.id === opts.replace);
            if (idx >= 0) {
                this._nodes[idx] = { ...node, id: opts.replace };
                return this;
            }
        }
        if (opts.insertAt) {
            const idx = this._nodes.findIndex((n) => n.id === opts.insertAt);
            if (idx >= 0) {
                this._nodes.splice(idx + 1, 0, node);
                return this;
            }
        }
        this._nodes.push(node);
        return this;
    }

    addText(text, opts = {}) {
        return this._upsertNode('text', String(text || ''), opts);
    }

    addImage(image, opts = {}) {
        const resolved = resolveMediaInput(image);
        if (resolved) this._image = resolved;
        if (opts.status === 'GENERATING' && opts.update_text) {
            return this._upsertNode('text', `⏳ ${opts.update_text}`, opts);
        }
        return this._upsertNode('image', resolved, opts);
    }

    addVideo(video, opts = {}) {
        const resolved = resolveMediaInput(video);
        if (resolved) this._video = resolved;
        return this._upsertNode('video', resolved, opts);
    }

    addCode(lang, code, opts = {}) {
        const rawCode = String(code || '').trim();
        const snippet = `\`\`\`${lang || ''}\n${rawCode}\n\`\`\``;
        if (opts.copyLabel !== false && rawCode) {
            this._ctaButtons.push({
                text: String(opts.copyLabel || 'Copy Code').slice(0, 24),
                copy: rawCode,
            });
        }
        return this._upsertNode('code', snippet, { ...opts, rawCode, lang: lang || 'text' });
    }

    addTable(data, opts = {}) {
        if (!Array.isArray(data) || !data.length) return this;
        const formatted = formatTableBlock(data);
        return this._upsertNode('table', formatted, opts);
    }

    addSuggest(items = [], opts = {}) {
        const arr = Array.isArray(items) ? items : [];
        for (const item of arr) {
            if (item && typeof item === 'object') {
                const id = String(item.id || item.text || '').trim();
                const text = String(item.text || item.label || id).trim().slice(0, 24);
                if (id && text) this._buttons.push({ id, text });
            } else {
                const label = String(item).trim();
                if (label) this._buttons.push({ id: label, text: label.slice(0, 24) });
            }
        }
        return this._upsertNode('suggest', arr, opts);
    }

    addWidget(widgets, opts = {}) {
        const list = Array.isArray(widgets) ? widgets : [widgets];
        for (const w of list) {
            if (!w || !Array.isArray(w.actions)) continue;
            for (const act of w.actions) {
                const label = String(act.label || act.text || act.id || 'Open').slice(0, 24);
                const id = String(act.id || label);
                this._buttons.push({ id, text: label });
            }
        }
        return this._upsertNode('widget', list, opts);
    }

    addFooterAction(links) {
        const list = Array.isArray(links) ? links : [links];
        for (const l of list) {
            if (l?.copy) {
                this._ctaButtons.push({
                    text: String(l.text || l.label || 'Copy').slice(0, 24),
                    copy: String(l.copy),
                });
            } else if (l?.url) {
                this._ctaButtons.push({
                    text: String(l.text || l.label || 'Open Link').slice(0, 24),
                    url: String(l.url),
                });
            } else if (l?.call) {
                this._ctaButtons.push({
                    text: String(l.text || l.label || 'Call').slice(0, 24),
                    call: String(l.call),
                });
            }
        }
        return this;
    }

    delete(id) {
        this._nodes = this._nodes.filter((n) => n.id !== id);
        return this;
    }

    _compileBody() {
        const parts = [];
        for (const n of this._nodes) {
            if (n.type === 'text' || n.type === 'code' || n.type === 'table') {
                if (n.payload) parts.push(String(n.payload));
            }
        }
        return parts.join('\n\n').trim() || this._title || 'ZAID MD';
    }

    /**
     * When both video + image (or multiple sheet nodes like table + code + CTAs) are added,
     * compile them into separate cards inside ONE swipeable carousel so WhatsApp displays every piece natively.
     */
    _buildMultiCards() {
        const cards = [];
        const fallbackImg = this._image || readRandomBrandImage();
        const textNodes = this._nodes.filter((n) => n.type === 'text').map((n) => n.payload).join('\n\n');
        const tableNode = this._nodes.find((n) => n.type === 'table');
        const codeNode = this._nodes.find((n) => n.type === 'code');

        const hasBothMedia = Boolean(this._video && this._image);
        const hasSheetSections = Boolean(tableNode || codeNode) && Boolean(this._video || this._image);

        if (!hasBothMedia && !hasSheetSections) {
            return null;
        }

        // Card 1: Video Lead Card (when video is supplied)
        if (this._video) {
            cards.push({
                title: this._title || 'Featured Preview',
                subtitle: this._subtitle,
                video: this._video,
                body: textNodes || 'Swipe right for media sheet, tables & code actions.',
                footer: this._footer,
                buttons: this._buttons.length
                    ? this._buttons.slice(0, 3)
                    : [{ id: '.menu', text: '📋 Main Menu' }, { id: '.metamenu', text: '✨ Meta Menu' }],
            });
        }

        // Card 2: Image + Overview Card (when image exists)
        if (this._image) {
            cards.push({
                title: this._video ? `${this._title} • Media Sheet` : this._title,
                subtitle: tableNode ? 'Overview & Quick Controls' : this._subtitle,
                image: this._image,
                body: (!this._video && textNodes)
                    ? textNodes
                    : (tableNode ? String(tableNode.payload) : 'Tap an action below to continue.'),
                footer: this._footer,
                buttons: this._buttons.length
                    ? this._buttons.slice(0, 3)
                    : [{ id: '.menu', text: '📋 Main Menu' }, { id: '.help download', text: '📥 Downloads' }],
            });
        } else if (tableNode) {
            cards.push({
                title: `${this._title} • Data Sheet`,
                subtitle: 'Formatted Table',
                image: fallbackImg || undefined,
                video: !fallbackImg ? this._video : undefined,
                body: String(tableNode.payload),
                footer: this._footer,
                buttons: this._buttons.length
                    ? this._buttons.slice(0, 3)
                    : [{ id: '.menu', text: '📋 Main Menu' }],
            });
        }

        // Card 3: Dedicated Table Card if Image card already took Overview text
        if (this._video && this._image && tableNode) {
            cards.push({
                title: `${this._title} • Data Sheet`,
                subtitle: 'Structured Overview',
                image: this._image,
                body: String(tableNode.payload),
                footer: this._footer,
                buttons: this._buttons.length
                    ? this._buttons.slice(0, 3)
                    : [{ id: '.menu', text: '📋 Main Menu' }],
            });
        }

        // Card 4: Code Sheet Card with Copy Code CTA button (never mixed with quick_reply!)
        if (codeNode) {
            const copyBtn = this._ctaButtons.find((c) => c.copy);
            const fallbackBtns = this._buttons.length
                ? this._buttons.slice(0, 3)
                : [{ id: '.menu', text: '📋 Main Menu' }];
            cards.push({
                title: `Code Sheet • ${String(codeNode.meta?.lang || 'code').toUpperCase()}`,
                subtitle: 'Tap Copy Code below',
                image: fallbackImg || undefined,
                video: !fallbackImg ? this._video : undefined,
                body: String(codeNode.payload),
                footer: this._footer,
                buttons: copyBtn
                    ? [copyBtn]
                    : (this._ctaButtons.length ? this._ctaButtons.slice(0, 3) : fallbackBtns),
            });
        }

        return cards.length > 0 ? cards : null;
    }

    async build() {
        const text = this._compileBody();
        const combinedButtons = [...this._buttons, ...this._ctaButtons].slice(0, 12);
        const multiCards = this._buildMultiCards();
        return {
            title: this._title || undefined,
            subtitle: this._subtitle || undefined,
            text,
            footer: this._footer || undefined,
            ...(this._image ? { image: this._image } : {}),
            ...(this._video ? { video: this._video } : {}),
            ...(multiCards ? { cards: multiCards } : {}),
            ...(combinedButtons.length ? { buttons: combinedButtons } : {}),
            ...(this._quoted ? { quoted: this._quoted } : {}),
        };
    }

    async send(jid, opts = {}) {
        if (!this.sock) throw new Error('WhatsApp socket is not ready');
        this._lastChatId = jid;
        const payload = await this.build();
        const hasInteractive = Boolean((payload.cards && payload.cards.length > 1) || (payload.buttons && payload.buttons.length > 0));
        if (hasInteractive) {
            const { sendButtonMessage } = require('./buttonHelper');
            const chosenStyle = opts.forceStyle || (payload.cards && payload.cards.length > 1 ? '5' : '6');
            const cleanupLoader = !opts.skipTypewriter
                ? await playTypewriterLoader(this.sock, jid, {
                    title: this._title,
                    subtitle: this._nodes.some((n) => n.type === 'code') ? 'Rendering code & copy actions…' : 'Rendering rich interactive sheet…',
                    kind: this._nodes.some((n) => n.type === 'code') ? 'code' : 'sheet',
                    quoted: this._quoted,
                })
                : async () => {};
            try {
                this._lastSentMsg = await sendButtonMessage(
                    this.sock,
                    jid,
                    {
                        ...payload,
                        forceStyle: chosenStyle,
                        forceButtons: true,
                        singleMessage: true,
                        _skipAutoCaption: true,
                    },
                    this._quoted ? { quoted: this._quoted } : undefined
                );
            } finally {
                await cleanupLoader();
            }
            return this._lastSentMsg;
        }
        if (this._video) {
            this._lastSentMsg = await this.sock.sendMessage(
                jid,
                { video: this._video, mimetype: 'video/mp4', caption: `${this._title ? `*${this._title}*\n\n` : ''}${payload.text}` },
                this._quoted ? { quoted: this._quoted } : undefined
            );
            return this._lastSentMsg;
        }
        if (this._image) {
            this._lastSentMsg = await this.sock.sendMessage(
                jid,
                { image: this._image, caption: `${this._title ? `*${this._title}*\n\n` : ''}${payload.text}` },
                this._quoted ? { quoted: this._quoted } : undefined
            );
            return this._lastSentMsg;
        }
        this._lastSentMsg = await this.sock.sendMessage(
            jid,
            { text: `${this._title ? `*${this._title}*\n\n` : ''}${payload.text}` },
            this._quoted ? { quoted: this._quoted } : undefined
        );
        return this._lastSentMsg;
    }

    async sendEdit() {
        if (!this.sock || !this._lastChatId) return null;
        if (this._lastSentMsg?.key) {
            return await this.sock.sendMessage(this._lastChatId, {
                text: `${this._title ? `*${this._title}*\n\n` : ''}${this._compileBody()}`,
                edit: this._lastSentMsg.key,
            });
        }
        return await this.send(this._lastChatId);
    }
}

/**
 * Implements conn.menurich(jid, opts, extraOpts):
 * Strictly sends ONE horizontally swipeable Rich Multi-Card Carousel (`carouselMessage`).
 * Supports mixing BOTH `video` and `image` across carousel cards inside 1 WhatsApp message.
 */
async function sendRichMenu(sock, jid, opts = {}, extraOpts = {}) {
    if (!sock) {
        throw new Error('WhatsApp socket is not ready');
    }

    const branding = getBotBranding(sock?._sessionNumber || null);
    const title = String(opts.title || branding.ownerName || 'ZAID LTD.').trim();
    const subtitle = String(opts.bodyText || opts.subtitle || opts.body || opts.text || '').trim();
    const footer = String(opts.footer || branding.caption || 'Powered By ZAID LTD.').trim();
    const imgSource = resolveMediaInput(opts.imageUrl || opts.image) || readRandomBrandImage();
    const vidSource = resolveMediaInput(opts.videoUrl || opts.video);

    const menus = Array.isArray(opts.menus) ? opts.menus : [];
    const footerLinks = Array.isArray(opts.footerLinks) ? opts.footerLinks : [];
    const suggestItems = Array.isArray(opts.suggestItems) ? opts.suggestItems : (Array.isArray(opts.suggest) ? opts.suggest : []);

    const flatButtons = [];
    const richCards = Array.isArray(opts.cards) && opts.cards.length > 0 ? [...opts.cards] : [];

    for (const menu of menus) {
        if (!Array.isArray(menu.buttons) || menu.buttons.length === 0) continue;
        const menuTitle = String(menu.title || title).trim().slice(0, 60);
        const menuBtns = menu.buttons.map((b) => ({
            id: String(b.id || b.label || '').trim(),
            text: String(b.label || b.text || b.id || 'Open').slice(0, 24),
            description: b.toast || b.description || '',
        })).filter((b) => b.id);

        for (const b of menuBtns) {
            if (!flatButtons.some((x) => x.id === b.id)) flatButtons.push(b);
        }

        if (!opts.cards) {
            const menuVideo = resolveMediaInput(menu.video);
            const menuImage = resolveMediaInput(menu.image);
            for (let i = 0; i < menuBtns.length && richCards.length < 10; i += 3) {
                const slice = menuBtns.slice(i, i + 3);
                const partNum = Math.floor(i / 3) + 1;
                const totalParts = Math.ceil(menuBtns.length / 3);
                const useLeadVideo = richCards.length === 0 && (menuVideo || (vidSource && opts.mediaMode !== 'image'));
                richCards.push({
                    title: totalParts > 1 ? `${menuTitle} (${partNum}/${totalParts})` : menuTitle,
                    ...(menu.subtitle ? { subtitle: String(menu.subtitle).slice(0, 60) } : {}),
                    ...(useLeadVideo
                        ? { video: menuVideo || vidSource }
                        : (menuImage || imgSource ? { image: menuImage || imgSource } : {})),
                    body: slice.map((b) => `• *${b.text}*${b.description ? ` — ${b.description}` : ''}`).join('\n'),
                    footer,
                    buttons: slice,
                });
            }
        }
    }

    for (const s of suggestItems) {
        const label = String(s || '').trim();
        if (label && !flatButtons.some((b) => b.id === label)) {
            flatButtons.push({ id: label, text: label.slice(0, 24) });
        }
    }

    if (footerLinks.length > 0 && richCards.length < 10 && !opts.cards) {
        richCards.push({
            title: `${title} • Links`,
            image: imgSource || undefined,
            body: footerLinks.map((l) => `🔗 ${l.label || l.text || 'Open Link'}`).join('\n'),
            footer,
            buttons: footerLinks.slice(0, 3).map((l) => ({
                text: String(l.label || l.text || 'Open Link').slice(0, 24),
                ...(l.copy ? { copy: String(l.copy) } : { url: String(l.url) }),
            })),
        });
    }

    const cleanupLoader = !opts.skipTypewriter && !extraOpts?.skipTypewriter
        ? await playTypewriterLoader(sock, jid, {
            title,
            subtitle: 'Preparing rich interactive carousel…',
            kind: 'rich',
            quoted: extraOpts?.quoted,
        })
        : async () => {};

    const { sendButtonMessage } = require('./buttonHelper');
    try {
        return await sendButtonMessage(
            sock,
            jid,
            {
                image: imgSource || undefined,
                video: vidSource || undefined,
                mediaMode: opts.mediaMode,
                title,
                text: subtitle || title,
                carouselBody: subtitle || title,
                footer,
                cards: richCards.length ? richCards : undefined,
                buttons: flatButtons.length ? flatButtons : undefined,
                forceStyle: opts.forceStyle || '5',
                forceButtons: true,
                singleMessage: true,
                _skipAutoCaption: true,
            },
            extraOpts?.quoted ? { quoted: extraOpts.quoted } : extraOpts
        );
    } finally {
        await cleanupLoader();
    }
}

/**
 * Unified helper to send Meta-style single-message Code / Data Table / Multimodal Sheet.
 */
async function sendRichSheet(sock, jid, sheetOpts = {}, extraOpts = {}) {
    const rich = new AIRich(sock);
    if (sheetOpts.title) rich.setTitle(sheetOpts.title);
    if (sheetOpts.subtitle) rich.setSubtitle(sheetOpts.subtitle);
    if (sheetOpts.footer) rich.setFooter(sheetOpts.footer);
    if (extraOpts?.quoted) rich.setQuoted(extraOpts.quoted);
    if (sheetOpts.video) rich.addVideo(sheetOpts.video);
    if (sheetOpts.image) rich.addImage(sheetOpts.image);
    if (sheetOpts.text) rich.addText(sheetOpts.text);
    if (Array.isArray(sheetOpts.table) && sheetOpts.table.length) rich.addTable(sheetOpts.table);
    if (sheetOpts.code) rich.addCode(sheetOpts.language || 'javascript', sheetOpts.code, { copyLabel: sheetOpts.copyLabel || '📋 Copy Code' });
    if (Array.isArray(sheetOpts.suggest) && sheetOpts.suggest.length) rich.addSuggest(sheetOpts.suggest);
    if (Array.isArray(sheetOpts.footerActions) && sheetOpts.footerActions.length) rich.addFooterAction(sheetOpts.footerActions);
    return await rich.send(jid, { forceStyle: sheetOpts.forceStyle });
}

function buildRichMessagePayload(opts = {}) {
    if (opts.code) {
        return {
            text: `${opts.contentText || opts.text || 'Code Snippet:'}\n\n\`\`\`${opts.language || 'javascript'}\n${opts.code}\n\`\`\``,
        };
    }
    if (Array.isArray(opts.table)) {
        return {
            text: `*${opts.title || 'Data Table'}*\n${opts.contentText || opts.text || ''}\n\n${formatTableBlock(opts.table)}`.trim(),
        };
    }
    return {
        text: String(opts.text || ''),
    };
}

module.exports = {
    AIRich,
    sendRichMenu,
    sendRichSheet,
    playTypewriterLoader,
    formatTableBlock,
    buildRichMessagePayload,
    resolveImageInput: resolveMediaInput,
    resolveMediaInput,
};
