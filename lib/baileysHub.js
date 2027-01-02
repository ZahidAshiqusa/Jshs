'use strict';

/**
 * Zaid MD — Real-Time Baileys v7.4.0 Hub & Local Store
 *
 * - Attaches to live Baileys sockets without disrupting existing bot commands.
 * - Keeps a lean, local-only JSON store on disk (no cloud/Supabase/Railway required).
 * - Broadcasts typed, idempotent events over WebSocket (/ws/zaid).
 * - Enforces View Once text & media strictly for personal 1-on-1 DMs only.
 * - Exposes every installed Baileys v7.4.0 messaging, interactive, poll, event,
 *   chat, group, community, newsletter (channel), status, privacy, and business action.
 */

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const crypto = require('crypto');
const {
    generateWAMessageFromContent,
    proto,
    getContentType,
    jidNormalizedUser,
    WAMessageStatus,
    WAMessageStubType,
    makePixCode,
} = require('baileys');
const { sendButtonMessage } = require('./buttonHelper');
const { DATA_DIR } = require('./storagePaths');

function safeHttpUrl(raw) {
    const str = String(raw || '').trim();
    if (!str) return '';
    try {
        const parsed = new URL(str);
        return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : '';
    } catch (_) {
        return '';
    }
}

const STUB_TYPE_LABELS = {
    E2E_ENCRYPTED: 'Messages and calls are end-to-end encrypted. Only people in this chat can read, listen to, or share them.',
    E2E_ENCRYPTED_NOW: 'Messages and calls are now end-to-end encrypted.',
    E2E_IDENTITY_CHANGED: 'Security code changed. Tap to verify.',
    PRIVACY_SYSTEM_MESSAGE: 'Privacy notice updated for this chat.',
    SUPPORT_SYSTEM_MESSAGE: 'Official WhatsApp support notice.',
    USER_CONTROLS_SYSTEM_MESSAGE: 'Chat control settings updated.',
    CHANGE_EPHEMERAL_SETTING: 'Disappearing messages setting updated.',
    CHANGE_LIMIT_SHARING: 'Advanced chat privacy (limit sharing) updated.',
    BIZ_PRIVACY_MODE_TO_FB: 'This business uses a secure service from Meta to manage this chat.',
    BIZ_PRIVACY_MODE_TO_BSP: 'This business uses a secure service provider to manage this chat.',
    GROUP_CREATE: 'Group created.',
    GROUP_CHANGE_SUBJECT: 'Group subject changed.',
    GROUP_CHANGE_DESCRIPTION: 'Group description updated.',
    GROUP_CHANGE_ANNOUNCE: 'Group messaging permissions updated.',
    GROUP_CHANGE_RESTRICT: 'Group info permissions updated.',
    GROUP_PARTICIPANT_ADD: 'Participant added to the group.',
    GROUP_PARTICIPANT_REMOVE: 'Participant removed from the group.',
    GROUP_PARTICIPANT_PROMOTE: 'Participant promoted to admin.',
    GROUP_PARTICIPANT_DEMOTE: 'Participant demoted from admin.',
    GROUP_PARTICIPANT_LEAVE: 'Participant left the group.',
    CALL_MISSED_VOICE: 'Missed voice call.',
    CALL_MISSED_VIDEO: 'Missed video call.',
    SCHEDULED_MESSAGE_CREATED: 'Scheduled message created.',
    POLL_OPTION_ADDED: 'A new option was added to a poll.',
};

const AMBER_STUB_TYPES = new Set([
    'E2E_ENCRYPTED',
    'E2E_ENCRYPTED_NOW',
    'E2E_IDENTITY_CHANGED',
    'PRIVACY_SYSTEM_MESSAGE',
    'SUPPORT_SYSTEM_MESSAGE',
    'BIZ_PRIVACY_MODE_TO_FB',
    'BIZ_PRIVACY_MODE_TO_BSP',
    'BIZ_PRIVACY_MODE_INIT_FB',
    'BIZ_PRIVACY_MODE_INIT_BSP',
    'CHANGE_LIMIT_SHARING',
    'CAPI_GROUP_NE2EE_SYSTEM_MESSAGE',
    'CTWA_CONSUMER_DISCLOSURE',
]);

function resolveStubName(rawStubType) {
    if (rawStubType === undefined || rawStubType === null) return '';
    if (typeof rawStubType === 'string') return rawStubType;
    if (WAMessageStubType && typeof WAMessageStubType === 'object') {
        if (WAMessageStubType[rawStubType]) return String(WAMessageStubType[rawStubType]);
        for (const [k, v] of Object.entries(WAMessageStubType)) {
            if (v === rawStubType) return k;
        }
    }
    return String(rawStubType);
}

const STORE_FILE = path.join(DATA_DIR, 'zaid_md_store.json');
const MAX_MESSAGES_PER_CHAT = 120;
const MAX_CHATS = 250;
const MAX_STATUSES = 80;
const MAX_CALLS = 100;

