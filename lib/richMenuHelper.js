'use strict';

/**
 * ZAID MD — Rich AI & Interactive Card Message Helper (`baileys` + `kango-wa`)
 * Provides AIRich-compatible fluent builder and menurich card sender using kango-wa nativeFlow.
 */

const fs = require('fs');
const { sendButtons } = require('kango-wa');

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

class AIRich {
    constructor(sock) {
        this.sock = sock;
        this._title = 'ZAID MD';
        this._footer = 'Powered By ZAID LTD.';
        this._quoted = undefined;
        this._nodes = [];
        this._buttons = [];
        this._image = null;
        this._video = null;
        this._lastSentMsg = null;
        this._lastChatId = null;
    }

    setTitle(title) {
        this._title = String(title || '').trim();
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
        const node = { id: opts.id || `node_${this._nodes.length + 1}`, type, payload };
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
        const resolved = resolveImageInput(image);
        if (resolved) this._image = resolved;
        if (opts.status === 'GENERATING' && opts.update_text) {
            return this._upsertNode('text', `⏳ ${opts.update_text}`, opts);
        }
        return this._upsertNode('image', resolved, opts);
    }

    addVideo(video, opts = {}) {
        const resolved = resolveImageInput(video);
        if (resolved) this._video = resolved;
        return this._upsertNode('video', resolved, opts);
    }

    addCode(lang, code, opts = {}) {
        const snippet = `\`\`\`${lang || ''}\n${String(code || '')}\n\`\`\``;
        return this._upsertNode('code', snippet, opts);
    }

    addTable(data, opts = {}) {
        if (!Array.isArray(data) || !data.length) return this;
        const formatted = data.map((row) => (Array.isArray(row) ? row.join(' | ') : String(row))).join('\n');
        return this._upsertNode('table', formatted, opts);
    }

    addSuggest(items = [], opts = {}) {
        const arr = Array.isArray(items) ? items : [];
        for (const item of arr) {
            const label = String(item).trim();
            if (!label) continue;
            this._buttons.push({ id: label, text: label.slice(0, 24) });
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
            if (l?.url) {
                this._buttons.push({
                    text: String(l.text || l.label || 'Open Link').slice(0, 24),
                    url: String(l.url),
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

    async build(jid) {
        const text = this._compileBody();
        return {
            title: this._title || undefined,
            text,
            footer: this._footer || undefined,
            ...(this._image ? { image: this._image } : {}),
            ...(this._video ? { video: this._video } : {}),
            ...(this._buttons.length ? { buttons: this._buttons.slice(0, 12) } : {}),
            ...(this._quoted ? { quoted: this._quoted } : {}),
        };
    }

    async send(jid) {
        if (!this.sock) throw new Error('WhatsApp socket is not ready');
        this._lastChatId = jid;
        const payload = await this.build(jid);
        if (payload.buttons && payload.buttons.length > 0) {
            this._lastSentMsg = await sendButtons(this.sock, jid, payload);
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
 * Sends interactive quick_reply buttons + optional banner image cleanly via kango-wa.
 */
async function sendRichMenu(sock, jid, opts = {}, extraOpts = {}) {
    if (!sock) {
        throw new Error('WhatsApp socket is not ready');
    }

    const title = String(opts.title || 'ZAID LTD.').trim();
    const subtitle = String(opts.bodyText || opts.subtitle || opts.body || opts.text || '').trim();
    const footer = String(opts.footer || 'POWERED BY ZAID ASHIQ').trim();
    const imgSource = resolveImageInput(opts.imageUrl || opts.image);

    const menus = Array.isArray(opts.menus) ? opts.menus : [];
    const footerLinks = Array.isArray(opts.footerLinks) ? opts.footerLinks : [];
    const suggestItems = Array.isArray(opts.suggestItems) ? opts.suggestItems : (Array.isArray(opts.suggest) ? opts.suggest : []);

    const buttons = [];
    for (const menu of menus) {
        if (!Array.isArray(menu.buttons)) continue;
        for (const b of menu.buttons) {
            buttons.push({
                id: String(b.id || b.label || ''),
                text: String(b.label || b.id || 'Open').slice(0, 24),
            });
        }
    }
    for (const s of suggestItems) {
        const label = String(s || '').trim();
        if (label && !buttons.some((b) => b.id === label)) {
            buttons.push({ id: label, text: label.slice(0, 24) });
        }
    }
    for (const link of footerLinks) {
        if (link?.url) {
            buttons.push({
                text: String(link.label || link.text || 'Open Link').slice(0, 24),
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
            footer,
            buttons: buttons.length ? buttons : undefined,
            buttonStyle: '1',
            _skipAutoCaption: true,
        },
        extraOpts?.quoted
    );
}

function buildRichMessagePayload(opts = {}) {
    if (opts.code) {
        return {
            text: `${opts.contentText || opts.text || 'Code Snippet:'}\n\n\`\`\`${opts.language || 'javascript'}\n${opts.code}\n\`\`\``,
        };
    }
    if (Array.isArray(opts.table)) {
        const rows = opts.table.map((r) => (Array.isArray(r) ? r.join(' | ') : String(r))).join('\n');
        return {
            text: `*${opts.title || 'Data Table'}*\n${opts.contentText || opts.text || ''}\n\n${rows}`.trim(),
        };
    }
    return {
        text: String(opts.text || ''),
    };
}

module.exports = {
    AIRich,
    sendRichMenu,
    buildRichMessagePayload,
    resolveImageInput,
};
