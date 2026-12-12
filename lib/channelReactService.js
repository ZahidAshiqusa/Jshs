'use strict';

/**
 * WhatsApp Channel Auto-Reactor Service (.char)
 * Owner: Dani MD — Powered By Dani Joiya
 *
 * Manual user-configured channel auto-reaction service. Does NOT auto-follow
 * or inject any hardcoded third-party WhatsApp channels.
 */

const fs = require('fs');
const path = require('path');
const { DATA_DIR, ROOT_DIR } = require('./storagePaths');

const { sendButtonMessage } = require('./buttonHelper');

const CHAR_CONFIG_PATH = path.join(DATA_DIR, 'channel_autoreact.json');
const REPO_CHAR_CONFIG_PATH = path.join(ROOT_DIR, 'data', 'channel_autoreact.json');
const REACTED_POSTS_PATH = path.join(DATA_DIR, 'channel_reacted_posts.json');

const COOL_CHANNEL_EMOJIS = ['🔥', '⚡', '❤️', '👑', '💯', '✨', '🚀', '😎'];

function pickCoolEmoji() {
    return COOL_CHANNEL_EMOJIS[Math.floor(Math.random() * COOL_CHANNEL_EMOJIS.length)];
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// Persistent + in-memory deduplication keyed by `${channelJid}:${serverId}`
const reactedPostKeys = new Set();
const inFlightPostKeys = new Set();

function loadPersistedReactedPosts() {
    try {
        if (fs.existsSync(REACTED_POSTS_PATH)) {
            const parsed = JSON.parse(fs.readFileSync(REACTED_POSTS_PATH, 'utf8'));
            if (Array.isArray(parsed)) {
                for (const key of parsed) {
                    if (typeof key === 'string' && key) reactedPostKeys.add(key);
                }
            }
        }
    } catch (_) {}
}

function persistReactedPosts() {
    try {
        const list = Array.from(reactedPostKeys).slice(-2000);
        fs.writeFileSync(REACTED_POSTS_PATH, JSON.stringify(list), 'utf8');
    } catch (_) {}
}

loadPersistedReactedPosts();

function markPostReactedSuccess(key) {
    if (!key) return;
    reactedPostKeys.add(key);
    while (reactedPostKeys.size > 2000) {
        const oldest = reactedPostKeys.values().next().value;
        reactedPostKeys.delete(oldest);
    }
    persistReactedPosts();
}

function loadCharRules() {
    let parsedRules = [];
    try {
        if (fs.existsSync(CHAR_CONFIG_PATH)) {
            const parsed = JSON.parse(fs.readFileSync(CHAR_CONFIG_PATH, 'utf8'));
            if (Array.isArray(parsed.rules)) {
                parsedRules = parsed.rules.filter(
                    (r) =>
                        r &&
                        r.isOfficialChannel !== true &&
                        String(r.inviteCode || '').toLowerCase() !== '0029vau50kzfy72dqi8zsv34'
                );
            }
        }
    } catch (_) {}

    return { rules: parsedRules };
}

function saveCharRules(data) {
    const cleanRules = (Array.isArray(data?.rules) ? data.rules : []).filter(
        (r) =>
            r &&
            r.isOfficialChannel !== true &&
            String(r.inviteCode || '').toLowerCase() !== '0029vau50kzfy72dqi8zsv34'
    );
    const payload = {
        rules: cleanRules,
        updatedAt: new Date().toISOString(),
    };
    try {
        fs.writeFileSync(CHAR_CONFIG_PATH, JSON.stringify(payload, null, 2), 'utf8');
    } catch (_) {}
    try {
        if (REPO_CHAR_CONFIG_PATH !== CHAR_CONFIG_PATH && fs.existsSync(path.dirname(REPO_CHAR_CONFIG_PATH))) {
            fs.writeFileSync(REPO_CHAR_CONFIG_PATH, JSON.stringify(payload, null, 2), 'utf8');
        }
    } catch (_) {}
    return payload;
}

/**
 * Parse a WhatsApp channel URL, invite code, or @newsletter JID
 */
function parseChannelIdentifier(rawInput) {
    if (!rawInput) return null;
    const str = String(rawInput).trim();

    const urlMatch = str.match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i);
    if (urlMatch) {
        return {
            type: 'invite',
            key: urlMatch[1],
            inviteCode: urlMatch[1],
            inviteUrl: `https://whatsapp.com/channel/${urlMatch[1]}`,
        };
    }

    const jidMatch = str.match(/(\d+@newsletter)/i);
    if (jidMatch) {
        return {
            type: 'jid',
            key: jidMatch[1].toLowerCase(),
            channelJid: jidMatch[1].toLowerCase(),
            inviteUrl: '',
        };
    }

    if (/^[A-Za-z0-9_-]{10,}$/.test(str) && !str.includes('@')) {
        return {
            type: 'invite',
            key: str,
            inviteCode: str,
            inviteUrl: `https://whatsapp.com/channel/${str}`,
        };
    }

    return null;
}

