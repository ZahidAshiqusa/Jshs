// ZAID LTD. Categorized Menu & Selector / Rich AI Menu (.menu, .help, .callingmenu, .ownermenu, etc.)

const settings = require('../settings');
const { getLang } = require('../lib/lang');
const fs = require('fs');
const path = require('path');
const { pluginMap, bot } = require('../lib/pluginLoader');
const { readRandomBrandImage } = require('../lib/imagePicker');
const { sendButtonMessage, getButtonConfig } = require('../lib/buttonHelper');
const { sendRichMenu } = require('../lib/richMenuHelper');

const OWNER_NAME = 'ZAID LTD.';
const BOT_NAME = settings.botName || 'ZAID MD';
const POWERED_CAPTION = 'POWERED BY ZAID ASHIQ';

const MEDIA_BANNER_IMAGE = path.resolve(__dirname, '../public/assets/aistudio/IMG-20261214-WA1696_7fb65aad.jpg');
const MEDIA_BANNER_VIDEO = path.resolve(__dirname, '../public/assets/aistudio/VID-20261214-WA0018_4814feea.mp4');

function toBoldSans(input) {
    return String(input || '').replace(/[A-Za-z0-9]/g, (ch) => {
        const code = ch.charCodeAt(0);
        if (code >= 65 && code <= 90) return String.fromCodePoint(0x1d5d4 + (code - 65)); // 𝗔-𝗭
        if (code >= 97 && code <= 122) return String.fromCodePoint(0x1d5ee + (code - 97)); // 𝗮-𝘇
        if (code >= 48 && code <= 57) return String.fromCodePoint(0x1d7ec + (code - 48)); // 𝟬-𝟵
        return ch;
    });
}

