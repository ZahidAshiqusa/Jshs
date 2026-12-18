// ZAID LTD. Categorized Menu & Single-Style Interactive / Selector / Rich AI Menu
// Sends STRICTLY ONE message matching the active button style (.bset 1-5 / .button1-5 / .buttonmode off).

const settings = require('../settings');
const { getLang } = require('../lib/lang');
const fs = require('fs');
const path = require('path');
const { pluginMap, bot } = require('../lib/pluginLoader');
const { loadConfig } = require('../lib/config');
const { readRandomBrandImage } = require('../lib/imagePicker');
const { sendButtonMessage, getButtonConfig } = require('../lib/buttonHelper');
const { sendRichMenu, playTypewriterLoader } = require('../lib/richMenuHelper');
const menuMediaService = require('../lib/menuMediaService');

const MEDIA_BANNER_IMAGE = menuMediaService.DEFAULT_MENU_IMAGE_PATH;
const MEDIA_BANNER_VIDEO = menuMediaService.DEFAULT_MENU_VIDEO_PATH;

function getSessionBranding(sockOrSessionNumber = null) {
    const cleanNum = typeof sockOrSessionNumber === 'string'
        ? (sockOrSessionNumber.replace(/\D/g, '') || null)
        : (sockOrSessionNumber?._sessionNumber || null);
    const cfg = loadConfig(cleanNum);
    return {
        sessionNumber: cleanNum,
        botName: String(cfg?.BOT_NAME || settings.botName || 'ZAID MD').trim() || 'ZAID MD',
        ownerName: String(cfg?.BOT_OWNER || 'ZAID LTD.').trim() || 'ZAID LTD.',
        poweredCaption: String(cfg?.CAPTION || 'Powered By ZAID LTD.').trim() || 'Powered By ZAID LTD.',
        menuCaption: typeof cfg?.MENU_CAPTION === 'string' ? cfg.MENU_CAPTION.trim() : '',
        mediaMode: ['both', 'video', 'image'].includes(String(cfg?.MENU_MEDIA_MODE || 'both').toLowerCase())
            ? String(cfg.MENU_MEDIA_MODE).toLowerCase()
            : 'both',
    };
}

