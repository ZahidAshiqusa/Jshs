// Powerful Rare Cyber Menu & Category Submenus (.menu, .help, .downloadmenu, etc.)

const settings = require('../settings');
const { getLang } = require('../lib/lang');
const fs = require('fs');
const path = require('path');
const { pluginMap, bot } = require('../lib/pluginLoader');
const { readRandomBrandImage } = require('../lib/imagePicker');

const { sendButtonMessage } = require('../lib/buttonHelper');

const OWNER_NAME = 'Dani Joiya';
const BOT_NAME = settings.botName || 'Dani MD';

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
    const raw = String(
        message?.message?.conversation ||
        message?.message?.extendedTextMessage?.text ||
        message?.message?.imageMessage?.caption ||
        message?.message?.videoMessage?.caption ||
        ''
    ).trim();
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
    main:     { emoji: '⚡', title: 'MAIN MENU' },
    download: { emoji: '📥', title: 'DOWNLOAD' },
    group:    { emoji: '👥', title: 'GROUP' },
    ai:       { emoji: '🤖', title: 'AI' },
    tools:    { emoji: '💻', title: 'TOOLS' },
    owner:    { emoji: '🔒', title: 'OWNER' },
    general:  { emoji: '🌐', title: 'GENERAL' },
    search:   { emoji: '🔍', title: 'SEARCH' },
    fun:      { emoji: '🎯', title: 'FUN' },
    games:    { emoji: '🎮', title: 'GAMES' },
    photo:    { emoji: '🎨', title: 'PHOTO' },
    religion: { emoji: '🕌', title: 'RELIGION' },
    text:     { emoji: '🔤', title: 'TEXT ART' },
};

const CATEGORY_ORDER = [
    'download',
    'group',
    'ai',
    'tools',
    'owner',
    'general',
    'search',
    'fun',
    'games',
    'photo',
    'religion',
    'text',
];

function getCommandsByCategory(categoryKey) {
    if (categoryKey === 'main') {
        return ['menu', 'alive', 'ping', 'owner', 'pair', 'script'];
    }
    const seen = new Set();
    const cmds = [];
    for (const [cmdName, { meta }] of pluginMap) {
        if ((meta.category || 'general') !== categoryKey) continue;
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
    if (categoryKey === 'download') {
        // Ensure core requested shortcuts appear first cleanly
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

function formatCyberBox(title, commands, prefix = '.') {
    const boldTitle = toBoldSans(String(title || '').toUpperCase());
    const lines = [
        '┏━━━━━━━━━━━━━━┓',
        `┃ ★ ${boldTitle} ★ ┃`,
        '┗━━━━━━━━━━━━━━┛',
    ];
    for (const cmd of commands) {
        const cleanCmd = String(cmd || '').trim().replace(/^[.]/, '');
        if (!cleanCmd) continue;
        const cmdPrefix = cleanCmd.startsWith('@') ? '' : prefix;
        lines.push(`➤ ${cmdPrefix}${toBoldSans(cleanCmd)}`);
    }
    return lines.join('\n');
}

function getCyberBanner(pushname) {
    const cleanPush = toBoldSans(pushname || 'User');
    const boldBot = toBoldSans(BOT_NAME.toUpperCase());
    return [
        '████████████████████',
        `█ ⚡ ${boldBot} ⚡ █`,
        '████████████████████',
        `█▓▒░ ${toBoldSans('WELCOME')} ${cleanPush} ░▒▓█`,
    ].join('\n');
}

function getCyberFooter() {
    return `${toBoldSans(`CREATED BY ${OWNER_NAME.toUpperCase()}`)}\n${toBoldSans(`Powered By ${OWNER_NAME}`)}`;
}

function buildMainCyberMenuText(pushname, prefix) {
    const sections = [
        getCyberBanner(pushname),
        formatCyberBox('MAIN MENU', getCommandsByCategory('main'), prefix),
        formatCyberBox('DOWNLOAD', getCommandsByCategory('download'), prefix),
        formatCyberBox('GROUP', getCommandsByCategory('group'), prefix),
    ];

    for (const key of CATEGORY_ORDER) {
        if (key === 'download' || key === 'group') continue;
        const cmds = getCommandsByCategory(key);
        if (!cmds.length) continue;
        sections.push(formatCyberBox(CATEGORY_META[key].title, cmds, prefix));
    }

    sections.push(getCyberFooter());
    return sections.join('\n');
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
    return (langKey && lang[langKey]) ? lang[langKey] : (CATEGORY_META[key]?.title || key);
}

function buildCategoryInteractiveButtons(key, prefix = '.') {
    const cmds = getCommandsByCategory(key);
    const actionButtons = cmds.slice(0, 30).map((cmdStr) => {
        const rawFirst = cmdStr.split(/\s+/)[0].trim();
        const idCmd = rawFirst.startsWith('@') || rawFirst.startsWith('.') ? rawFirst : `${prefix}${rawFirst}`;
        return {
            id: idCmd,
            text: `⚡ ${idCmd}`,
            description: `Run ${idCmd} command`,
        };
    });
    if (key !== 'download') {
        actionButtons.push({
            id: `${prefix}help download`,
            text: '📥 Download Menu',
            description: 'Open media & YouTube downloads',
        });
    }
    actionButtons.push({
        id: `${prefix}menu`,
        text: '⬅️ Back to Main Menu',
        description: 'Return to all categories',
    });
    return actionButtons;
}

async function sendMenuAudio(sock, chatId) {
    const audioPath1 = path.join(__dirname, '../media/menu.mp3');
    const audioPath2 = path.join(__dirname, '../media/menu2.mp3');
    const tracks = [audioPath1, audioPath2];
    const chosen = tracks[Math.floor(Math.random() * tracks.length)];

    if (fs.existsSync(chosen)) {
        const audioBuffer = fs.readFileSync(chosen);
        await sock.sendMessage(chatId, {
            audio: audioBuffer,
            mimetype: 'audio/mpeg',
            fileName: 'menu.mp3',
            ptt: false,
        });
    }
}

async function sendWithImage(sock, chatId, text, quotedMsg) {
    const imageBuffer = readRandomBrandImage();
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
            },
            quotedMsg ? { quoted: quotedMsg } : undefined
        );
    }
}