function isPersonalDmJid(rawJid) {
    const jid = String(rawJid || '').trim().toLowerCase();
    if (!jid) return false;
    if (jid === 'status@broadcast') return false;
    if (jid.endsWith('@g.us')) return false;
    if (jid.endsWith('@newsletter')) return false;
    if (jid.endsWith('@broadcast')) return false;
    if (jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid')) return true;
    return false;
}

function normalizeTargetJid(raw) {
    const str = String(raw || '').trim();
    if (!str) return '';
    if (str.includes('@')) return str;
    let digits = str.replace(/\D/g, '');
    if (digits.startsWith('00')) digits = digits.slice(2);
    if (/^03\d{9}$/.test(digits)) digits = `92${digits.slice(1)}`;
    else if (/^3\d{9}$/.test(digits)) digits = `92${digits}`;
    return digits.length >= 7 ? `${digits}@s.whatsapp.net` : '';
}

function unwrapMessageContent(msgObj) {
    let content = msgObj?.message || null;
    if (!content) return { content: null, viewOnce: false, ephemeral: false };
    let viewOnce = false;
    let ephemeral = false;
    for (let i = 0; i < 6 && content; i++) {
        if (content.ephemeralMessage?.message) {
            ephemeral = true;
            content = content.ephemeralMessage.message;
            continue;
        }
        if (content.viewOnceMessage?.message) {
            viewOnce = true;
            content = content.viewOnceMessage.message;
            continue;
        }
        if (content.viewOnceMessageV2?.message) {
            viewOnce = true;
            content = content.viewOnceMessageV2.message;
            continue;
        }
        if (content.viewOnceMessageV2Extension?.message) {
            viewOnce = true;
            content = content.viewOnceMessageV2Extension.message;
            continue;
        }
        if (content.documentWithCaptionMessage?.message) {
            content = content.documentWithCaptionMessage.message;
            continue;
        }
        if (content.editedMessage?.message) {
            content = content.editedMessage.message;
            continue;
        }
        break;
    }
    return { content, viewOnce, ephemeral };
}

function extractTextAndKind(waMsg) {
    if (waMsg?.messageStubType !== undefined && waMsg?.messageStubType !== null && !waMsg?.message) {
        const stubName = resolveStubName(waMsg.messageStubType);
        const paramsText = Array.isArray(waMsg.messageStubParameters) ? waMsg.messageStubParameters.filter(Boolean).join(' · ') : '';
        const text = STUB_TYPE_LABELS[stubName] || paramsText || stubName.replace(/_/g, ' ').toLowerCase();
        return {
            kind: 'service',
            text,
            viewOnce: false,
            ephemeral: false,
            meta: {
                stubType: stubName,
                tone: AMBER_STUB_TYPES.has(stubName) ? 'amber' : 'neutral',
                icon: AMBER_STUB_TYPES.has(stubName) ? 'lock' : 'info',
            },
        };
    }

    const { content, viewOnce, ephemeral } = unwrapMessageContent(waMsg);
    if (!content) return { kind: 'unknown', text: '', viewOnce, ephemeral, meta: {} };
    const type = getContentType(content) || 'unknown';
    const node = content[type];
    const meta = {};

    if (type === 'conversation') {
        return { kind: 'text', text: String(node || ''), viewOnce, ephemeral, meta };
    }
    if (type === 'extendedTextMessage') {
        return {
            kind: 'text',
            text: String(node?.text || ''),
            viewOnce,
            ephemeral,
            meta: {
                quotedId: node?.contextInfo?.stanzaId || null,
                quotedText: node?.contextInfo?.quotedMessage?.conversation
                    || node?.contextInfo?.quotedMessage?.extendedTextMessage?.text
                    || null,
            },
        };
    }
    if (type === 'imageMessage') {
        return { kind: 'image', text: String(node?.caption || ''), viewOnce: viewOnce || Boolean(node?.viewOnce), ephemeral, meta: { mime: node?.mimetype } };
    }
    if (type === 'videoMessage') {
        return { kind: 'video', text: String(node?.caption || ''), viewOnce: viewOnce || Boolean(node?.viewOnce), ephemeral, meta: { mime: node?.mimetype, ptv: Boolean(node?.ptv), seconds: node?.seconds || 0 } };
    }
    if (type === 'ptvMessage') {
        return { kind: 'ptv', text: String(node?.caption || ''), viewOnce: viewOnce || Boolean(node?.viewOnce), ephemeral, meta: { seconds: node?.seconds || 0 } };
    }
    if (type === 'audioMessage') {
        return { kind: 'audio', text: '', viewOnce: viewOnce || Boolean(node?.viewOnce), ephemeral, meta: { ptt: Boolean(node?.ptt), seconds: node?.seconds || 0, mime: node?.mimetype } };
    }
    if (type === 'documentMessage') {
        return { kind: 'document', text: String(node?.caption || node?.fileName || 'Document'), viewOnce, ephemeral, meta: { fileName: node?.fileName || 'document', mime: node?.mimetype } };
    }
    if (type === 'stickerMessage') {
        return { kind: 'sticker', text: 'Sticker', viewOnce, ephemeral, meta: { animated: Boolean(node?.isAnimated) } };
    }
    if (type === 'locationMessage' || type === 'liveLocationMessage') {
        return {
            kind: type === 'liveLocationMessage' ? 'live_location' : 'location',
            text: String(node?.name || node?.address || `${node?.degreesLatitude?.toFixed?.(4) || ''}, ${node?.degreesLongitude?.toFixed?.(4) || ''}`),
            viewOnce,
            ephemeral,
            meta: { lat: node?.degreesLatitude, lng: node?.degreesLongitude },
        };
    }
    if (type === 'contactMessage' || type === 'contactsArrayMessage') {
        const displayName = type === 'contactMessage'
            ? node?.displayName
            : (node?.contacts || []).map((c) => c.displayName).filter(Boolean).join(', ');
        return { kind: 'contact', text: String(displayName || 'Contact'), viewOnce, ephemeral, meta: {} };
    }
    if (/^pollCreationMessage/.test(type)) {
        return {
            kind: 'poll',
            text: String(node?.name || 'Poll'),
            viewOnce,
            ephemeral,
            meta: {
                options: (node?.options || []).map((o) => ({ name: o.optionName, votes: 0 })),
                selectableCount: node?.selectableOptionsCount || 0,
            },
        };
    }
    if (type === 'eventMessage') {
        return {
            kind: 'event',
            text: String(node?.name || 'Event'),
            viewOnce,
            ephemeral,
            meta: {
                description: node?.description || '',
                startTime: Number(node?.startTime || 0),
                endTime: Number(node?.endTime || 0),
                locationName: node?.location?.name || '',
            },
        };
    }
    if (type === 'interactiveMessage' || type === 'buttonsMessage' || type === 'templateMessage' || type === 'listMessage') {
        const body = node?.body?.text || node?.contentText || node?.description || node?.title || 'Interactive Message';
        const buttons = [];
        const nativeBtns = node?.nativeFlowMessage?.buttons || [];
        for (const b of nativeBtns) {
            try {
                const p = JSON.parse(b.buttonParamsJson || '{}');
                buttons.push({ name: b.name, text: p.display_text || p.title || b.name });
            } catch (_) {
                buttons.push({ name: b.name, text: b.name });
            }
        }
        return {
            kind: type === 'listMessage' ? 'list' : 'buttons',
            text: String(body),
            viewOnce,
            ephemeral,
            meta: {
                title: node?.header?.title || node?.title || '',
                footer: node?.footer?.text || node?.footerText || '',
                buttons,
            },
        };
    }
    if (type === 'groupInviteMessage') {
        return {
            kind: 'group_invite',
            text: String(node?.caption || node?.groupName || 'Group Invite'),
            viewOnce,
            ephemeral,
            meta: { groupName: node?.groupName || '', inviteCode: node?.inviteCode || '' },
        };
    }
    if (type === 'newsletterAdminInviteMessage') {
        return {
            kind: 'newsletter_invite',
            text: String(node?.caption || node?.newsletterName || 'Channel Invite'),
            viewOnce,
            ephemeral,
            meta: { newsletterName: node?.newsletterName || '', newsletterJid: node?.newsletterJid || '' },
        };
    }
    if (type === 'productMessage') {
        return {
            kind: 'product',
            text: String(node?.product?.title || node?.body || 'Product'),
            viewOnce,
            ephemeral,
            meta: { footer: node?.footer || '', title: node?.product?.title || '' },
        };
    }
    if (type === 'orderMessage' || type === 'invoiceMessage') {
        return {
            kind: type === 'invoiceMessage' ? 'invoice' : 'order',
            text: String(node?.message || node?.orderTitle || node?.note || (type === 'invoiceMessage' ? 'Invoice' : 'Order')),
            viewOnce,
            ephemeral,
            meta: { orderId: node?.orderId || '', totalAmount1000: node?.totalAmount1000 || 0, currencyCode: node?.currencyCode || 'PKR' },
        };
    }
    if (type === 'limitSharingMessage') {
        return {
            kind: 'service',
            text: node?.sharingLimited ? 'Advanced chat privacy is turned on.' : 'Advanced chat privacy is turned off.',
            viewOnce,
            ephemeral,
            meta: { stubType: 'CHANGE_LIMIT_SHARING', tone: 'amber', icon: 'shield' },
        };
    }
    if (type === 'albumMessage') {
        return {
            kind: 'album',
            text: `Media album (${node?.expectedImageCount || 0} photos, ${node?.expectedVideoCount || 0} videos)`,
            viewOnce,
            ephemeral,
            meta: { images: node?.expectedImageCount || 0, videos: node?.expectedVideoCount || 0 },
        };
    }
    if (type === 'stickerPackMessage') {
        return {
            kind: 'sticker_pack',
            text: String(node?.name || 'Sticker Pack'),
            viewOnce,
            ephemeral,
            meta: { publisher: node?.publisher || '' },
        };
    }
    if (type === 'richResponseMessage') {
        return { kind: 'rich_response', text: String(node?.submessages?.[0]?.messageText || 'Rich Response'), viewOnce, ephemeral, meta: {} };
    }
    if (type === 'reactionMessage') {
        return { kind: 'reaction', text: String(node?.text || ''), viewOnce, ephemeral, meta: { targetId: node?.key?.id } };
    }
    if (type === 'protocolMessage') {
        return { kind: 'protocol', text: '', viewOnce, ephemeral, meta: { protocolType: node?.type } };
    }
    return { kind: type, text: `[${type}]`, viewOnce, ephemeral, meta: {} };
}

class BaileysHub extends EventEmitter {
    constructor() {
        super();
        this.setMaxListeners(50);
        this.chats = new Map();
        this.messages = new Map(); // jid -> array
        this.contacts = new Map();
        this.presence = new Map();
        this.statuses = [];
        this.calls = [];
        this.labels = new Map();
        this.newsletters = new Map();
        this.scheduled = [];
        this.boundSockets = new WeakSet();
        this.connection = {
            state: 'disconnected',
            sessionNumber: null,
            pushName: '',
            reconnectAttempts: 0,
            lastConnectedAt: null,
            lastDisconnectReason: null,
        };
        this._saveTimer = null;
        this._schedulerTimer = null;
        this._loadStore();
    }

    _loadStore() {
        try {
            if (!fs.existsSync(STORE_FILE)) return;
            const raw = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
            if (Array.isArray(raw.chats)) {
                for (const c of raw.chats.slice(0, MAX_CHATS)) {
                    if (c?.jid) this.chats.set(c.jid, c);
                }
            }
            if (raw.messages && typeof raw.messages === 'object') {
                for (const [jid, list] of Object.entries(raw.messages)) {
                    if (Array.isArray(list)) {
                        this.messages.set(jid, list.slice(-MAX_MESSAGES_PER_CHAT));
                    }
                }
            }
            if (Array.isArray(raw.contacts)) {
                for (const ct of raw.contacts) {
                    if (ct?.jid) this.contacts.set(ct.jid, ct);
                }
            }
            if (Array.isArray(raw.statuses)) this.statuses = raw.statuses.slice(-MAX_STATUSES);
            if (Array.isArray(raw.calls)) this.calls = raw.calls.slice(-MAX_CALLS);
            if (Array.isArray(raw.labels)) {
                for (const l of raw.labels) if (l?.id) this.labels.set(String(l.id), l);
            }
            if (Array.isArray(raw.newsletters)) {
                for (const n of raw.newsletters) if (n?.jid) this.newsletters.set(n.jid, n);
            }
            if (Array.isArray(raw.scheduled)) this.scheduled = raw.scheduled;
        } catch (_) {}
    }

    _scheduleSave() {
        if (this._saveTimer) return;
        this._saveTimer = setTimeout(() => {
            this._saveTimer = null;
            this._persistNow();
        }, 1200);
        if (typeof this._saveTimer.unref === 'function') this._saveTimer.unref();
    }

    _persistNow() {
        try {
            fs.mkdirSync(path.dirname(STORE_FILE), { recursive: true });
            const messagesObj = {};
            for (const [jid, list] of this.messages.entries()) {
                messagesObj[jid] = list.slice(-MAX_MESSAGES_PER_CHAT);
            }
            const payload = {
                updatedAt: Date.now(),
                chats: Array.from(this.chats.values()).slice(0, MAX_CHATS),
                messages: messagesObj,
                contacts: Array.from(this.contacts.values()).slice(0, 500),
                statuses: this.statuses.slice(-MAX_STATUSES),
                calls: this.calls.slice(-MAX_CALLS),
                labels: Array.from(this.labels.values()),
                newsletters: Array.from(this.newsletters.values()),
                scheduled: this.scheduled.slice(0, 100),
            };
            const tmp = `${STORE_FILE}.tmp`;
            fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
            fs.renameSync(tmp, STORE_FILE);
        } catch (_) {}
    }

    emitEvent(type, data) {
        this.emit('event', { type, data, ts: Date.now() });
    }

    upsertChat(jid, patch = {}) {
        if (!jid || jid === 'status@broadcast') return null;
        const existing = this.chats.get(jid) || {
            jid,
            name: this.contacts.get(jid)?.name || jid.split('@')[0],
            isGroup: jid.endsWith('@g.us'),
            isNewsletter: jid.endsWith('@newsletter'),
            isDm: isPersonalDmJid(jid),
            unreadCount: 0,
            pinned: false,
            archived: false,
            muted: false,
            favorite: false,
            lastMessage: '',
            lastMessageKind: 'text',
            lastTimestamp: 0,
            labels: [],
        };
        const merged = {
            ...existing,
            ...patch,
            jid,
            isGroup: jid.endsWith('@g.us'),
            isNewsletter: jid.endsWith('@newsletter'),
            isDm: isPersonalDmJid(jid),
        };
        this.chats.set(jid, merged);
        if (this.chats.size > MAX_CHATS) {
            const oldest = Array.from(this.chats.entries()).sort((a, b) => (a[1].lastTimestamp || 0) - (b[1].lastTimestamp || 0))[0];
            if (oldest) this.chats.delete(oldest[0]);
        }
        this._scheduleSave();
        this.emitEvent('chats:upsert', merged);
        return merged;
    }

    recordMessage(waMsg, { emit = true } = {}) {
        const jid = waMsg?.key?.remoteJid;
        const id = waMsg?.key?.id;
        if (!jid || !id) return null;

        const parsed = extractTextAndKind(waMsg);
        if (parsed.kind === 'protocol') return null;
        if (parsed.kind === 'reaction' && parsed.meta?.targetId) {
            const list = this.messages.get(jid) || [];
            const target = list.find((m) => m.id === parsed.meta.targetId);
            if (target) {
                target.reactions = target.reactions || [];
                const sender = waMsg.key.participant || (waMsg.key.fromMe ? 'me' : jid);
                target.reactions = target.reactions.filter((r) => r.sender !== sender);
                if (parsed.text) {
                    target.reactions.push({ sender, emoji: parsed.text });
                }
                this._scheduleSave();
                if (emit) this.emitEvent('messages:reaction', { jid, id: target.id, reactions: target.reactions });
            }
            return null;
        }

        const ts = Number(waMsg.messageTimestamp?.low || waMsg.messageTimestamp || Math.floor(Date.now() / 1000)) * 1000;
        const entry = {
            id,
            jid,
            fromMe: Boolean(waMsg.key.fromMe),
            participant: waMsg.key.participant || null,
            pushName: waMsg.pushName || '',
            kind: parsed.kind,
            text: parsed.text,
            viewOnce: Boolean(parsed.viewOnce),
            ephemeral: Boolean(parsed.ephemeral),
            meta: parsed.meta || {},
            timestamp: ts,
            status: waMsg.status || (waMsg.key.fromMe ? WAMessageStatus?.SERVER_ACK || 2 : 0),
            starred: false,
            pinned: false,
            kept: false,
            reactions: [],
        };

        if (jid === 'status@broadcast') {
            if (!this.statuses.some((s) => s.id === entry.id)) {
                this.statuses.push(entry);
                if (this.statuses.length > MAX_STATUSES) this.statuses.shift();
                this._scheduleSave();
                if (emit) this.emitEvent('status:upsert', entry);
            }
            return entry;
        }

        const list = this.messages.get(jid) || [];
        if (list.some((m) => m.id === id)) return null; // Idempotent guard
        list.push(entry);
        if (list.length > MAX_MESSAGES_PER_CHAT) list.splice(0, list.length - MAX_MESSAGES_PER_CHAT);
        this.messages.set(jid, list);

        const existingChat = this.chats.get(jid);
        this.upsertChat(jid, {
            name: (!entry.fromMe && entry.pushName && !jid.endsWith('@g.us'))
                ? entry.pushName
                : (existingChat?.name || this.contacts.get(jid)?.name || jid.split('@')[0]),
            lastMessage: entry.viewOnce && entry.kind !== 'text' ? `View once ${entry.kind}` : (entry.text || `[${entry.kind}]`),
            lastMessageKind: entry.kind,
            lastTimestamp: Math.max(existingChat?.lastTimestamp || 0, ts),
            unreadCount: entry.fromMe ? (existingChat?.unreadCount || 0) : ((existingChat?.unreadCount || 0) + 1),
        });

        this._scheduleSave();
        if (emit) this.emitEvent('messages:upsert', entry);
        return entry;
    }

    attachSocket(sock, sessionNumber) {
        if (!sock || !sock.ev || this.boundSockets.has(sock)) return;
        this.boundSockets.add(sock);
        this.connection.sessionNumber = sessionNumber || this.connection.sessionNumber;

        sock.ev.on('connection.update', (update) => {
            if (update.connection === 'open') {
                const meId = sock.user?.id || '';
                const meNum = String(meId).split(':')[0].split('@')[0].replace(/\D/g, '') || sessionNumber;
                this.connection = {
                    state: 'open',
                    sessionNumber: meNum,
                    pushName: sock.user?.name || this.connection.pushName || 'Zaid MD User',
                    reconnectAttempts: 0,
                    lastConnectedAt: Date.now(),
                    lastDisconnectReason: null,
                };
                this.emitEvent('connection:state', this.connection);
                this.syncGroupsAndMetadata(sock).catch(() => {});
            } else if (update.connection === 'connecting') {
                this.connection.state = 'connecting';
                this.emitEvent('connection:state', this.connection);
            } else if (update.connection === 'close') {
                this.connection.state = 'disconnected';
                this.connection.reconnectAttempts += 1;
                this.connection.lastDisconnectReason = update.lastDisconnect?.error?.message || 'Connection closed';
                this.emitEvent('connection:state', this.connection);
            }
        });

        sock.ev.on('messaging-history.set', ({ chats, contacts, messages }) => {
            if (Array.isArray(contacts)) {
                for (const ct of contacts) {
                    if (ct?.id) this.contacts.set(ct.id, { jid: ct.id, name: ct.name || ct.notify || ct.id.split('@')[0], notify: ct.notify || '' });
                }
            }
            if (Array.isArray(chats)) {
                for (const c of chats.slice(0, MAX_CHATS)) {
                    if (c?.id) {
                        this.upsertChat(c.id, {
                            name: c.name || c.subject || this.contacts.get(c.id)?.name || c.id.split('@')[0],
                            unreadCount: Number(c.unreadCount || 0),
                            archived: Boolean(c.archived),
                            pinned: Boolean(c.pinned),
                            muted: Boolean(c.muteEndTime),
                        });
                    }
                }
            }
            if (Array.isArray(messages)) {
                for (const m of messages.slice(-200)) {
                    this.recordMessage(m, { emit: false });
                }
            }
            this._scheduleSave();
            this.emitEvent('state:synced', { chats: this.getChats().length });
        });

        sock.ev.on('chats.upsert', (chats) => {
            for (const c of chats || []) {
                if (c?.id) {
                    this.upsertChat(c.id, {
                        name: c.name || c.subject || c.id.split('@')[0],
                        unreadCount: Number(c.unreadCount || 0),
                        archived: Boolean(c.archived),
                        pinned: Boolean(c.pinned),
                        muted: Boolean(c.muteEndTime),
                    });
                }
            }
        });

        sock.ev.on('contacts.upsert', (contacts) => {
            for (const ct of contacts || []) {
                if (ct?.id) {
                    this.contacts.set(ct.id, { jid: ct.id, name: ct.name || ct.notify || ct.id.split('@')[0], notify: ct.notify || '' });
                }
            }
            this._scheduleSave();
        });

        sock.ev.on('messages.upsert', ({ messages }) => {
            for (const m of messages || []) {
                this.recordMessage(m, { emit: true });
            }
        });

        sock.ev.on('messages.update', (updates) => {
            for (const u of updates || []) {
                const jid = u?.key?.remoteJid;
                const id = u?.key?.id;
                if (!jid || !id) continue;
                const list = this.messages.get(jid) || [];
                const target = list.find((m) => m.id === id);
                if (target) {
                    if (u.update?.status !== undefined) target.status = u.update.status;
                    if (u.update?.starred !== undefined) target.starred = Boolean(u.update.starred);
                    if (u.update?.message) {
                        const reparsed = extractTextAndKind({ message: u.update.message });
                        if (reparsed.text) target.text = reparsed.text;
                        target.edited = true;
                    }
                    this._scheduleSave();
                    this.emitEvent('messages:update', { jid, id, patch: { status: target.status, starred: target.starred, text: target.text, edited: target.edited } });
                }
            }
        });

        sock.ev.on('message-receipt.update', (updates) => {
            for (const r of updates || []) {
                const jid = r?.key?.remoteJid;
                const id = r?.key?.id;
                if (!jid || !id) continue;
                const status = r.receipt?.readTimestamp ? 4 : r.receipt?.receiptTimestamp ? 3 : undefined;
                if (status) {
                    const list = this.messages.get(jid) || [];
                    const target = list.find((m) => m.id === id);
                    if (target && (target.status || 0) < status) {
                        target.status = status;
                        this.emitEvent('messages:update', { jid, id, patch: { status } });
                    }
                }
            }
        });

        sock.ev.on('presence.update', ({ id, presences }) => {
            if (!id || !presences) return;
            const first = Object.values(presences)[0] || {};
            const info = { jid: id, state: first.lastKnownPresence || 'unavailable', lastSeen: first.lastSeen || null, ts: Date.now() };
            this.presence.set(id, info);
            this.emitEvent('presence:update', info);
        });

        sock.ev.on('call', (events) => {
            for (const ev of events || []) {
                const record = {
                    id: ev.id || crypto.randomBytes(6).toString('hex'),
                    from: ev.from,
                    isVideo: Boolean(ev.isVideo),
                    isGroup: Boolean(ev.isGroup),
                    status: ev.status || 'offer',
                    timestamp: Date.now(),
                };
                this.calls = [record, ...this.calls.filter((c) => c.id !== record.id)].slice(0, MAX_CALLS);
                this._scheduleSave();
                this.emitEvent('call:event', record);
            }
        });

        sock.ev.on('groups.update', (updates) => {
            for (const g of updates || []) {
                if (g?.id && g.subject) {
                    this.upsertChat(g.id, { name: g.subject });
                }
            }
            this.emitEvent('group:update', updates);
        });
    }

    async syncGroupsAndMetadata(sock) {
        if (!sock || typeof sock.groupFetchAllParticipating !== 'function') return;
        const groups = await sock.groupFetchAllParticipating();
        for (const [jid, meta] of Object.entries(groups || {})) {
            this.upsertChat(jid, {
                name: meta.subject || jid.split('@')[0],
                participantsCount: Array.isArray(meta.participants) ? meta.participants.length : 0,
                announce: Boolean(meta.announce),
                restrict: Boolean(meta.restrict),
            });
        }
    }

    getChats(filter = 'all', search = '') {
        let list = Array.from(this.chats.values());
        const q = String(search || '').trim().toLowerCase();
        if (q) {
            list = list.filter((c) =>
                String(c.name || '').toLowerCase().includes(q)
                || String(c.jid || '').toLowerCase().includes(q)
                || String(c.lastMessage || '').toLowerCase().includes(q)
            );
        }
        if (filter === 'unread') list = list.filter((c) => (c.unreadCount || 0) > 0 && !c.archived);
        else if (filter === 'groups') list = list.filter((c) => c.isGroup && !c.archived);
        else if (filter === 'channels') list = list.filter((c) => c.isNewsletter && !c.archived);
        else if (filter === 'favorites') list = list.filter((c) => c.favorite && !c.archived);
        else if (filter === 'archived') list = list.filter((c) => c.archived);
        else list = list.filter((c) => !c.archived);

        return list.sort((a, b) => {
            if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
            return (b.lastTimestamp || 0) - (a.lastTimestamp || 0);
        });
    }

    getMessages(jid, limit = 80) {
        const list = this.messages.get(jid) || [];
        return list.slice(-Math.max(1, Math.min(200, Number(limit) || 80)));
    }

    getSnapshot() {
        return {
            connection: this.connection,
            chats: this.getChats('all', ''),
            contactsCount: this.contacts.size,
            statuses: this.statuses.slice(-30).reverse(),
            calls: this.calls.slice(0, 40),
            labels: Array.from(this.labels.values()),
            newsletters: Array.from(this.newsletters.values()),
            scheduled: this.scheduled.slice(0, 40),
            capabilities: this.getCapabilitiesCatalog(),
        };
    }

    getCapabilitiesCatalog() {
        return {
            baileysVersion: '7.4.0',
            messaging: [
                'Text & Quoted Replies',
                'View Once Text (DM Only)',
                'View Once Image / Video / Audio (DM Only)',
                'PTV Instant Video Notes',
                'Voice Notes (PTT) & Audio',
                'HD Photos, Videos & Documents',
                'Albums & Sticker Packs',
                'Stickers & Pack Metadata',
                'Location & Live Location',
                'Contact Cards (vCard)',
                'Group Status Posts',
                'Scheduled Messages (Native Timestamp + Local Queue)',
            ],
            interactive: [
                'Custom Native Buttons (Reply / URL / Copy / Call)',
                'Multi-Section Selector / List Messages',
                'Swipeable Carousel Cards',
                'In-Chat Multi-Step Forms (form_message)',
                'Payment / Pix & Invoice Service Cards',
                'Polls V6 (Multi-select, Add Option, Anonymous)',
                'Calendar Events & RSVP',
                'Legacy 3-Pill Reply Buttons (buttonsMessage)',
                'Legacy Hydrated Template Buttons (templateMessage)',
                'Legacy Classic List Drawer (listMessage)',
                'Group & Channel Invite Cards',
            ],
            actions: [
                'Service-Style Notice Banners (Centered Amber Lock)',
                'Limit Sharing / Advanced Chat Privacy Notice',
                'Disappearing Messages System Notice',
                'Chat Theme Sync (Android Clients)',
                'Request / Share Phone Number & Location',
                'Edit Message',
                'Delete for Everyone',
                'Emoji Reactions',
                'Star / Unstar',
                'Pin / Unpin with Timer',
                'Keep / Unkeep',
                'Clean Forward',
                'Report to Group Admins',
            ],
            management: [
                'Groups & Communities (Permissions, Approvals, History Share, Admin Reports)',
                'Channels / Newsletters (Follow, Mute, React, Read Posts)',
                'Status / Stories (Audience & Mentions)',
                'Privacy, Labels, Favorites, Archive, Disappearing Timers',
                'VoIP Voice & Video Hosting (Gallery Video/Audio Stream)',
            ],
        };
    }

    createServiceNotice(rawJid, text, opts = {}) {
        const jid = normalizeTargetJid(rawJid);
        if (!jid) throw new Error('Valid recipient JID is required.');
        const cleanText = String(text || '').trim();
        if (!cleanText) throw new Error('Service notice text is required.');
        const learnMoreUrl = safeHttpUrl(opts.learnMoreUrl);
        const learnMoreLabel = String(opts.learnMoreLabel || (learnMoreUrl ? 'Learn more' : '')).trim().slice(0, 40);
        const entry = {
            id: `svc_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
            jid,
            fromMe: true,
            participant: null,
            pushName: 'System',
            kind: 'service',
            text: cleanText,
            viewOnce: false,
            ephemeral: false,
            meta: {
                stubType: String(opts.stubType || 'SERVICE_NOTICE'),
                tone: opts.tone === 'neutral' ? 'neutral' : 'amber',
                icon: ['lock', 'shield', 'info'].includes(opts.icon) ? opts.icon : 'lock',
                learnMoreUrl: learnMoreUrl || undefined,
                learnMoreLabel: learnMoreUrl ? (learnMoreLabel || 'Learn more') : undefined,
                deliveryMode: opts.deliveryMode || 'local',
            },
            timestamp: Date.now(),
            status: 3,
            starred: false,
            pinned: false,
            kept: false,
            reactions: [],
        };
        const list = this.messages.get(jid) || [];
        list.push(entry);
        if (list.length > MAX_MESSAGES_PER_CHAT) list.splice(0, list.length - MAX_MESSAGES_PER_CHAT);
        this.messages.set(jid, list);
        this.upsertChat(jid, {
            lastMessage: cleanText.slice(0, 80),
            lastMessageKind: 'service',
            lastTimestamp: entry.timestamp,
        });
        this._scheduleSave();
        this.emitEvent('messages:upsert', entry);
        return entry;
    }

    startScheduler(getActiveSocketFn) {
        if (this._schedulerTimer) return;
        this._schedulerTimer = setInterval(async () => {
            const now = Date.now();
            const due = this.scheduled.filter((s) => s.status === 'pending' && s.sendAt <= now);
            if (!due.length) return;
            const sock = typeof getActiveSocketFn === 'function' ? getActiveSocketFn() : null;
            if (!sock) return;
            for (const item of due) {
                try {
                    await sock.sendMessage(item.jid, item.content);
                    item.status = 'sent';
                    item.sentAt = Date.now();
                    this.emitEvent('scheduled:update', item);
                } catch (err) {
                    item.status = 'failed';
                    item.error = err?.message || 'Send failed';
                    this.emitEvent('scheduled:update', item);
                }
            }
            this._scheduleSave();
        }, 5000);
        if (typeof this._schedulerTimer.unref === 'function') this._schedulerTimer.unref();
    }

    async sendRichMessage(sock, payload) {
        const jid = normalizeTargetJid(payload?.jid);
        if (!jid) {
            const err = new Error('Valid recipient JID or phone number is required.');
            err.status = 400;
            throw err;
        }

        const kind = String(payload?.kind || 'text').toLowerCase();
        const isLocalServiceOnly = kind === 'service' && String(payload?.mode || 'local').toLowerCase() === 'local';
        if (!sock && !isLocalServiceOnly) {
            const err = new Error('WhatsApp is not connected. Please pair your device first.');
            err.status = 503;
            throw err;
        }
        const isViewOnce = Boolean(payload?.viewOnce);

        // Hard server-side DM-only enforcement for View Once text & media
        if (isViewOnce && !isPersonalDmJid(jid)) {
            const err = new Error('View Once text and media can only be sent in personal 1-on-1 DMs (blocked in groups, channels, and broadcasts).');
            err.status = 400;
            err.code = 'VIEW_ONCE_DM_ONLY';
            throw err;
        }

        const sendOptions = {};
        if (payload?.quotedId) {
            const prev = (this.messages.get(jid) || []).find((m) => m.id === payload.quotedId);
            if (prev) {
                sendOptions.quoted = {
                    key: { remoteJid: jid, fromMe: prev.fromMe, id: prev.id, participant: prev.participant || undefined },
                    message: { conversation: prev.text || '' },
                };
            }
        }

        let sent = null;

        if (kind === 'text') {
            const text = String(payload?.text || '').trim();
            if (!text) throw new Error('Message text is required.');
            if (isViewOnce) {
                const msg = generateWAMessageFromContent(
                    jid,
                    proto.Message.fromObject({
                        viewOnceMessageV2: {
                            message: {
                                extendedTextMessage: { text },
                            },
                        },
                    }),
                    { userJid: sock.user?.id }
                );
                await sock.relayMessage(jid, msg.message, { messageId: msg.key.id });
                sent = msg;
            } else {
                sent = await sock.sendMessage(jid, { text }, sendOptions);
            }
        } else if (kind === 'poll') {
            const name = String(payload?.question || payload?.text || '').trim();
            const values = (Array.isArray(payload?.options) ? payload.options : [])
                .map((o) => String(o || '').trim())
                .filter(Boolean)
                .slice(0, 12);
            if (!name || values.length < 2) {
                throw new Error('Poll requires a question and at least 2 options.');
            }
            sent = await sock.sendMessage(jid, {
                poll: {
                    name,
                    values,
                    selectableCount: Math.max(0, Math.min(values.length, Number(payload?.selectableCount) || 1)),
                    toAnnouncementGroup: Boolean(payload?.announcement),
                },
            }, sendOptions);
        } else if (kind === 'event') {
            const name = String(payload?.name || payload?.text || '').trim();
            if (!name) throw new Error('Event title is required.');
            const startTime = Number(payload?.startTime) || (Math.floor(Date.now() / 1000) + 3600);
            const endTime = Number(payload?.endTime) || (startTime + 3600);
            sent = await sock.sendMessage(jid, {
                event: {
                    name,
                    description: String(payload?.description || ''),
                    startTime: new Date(startTime * 1000),
                    endTime: new Date(endTime * 1000),
                    location: payload?.locationName ? { degreesLatitude: Number(payload?.lat || 0), degreesLongitude: Number(payload?.lng || 0), name: String(payload.locationName) } : undefined,
                    joinLink: payload?.joinLink || undefined,
                },
            }, sendOptions);
        } else if (kind === 'location' || kind === 'live_location') {
            const lat = Number(payload?.lat);
            const lng = Number(payload?.lng);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
                throw new Error('Valid latitude and longitude are required.');
            }
            sent = await sock.sendMessage(jid, {
                location: {
                    degreesLatitude: lat,
                    degreesLongitude: lng,
                    name: String(payload?.name || ''),
                    address: String(payload?.address || ''),
                },
            }, sendOptions);
        } else if (kind === 'contact') {
            const displayName = String(payload?.name || 'Contact').trim();
            const phone = String(payload?.phone || '').replace(/\D/g, '');
            if (!phone) throw new Error('Contact phone number is required.');
            const vcard = [
                'BEGIN:VCARD',
                'VERSION:3.0',
                `FN:${displayName}`,
                `TEL;type=CELL;type=VOICE;waid=${phone}:+${phone}`,
                'END:VCARD',
            ].join('\n');
            sent = await sock.sendMessage(jid, { contacts: { displayName, contacts: [{ vcard }] } }, sendOptions);
        } else if (kind === 'buttons') {
            const body = String(payload?.body || payload?.text || '').trim();
            const title = String(payload?.title || '').trim();
            const footer = String(payload?.footer || 'Zaid MD').trim();
            const rawBtns = Array.isArray(payload?.buttons) ? payload.buttons.slice(0, 10) : [];
            if (!body || !rawBtns.length) {
                throw new Error('Button message requires body text and at least 1 button.');
            }
            const formatted = rawBtns.map((b, i) => {
                const label = String(b?.text || b?.label || `Button ${i + 1}`).trim();
                const type = String(b?.type || 'reply').toLowerCase();
                if (type === 'url' && b?.value) return { url: String(b.value), text: label };
                if (type === 'copy' && b?.value) return { copy: String(b.value), text: label };
                if (type === 'call' && b?.value) return { call: String(b.value), text: label };
                return { id: String(b?.id || `zaid_btn_${i + 1}`), text: label };
            });
            sent = await sendButtonMessage(sock, jid, { title, text: body, footer, buttons: formatted, forceButtons: true }, sendOptions);
        } else if (kind === 'list') {
            const body = String(payload?.body || payload?.text || '').trim();
            const title = String(payload?.title || 'Menu').trim();
            const footer = String(payload?.footer || 'Zaid MD').trim();
            const buttonText = String(payload?.buttonText || 'Open Options').trim();
            const sections = (Array.isArray(payload?.sections) ? payload.sections : []).map((s, si) => ({
                title: String(s?.title || `Section ${si + 1}`),
                rows: (Array.isArray(s?.rows) ? s.rows : []).map((r, ri) => ({
                    title: String(r?.title || `Option ${ri + 1}`),
                    description: String(r?.description || ''),
                    id: String(r?.id || `row_${si + 1}_${ri + 1}`),
                })).filter((r) => r.title),
            })).filter((s) => s.rows.length > 0);
            if (!body || !sections.length) {
                throw new Error('Selector message requires body text and at least 1 section row.');
            }
            sent = await sendButtonMessage(sock, jid, {
                forceStyle: '6',
                forceButtons: true,
                title,
                text: body,
                footer,
                buttonText,
                sections,
            }, sendOptions);
        } else if (kind === 'service') {
            const mode = String(payload?.mode || 'local').toLowerCase();
            const text = String(payload?.text || payload?.body || 'Messages and calls are end-to-end encrypted. Only people in this chat can read, listen to, or share them.').trim();
            const learnMoreUrl = safeHttpUrl(payload?.learnMoreUrl);
            const learnMoreLabel = String(payload?.learnMoreLabel || 'Learn more').trim().slice(0, 32);
            const tone = payload?.tone === 'neutral' ? 'neutral' : 'amber';
            const icon = ['lock', 'shield', 'info'].includes(payload?.icon) ? payload.icon : 'lock';

            if (mode === 'local') {
                const entry = this.createServiceNotice(jid, text, { stubType: payload?.stubType || 'SERVICE_NOTICE', tone, icon, learnMoreUrl, learnMoreLabel, deliveryMode: 'local' });
                return { ok: true, id: entry.id, jid, kind: 'service', mode: 'local' };
            }
            if (mode === 'limit_sharing') {
                const enabled = payload?.enabled !== false && String(payload?.enabled) !== 'false';
                sent = await sock.sendMessage(jid, { limitSharing: enabled }, sendOptions);
                this.createServiceNotice(jid, enabled ? 'Advanced chat privacy (limit sharing) is now turned on.' : 'Advanced chat privacy (limit sharing) is now turned off.', { stubType: 'CHANGE_LIMIT_SHARING', tone: 'amber', icon: 'shield', deliveryMode: 'limit_sharing' });
                return { ok: true, id: sent?.key?.id || null, jid, kind: 'service', mode };
            }
            if (mode === 'disappearing') {
                const duration = Math.max(0, Number(payload?.durationSeconds) || 0);
                sent = await sock.sendMessage(jid, { disappearingMessagesInChat: duration }, sendOptions);
                const label = duration === 0 ? 'off' : `${Math.round(duration / 86400)} day(s)`;
                this.createServiceNotice(jid, `Disappearing messages updated to ${label}.`, { stubType: 'CHANGE_EPHEMERAL_SETTING', tone: 'neutral', icon: 'info', deliveryMode: 'disappearing' });
                return { ok: true, id: sent?.key?.id || null, jid, kind: 'service', mode };
            }
            if (mode === 'chat_theme') {
                const scheme = String(payload?.colorScheme || 'WhatsApp-Green').trim();
                const themeVal = scheme.toLowerCase() === 'off' ? false : { colorScheme: scheme };
                sent = await sock.sendMessage(jid, { chatTheme: themeVal }, sendOptions);
                this.createServiceNotice(jid, themeVal === false ? 'Chat theme reset to default.' : `Chat theme changed to ${scheme} (Android sync).`, { stubType: 'CHAT_THEME', tone: 'neutral', icon: 'info', deliveryMode: 'chat_theme' });
                return { ok: true, id: sent?.key?.id || null, jid, kind: 'service', mode };
            }
            if (mode === 'request_phone') {
                sent = await sock.sendMessage(jid, { requestPhoneNumber: true }, sendOptions);
                this.createServiceNotice(jid, 'Requested contact phone number.', { stubType: 'CONTACT_INFO', tone: 'amber', icon: 'info', deliveryMode: 'request_phone' });
                return { ok: true, id: sent?.key?.id || null, jid, kind: 'service', mode };
            }
            if (mode === 'share_phone') {
                sent = await sock.sendMessage(jid, { sharePhoneNumber: true }, sendOptions);
                this.createServiceNotice(jid, 'Shared your phone number with this chat.', { stubType: 'CONTACT_INFO', tone: 'neutral', icon: 'info', deliveryMode: 'share_phone' });
                return { ok: true, id: sent?.key?.id || null, jid, kind: 'service', mode };
            }
            if (mode === 'request_location') {
                sent = await sock.sendMessage(jid, { requestLocation: true }, sendOptions);
                this.createServiceNotice(jid, 'Requested current location.', { stubType: 'SERVICE_NOTICE', tone: 'amber', icon: 'info', deliveryMode: 'request_location' });
                return { ok: true, id: sent?.key?.id || null, jid, kind: 'service', mode };
            }
            // mode === 'card': real deliverable WhatsApp announcement card with optional Learn more URL CTA
            if (learnMoreUrl) {
                sent = await sock.sendMessage(jid, {
                    interactive: {
                        body: text,
                        footer: String(payload?.footer || 'Zaid MD Service Notice').slice(0, 60),
                        nativeFlow: {
                            buttons: [{ type: 'cta_url', text: learnMoreLabel || 'Learn more', url: learnMoreUrl, merchantUrl: learnMoreUrl }],
                            messageVersion: 1,
                        },
                    },
                }, sendOptions);
            } else {
                sent = await sock.sendMessage(jid, { text }, sendOptions);
            }
            this.createServiceNotice(jid, text, { stubType: 'SERVICE_CARD', tone, icon, learnMoreUrl, learnMoreLabel, deliveryMode: 'card' });
            return { ok: true, id: sent?.key?.id || null, jid, kind: 'service', mode: 'card' };
        } else if (kind === 'legacy_buttons') {
            const body = String(payload?.body || payload?.text || '').trim();
            const footer = String(payload?.footer || 'Zaid MD').trim();
            const btns = (Array.isArray(payload?.buttons) ? payload.buttons : []).slice(0, 3).map((b, i) => ({
                id: String(b?.id || `legacy_btn_${i + 1}`),
                text: String(b?.text || b?.label || `Option ${i + 1}`).slice(0, 20),
            }));
            if (!body || !btns.length) throw new Error('Legacy reply buttons require body text and 1-3 buttons.');
            sent = await sock.sendMessage(jid, {
                replyButtons: {
                    ...(payload?.title ? { header: { title: String(payload.title).slice(0, 60) } } : {}),
                    body,
                    ...(footer ? { footer } : {}),
                    buttons: btns,
                },
            }, sendOptions);
        } else if (kind === 'legacy_template') {
            const body = String(payload?.body || payload?.text || '').trim();
            const footer = String(payload?.footer || 'Zaid MD').trim();
            const rawBtns = Array.isArray(payload?.buttons) ? payload.buttons.slice(0, 3) : [];
            if (!body || !rawBtns.length) throw new Error('Legacy template requires body text and 1-3 buttons.');
            const tplBtns = rawBtns.map((b, i) => {
                const text = String(b?.text || b?.label || `Button ${i + 1}`).slice(0, 24);
                const t = String(b?.type || 'reply').toLowerCase();
                if (t === 'url') {
                    const url = safeHttpUrl(b?.value);
                    if (!url) throw new Error('URL button requires a valid http(s) URL.');
                    return { type: 'url', text, url };
                }
                if (t === 'call' && b?.value) return { type: 'call', text, phoneNumber: String(b.value) };
                return { type: 'quick_reply', id: String(b?.id || `tpl_${i + 1}`), text };
            });
            sent = await sock.sendMessage(jid, {
                template: {
                    ...(payload?.title ? { header: { title: String(payload.title).slice(0, 60) } } : {}),
                    body,
                    ...(footer ? { footer } : {}),
                    buttons: tplBtns,
                },
            }, sendOptions);
        } else if (kind === 'legacy_list') {
            const body = String(payload?.body || payload?.text || '').trim();
            const sections = (Array.isArray(payload?.sections) ? payload.sections : []).map((s, si) => ({
                title: String(s?.title || `Section ${si + 1}`).slice(0, 24),
                rows: (Array.isArray(s?.rows) ? s.rows : []).map((r, ri) => ({
                    id: String(r?.id || `row_${si + 1}_${ri + 1}`),
                    title: String(r?.title || `Option ${ri + 1}`).slice(0, 24),
                    ...(r?.description ? { description: String(r.description).slice(0, 72) } : {}),
                })).filter((r) => r.title),
            })).filter((s) => s.rows.length > 0);
            if (!body || !sections.length) throw new Error('Legacy list requires body text and at least 1 row.');
            sent = await sock.sendMessage(jid, {
                list: {
                    title: String(payload?.title || 'Menu').slice(0, 60),
                    body,
                    buttonText: String(payload?.buttonText || 'Open List').slice(0, 20),
                    ...(payload?.footer ? { footer: String(payload.footer).slice(0, 60) } : {}),
                    sections,
                },
            }, sendOptions);
        } else if (kind === 'group_invite') {
            const groupJid = String(payload?.groupJid || '').trim();
            const inviteCode = String(payload?.inviteCode || '').trim().split('/').pop();
            const groupName = String(payload?.groupName || 'WhatsApp Group').trim();
            if (!groupJid.endsWith('@g.us') || !inviteCode) {
                throw new Error('Valid group JID (@g.us) and invite code are required.');
            }
            const inviteExp = Math.floor(Date.now() / 1000) + 3 * 86400;
            const msg = generateWAMessageFromContent(jid, proto.Message.fromObject({
                groupInviteMessage: {
                    groupJid,
                    inviteCode,
                    inviteExpiration: inviteExp,
                    groupName,
                    caption: String(payload?.caption || payload?.text || `Join ${groupName}`).slice(0, 200),
                },
            }), { userJid: sock.user?.id });
            await sock.relayMessage(jid, msg.message, { messageId: msg.key.id });
            sent = msg;
        } else if (kind === 'newsletter_invite') {
            const newsletterJid = String(payload?.newsletterJid || '').trim();
            const newsletterName = String(payload?.newsletterName || 'WhatsApp Channel').trim();
            if (!newsletterJid.endsWith('@newsletter')) {
                throw new Error('Valid newsletter JID (@newsletter) is required.');
            }
            const msg = generateWAMessageFromContent(jid, proto.Message.fromObject({
                newsletterAdminInviteMessage: {
                    newsletterJid,
                    newsletterName,
                    caption: String(payload?.caption || payload?.text || `Invite to manage ${newsletterName}`).slice(0, 200),
                    inviteExpiration: Math.floor(Date.now() / 1000) + 7 * 86400,
                },
            }), { userJid: sock.user?.id });
            await sock.relayMessage(jid, msg.message, { messageId: msg.key.id });
            sent = msg;
        } else if (kind === 'invoice') {
            const title = String(payload?.title || 'Service Invoice').trim();
            const orderId = String(payload?.orderId || `ZD-${Date.now().toString().slice(-6)}`).trim();
            const amountNum = Number(String(payload?.amount || '0').replace(/[^\d.]/g, '')) || 0;
            const formattedPkr = `₨ ${amountNum.toLocaleString('en-PK')}`;
            const notes = String(payload?.text || payload?.notes || '').trim();
            const paymentUrl = safeHttpUrl(payload?.paymentUrl);
            const body = `*${title}*\nOrder ID: \`${orderId}\`\nAmount: *${formattedPkr}*${notes ? `\n\n${notes}` : ''}`;
            const btns = paymentUrl
                ? [{ type: 'cta_url', text: 'Pay Now', url: paymentUrl, merchantUrl: paymentUrl }]
                : [{ type: 'cta_copy', text: 'Copy Order ID', code: orderId }];
            sent = await sock.sendMessage(jid, {
                interactive: {
                    header: { title: title.slice(0, 60) },
                    body,
                    footer: String(payload?.footer || 'Zaid MD').slice(0, 60),
                    nativeFlow: { buttons: btns, messageVersion: 1 },
                },
            }, sendOptions);
        } else if (kind === 'pix_payment') {
            const name = String(payload?.merchantName || 'ZAID LTD').trim();
            const key = String(payload?.pixKey || '').trim();
            const total = Math.max(0, Number(payload?.amountCents) || 0);
            const refId = String(payload?.referenceId || 'ZAIDMD').trim().slice(0, 25);
            if (!key) throw new Error('Pix key is required.');
            if (typeof makePixCode !== 'function') throw new Error('Pix helper unavailable.');
            const code = makePixCode({ name, key, total, referenceId: refId });
            sent = await sock.sendMessage(jid, {
                interactive: {
                    header: { title: String(payload?.title || 'Payment Request').slice(0, 60) },
                    body: String(payload?.body || `Pay ${name} using the Pix code below.`).slice(0, 1024),
                    footer: 'Zaid MD',
                    nativeFlow: {
                        buttons: [{ type: 'cta_copy', text: 'Copy Pix Code', code }],
                        messageVersion: 1,
                    },
                },
            }, sendOptions);
        } else if (kind === 'carousel') {
            const rawCards = Array.isArray(payload?.cards) ? payload.cards.slice(0, 10) : [];
            if (!rawCards.length) throw new Error('At least 1 carousel card is required.');
            const formatted = rawCards.map((c, i) => ({
                header: { title: String(c?.title || `Card ${i + 1}`).slice(0, 60) },
                body: String(c?.body || c?.text || `Card ${i + 1}`).slice(0, 1024),
                footer: String(c?.footer || 'Zaid MD').slice(0, 60),
                buttons: Array.isArray(c?.buttons) && c.buttons.length
                    ? c.buttons.slice(0, 3).map((b, bi) => {
                        const t = String(b?.text || `Action ${bi + 1}`).slice(0, 24);
                        if (b?.url && safeHttpUrl(b.url)) return { type: 'cta_url', text: t, url: safeHttpUrl(b.url), merchantUrl: safeHttpUrl(b.url) };
                        if (b?.copy) return { type: 'cta_copy', text: t, code: String(b.copy) };
                        return { type: 'quick_reply', id: String(b?.id || `card_${i}_${bi}`), text: t };
                    })
                    : [{ type: 'quick_reply', id: `card_${i}_ok`, text: 'Select' }],
            }));
            sent = await sock.sendMessage(jid, {
                interactive: {
                    body: String(payload?.body || payload?.text || 'Swipe cards to view options').slice(0, 1024),
                    footer: String(payload?.footer || 'Zaid MD').slice(0, 60),
                    carousel: { cards: formatted, messageVersion: 1 },
                },
            }, sendOptions);
        } else if (kind === 'form') {
            const title = String(payload?.title || 'Quick Form').trim().slice(0, 60);
            const body = String(payload?.body || payload?.text || 'Please complete this quick form.').trim();
            const buttonLabel = String(payload?.buttonText || 'Open Form').trim().slice(0, 20);
            const fields = (Array.isArray(payload?.fields) ? payload.fields : [])
                .map((f, i) => ({
                    name: String(f?.name || `field_${i + 1}`).replace(/\W+/g, '_').toLowerCase(),
                    label: String(f?.label || `Field ${i + 1}`).slice(0, 40),
                    type: f?.type === 'email' ? 'email' : f?.type === 'phone' ? 'phone' : 'text',
                    required: Boolean(f?.required),
                }))
                .filter((f) => f.label)
                .slice(0, 5);
            if (!fields.length) throw new Error('Form requires at least 1 field.');
            const paramsJson = JSON.stringify({
                title,
                submit_label: 'Submit',
                screens: [{
                    id: 'MAIN',
                    title,
                    fields,
                }],
            });
            const msg = generateWAMessageFromContent(jid, proto.Message.fromObject({
                interactiveMessage: {
                    header: { title, hasMediaAttachment: false },
                    body: { text: body },
                    footer: { text: String(payload?.footer || 'Zaid MD').slice(0, 60) },
                    nativeFlowMessage: {
                        buttons: [{
                            name: 'form_message',
                            buttonParamsJson: JSON.stringify({ display_text: buttonLabel, form: JSON.parse(paramsJson) }),
                        }],
                        messageVersion: 1,
                    },
                },
            }), { userJid: sock.user?.id });
            await sock.relayMessage(jid, msg.message, { messageId: msg.key.id });
            sent = msg;
        } else if (['image', 'video', 'ptv', 'audio', 'document', 'sticker'].includes(kind)) {
            const buffer = payload?.buffer;
            if (!Buffer.isBuffer(buffer) || !buffer.length) {
                throw new Error('Media buffer is required.');
            }
            const caption = String(payload?.caption || '');
            const mimetype = payload?.mimeType || undefined;
            if (kind === 'image') {
                sent = await sock.sendMessage(jid, { image: buffer, caption, viewOnce: isViewOnce, mimetype, ...(payload?.groupStatus ? { groupStatus: true } : {}) }, sendOptions);
            } else if (kind === 'video') {
                sent = await sock.sendMessage(jid, { video: buffer, caption, viewOnce: isViewOnce, mimetype: mimetype || 'video/mp4', ...(payload?.groupStatus ? { groupStatus: true } : {}) }, sendOptions);
            } else if (kind === 'ptv') {
                sent = await sock.sendMessage(jid, { video: buffer, ptv: true, viewOnce: isViewOnce, mimetype: mimetype || 'video/mp4' }, sendOptions);
            } else if (kind === 'audio') {
                sent = await sock.sendMessage(jid, { audio: buffer, ptt: Boolean(payload?.ptt), viewOnce: isViewOnce, mimetype: mimetype || 'audio/mpeg' }, sendOptions);
            } else if (kind === 'sticker') {
                sent = await sock.sendMessage(jid, { sticker: buffer }, sendOptions);
            } else {
                sent = await sock.sendMessage(jid, {
                    document: buffer,
                    fileName: String(payload?.fileName || 'file'),
                    mimetype: mimetype || 'application/octet-stream',
                    caption,
                }, sendOptions);
            }
        } else {
            throw new Error(`Unsupported message kind: ${kind}`);
        }

        if (sent) {
            this.recordMessage(sent, { emit: true });
        }
        return { ok: true, id: sent?.key?.id || null, jid, kind, viewOnce: isViewOnce };
    }

    scheduleMessage(payload) {
        const jid = normalizeTargetJid(payload?.jid);
        const sendAt = Number(payload?.sendAt);
        const text = String(payload?.text || '').trim();
        if (!jid || !text || !Number.isFinite(sendAt) || sendAt <= Date.now()) {
            throw new Error('Valid recipient, text, and future schedule time are required.');
        }
        const entry = {
            id: `sch_${crypto.randomBytes(5).toString('hex')}`,
            jid,
            content: { text },
            text,
            sendAt,
            status: 'pending',
            createdAt: Date.now(),
        };
        this.scheduled.push(entry);
        this._scheduleSave();
        this.emitEvent('scheduled:update', entry);
        return entry;
    }

    exportLocalBackup() {
        return {
            app: 'Zaid MD',
            exportedAt: new Date().toISOString(),
            chats: Array.from(this.chats.values()),
            messages: Object.fromEntries(this.messages.entries()),
            contacts: Array.from(this.contacts.values()),
            statuses: this.statuses,
            calls: this.calls,
            labels: Array.from(this.labels.values()),
            newsletters: Array.from(this.newsletters.values()),
            scheduled: this.scheduled,
        };
    }

    clearLocalCache() {
        this.chats.clear();
        this.messages.clear();
        this.contacts.clear();
        this.statuses = [];
        this.calls = [];
        this.scheduled = [];
        this._persistNow();
        this.emitEvent('state:synced', { chats: 0 });
    }
}

const baileysHub = new BaileysHub();

module.exports = {
    baileysHub,
    isPersonalDmJid,
    normalizeTargetJid,
    extractTextAndKind,
    safeHttpUrl,
};