function extractMessagePrefix(message) {
    let m = message?.message || {};
    if (m.ephemeralMessage?.message) m = m.ephemeralMessage.message;
    if (m.viewOnceMessage?.message) m = m.viewOnceMessage.message;
    if (m.viewOnceMessageV2?.message) m = m.viewOnceMessageV2.message;

    let raw = '';
    if (m.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson) {
        try {
            const p = JSON.parse(m.interactiveResponseMessage.nativeFlowResponseMessage.paramsJson);
            raw = String(p.id || p.selectedRowId || p.selectedId || '');
        } catch (_) {}
    }
    if (!raw) {
        raw = String(
            m.conversation ||
            m.extendedTextMessage?.text ||
            m.imageMessage?.caption ||
            m.videoMessage?.caption ||
            m.buttonsResponseMessage?.selectedButtonId ||
            m.listResponseMessage?.singleSelectReply?.selectedRowId ||
            ''
        ).trim();
    }
    const match = raw.match(/^([.!#/@])/);
    return match ? match[1] : (settings.prefix || '.');
}

function extractPushname(message, chatId) {
    const rawName = String(message?.pushName || '').trim();
    if (rawName) return rawName;
    const fallbackNum = String(chatId || '').split('@')[0].replace(/\D/g, '');
    return fallbackNum || 'User';
}

const CATEGORY_META = {
    owner:    { emoji: '🔒', title: 'OWNER MENU (Owner Only)' },
    calling:  { emoji: '📞', title: 'CALLING MENU (Owner Only)' },
    download: { emoji: '📥', title: 'DOWNLOAD MENU' },
    group:    { emoji: '👥', title: 'GROUP MENU' },
    ai:       { emoji: '🤖', title: 'AI MENU' },
    tools:    { emoji: '💻', title: 'TOOLS MENU' },
    search:   { emoji: '🔍', title: 'SEARCH MENU' },
    general:  { emoji: '🌐', title: 'GENERAL MENU' },
    fun:      { emoji: '🎯', title: 'FUN MENU' },
    games:    { emoji: '🎮', title: 'GAMES MENU' },
    photo:    { emoji: '🎨', title: 'PHOTO MENU' },
    religion: { emoji: '🕌', title: 'RELIGION MENU' },
    text:     { emoji: '🔤', title: 'TEXT ART MENU' },
};

const CATEGORY_ORDER = [
    'owner',
    'calling',
    'download',
    'group',
    'ai',
    'tools',
    'search',
    'general',
    'fun',
    'games',
    'photo',
    'religion',
    'text',
];

function getCommandsByCategory(categoryKey) {
    const seen = new Set();
    const cmds = [];
    for (const [cmdName, { meta }] of pluginMap) {
        const cat = String(meta.category || 'general').toLowerCase();
        if (cat !== categoryKey) continue;
        if (meta.hidden) continue;
        const primary = Array.isArray(meta.command) ? meta.command[0] : meta.command;
        if (cmdName !== primary) continue;
        const menuCommands = Array.isArray(meta.menuCommands) ? meta.menuCommands : [primary];
        for (const menuCommand of menuCommands) {
            const normalized = String(menuCommand || '').toLowerCase().trim().replace(/^[.]/, '');
            if (!normalized || seen.has(normalized)) continue;
            seen.add(normalized);
            cmds.push(normalized);
        }
    }
    if (categoryKey === 'calling') {
        const priority = ['call', 'vcall', 'anticall', 'ccallmedia', 'changecallmedia', 'callmode', 'endcall'];
        const rest = cmds.filter((c) => !priority.includes(c));
        return [...priority.filter((p) => cmds.includes(p) || p === 'ccallmedia' || p === 'changecallmedia'), ...rest];
    }
    if (categoryKey === 'download') {
        const priority = ['play', 'video', 'yts', 'ytmp4', 'ig'];
        const rest = cmds.filter((c) => !priority.includes(c));
        return [...priority, ...rest];
    }
    if (categoryKey === 'group') {
        const priority = ['tagall', 'kick'];
        const rest = cmds.filter((c) => !priority.includes(c));
        return [...priority, ...rest];
    }
    return cmds;
}

function getAllCategoriesWithCommands() {
    const dynamicExtras = [];
    for (const [, { meta }] of pluginMap) {
        if (meta.hidden) continue;
        const c = String(meta.category || 'general').toLowerCase();
        if (!CATEGORY_ORDER.includes(c) && !dynamicExtras.includes(c)) {
            dynamicExtras.push(c);
        }
    }
    const order = [...CATEGORY_ORDER, ...dynamicExtras];
    const result = [];
    for (const key of order) {
        const cmds = getCommandsByCategory(key);
        if (!cmds.length) continue;
        const meta = CATEGORY_META[key] || { emoji: '📂', title: `${key.toUpperCase()} MENU` };
        result.push({ key, ...meta, commands: cmds });
    }
    return result;
}

function formatCyberBox(title, commands, prefix = '.') {
    const boldTitle = toBoldSans(String(title || '').toUpperCase());
    const lines = [
        '┏━━━━━━━━━━━━━━━━━━┓',
        `┃ ${boldTitle} ┃`,
        '┗━━━━━━━━━━━━━━━━━━┛',
    ];
    for (const cmd of commands) {
        const cleanCmd = String(cmd || '').trim().replace(/^[.]/, '');
        if (!cleanCmd) continue;
        const cmdPrefix = cleanCmd.startsWith('@') ? '' : prefix;
        lines.push(`➤ ${cmdPrefix}${cleanCmd}`);
    }
    return lines.join('\n');
}

function getCyberBanner(pushname, totalCommands = 0) {
    const lines = [
        `*${OWNER_NAME}*`,
        `CONNECTED ✅`,
        ``,
        `👤 *USER NAME:* ${pushname || 'User'}`,
    ];
    if (totalCommands > 0) {
        lines.push(`📊 *COMMANDS:* ${totalCommands}`);
    }
    lines.push(`🔐 _Note: Owner & Calling commands require owner privileges._`);
    return lines.join('\n');
}

function getCyberFooter() {
    return `${POWERED_CAPTION}`;
}

function buildPictureHeaderCaption(pushname, totalCommands) {
    return [
        `*${OWNER_NAME}*`,
        `CONNECTED ✅`,
        ``,
        `👤 *USER NAME:* ${pushname || 'User'}`,
        `📊 *COMMANDS COUNT:* ${totalCommands}`,
        `🤖 *BOT:* ${BOT_NAME}`,
        ``,
        POWERED_CAPTION,
    ].join('\n');
}

function buildMainCyberMenuText(pushname, prefix, totalCommands = null) {
    const cats = getAllCategoriesWithCommands();
    const counted = totalCommands !== null
        ? totalCommands
        : cats.reduce((acc, c) => acc + c.commands.length, 0);

    const sections = [
        getCyberBanner(pushname, counted),
    ];

    for (const cat of cats) {
        sections.push(formatCyberBox(`${cat.emoji} ${cat.title}`, cat.commands, prefix));
    }

    sections.push(getCyberFooter());
    return sections.join('\n\n');
}

function buildInteractiveMenuCardText(pushname, prefix, totalCommands, styleLabel) {
    return [
        `*${OWNER_NAME}*`,
        `CONNECTED ✅`,
        `👤 *USER NAME:* ${pushname || 'User'}`,
        `📊 *COMMANDS COUNT:* ${totalCommands}`,
        `🎛️ *STYLE:* ${styleLabel}`,
        '',
        `👇 *Tap any category button below (Owner, Calling, Download, Group, AI, Tools, etc.):*`,
        '',
        POWERED_CAPTION,
    ].join('\n');
}

function getCatTitle(key, sock) {
    const map = {
        ai: 'help_cat_ai',
        download: 'help_cat_download',
        fun: 'help_cat_fun',
        games: 'help_cat_games',
        group: 'help_cat_group',
        general: 'help_cat_general',
        owner: 'help_cat_owner',
        photo: 'help_cat_photo',
        religion: 'help_cat_religion',
        tools: 'help_cat_tools',
        text: 'help_cat_text',
    };
    const langKey = map[key];
    const lang = getLang(sock);
    return (langKey && lang[langKey]) ? lang[langKey] : (CATEGORY_META[key]?.title || `${key.toUpperCase()} MENU`);
}

function buildCategoryInteractiveButtons(key, prefix = '.') {
    const cmds = getCommandsByCategory(key);
    const actionButtons = cmds.slice(0, 22).map((cmdStr) => {
        const rawFirst = cmdStr.split(/[\s,]+/)[0].trim();
        const idCmd = rawFirst.startsWith('@') || rawFirst.startsWith('.') ? rawFirst : `${prefix}${rawFirst}`;
        return {
            id: idCmd,
            text: `⚡ ${idCmd}`,
            description: `Run ${idCmd}`,
        };
    });
    if (key !== 'calling') {
        actionButtons.push({
            id: `${prefix}help calling`,
            text: '📞 Calling Menu',
            description: 'Open VoIP Audio/Video Call & Anti-Call commands',
        });
    }
    actionButtons.push({
        id: `${prefix}menu`,
        text: '⬅️ Main Menu',
        description: 'Return to all categories',
    });
    return actionButtons;
}

function readMenuImageBuffer() {
    if (fs.existsSync(MEDIA_BANNER_IMAGE)) {
        try {
            return fs.readFileSync(MEDIA_BANNER_IMAGE);
        } catch (_) {}
    }
    return readRandomBrandImage();
}

function readMenuVideoBuffer() {
    if (fs.existsSync(MEDIA_BANNER_VIDEO)) {
        try {
            return fs.readFileSync(MEDIA_BANNER_VIDEO);
        } catch (_) {}
    }
    return null;
}

async function sendWithImage(sock, chatId, text, quotedMsg) {
    const imageBuffer = readMenuImageBuffer();
    if (imageBuffer) {
        await sock.sendMessage(
            chatId,
            {
                image: imageBuffer,
                caption: text,
                _skipAutoCaption: true,
            },
            quotedMsg ? { quoted: quotedMsg } : undefined
        );
    } else {
        await sock.sendMessage(
            chatId,
            {
                text,
                _skipAutoCaption: true,
            },
            quotedMsg ? { quoted: quotedMsg } : undefined
        );
    }
}

async function helpCommand(sock, chatId, message, _, subCategory) {
    const menuImage = readMenuImageBuffer();
    const menuVideo = readMenuVideoBuffer();
    const prefix = extractMessagePrefix(message);
    const pushname = extractPushname(message, chatId);
    const normalizedSub = String(subCategory || '').toLowerCase().replace(/menu$/, '').trim();
    const btnCfg = getButtonConfig(sock?._sessionNumber || null);

    // ── Subcategory Sub-Menu ──────────────────────────────────────────────
    if (normalizedSub && (CATEGORY_META[normalizedSub] || getCommandsByCategory(normalizedSub).length > 0)) {
        const cmds = getCommandsByCategory(normalizedSub);
        if (!cmds.length) {
            await sock.sendMessage(chatId, { text: 'No commands in that category yet.' }, { quoted: message });
            return;
        }

        const catTitle = CATEGORY_META[normalizedSub]?.title || `${normalizedSub.toUpperCase()} MENU`;
        const catText = [
            getCyberBanner(pushname, cmds.length),
            '',
            formatCyberBox(`${CATEGORY_META[normalizedSub]?.emoji || '📂'} ${catTitle}`, cmds, prefix),
            '',
            POWERED_CAPTION,
        ].join('\n');

        const catButtons = buildCategoryInteractiveButtons(normalizedSub, prefix);

        if (btnCfg.enabled) {
            try {
                const opts = {
                    text: catText,
                    compactText: `📂 *${catTitle}* — Tap a command button below:`,
                    footer: POWERED_CAPTION,
                    buttons: catButtons,
                    menuTitle: 'Menu',
                    sectionTitle: catTitle,
                    _skipAutoCaption: true,
                };
                if (menuImage) opts.image = menuImage;
                await sendButtonMessage(sock, chatId, opts, { quoted: message });
                return;
            } catch (err) {
                console.warn('[HELP] Submenu interactive buttons fallback:', err.message);
            }
        }

        await sendWithImage(sock, chatId, catText, message);
        return;
    }

    // ── Full Categorized Menu Calculations ────────────────────────────────
    const allCats = getAllCategoriesWithCommands();
    const totalCommands = allCats.reduce((acc, c) => acc + c.commands.length, 0);
    const pictureCaption = buildPictureHeaderCaption(pushname, totalCommands);
    const fullMenuText = buildMainCyberMenuText(pushname, prefix, totalCommands);

    // 1. Send Attached Picture Banner (ZAID LTD. / CONNECTED ✅ / USER NAME / COMMANDS COUNT / POWERED BY ZAID ASHIQ)
    if (menuImage) {
        try {
            await sock.sendMessage(
                chatId,
                {
                    image: menuImage,
                    caption: pictureCaption,
                    _skipAutoCaption: true,
                },
                { quoted: message }
            );
        } catch (imgErr) {
            console.warn('[HELP] Picture header error:', imgErr.message);
        }
    }

    // 2. Send Attached Video with Full Categorized Menu & POWERED BY ZAID ASHIQ Caption
    if (menuVideo) {
        try {
            await sock.sendMessage(
                chatId,
                {
                    video: menuVideo,
                    caption: fullMenuText,
                    mimetype: 'video/mp4',
                    _skipAutoCaption: true,
                },
                { quoted: message }
            );
        } catch (vidErr) {
            console.warn('[HELP] Video menu error:', vidErr.message);
            await sock.sendMessage(
                chatId,
                { text: fullMenuText, _skipAutoCaption: true },
                { quoted: message }
            );
        }
    } else {
        await sock.sendMessage(
            chatId,
            { text: fullMenuText, _skipAutoCaption: true },
            { quoted: message }
        );
    }

    // If Plain Text style (4 / off), return after sending Picture + Video categorized list
    if (!btnCfg.enabled) {
        return;
    }

    // 3. Send Interactive Tappable Category Buttons (Rich Style 5 or Interactive Buttons Style 1/3)
    const styleNames = {
        '1': 'Interactive Buttons (.bset 1)',
        '2': 'Selector (.bset 2)',
        '3': 'Sheet (.bset 3)',
        '5': 'Rich AI Menu (.bset 5)',
    };
    const styleLabel = styleNames[btnCfg.style] || 'Interactive Buttons (.bset 1)';
    const interactiveCardText = buildInteractiveMenuCardText(pushname, prefix, totalCommands, styleLabel);

    if (btnCfg.style === '5') {
        try {
            await sendRichMenu(
                sock,
                chatId,
                {
                    title: `${OWNER_NAME} • CONNECTED ✅`,
                    subtitle: `${pushname} | ${totalCommands} Commands`,
                    image: menuImage || undefined,
                    bodyText: interactiveCardText,
                    menus: [
                        {
                            title: 'CATEGORIES',
                            buttons: allCats.slice(0, 12).map((cat) => ({
                                label: `${cat.emoji} ${cat.title.replace(/\s*\(Owner Only\)/i, '')}`,
                                id: `${prefix}help ${cat.key}`,
                                toast: `${cat.commands.length} commands`,
                            })),
                        },
                    ],
                    suggestItems: ['.owner', '.callingmenu', '.anticall', '.downloadmenu'],
                    footer: POWERED_CAPTION,
                },
                { quoted: message }
            );
            return;
        } catch (richErr) {
            console.warn('[HELP] Style 5 menurich fallback to Interactive Buttons:', richErr.message);
        }
    }

    const categoryTapButtons = allCats.map((cat) => {
        const cleanLabel = cat.title
            .replace(/\s*MENU\s*/i, ' ')
            .replace(/\s*\(Owner Only\)/i, '')
            .replace(/\s+/g, ' ')
            .trim();
        return {
            id: `${prefix}help ${cat.key}`,
            text: `${cat.emoji} ${cleanLabel}`.slice(0, 24),
        };
    });

    const categoryRows = allCats.map((cat) => ({
        id: `${prefix}help ${cat.key}`,
        title: `${cat.emoji} ${cat.title}`,
        description: `${cat.commands.length} command${cat.commands.length === 1 ? '' : 's'}`,
    }));

    const sections = [
        {
            title: 'Main & Owner Categories',
            rows: categoryRows.slice(0, 8),
        },
    ];
    if (categoryRows.length > 8) {
        sections.push({
            title: 'More Categories',
            rows: categoryRows.slice(8),
        });
    }

    try {
        await sendButtonMessage(
            sock,
            chatId,
            {
                text: interactiveCardText,
                compactText: interactiveCardText,
                footer: POWERED_CAPTION,
                title: `${OWNER_NAME} • CONNECTED ✅`,
                subtitle: `${pushname} · ${totalCommands} Commands`,
                menuTitle: 'Menu',
                sectionTitle: 'Tap Category Button',
                buttons: categoryTapButtons,
                ...(btnCfg.style === '2' ? { sections } : {}),
                _skipAutoCaption: true,
            },
            { quoted: message }
        );
    } catch (err) {
        console.warn('[HELP] Interactive buttons fallback:', err.message);
    }
}

bot(
    {
        command: ['help', 'menu', 'bot', 'list', 'allmenu'],
        menuCommands: ['menu', 'help'],
        description: 'Show full categorized ZAID LTD. command menu with media & selector buttons',
        category: 'general',
    },
    async (sock, chatId, message, args) => {
        await helpCommand(sock, chatId, message, null, args[0]?.toLowerCase());
    }
);

bot(
    {
        command: [
            'callingmenu',
            'callmenu',
            'downloadmenu',
            'dlmenu',
            'aimenu',
            'toolsmenu',
            'ownermenu',
            'groupmenu',
            'funmenu',
            'gamesmenu',
        ],
        menuCommands: ['callingmenu', 'ownermenu', 'downloadmenu', 'toolsmenu', 'aimenu'],
        description: 'Open specific categorized menu',
        category: 'general',
    },
    async (sock, chatId, message) => {
        const raw = message?.message?.conversation || message?.message?.extendedTextMessage?.text || '';
        const cmd = raw.trim().split(/\s+/)[0].replace(/^[.!#/@]/, '').toLowerCase();
        const map = {
            callingmenu: 'calling',
            callmenu: 'calling',
            downloadmenu: 'download',
            dlmenu: 'download',
            aimenu: 'ai',
            toolsmenu: 'tools',
            ownermenu: 'owner',
            groupmenu: 'group',
            funmenu: 'fun',
            gamesmenu: 'games',
        };
        await helpCommand(sock, chatId, message, null, map[cmd] || 'download');
    }
);

module.exports = {
    toBoldSans,
    buildMainCyberMenuText,
    buildInteractiveMenuCardText,
    formatCyberBox,
    getCyberBanner,
    getCyberFooter,
    getAllCategoriesWithCommands,
    getCommandsByCategory,
    helpCommand,
    MEDIA_BANNER_IMAGE,
    MEDIA_BANNER_VIDEO,
    POWERED_CAPTION,
};