function toBoldSans(input) {
    return String(input || '').replace(/[A-Za-z0-9]/g, (ch) => {
        const code = ch.charCodeAt(0);
        if (code >= 65 && code <= 90) return String.fromCodePoint(0x1d5d4 + (code - 65));
        if (code >= 97 && code <= 122) return String.fromCodePoint(0x1d5ee + (code - 97));
        if (code >= 48 && code <= 57) return String.fromCodePoint(0x1d7ec + (code - 48));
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
            m.templateButtonReplyMessage?.selectedId ||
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
    owner:    { emoji: '🔒', title: 'OWNER MENU (Owner Only)', prompt: 'Owner & bot administration controls.' },
    calling:  { emoji: '📞', title: 'CALLING MENU (Owner Only)', prompt: 'Voice, video call & anti-call IVR commands.' },
    download: { emoji: '📥', title: 'DOWNLOAD MENU', prompt: 'Music, video & media download commands.' },
    group:    { emoji: '👥', title: 'GROUP MENU', prompt: 'Group moderation, tags & member tools.' },
    ai:       { emoji: '🤖', title: 'AI MENU', prompt: 'AI chat, image & smart assistant commands.' },
    tools:    { emoji: '💻', title: 'TOOLS MENU', prompt: 'Utilities, converters & developer tools.' },
    search:   { emoji: '🔍', title: 'SEARCH MENU', prompt: 'Web search, lyrics & quick lookups.' },
    general:  { emoji: '🌐', title: 'GENERAL MENU', prompt: 'Core bot info, menus & style settings.' },
    fun:      { emoji: '🎯', title: 'FUN MENU', prompt: 'Jokes, quotes, memes & entertainment.' },
    games:    { emoji: '🎮', title: 'GAMES MENU', prompt: 'Interactive chat & trivia games.' },
    photo:    { emoji: '🎨', title: 'PHOTO MENU', prompt: 'Image effects, stickers & photo edits.' },
    religion: { emoji: '🕌', title: 'RELIGION MENU', prompt: 'Quran, prayer times & Islamic tools.' },
    text:     { emoji: '🔤', title: 'TEXT ART MENU', prompt: 'Stylish fonts & text art generators.' },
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
        const meta = CATEGORY_META[key] || {
            emoji: '📂',
            title: `${key.toUpperCase()} MENU`,
            prompt: `Browse ${key} commands below.`,
        };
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

function getCyberBanner(pushname, totalCommands = 0, branding = null) {
    const brand = branding || getSessionBranding(null);
    const lines = [
        `*${brand.ownerName}*`,
        `CONNECTED ✅`,
        ``,
        `👤 *USER NAME:* ${pushname || 'User'}`,
    ];
    if (totalCommands > 0) {
        lines.push(`📊 *COMMANDS:* ${totalCommands}`);
    }
    if (brand.menuCaption) {
        lines.push(`💬 ${brand.menuCaption}`);
    }
    lines.push(`🔐 _Note: Owner & Calling commands require owner privileges._`);
    return lines.join('\n');
}

function getCyberFooter(branding = null) {
    const brand = branding || getSessionBranding(null);
    return `${brand.poweredCaption}`;
}

function buildMainCyberMenuText(pushname, prefix, totalCommands = null, branding = null) {
    const cats = getAllCategoriesWithCommands();
    const counted = totalCommands !== null
        ? totalCommands
        : cats.reduce((acc, c) => acc + c.commands.length, 0);

    const sections = [
        getCyberBanner(pushname, counted, branding),
    ];

    for (const cat of cats) {
        sections.push(formatCyberBox(`${cat.emoji} ${cat.title}`, cat.commands, prefix));
    }

    sections.push(getCyberFooter(branding));
    return sections.join('\n\n');
}

function buildInteractiveMenuCardText(branding = null) {
    const customIntro = branding?.menuCaption;
    return customIntro || 'Select a category below to browse commands.';
}

function getCategoryCompactPrompt(key, catTitle, count, style = '1') {
    const meta = CATEGORY_META[key];
    const desc = meta?.prompt || `Browse ${catTitle.toLowerCase()} commands.`;
    const hint = (style === '2' || style === '6')
        ? 'Tap *Open Commands* below to select a command.'
        : style === '5'
            ? 'Swipe cards below to run a command.'
            : 'Select a command below to run it.';
    return `${meta?.emoji || '📂'} *${catTitle}* (${count})\n_${desc} ${hint}_`;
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

function buildCategoryCommandItems(key, prefix = '.') {
    const cmds = getCommandsByCategory(key);
    return cmds.map((cmdStr) => {
        const rawFirst = cmdStr.split(/[\s,]+/)[0].trim();
        const idCmd = rawFirst.startsWith('@') || rawFirst.startsWith('.') ? rawFirst : `${prefix}${rawFirst}`;
        const displayArg = cmdStr.includes(',') ? `${prefix}${cmdStr}` : idCmd;
        return {
            id: idCmd,
            text: `⚡ ${displayArg}`.slice(0, 24),
            description: `Run ${displayArg}`,
        };
    });
}

function buildCategoryInteractiveButtons(key, prefix = '.', maxCommands = 10) {
    const items = buildCategoryCommandItems(key, prefix);
    const actionButtons = items.slice(0, maxCommands);
    if (key !== 'calling') {
        actionButtons.push({
            id: `${prefix}help calling`,
            text: '📞 Calling Menu',
            description: 'Audio, video call & anti-call commands',
        });
    }
    actionButtons.push({
        id: `${prefix}menu`,
        text: '⬅️ Main Menu',
        description: 'Return to all categories',
    });
    return actionButtons;
}

function buildCategoryDrawerSections(key, catTitle, prefix = '.') {
    const items = buildCategoryCommandItems(key, prefix);
    const cleanCatName = String(catTitle || key.toUpperCase())
        .replace(/\s*\(Owner Only\)/i, '')
        .replace(/\s*MENU\s*/i, '')
        .trim() || key.toUpperCase();

    const sections = [];
    const totalParts = Math.ceil(items.length / 10);
    for (let i = 0; i < items.length; i += 10) {
        const partNum = Math.floor(i / 10) + 1;
        const suffix = totalParts > 1 ? ` (${partNum}/${totalParts})` : ' Commands';
        const sectionTitle = `${cleanCatName.slice(0, 24 - suffix.length)}${suffix}`.slice(0, 24);
        sections.push({
            title: sectionTitle,
            rows: items.slice(i, i + 10).map((item) => ({
                id: item.id,
                title: item.text,
                description: item.description,
            })),
        });
    }

    const navRows = [];
    if (key !== 'calling') {
        navRows.push({
            id: `${prefix}help calling`,
            title: '📞 Calling Menu',
            description: 'Audio, video call & anti-call commands',
        });
    }
    navRows.push({
        id: `${prefix}menu`,
        title: '⬅️ Main Menu',
        description: 'Return to all command categories',
    });
    sections.push({
        title: 'Navigation',
        rows: navRows,
    });

    return sections;
}

function readMenuImageBuffer(sessionNumber = null) {
    return menuMediaService.getMenuImageBuffer(sessionNumber) || readRandomBrandImage();
}

function readMenuVideoBuffer(sessionNumber = null) {
    return menuMediaService.getMenuVideoBuffer(sessionNumber);
}

async function sendSinglePlainMenu(sock, chatId, text, quotedMsg, { preferVideo = false, sessionNumber = null } = {}) {
    const targetSession = sessionNumber || sock?._sessionNumber || null;
    const videoBuffer = preferVideo ? readMenuVideoBuffer(targetSession) : null;
    if (videoBuffer) {
        try {
            await sock.sendMessage(
                chatId,
                {
                    video: videoBuffer,
                    caption: text,
                    mimetype: 'video/mp4',
                    _skipAutoCaption: true,
                    _skipInteractiveUpgrade: true,
                },
                quotedMsg ? { quoted: quotedMsg } : undefined
            );
            return;
        } catch (_) {}
    }

    const imageBuffer = readMenuImageBuffer(targetSession);
    if (imageBuffer) {
        try {
            await sock.sendMessage(
                chatId,
                {
                    image: imageBuffer,
                    caption: text,
                    _skipAutoCaption: true,
                    _skipInteractiveUpgrade: true,
                },
                quotedMsg ? { quoted: quotedMsg } : undefined
            );
            return;
        } catch (_) {}
    }

    await sock.sendMessage(
        chatId,
        {
            text,
            _skipAutoCaption: true,
            _skipInteractiveUpgrade: true,
        },
        quotedMsg ? { quoted: quotedMsg } : undefined
    );
}

async function helpCommand(sock, chatId, message, _, subCategory) {
    const sessionNum = sock?._sessionNumber || null;
    await menuMediaService.restoreCustomMenuMediaFromSupabase(sessionNum).catch(() => {});
    const brand = getSessionBranding(sock);
    const menuImage = readMenuImageBuffer(sessionNum);
    const menuVideo = readMenuVideoBuffer(sessionNum);
    const mediaMode = brand.mediaMode; // 'both' | 'video' | 'image'
    const preferSingleVideo = mediaMode === 'video' && Boolean(menuVideo);
    const prefix = extractMessagePrefix(message);
    const pushname = extractPushname(message, chatId);
    const normalizedSub = String(subCategory || '').toLowerCase().replace(/menu$/, '').trim();
    const btnCfg = getButtonConfig(sessionNum);

    // ── 1. Subcategory Menu (.help calling / .ownermenu / etc.) -> Single Message Only ──
    if (normalizedSub && (CATEGORY_META[normalizedSub] || getCommandsByCategory(normalizedSub).length > 0)) {
        const cmds = getCommandsByCategory(normalizedSub);
        if (!cmds.length) {
            await sock.sendMessage(chatId, { text: 'No commands in that category yet.' }, { quoted: message });
            return;
        }

        const catTitle = getCatTitle(normalizedSub, sock) || `${normalizedSub.toUpperCase()} MENU`;

        // Plain Text mode (Style 4 / OFF) -> 1 single plain-text/media menu message with full cyber-box
        if (!btnCfg.enabled || btnCfg.style === '4') {
            const catText = [
                getCyberBanner(pushname, cmds.length, brand),
                '',
                formatCyberBox(`${CATEGORY_META[normalizedSub]?.emoji || '📂'} ${catTitle}`, cmds, prefix),
                '',
                brand.poweredCaption,
            ].join('\n');
            await sendSinglePlainMenu(sock, chatId, catText, message, {
                preferVideo: preferSingleVideo,
                sessionNumber: sessionNum,
            });
            return;
        }

        const catEmoji = CATEGORY_META[normalizedSub]?.emoji || '📂';
        const compactCategoryPrompt = getCategoryCompactPrompt(normalizedSub, catTitle, cmds.length, btnCfg.style);

        if (btnCfg.style === '5') {
            const carouselButtons = buildCategoryInteractiveButtons(normalizedSub, prefix, 24);
            const includeVideoInCarousel = Boolean(menuVideo) && mediaMode !== 'image';
            await sendRichMenu(
                sock,
                chatId,
                {
                    title: `${catEmoji} ${catTitle}`,
                    subtitle: compactCategoryPrompt,
                    bodyText: compactCategoryPrompt,
                    image: menuImage || undefined,
                    video: includeVideoInCarousel ? menuVideo : undefined,
                    mediaMode,
                    menus: [
                        {
                            title: catTitle.slice(0, 24),
                            buttons: carouselButtons.map((b) => ({
                                label: b.text,
                                id: b.id,
                                toast: b.description || catTitle,
                            })),
                        },
                    ],
                    footer: brand.poweredCaption,
                },
                { quoted: message }
            );
            return;
        }

        const catButtons = buildCategoryInteractiveButtons(normalizedSub, prefix, 10);
        const categorySections = (btnCfg.style === '2' || btnCfg.style === '6')
            ? buildCategoryDrawerSections(normalizedSub, catTitle, prefix)
            : undefined;

        const cleanupCatLoader = btnCfg.style === '6'
            ? await playTypewriterLoader(sock, chatId, {
                title: `${catEmoji} ${catTitle}`,
                subtitle: `Loading ${cmds.length} interactive commands…`,
                kind: 'rich',
                quoted: message,
            })
            : async () => {};
        try {
            await sendButtonMessage(
                sock,
                chatId,
                {
                    forceButtons: true,
                    singleMessage: true,
                    image: menuImage || undefined,
                    video: menuVideo || undefined,
                    preferVideo: preferSingleVideo,
                    mediaMode,
                    title: `${catEmoji} ${catTitle}`,
                    subtitle: `${cmds.length} commands • ${CATEGORY_META[normalizedSub]?.prompt || catTitle}`,
                    text: compactCategoryPrompt,
                    compactText: compactCategoryPrompt,
                    footer: brand.poweredCaption,
                    buttons: catButtons,
                    ...(categorySections ? { sections: categorySections } : {}),
                    menuTitle: (btnCfg.style === '2' || btnCfg.style === '6') ? 'Open Commands' : 'Commands',
                    richMenuTitle: '✨ Open Commands',
                    sectionTitle: catTitle.slice(0, 24),
                    _skipAutoCaption: true,
                },
                { quoted: message }
            );
        } finally {
            await cleanupCatLoader();
        }
        return;
    }

    // ── 2. Full Categorized Main Menu (.menu / .help) -> Strictly ONE Message Matching Active Style ──
    const allCats = getAllCategoriesWithCommands();
    const totalCommands = allCats.reduce((acc, c) => acc + c.commands.length, 0);

    // Style 4 / Button Mode OFF -> Strictly ONE Plain-Text Categorized Menu message (never dual-dispatched)
    if (!btnCfg.enabled || btnCfg.style === '4') {
        const fullMenuText = buildMainCyberMenuText(pushname, prefix, totalCommands, brand);
        await sendSinglePlainMenu(sock, chatId, fullMenuText, message, {
            preferVideo: mediaMode !== 'image' && Boolean(menuVideo),
            sessionNumber: sessionNum,
        });
        return;
    }

    const interactiveCardText = buildInteractiveMenuCardText(brand);

    const categoryTapButtons = allCats.slice(0, 10).map((cat) => {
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
        title: `${cat.emoji} ${cat.title.replace(/\s*\(Owner Only\)/i, '')}`.slice(0, 24),
        description: cat.prompt || `${cat.commands.length} command${cat.commands.length === 1 ? '' : 's'}`,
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

    // Style 5: Rich Multi-Card Swipeable Carousel (1 single interactive carouselMessage showcasing Video + Image!)
    if (btnCfg.style === '5') {
        const mediaInfo = menuMediaService.getMenuMediaInfo(sessionNum);
        const includeLeadVideo = Boolean(menuVideo) && mediaMode !== 'image';
        const cards = [];

        if (includeLeadVideo) {
            cards.push({
                title: `${brand.botName} • Featured`,
                subtitle: `${brand.ownerName} • ${totalCommands} Commands`,
                video: menuVideo,
                body: interactiveCardText,
                footer: brand.poweredCaption,
                buttons: allCats.slice(0, 3).map((cat) => ({
                    id: `${prefix}help ${cat.key}`,
                    text: `${cat.emoji} ${cat.title.replace(/\s*MENU\s*/i, '').replace(/\s*\(Owner Only\)/i, '').trim()}`.slice(0, 24),
                })),
            });
        }

        const catSliceStart = includeLeadVideo ? 3 : 0;
        const remainingCats = allCats.slice(catSliceStart);
        for (let i = 0; i < remainingCats.length && cards.length < 9; i += 3) {
            const slice = remainingCats.slice(i, i + 3);
            cards.push({
                title: cards.length === 0 ? `${brand.botName} • Command Menu` : `${brand.botName} • Categories`,
                subtitle: `${allCats.length} Categories • ${totalCommands} Commands`,
                image: menuImage || undefined,
                body: slice.map((c) => `• *${c.emoji} ${c.title.replace(/\s*\(Owner Only\)/i, '')}* (${c.commands.length})`).join('\n'),
                footer: brand.poweredCaption,
                buttons: slice.map((cat) => ({
                    id: `${prefix}help ${cat.key}`,
                    text: `${cat.emoji} ${cat.title.replace(/\s*MENU\s*/i, '').replace(/\s*\(Owner Only\)/i, '').trim()}`.slice(0, 24),
                })),
            });
        }

        if (cards.length < 10) {
            cards.push({
                title: '✨ Meta Rich Sheets',
                subtitle: 'Image, Video, Table & Code',
                image: menuImage || undefined,
                body: `Open full Meta showcase (${mediaInfo.hasCustomVideo || mediaInfo.hasDefaultVideo ? 'Video + Image' : 'Image'}) or formatted code/data sheets.`,
                footer: brand.poweredCaption,
                buttons: [
                    { id: `${prefix}metamenu`, text: '✨ Meta Showcase' },
                    { id: `${prefix}richsheet`, text: '📊 Rich Sheet' },
                    { id: `${prefix}codesheet`, text: '💻 Code Sheet' },
                ],
            });
        }

        await sendRichMenu(
            sock,
            chatId,
            {
                title: `${brand.botName} • Command Menu`,
                subtitle: interactiveCardText,
                image: menuImage || undefined,
                video: includeLeadVideo ? menuVideo : undefined,
                mediaMode,
                bodyText: interactiveCardText,
                cards,
                footer: brand.poweredCaption,
            },
            { quoted: message }
        );
        return;
    }

    // Style 1, 2, 3, 6 -> 1 single message
    const cleanupMainLoader = btnCfg.style === '6'
        ? await playTypewriterLoader(sock, chatId, {
            title: `${brand.botName} • Command Menu`,
            subtitle: `Loading ${allCats.length} categories (${totalCommands} commands)…`,
            kind: 'rich',
            quoted: message,
        })
        : async () => {};
    try {
        await sendButtonMessage(
            sock,
            chatId,
            {
                forceButtons: true,
                singleMessage: true,
                image: menuImage || undefined,
                video: menuVideo || undefined,
                preferVideo: preferSingleVideo,
                mediaMode,
                text: interactiveCardText,
                compactText: interactiveCardText,
                footer: brand.poweredCaption,
                title: `${brand.botName} • Command Menu`,
                subtitle: `${brand.ownerName} • ${allCats.length} Categories`,
                menuTitle: (btnCfg.style === '2' || btnCfg.style === '6') ? 'Select Category' : 'Menu',
                richMenuTitle: '✨ Browse Categories',
                sectionTitle: 'Command Categories',
                buttons: categoryTapButtons,
                ...((btnCfg.style === '2' || btnCfg.style === '6') ? { sections } : {}),
                _skipAutoCaption: true,
            },
            { quoted: message }
        );
    } finally {
        await cleanupMainLoader();
    }
}

bot(
    {
        command: ['help', 'menu', 'bot', 'list', 'allmenu'],
        menuCommands: ['menu', 'help'],
        description: 'Show bot command menu in your single active button/text style',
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
    getSessionBranding,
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
};