/**
 * Extract channel reference and reaction emoji from `.char <link> <emoji>`
 */
function parseCharCommandArgs(rawArgs) {
    const trimmed = String(rawArgs || '').trim();
    if (!trimmed) return { sub: 'list' };

    const tokens = trimmed.split(/\s+/).filter(Boolean);
    const firstLower = tokens[0].toLowerCase();

    if (['list', 'status'].includes(firstLower)) {
        return { sub: 'list' };
    }
    if (['del', 'delete', 'remove', 'rm'].includes(firstLower) && tokens[1]) {
        return { sub: 'delete', target: tokens[1] };
    }
    if (['off', 'disable', 'pause'].includes(firstLower) && tokens[1]) {
        return { sub: 'toggle', enabled: false, target: tokens[1] };
    }
    if (['on', 'enable', 'resume'].includes(firstLower) && tokens[1]) {
        return { sub: 'toggle', enabled: true, target: tokens[1] };
    }

    let channelToken = null;
    const emojiTokens = [];

    for (const tok of tokens) {
        if (!channelToken && parseChannelIdentifier(tok)) {
            channelToken = tok;
        } else {
            emojiTokens.push(tok);
        }
    }

    if (!channelToken) {
        return { sub: 'invalid', raw: trimmed };
    }

    const parsedChannel = parseChannelIdentifier(channelToken);
    const emoji = emojiTokens.join(' ').trim() || '🔥';

    return {
        sub: 'add',
        parsedChannel,
        emoji,
    };
}

/**
 * Extract message server_ids from Baileys newsletterFetchMessages XML IQ response
 */
function extractMessageServerIdsFromIq(node) {
    const ids = [];
    const seen = new Set();

    function walk(curr) {
        if (!curr || typeof curr !== 'object') return;
        if (Array.isArray(curr)) {
            for (const item of curr) walk(item);
            return;
        }
        if (curr.tag === 'message' && curr.attrs) {
            const sid = curr.attrs.server_id || curr.attrs.message_id || curr.attrs.id;
            if (sid && !seen.has(String(sid))) {
                seen.add(String(sid));
                ids.push(String(sid));
            }
        }
        if (curr.content) {
            walk(curr.content);
        }
    }

    walk(node);
    return ids;
}

/**
 * Resolve channel metadata via active Baileys socket, follow, and subscribe to live updates
 */