async function helpCommand(sock, chatId, message, _, subCategory) {
    const menuImage = readRandomBrandImage();
    const prefix = extractMessagePrefix(message);
    const pushname = extractPushname(message, chatId);
    const normalizedSub = String(subCategory || '').toLowerCase().replace(/menu$/, '').trim();

    if (normalizedSub && CATEGORY_META[normalizedSub]) {
        const cmds = getCommandsByCategory(normalizedSub);
        if (!cmds.length) {
            await sock.sendMessage(chatId, { text: 'No commands in that category yet.' }, { quoted: message });
            return;
        }

        const catText = [
            getCyberBanner(pushname),
            formatCyberBox(CATEGORY_META[normalizedSub].title, cmds, prefix),
            getCyberFooter(),
        ].join('\n');

        const catButtons = buildCategoryInteractiveButtons(normalizedSub, prefix);

        try {
            const opts = {
                text: catText,
                footer: `⚡ Powered By ${OWNER_NAME}`,
                buttons: catButtons,
                menuTitle: 'Menu',
                sectionTitle: `${CATEGORY_META[normalizedSub].title} Commands`,
            };
            if (menuImage) opts.image = menuImage;
            await sendButtonMessage(sock, chatId, opts, { quoted: message });
            return;
        } catch (err) {
            console.warn('[HELP] Submenu interactive Menu fallback:', err.message);
        }

        await sendWithImage(sock, chatId, catText, message);
        return;
    }

    const menuText = buildMainCyberMenuText(pushname, prefix);

    const buttons = CATEGORY_ORDER
        .filter((key) => CATEGORY_META[key] && getCommandsByCategory(key).length)
        .map((key) => {
            const count = getCommandsByCategory(key).length;
            return {
                id: `${prefix}help ${key}`,
                text: `${CATEGORY_META[key].emoji} ${getCatTitle(key, sock)}`,
                description: `${count} command${count === 1 ? '' : 's'} available`,
            };
        });

    try {
        const opts = {
            text: menuText,
            footer: `⚡ Powered By ${OWNER_NAME}`,
            buttons,
            menuTitle: 'Menu',
            sectionTitle: 'Select Category',
        };
        if (menuImage) opts.image = menuImage;
        await sendButtonMessage(sock, chatId, opts, { quoted: message });
        await sendMenuAudio(sock, chatId);
        return;
    } catch (err) {
        console.warn('[HELP] Button menu image failed, retrying image+caption:', err.message);
    }

    await sendWithImage(sock, chatId, menuText, message);
    await sendMenuAudio(sock, chatId);
}

bot(
    {
        command: ['help', 'menu', 'bot', 'list', 'allmenu'],
        menuCommands: ['menu', 'help'],
        description: 'Show powerful rare cyber command menu',
        category: 'general',
    },
    async (sock, chatId, message, args) => {
        await helpCommand(sock, chatId, message, null, args[0]?.toLowerCase());
    }
);

bot(
    {
        command: ['downloadmenu', 'dlmenu', 'aimenu', 'toolsmenu', 'ownermenu', 'groupmenu', 'funmenu', 'gamesmenu'],
        menuCommands: ['downloadmenu', 'toolsmenu', 'aimenu'],
        description: 'Open specific cyber category menu',
        category: 'general',
    },
    async (sock, chatId, message) => {
        const raw = message?.message?.conversation || message?.message?.extendedTextMessage?.text || '';
        const cmd = raw.trim().split(/\s+/)[0].replace(/^[.!#/@]/, '').toLowerCase();
        const map = {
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
    formatCyberBox,
    getCyberBanner,
    getCyberFooter,
    helpCommand,
};