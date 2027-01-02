'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { baileysHub, isPersonalDmJid, normalizeTargetJid } = require('./baileysHub');
const { detectPlatform, resolvePlatformMedia, MAX_DOWNLOAD_BYTES } = require('./smartDownloader');
const { DATA_DIR } = require('./storagePaths');

const CALL_DEFAULTS_DIR = path.join(DATA_DIR, 'zaid_call_defaults');
const CALL_DEFAULTS_META = path.join(CALL_DEFAULTS_DIR, 'meta.json');

function ensureCallDefaultsDir() {
    fs.mkdirSync(CALL_DEFAULTS_DIR, { recursive: true });
}

function readCallDefaultsMeta() {
    try {
        if (fs.existsSync(CALL_DEFAULTS_META)) {
            return JSON.parse(fs.readFileSync(CALL_DEFAULTS_META, 'utf8'));
        }
    } catch (_) {}
    return { audio: null, video: null };
}

function writeCallDefaultsMeta(meta) {
    ensureCallDefaultsDir();
    fs.writeFileSync(CALL_DEFAULTS_META, JSON.stringify(meta, null, 2), 'utf8');
}

function createZaidApiRouter({ sessionManager, voipService }) {
    const router = express.Router();
    const upload = multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: MAX_DOWNLOAD_BYTES },
    });

    baileysHub.startScheduler(() => sessionManager?.getActiveSocket?.() || null);

    function getSock(req) {
        const preferred = req?.query?.session || req?.body?.session || undefined;
        return sessionManager?.getActiveSocket?.(preferred) || null;
    }

    router.get('/snapshot', (req, res) => {
        try {
            const sock = getSock(req);
            const snap = baileysHub.getSnapshot();
            if (sock?.user?.id) {
                const num = String(sock.user.id).split(':')[0].split('@')[0].replace(/\D/g, '');
                snap.connection = {
                    ...snap.connection,
                    state: 'open',
                    sessionNumber: num || snap.connection.sessionNumber,
                    pushName: sock.user.name || snap.connection.pushName || 'Zaid MD User',
                };
            }
            snap.callDefaults = readCallDefaultsMeta();
            res.json({ ok: true, ...snap });
        } catch (err) {
            res.status(500).json({ ok: false, error: err?.message || 'Failed to load snapshot.' });
        }
    });

    router.get('/chats', (req, res) => {
        const filter = String(req.query.filter || 'all');
        const search = String(req.query.search || '');
        res.json({ ok: true, chats: baileysHub.getChats(filter, search) });
    });

    router.get('/messages/:jid', (req, res) => {
        const jid = decodeURIComponent(String(req.params.jid || ''));
        const limit = Number(req.query.limit || 80);
        res.json({ ok: true, jid, isDm: isPersonalDmJid(jid), messages: baileysHub.getMessages(jid, limit) });
    });

    router.post('/send', async (req, res) => {
        try {
            const sock = getSock(req);
            const body = req.body || {};
            if (String(body.kind || '').toLowerCase() === 'scheduled') {
                const scheduled = baileysHub.scheduleMessage(body);
                return res.json({ ok: true, scheduled });
            }
            const result = await baileysHub.sendRichMessage(sock, body);
            res.json(result);
        } catch (err) {
            res.status(err?.status || 400).json({ ok: false, error: err?.message || 'Failed to send message.', code: err?.code });
        }
    });

    router.post('/send-media', upload.single('file'), async (req, res) => {
        try {
            const sock = getSock(req);
            const file = req.file;
            if (!file) {
                return res.status(400).json({ ok: false, error: 'Please select a file from your device.' });
            }
            const jid = normalizeTargetJid(req.body?.jid);
            const viewOnce = String(req.body?.viewOnce || '') === 'true';
            if (viewOnce && !isPersonalDmJid(jid)) {
                return res.status(400).json({
                    ok: false,
                    code: 'VIEW_ONCE_DM_ONLY',
                    error: 'View Once media can only be sent in personal 1-on-1 DMs.',
                });
            }
            const rawKind = String(req.body?.kind || '').toLowerCase();
            let kind = rawKind;
            if (!kind || kind === 'auto') {
                if (file.mimetype.startsWith('image/')) kind = file.mimetype.includes('webp') ? 'sticker' : 'image';
                else if (file.mimetype.startsWith('video/')) kind = 'video';
                else if (file.mimetype.startsWith('audio/')) kind = 'audio';
                else kind = 'document';
            }

            const result = await baileysHub.sendRichMessage(sock, {
                jid,
                kind,
                buffer: file.buffer,
                mimeType: file.mimetype,
                fileName: file.originalname,
                caption: String(req.body?.caption || ''),
                ptt: String(req.body?.ptt || '') === 'true',
                viewOnce,
                groupStatus: String(req.body?.groupStatus || '') === 'true',
                quotedId: req.body?.quotedId || undefined,
            });
            res.json(result);
        } catch (err) {
            res.status(err?.status || 400).json({ ok: false, error: err?.message || 'Failed to send media.' });
        }
    });

    router.post('/downloader/detect', (req, res) => {
        const url = String(req.body?.url || '').trim();
        res.json({ ok: true, ...detectPlatform(url) });
    });

    router.post('/downloader/preview', async (req, res) => {
        try {
            const url = String(req.body?.url || '').trim();
            const format = req.body?.format === 'audio' ? 'audio' : 'auto';
            const media = await resolvePlatformMedia(url, format);
            res.json({
                ok: true,
                platform: media.platform,
                platformLabel: media.platformLabel,
                title: media.title,
                mediaType: media.mediaType,
                mimeType: media.mimeType,
                fileName: media.fileName,
                size: media.size,
                resolvedUrl: media.resolvedUrl,
            });
        } catch (err) {
            res.status(400).json({ ok: false, error: err?.message || 'Unable to fetch media from this link.' });
        }
    });

    router.post('/downloader/send', async (req, res) => {
        try {
            const sock = getSock(req);
            const url = String(req.body?.url || '').trim();
            const jid = normalizeTargetJid(req.body?.jid);
            const format = req.body?.format === 'audio' ? 'audio' : 'auto';
            const caption = String(req.body?.caption || '');
            const viewOnce = Boolean(req.body?.viewOnce);

            if (viewOnce && !isPersonalDmJid(jid)) {
                return res.status(400).json({
                    ok: false,
                    code: 'VIEW_ONCE_DM_ONLY',
                    error: 'View Once media can only be sent in personal 1-on-1 DMs.',
                });
            }

            const media = await resolvePlatformMedia(url, format);
            const sent = await baileysHub.sendRichMessage(sock, {
                jid,
                kind: media.mediaType,
                buffer: media.buffer,
                mimeType: media.mimeType,
                fileName: media.fileName,
                caption: caption || media.title || '',
                viewOnce,
            });
            res.json({
                ok: true,
                platform: media.platform,
                platformLabel: media.platformLabel,
                title: media.title,
                mediaType: media.mediaType,
                size: media.size,
                ...sent,
            });
        } catch (err) {
            res.status(err?.status || 400).json({ ok: false, error: err?.message || 'Failed to download and send media.' });
        }
    });

    router.post('/message-action', async (req, res) => {
        try {
            const sock = getSock(req);
            if (!sock) return res.status(503).json({ ok: false, error: 'WhatsApp is not connected.' });
            const { action, jid: rawJid, id, fromMe, participant, text, emoji, seconds } = req.body || {};
            const jid = normalizeTargetJid(rawJid);
            if (!jid || !id) return res.status(400).json({ ok: false, error: 'Chat JID and message ID are required.' });
            const key = { remoteJid: jid, id, fromMe: Boolean(fromMe), participant: participant || undefined };

            if (action === 'react') {
                await sock.sendMessage(jid, { react: { text: String(emoji || ''), key } });
            } else if (action === 'edit') {
                await sock.sendMessage(jid, { text: String(text || ''), edit: key });
            } else if (action === 'delete') {
                await sock.sendMessage(jid, { delete: key });
            } else if (action === 'star' || action === 'unstar') {
                if (typeof sock.star === 'function') {
                    await sock.star(jid, [{ id, fromMe: Boolean(fromMe) }], action === 'star');
                }
            } else if (action === 'pin' || action === 'unpin') {
                await sock.sendMessage(jid, { pin: key, type: action === 'pin' ? 1 : 0, time: Number(seconds) || 86400 });
            } else if (action === 'keep' || action === 'unkeep') {
                await sock.sendMessage(jid, { keep: key, type: action === 'keep' ? 1 : 2 });
            } else if (action === 'read') {
                await sock.readMessages([key]);
            } else if (action === 'report') {
                if (typeof sock.groupReportMessageToAdmins === 'function') {
                    await sock.groupReportMessageToAdmins(jid, id);
                }
            } else if (action === 'forward') {
                const target = normalizeTargetJid(req.body?.targetJid);
                if (!target) return res.status(400).json({ ok: false, error: 'Target JID is required to forward.' });
                const prev = (baileysHub.messages.get(jid) || []).find((m) => m.id === id);
                await sock.sendMessage(target, { text: prev?.text || String(text || '') });
            } else {
                return res.status(400).json({ ok: false, error: `Unsupported message action: ${action}` });
            }

            baileysHub.emitEvent('messages:update', { jid, id, patch: { lastAction: action } });
            res.json({ ok: true, action, jid, id });
        } catch (err) {
            res.status(400).json({ ok: false, error: err?.message || 'Message action failed.' });
        }
    });

    router.post('/chat-action', async (req, res) => {
        try {
            const sock = getSock(req);
            if (!sock) return res.status(503).json({ ok: false, error: 'WhatsApp is not connected.' });
            const { action, jid: rawJid, value } = req.body || {};
            const jid = normalizeTargetJid(rawJid);
            if (!jid) return res.status(400).json({ ok: false, error: 'Valid JID is required.' });

            if (action === 'archive') {
                await sock.chatModify({ archive: Boolean(value), lastMessages: [] }, jid);
                baileysHub.upsertChat(jid, { archived: Boolean(value) });
            } else if (action === 'pin') {
                await sock.chatModify({ pin: Boolean(value) }, jid);
                baileysHub.upsertChat(jid, { pinned: Boolean(value) });
            } else if (action === 'mute') {
                const duration = value ? Number(value) : null;
                await sock.chatModify({ mute: duration }, jid);
                baileysHub.upsertChat(jid, { muted: Boolean(duration) });
            } else if (action === 'read') {
                await sock.chatModify({ markRead: true, lastMessages: [] }, jid);
                baileysHub.upsertChat(jid, { unreadCount: 0 });
            } else if (action === 'unread') {
                await sock.chatModify({ markRead: false, lastMessages: [] }, jid);
                baileysHub.upsertChat(jid, { unreadCount: 1 });
            } else if (action === 'favorite') {
                baileysHub.upsertChat(jid, { favorite: Boolean(value) });
            } else if (action === 'disappearing') {
                await sock.sendMessage(jid, { disappearingMessagesInChat: Number(value) || 0 });
            } else if (action === 'block') {
                await sock.updateBlockStatus(jid, 'block');
            } else if (action === 'unblock') {
                await sock.updateBlockStatus(jid, 'unblock');
            } else if (action === 'presence') {
                await sock.sendPresenceUpdate(String(value || 'available'), jid);
            } else if (action === 'subscribe_presence') {
                await sock.presenceSubscribe(jid);
            } else if (action === 'delete') {
                baileysHub.chats.delete(jid);
                baileysHub.messages.delete(jid);
                baileysHub._scheduleSave();
            } else {
                return res.status(400).json({ ok: false, error: `Unsupported chat action: ${action}` });
            }
            res.json({ ok: true, action, jid });
        } catch (err) {
            res.status(400).json({ ok: false, error: err?.message || 'Chat action failed.' });
        }
    });

    router.post('/group-action', async (req, res) => {
        try {
            const sock = getSock(req);
            if (!sock) return res.status(503).json({ ok: false, error: 'WhatsApp is not connected.' });
            const { action, jid: rawJid, subject, description, participants, setting, code, label, mode } = req.body || {};
            if (action === 'list') {
                const groups = await sock.groupFetchAllParticipating();
                return res.json({ ok: true, groups: Object.values(groups || {}) });
            }
            if (action === 'create') {
                const pList = (Array.isArray(participants) ? participants : []).map(normalizeTargetJid).filter(Boolean);
                const meta = await sock.groupCreate(String(subject || 'New Group'), pList);
                return res.json({ ok: true, group: meta });
            }
            if (action === 'accept_invite' && code) {
                const joined = await sock.groupAcceptInvite(String(code).trim());
                return res.json({ ok: true, jid: joined });
            }
            const jid = normalizeTargetJid(rawJid);
            if (!jid) return res.status(400).json({ ok: false, error: 'Group JID is required.' });

            if (action === 'metadata') return res.json({ ok: true, group: await sock.groupMetadata(jid) });
            if (action === 'subject') await sock.groupUpdateSubject(jid, String(subject || ''));
            else if (action === 'description') await sock.groupUpdateDescription(jid, String(description || ''));
            else if (action === 'invite_code') return res.json({ ok: true, code: await sock.groupInviteCode(jid) });
            else if (action === 'revoke_invite') return res.json({ ok: true, code: await sock.groupRevokeInvite(jid) });
            else if (action === 'setting') await sock.groupSettingUpdate(jid, String(setting));
            else if (action === 'member_add_mode') await sock.groupMemberAddMode(jid, String(mode));
            else if (action === 'join_approval') await sock.groupJoinApprovalMode(jid, String(mode));
            else if (action === 'restrict_forwarded' && typeof sock.groupRestrictForwarded === 'function') {
                await sock.groupRestrictForwarded(jid, Boolean(mode));
            } else if (action === 'admin_reports' && typeof sock.groupFetchAdminReports === 'function') {
                return res.json({ ok: true, reports: await sock.groupFetchAdminReports(jid) });
            } else if (action === 'member_label' && typeof sock.updateMemberLabel === 'function') {
                await sock.updateMemberLabel(jid, String(label || ''));
            } else if (['add', 'remove', 'promote', 'demote'].includes(action)) {
                const pList = (Array.isArray(participants) ? participants : []).map(normalizeTargetJid).filter(Boolean);
                const result = await sock.groupParticipantsUpdate(jid, pList, action);
                return res.json({ ok: true, result });
            } else {
                return res.status(400).json({ ok: false, error: `Unsupported group action: ${action}` });
            }
            res.json({ ok: true, action, jid });
        } catch (err) {
            res.status(400).json({ ok: false, error: err?.message || 'Group action failed.' });
        }
    });

    router.post('/newsletter-action', async (req, res) => {
        try {
            const sock = getSock(req);
            if (!sock) return res.status(503).json({ ok: false, error: 'WhatsApp is not connected.' });
            const { action, jid, invite, serverId, reaction, name, description } = req.body || {};
            if (action === 'metadata') {
                const meta = invite
                    ? await sock.newsletterMetadata('invite', String(invite))
                    : await sock.newsletterMetadata('jid', String(jid));
                if (meta?.id) {
                    baileysHub.newsletters.set(meta.id, { jid: meta.id, name: meta.name || meta.thread_metadata?.name?.text || meta.id, subscribers: meta.subscribers });
                    baileysHub._scheduleSave();
                }
                return res.json({ ok: true, metadata: meta });
            }
            if (!jid) return res.status(400).json({ ok: false, error: 'Newsletter JID is required.' });
            if (action === 'follow') await sock.newsletterFollow(jid);
            else if (action === 'unfollow') await sock.newsletterUnfollow(jid);
            else if (action === 'mute') await sock.newsletterMute(jid);
            else if (action === 'unmute') await sock.newsletterUnmute(jid);
            else if (action === 'react') await sock.newsletterReactMessage(jid, String(serverId), String(reaction || '❤️'));
            else if (action === 'update_name') await sock.newsletterUpdateName(jid, String(name || ''));
            else if (action === 'update_description') await sock.newsletterUpdateDescription(jid, String(description || ''));
            else if (action === 'fetch') return res.json({ ok: true, messages: await sock.newsletterFetchMessages(jid, 20) });
            else return res.status(400).json({ ok: false, error: `Unsupported channel action: ${action}` });
            res.json({ ok: true, action, jid });
        } catch (err) {
            res.status(400).json({ ok: false, error: err?.message || 'Channel action failed.' });
        }
    });

    router.post('/status', upload.single('file'), async (req, res) => {
        try {
            const sock = getSock(req);
            if (!sock) return res.status(503).json({ ok: false, error: 'WhatsApp is not connected.' });
            const caption = String(req.body?.text || req.body?.caption || '');
            const backgroundColor = String(req.body?.backgroundColor || '#0b6b50');
            if (req.file) {
                const isVideo = req.file.mimetype.startsWith('video/');
                const content = isVideo
                    ? { video: req.file.buffer, caption }
                    : { image: req.file.buffer, caption };
                const sent = await sock.sendMessage('status@broadcast', content);
                return res.json({ ok: true, id: sent?.key?.id || null });
            }
            if (!caption.trim()) return res.status(400).json({ ok: false, error: 'Status text or media is required.' });
            const sent = await sock.sendMessage('status@broadcast', { text: caption }, { backgroundColor });
            res.json({ ok: true, id: sent?.key?.id || null });
        } catch (err) {
            res.status(400).json({ ok: false, error: err?.message || 'Failed to post status.' });
        }
    });

    router.get('/privacy', async (req, res) => {
        try {
            const sock = getSock(req);
            if (!sock) return res.status(503).json({ ok: false, error: 'WhatsApp is not connected.' });
            const settings = await sock.fetchPrivacySettings(true);
            res.json({ ok: true, settings });
        } catch (err) {
            res.status(400).json({ ok: false, error: err?.message || 'Failed to fetch privacy settings.' });
        }
    });

    router.get('/business', async (req, res) => {
        try {
            const sock = getSock(req);
            if (!sock) return res.status(503).json({ ok: false, error: 'WhatsApp is not connected.' });
            const jid = normalizeTargetJid(req.query.jid || sock.user?.id);
            const profile = typeof sock.getBusinessProfile === 'function' ? await sock.getBusinessProfile(jid).catch(() => null) : null;
            const catalog = typeof sock.getCatalog === 'function' ? await sock.getCatalog({ jid, limit: 20 }).catch(() => null) : null;
            res.json({ ok: true, profile, catalog });
        } catch (err) {
            res.status(400).json({ ok: false, error: err?.message || 'Failed to load business info.' });
        }
    });

    // Settings default Call-Hosting Media (saved locally on disk — zero cloud!)
    router.get('/call/defaults', (_req, res) => {
        res.json({ ok: true, defaults: readCallDefaultsMeta() });
    });

    router.post('/call/defaults', upload.single('file'), (req, res) => {
        try {
            const file = req.file;
            const slot = req.body?.slot === 'video' ? 'video' : 'audio';
            if (!file) return res.status(400).json({ ok: false, error: 'Please select a file.' });
            ensureCallDefaultsDir();
            const ext = path.extname(file.originalname || '').toLowerCase() || (slot === 'video' ? '.mp4' : '.mp3');
            const safeName = `default_${slot}${ext}`;
            const targetPath = path.join(CALL_DEFAULTS_DIR, safeName);
            fs.writeFileSync(targetPath, file.buffer);
            const meta = readCallDefaultsMeta();
            meta[slot] = {
                fileName: file.originalname || safeName,
                savedName: safeName,
                mimeType: file.mimetype,
                size: file.size,
                updatedAt: Date.now(),
            };
            writeCallDefaultsMeta(meta);
            res.json({ ok: true, slot, defaults: meta });
        } catch (err) {
            res.status(400).json({ ok: false, error: err?.message || 'Failed to save default call media.' });
        }
    });

    // Outgoing Voice / Video call hosted with gallery upload OR Settings default
    router.post('/call/host', upload.single('file'), async (req, res) => {
        try {
            const sock = getSock(req);
            if (!sock) return res.status(503).json({ ok: false, error: 'WhatsApp is not connected.' });
            const phoneNumber = String(req.body?.phoneNumber || req.body?.jid || '').split('@')[0];
            const isVideo = String(req.body?.isVideo || '') === 'true';
            const durationSeconds = Math.max(15, Math.min(1800, Number(req.body?.durationSeconds || 120)));

            let mediaBuffer = req.file?.buffer || null;
            let mediaFileName = req.file?.originalname || '';
            let mimeType = req.file?.mimetype || '';

            if (!mediaBuffer) {
                const meta = readCallDefaultsMeta();
                const slot = isVideo ? meta.video : meta.audio;
                if (slot?.savedName) {
                    const resolved = path.resolve(CALL_DEFAULTS_DIR, path.basename(slot.savedName));
                    if (resolved.startsWith(CALL_DEFAULTS_DIR + path.sep) && fs.existsSync(resolved)) {
                        mediaBuffer = fs.readFileSync(resolved);
                        mediaFileName = slot.fileName || slot.savedName;
                        mimeType = slot.mimeType || (isVideo ? 'video/mp4' : 'audio/mpeg');
                    }
                }
            }

            if (isVideo && !mediaBuffer) {
                return res.status(400).json({
                    ok: false,
                    error: 'Select a video from your gallery or save a default call video in Settings first.',
                });
            }

            const result = await voipService.startCustomWebCall(sock, sock._sessionNumber || '', {
                phoneNumber,
                isVideo,
                durationSeconds,
                mediaBuffer,
                mediaFileName,
                mimeType,
            });
            res.json({ ok: true, result });
        } catch (err) {
            res.status(400).json({ ok: false, error: err?.message || 'Unable to start call.' });
        }
    });

    router.post('/call/end', async (req, res) => {
        try {
            const sock = getSock(req);
            if (sock && typeof voipService?.endActiveCall === 'function') {
                await voipService.endActiveCall(sock);
            }
            res.json({ ok: true });
        } catch (err) {
            res.status(400).json({ ok: false, error: err?.message || 'Unable to end call.' });
        }
    });

    router.get('/backup', (_req, res) => {
        res.setHeader('Content-Disposition', 'attachment; filename="zaid-md-local-backup.json"');
        res.json(baileysHub.exportLocalBackup());
    });

    router.post('/clear-cache', (_req, res) => {
        baileysHub.clearLocalCache();
        res.json({ ok: true });
    });

    return router;
}

module.exports = { createZaidApiRouter };