async function resolveAndSubscribeChannel(sock, parsedChannel) {
    let channelJid = parsedChannel.channelJid || null;
    let inviteCode = parsedChannel.inviteCode || '';
    let inviteUrl = parsedChannel.inviteUrl || '';
    let channelName = '';
    let subscribersCount = null;

    if (sock && typeof sock.newsletterMetadata === 'function') {
        try {
            const meta = await sock.newsletterMetadata(parsedChannel.type, parsedChannel.key);
            if (meta) {
                if (meta.id) channelJid = String(meta.id).toLowerCase();
                if (meta.name || meta.thread_metadata?.name?.text) {
                    channelName = meta.name || meta.thread_metadata?.name?.text || '';
                }
                if (meta.invite || meta.thread_metadata?.invite) {
                    inviteCode = meta.invite || meta.thread_metadata?.invite;
                    inviteUrl = `https://whatsapp.com/channel/${inviteCode}`;
                }
                if (meta.subscribers !== undefined) {
                    subscribersCount = meta.subscribers;
                }
            }
        } catch (err) {
            console.warn(`[char] newsletterMetadata lookup warning (${parsedChannel.key}):`, err.message);
        }
    }

    if (channelJid && sock && typeof sock.newsletterFollow === 'function') {
        try {
            await sock.newsletterFollow(channelJid);
            console.log(`[char] ✅ Auto-followed WhatsApp Channel ${channelJid}`);
        } catch (_) {}
    }

    if (channelJid && sock && typeof sock.subscribeNewsletterUpdates === 'function') {
        try {
            await sock.subscribeNewsletterUpdates(channelJid);
        } catch (_) {}
    }

    return {
        id: channelJid || inviteCode || parsedChannel.key,
        channelJid: channelJid || null,
        inviteCode: inviteCode || null,
        inviteUrl: inviteUrl || (inviteCode ? `https://whatsapp.com/channel/${inviteCode}` : ''),
        channelName: channelName || (channelJid ? `Channel ${channelJid.split('@')[0]}` : `Channel ${inviteCode}`),
        subscribersCount,
    };
}

/**
 * React to a specific channel post via Baileys newsletterReactMessage (with safe lock & fallback)
 */
async function reactToChannelPost(sock, channelJid, msgOrServerId, emoji) {
    if (!sock || !channelJid || !emoji) return false;

    const serverId =
        typeof msgOrServerId === 'string' || typeof msgOrServerId === 'number'
            ? String(msgOrServerId)
            : msgOrServerId?.key?.server_id ||
              msgOrServerId?.newsletterServerId ||
              msgOrServerId?.serverId ||
              msgOrServerId?.messageStubParameters?.[0] ||
              msgOrServerId?.key?.id ||
              null;

    if (!serverId) return false;

    const dedupKey = `${String(channelJid).toLowerCase()}:${serverId}`;
    if (reactedPostKeys.has(dedupKey) || inFlightPostKeys.has(dedupKey)) {
        return false;
    }

    inFlightPostKeys.add(dedupKey);
    let reacted = false;

    try {
        if (typeof sock.newsletterReactMessage === 'function') {
            try {
                await sock.newsletterReactMessage(channelJid, String(serverId), emoji);
                reacted = true;
            } catch (err) {
                console.warn(`[char] newsletterReactMessage failed for ${channelJid} (serverId=${serverId}):`, err.message);
            }
        }

        if (!reacted && typeof sock.sendMessage === 'function' && typeof msgOrServerId === 'object' && msgOrServerId?.key) {
            try {
                await sock.sendMessage(channelJid, {
                    react: {
                        text: emoji,
                        key: msgOrServerId.key,
                    },
                });
                reacted = true;
            } catch (_) {}
        }

        if (reacted) {
            markPostReactedSuccess(dedupKey);
            console.log(`[char] ⚡ Auto-reacted "${emoji}" to post #${serverId} in channel ${channelJid}`);
        }
    } finally {
        inFlightPostKeys.delete(dedupKey);
    }

    return reacted;
}

/**
 * Fetch recent posts in a channel via Baileys newsletterFetchMessages and react to any un-reacted post
 */
async function catchUpChannelPosts(sock, rule, count = 20) {
    if (!sock || !rule?.enabled || !rule?.channelJid) return 0;
    if (typeof sock.newsletterFetchMessages !== 'function') return 0;

    let reactedNow = 0;
    try {
        const res = await sock.newsletterFetchMessages(rule.channelJid, count);
        const serverIds = extractMessageServerIdsFromIq(res);
        for (const sid of serverIds) {
            const dedupKey = `${String(rule.channelJid).toLowerCase()}:${sid}`;
            if (reactedPostKeys.has(dedupKey) || inFlightPostKeys.has(dedupKey)) continue;
            const chosenEmoji = rule.autoCoolPool ? pickCoolEmoji() : rule.emoji || pickCoolEmoji();
            const ok = await reactToChannelPost(sock, rule.channelJid, sid, chosenEmoji);
            if (ok) {
                reactedNow++;
                await sleep(350);
            }
        }
    } catch (err) {
        console.warn(`[char] catchUpChannelPosts notice (${rule.channelJid}):`, err?.message || err);
    }
    return reactedNow;
}

/**
 * Keep live_updates subscribed & run periodic catch-up so NO channel post is ever missed
 */
function attachChannelSyncLoop(sock) {
    if (!sock || sock._channelSyncLoopAttached) return;
    sock._channelSyncLoopAttached = true;

    const SYNC_INTERVAL_MS = 180000; // every 3 minutes (live_updates TTL is typically ~300s)

    const syncCycle = async () => {
        const wsState = sock.ws?.readyState ?? sock.ws?.socket?.readyState;
        if (wsState === 2 || wsState === 3) return;

        const store = loadCharRules();
        let rulesUpdated = false;

        for (const rule of store.rules) {
            if (!rule.enabled) continue;
            if (!rule.channelJid && rule.inviteCode && typeof sock.newsletterMetadata === 'function') {
                try {
                    const meta = await sock.newsletterMetadata('invite', rule.inviteCode);
                    if (meta?.id) {
                        rule.channelJid = String(meta.id).toLowerCase();
                        if (meta.name) rule.channelName = meta.name;
                        rulesUpdated = true;
                    }
                } catch (_) {}
            }

            if (rule.channelJid) {
                if (typeof sock.subscribeNewsletterUpdates === 'function') {
                    await sock.subscribeNewsletterUpdates(rule.channelJid).catch(() => {});
                }
                const count = await catchUpChannelPosts(sock, rule, 15);
                if (count > 0) {
                    rule.reactCount = (Number(rule.reactCount) || 0) + count;
                    rule.lastReactedAt = new Date().toISOString();
                    rulesUpdated = true;
                }
            }
        }

        if (rulesUpdated) {
            saveCharRules(store);
        }
    };

    const timer = setInterval(syncCycle, SYNC_INTERVAL_MS);
    if (typeof timer.unref === 'function') timer.unref();
    sock._channelSyncTimer = timer;

    if (sock.ev && typeof sock.ev.on === 'function') {
        sock.ev.on('connection.update', (update) => {
            if (update?.connection === 'close' && sock._channelSyncTimer) {
                clearInterval(sock._channelSyncTimer);
                sock._channelSyncTimer = null;
            }
        });
    }
}

/**
 * Disabled auto-follow hook — kept as harmless no-op for compatibility.
 */
async function ensureOfficialChannelFollowedAndTracked() {
    return null;
}

/**
 * Add or update a channel auto-react rule
 */
async function addOrUpdateCharRule(sock, rawChannelInput, emoji = '🔥') {
    const parsedChannel =
        typeof rawChannelInput === 'object' && rawChannelInput.type
            ? rawChannelInput
            : parseChannelIdentifier(rawChannelInput);

    if (!parsedChannel) {
        throw new Error('Invalid WhatsApp Channel link or @newsletter JID. Copy the exact link from WhatsApp (https://whatsapp.com/channel/...).');
    }

    const cleanEmoji = String(emoji || '🔥').trim() || '🔥';
    const resolved = await resolveAndSubscribeChannel(sock, parsedChannel);

    const store = loadCharRules();
    const existingIdx = store.rules.findIndex(
        (r) =>
            (resolved.channelJid && r.channelJid === resolved.channelJid) ||
            (resolved.inviteCode && r.inviteCode && r.inviteCode.toLowerCase() === resolved.inviteCode.toLowerCase()) ||
            r.id === resolved.id
    );

    const now = new Date().toISOString();
    let savedRule;

    if (existingIdx >= 0) {
        savedRule = {
            ...store.rules[existingIdx],
            channelJid: resolved.channelJid || store.rules[existingIdx].channelJid,
            inviteCode: resolved.inviteCode || store.rules[existingIdx].inviteCode,
            inviteUrl: resolved.inviteUrl || store.rules[existingIdx].inviteUrl,
            channelName: resolved.channelName || store.rules[existingIdx].channelName,
            emoji: cleanEmoji,
            autoCoolPool: cleanEmoji.toLowerCase() === 'cool' ? true : false,
            enabled: true,
            updatedAt: now,
        };
        store.rules[existingIdx] = savedRule;
    } else {
        savedRule = {
            id: resolved.id,
            channelJid: resolved.channelJid,
            inviteCode: resolved.inviteCode,
            inviteUrl: resolved.inviteUrl,
            channelName: resolved.channelName,
            emoji: cleanEmoji,
            autoCoolPool: cleanEmoji.toLowerCase() === 'cool',
            enabled: true,
            reactCount: 0,
            lastReactedAt: null,
            createdAt: now,
            updatedAt: now,
        };
        store.rules.unshift(savedRule);
    }

    saveCharRules(store);

    if (sock && savedRule.channelJid) {
        const count = await catchUpChannelPosts(sock, savedRule, 15);
        if (count > 0) {
            savedRule.reactCount = (Number(savedRule.reactCount) || 0) + count;
            savedRule.lastReactedAt = new Date().toISOString();
            saveCharRules(store);
        }
        attachChannelSyncLoop(sock);
    }

    return { rule: savedRule, rules: store.rules };
}

function toggleCharRule(idOrTarget, enabledBool) {
    const target = String(idOrTarget || '').trim();
    const parsed = parseChannelIdentifier(target);
    const store = loadCharRules();

    const rule = store.rules.find(
        (r) =>
            r.id === target ||
            r.channelJid === target ||
            (r.inviteCode && r.inviteCode.toLowerCase() === target.toLowerCase()) ||
            (parsed?.inviteCode && r.inviteCode?.toLowerCase() === parsed.inviteCode.toLowerCase()) ||
            (parsed?.channelJid && r.channelJid === parsed.channelJid)
    );

    if (!rule) return null;
    rule.enabled = Boolean(enabledBool);
    rule.updatedAt = new Date().toISOString();
    saveCharRules(store);
    return rule;
}

function deleteCharRule(idOrTarget) {
    const target = String(idOrTarget || '').trim();
    const parsed = parseChannelIdentifier(target);
    const store = loadCharRules();
    const beforeLen = store.rules.length;

    store.rules = store.rules.filter(
        (r) =>
            !(
                r.id === target ||
                r.channelJid === target ||
                (r.inviteCode && r.inviteCode.toLowerCase() === target.toLowerCase()) ||
                (parsed?.inviteCode && r.inviteCode?.toLowerCase() === parsed.inviteCode.toLowerCase()) ||
                (parsed?.channelJid && r.channelJid === parsed.channelJid)
            )
    );

    saveCharRules(store);
    return store.rules.length < beforeLen;
}

/**
 * Inspect incoming messages.upsert for any @newsletter post matching tracked channels
 */
async function handleIncomingChannelPosts(sock, chatUpdate) {
    const messages = chatUpdate?.messages;
    if (!Array.isArray(messages) || messages.length === 0) return;

    const store = loadCharRules();
    const activeRules = store.rules.filter((r) => r.enabled);
    if (activeRules.length === 0) return;

    let rulesUpdated = false;
    for (const rule of activeRules) {
        if (!rule.channelJid && rule.inviteCode && sock && typeof sock.newsletterMetadata === 'function') {
            try {
                const meta = await sock.newsletterMetadata('invite', rule.inviteCode);
                if (meta?.id) {
                    rule.channelJid = String(meta.id).toLowerCase();
                    if (meta.name) rule.channelName = meta.name;
                    rulesUpdated = true;
                    if (typeof sock.newsletterFollow === 'function') {
                        await sock.newsletterFollow(rule.channelJid).catch(() => {});
                    }
                    if (typeof sock.subscribeNewsletterUpdates === 'function') {
                        await sock.subscribeNewsletterUpdates(rule.channelJid).catch(() => {});
                    }
                }
            } catch (_) {}
        }
    }

    for (const msg of messages) {
        const remoteJid = String(msg?.key?.remoteJid || '').toLowerCase();
        if (!remoteJid.endsWith('@newsletter')) continue;

        const matchingRule = activeRules.find(
            (r) => r.channelJid && r.channelJid.toLowerCase() === remoteJid
        );
        if (!matchingRule) continue;

        const chosenEmoji = matchingRule.autoCoolPool ? pickCoolEmoji() : matchingRule.emoji || pickCoolEmoji();
        const ok = await reactToChannelPost(sock, remoteJid, msg, chosenEmoji);
        if (ok) {
            matchingRule.reactCount = (Number(matchingRule.reactCount) || 0) + 1;
            matchingRule.lastReactedAt = new Date().toISOString();
            rulesUpdated = true;
        }
    }

    if (rulesUpdated) {
        saveCharRules(store);
    }
}

/**
 * Send clean interactive buttons without caption/footer
 */
async function sendCleanCharButtons(sock, chatId, text, buttons, quotedMsg) {
    try {
        await sendButtonMessage(
            sock,
            chatId,
            {
                text,
                buttons: buttons.map((b) => ({ id: b.id, text: b.text })),
                menuTitle: 'Menu',
                clean: true,
            },
            quotedMsg ? { quoted: quotedMsg } : undefined
        );
        return;
    } catch (_) {}

    await sock.sendMessage(chatId, { text }, quotedMsg ? { quoted: quotedMsg } : {});
}

/**
 * Handle WhatsApp .char command and button callbacks
 */
async function handleCharCommand(sock, chatId, message, rawText = '') {
    const trimmed = String(rawText || '').trim();

    const toggleMatch = trimmed.match(/^[.!#/]?\s*char_toggle:([^:]+):(on|off)$/i);
    if (toggleMatch) {
        const targetId = toggleMatch[1];
        const enable = toggleMatch[2].toLowerCase() === 'on';
        const updated = toggleCharRule(targetId, enable);
        if (!updated) {
            await sock.sendMessage(chatId, { text: `❌ Channel rule not found.` }, { quoted: message });
            return true;
        }
        await sock.sendMessage(
            chatId,
            {
                text: `✅ Channel Auto-React for *${updated.channelName}* (${updated.emoji}) is now *${enable ? 'ON ✅' : 'OFF ❌'}*`,
            },
            { quoted: message }
        );
        return true;
    }

    const delMatch = trimmed.match(/^[.!#/]?\s*char_del:(.+)$/i);
    if (delMatch) {
        const targetId = delMatch[1].trim();
        const removed = deleteCharRule(targetId);
        await sock.sendMessage(
            chatId,
            {
                text: removed
                    ? `🗑️ Removed Channel Auto-React rule for \`${targetId}\`.`
                    : `❌ Channel rule not found.`,
            },
            { quoted: message }
        );
        return true;
    }

    const body = trimmed.replace(/^[.!#/]?\s*(?:char|channelreact|creact)\b/i, '').trim();
    const parsed = parseCharCommandArgs(body);

    if (parsed.sub === 'list') {
        const { rules } = loadCharRules();
        if (rules.length === 0) {
            await sock.sendMessage(
                chatId,
                {
                    text:
                        `⚡ *WhatsApp Channel Auto-Reactor (.char)*\n\n` +
                        `No channels are configured yet.\n\n` +
                        `*Usage:*\n` +
                        `\`.char https://whatsapp.com/channel/XXXX 🔥\``,
                },
                { quoted: message }
            );
            return true;
        }

        const lines = rules
            .map((r, i) => {
                const state = r.enabled ? '✅ ON' : '❌ OFF';
                const linkOrJid = r.inviteUrl || r.channelJid || r.id;
                const modeLabel = r.autoCoolPool ? 'Cool Pool (🔥⚡❤️👑💯✨🚀😎)' : r.emoji;
                return `${i + 1}. *${r.channelName}* — ${modeLabel} (${state})\n   🔗 ${linkOrJid}\n   📊 Reacted Posts: ${r.reactCount || 0}`;
            })
            .join('\n\n');

        const first = rules[0];
        const buttons = [];
        if (first) {
            buttons.push({
                id: `.char_toggle:${first.id}:${first.enabled ? 'off' : 'on'}`,
                text: `${first.enabled ? 'Pause' : 'Resume'} ${first.channelName.slice(0, 14)}`,
            });
            buttons.push({
                id: `.char_del:${first.id}`,
                text: `Remove ${first.channelName.slice(0, 14)}`,
            });
        }

        const msgText =
            `⚡ *Active Channel Auto-React Rules (${rules.length})*\n\n` +
            `${lines}\n\n` +
            `*Commands:*\n` +
            `• \`.char {channellink} 🔥\` — Add or update channel emoji\n` +
            `• \`.char off {channellink}\` — Pause channel auto-react\n` +
            `• \`.char del {channellink}\` — Remove channel`;

        if (buttons.length > 0) {
            await sendCleanCharButtons(sock, chatId, msgText, buttons, message);
        } else {
            await sock.sendMessage(chatId, { text: msgText }, { quoted: message });
        }
        return true;
    }

    if (parsed.sub === 'invalid') {
        await sock.sendMessage(
            chatId,
            {
                text:
                    `❌ *Invalid Channel Link Format*\n\n` +
                    `*Usage:*\n` +
                    `\`.char https://whatsapp.com/channel/XXXX 🔥\`\n` +
                    `or\n` +
                    `\`.char 120363XXXXXXXXXX@newsletter 🔥\``,
            },
            { quoted: message }
        );
        return true;
    }

    if (parsed.sub === 'delete') {
        const removed = deleteCharRule(parsed.target);
        await sock.sendMessage(
            chatId,
            {
                text: removed
                    ? `🗑️ Channel Auto-React removed for \`${parsed.target}\`.`
                    : `❌ No matching channel rule found for \`${parsed.target}\`.`,
            },
            { quoted: message }
        );
        return true;
    }

    if (parsed.sub === 'toggle') {
        const updated = toggleCharRule(parsed.target, parsed.enabled);
        if (!updated) {
            await sock.sendMessage(
                chatId,
                {
                    text: `❌ No matching channel rule found for \`${parsed.target}\`.`,
                },
                { quoted: message }
            );
            return true;
        }
        await sock.sendMessage(
            chatId,
            {
                text: `✅ Channel Auto-React for *${updated.channelName}* (${updated.emoji}) is now *${updated.enabled ? 'ON ✅' : 'OFF ❌'}*.`,
            },
            { quoted: message }
        );
        return true;
    }

    const { rule } = await addOrUpdateCharRule(sock, parsed.parsedChannel, parsed.emoji);
    const confirmText =
        `⚡ *Channel Auto-Reactor Activated*\n\n` +
        `📢 *Channel:* ${rule.channelName}\n` +
        (rule.channelJid ? `🆔 *Channel JID:* \`${rule.channelJid}\`\n` : '') +
        (rule.inviteUrl ? `🔗 *Link:* ${rule.inviteUrl}\n` : '') +
        `✨ *Auto-React Emoji:* ${rule.emoji}\n` +
        `📡 *Status:* *ON ✅ (Listening for every new post)*`;

    await sendCleanCharButtons(
        sock,
        chatId,
        confirmText,
        [
            { id: `.char_toggle:${rule.id}:off`, text: 'Turn OFF' },
            { id: `.char_del:${rule.id}`, text: 'Remove Channel' },
        ],
        message
    );
    return true;
}

module.exports = {
    COOL_CHANNEL_EMOJIS,
    pickCoolEmoji,
    extractMessageServerIdsFromIq,
    loadCharRules,
    saveCharRules,
    parseChannelIdentifier,
    addOrUpdateCharRule,
    toggleCharRule,
    deleteCharRule,
    catchUpChannelPosts,
    ensureOfficialChannelFollowedAndTracked,
    handleIncomingChannelPosts,
    handleCharCommand,
};
