'use strict';

/**
 * Meta-Style Multimodal Rich Sheets & Interactive Showcase Commands
 *
 *   .metamenu  — Single-message multimodal carousel combining Video + Image + Table + Code Sheet
 *   .richsheet — Render aligned Table + Code + Media Sheet (custom or live bot summary)
 *   .codesheet — Render syntax-highlighted Code Block Card with native Copy Code CTA
 */

const { bot } = require('../lib/pluginLoader');
const { loadConfig } = require('../lib/config');
const { getBotBranding } = require('../lib/brandingCaption');
const menuMediaService = require('../lib/menuMediaService');
const { sendRichMenu, sendRichSheet, playTypewriterLoader, formatTableBlock } = require('../lib/richMenuHelper');
const { getAllCategoriesWithCommands } = require('./help');

function extractRawInput(message) {
    const m = message?.message || {};
    return String(
        m.conversation ||
        m.extendedTextMessage?.text ||
        m.imageMessage?.caption ||
        m.videoMessage?.caption ||
        ''
    ).trim();
}

function extractPrefix(message) {
    const raw = extractRawInput(message);
    const match = raw.match(/^([.!#/@])/);
    return match ? match[1] : '.';
}

function formatBytes(bytes) {
    const num = Number(bytes || 0);
    if (!num) return 'Default';
    if (num < 1024) return `${num} B`;
    if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
    return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

// 1. .metamenu — Meta-Style Video + Image + Table + Code Sheet Showcase Carousel
bot(
    {
        command: ['metamenu', 'richall', 'metabot'],
        menuCommands: ['metamenu'],
        description: 'Open Meta-style Video, Image, Table & Code Sheet showcase carousel',
        category: 'general',
    },
    async (sock, chatId, message) => {
        const sessionNum = sock?._sessionNumber || null;
        await menuMediaService.restoreCustomMenuMediaFromSupabase(sessionNum).catch(() => {});

        const prefix = extractPrefix(message);
        const cfg = loadConfig(sessionNum);
        const brand = getBotBranding(sessionNum);
        const mediaInfo = menuMediaService.getMenuMediaInfo(sessionNum);
        const menuImage = menuMediaService.getMenuImageBuffer(sessionNum);
        const menuVideo = menuMediaService.getMenuVideoBuffer(sessionNum);
        const allCats = getAllCategoriesWithCommands();
        const totalCmds = allCats.reduce((acc, c) => acc + c.commands.length, 0);

        const activeStyleMap = {
            '1': 'Native Flow (1)',
            '2': 'List Drawer (2)',
            '3': 'Reply Pills (3)',
            '4': 'Plain Text (4)',
            '5': 'Rich Carousel (5)',
            '6': 'Rich Msg Buttons (6)',
        };

        const overviewTable = formatTableBlock([
            ['Setting', 'Active Value'],
            ['Bot Name', brand.botName],
            ['Owner', brand.ownerName],
            ['Button Style', activeStyleMap[String(cfg.BUTTON_STYLE || '1')] || 'Style 1'],
            ['Media Mode', mediaInfo.mediaMode.toUpperCase()],
            ['Commands', `${totalCmds} (${allCats.length} cats)`],
        ]);

        const sampleCode = [
            `# Quick Style & Branding Commands`,
            `${prefix}bset 5          # Rich Carousel (Video + Image)`,
            `${prefix}bset 6          # Rich Msg Buttons`,
            `${prefix}codesheet js console.log("${brand.botName}")`,
            `${prefix}settings        # Web Branding & Media Studio`,
        ].join('\n');

        const cards = [];

        // Card 1: Menu Header Video Card (when video exists)
        if (menuVideo) {
            cards.push({
                title: `${brand.botName} • Video Banner`,
                subtitle: `${brand.ownerName} • Interactive Hub`,
                video: menuVideo,
                body: brand.menuCaption || `Live Meta-style showcase with your configured Video & Image banners.`,
                footer: brand.poweredCaption || brand.caption,
                buttons: [
                    { id: `${prefix}menu`, text: '📋 Command Menu' },
                    { id: `${prefix}bset 5`, text: '🎠 Style 5 Carousel' },
                    { id: `${prefix}bset 6`, text: '✨ Style 6 Rich' },
                ],
            });
        }

        // Card 2: Menu Cover Image + Categories Card
        if (menuImage) {
            cards.push({
                title: `${brand.botName} • Image Cover`,
                subtitle: `${allCats.length} Categories • ${totalCmds} Commands`,
                image: menuImage,
                body: allCats.slice(0, 5).map((c) => `• ${c.emoji} *${c.title.replace(/\s*\(Owner Only\)/i, '')}* (${c.commands.length})`).join('\n'),
                footer: brand.caption,
                buttons: allCats.slice(0, 3).map((c) => ({
                    id: `${prefix}help ${c.key}`,
                    text: `${c.emoji} ${c.title.replace(/\s*MENU\s*/i, '').replace(/\s*\(Owner Only\)/i, '').trim()}`.slice(0, 24),
                })),
            });
        }

        // Card 3: Structured Config Data Table Sheet
        cards.push({
            title: '📊 Live Branding Sheet',
            subtitle: `Image: ${mediaInfo.hasCustomImage ? formatBytes(mediaInfo.imageSize) : 'Default'} • Video: ${mediaInfo.hasCustomVideo ? formatBytes(mediaInfo.videoSize) : 'Default'}`,
            image: menuImage || undefined,
            video: !menuImage && menuVideo ? menuVideo : undefined,
            body: overviewTable,
            footer: brand.caption,
            buttons: [
                { id: `${prefix}settings`, text: '⚙️ Web Settings' },
                { id: `${prefix}richsheet`, text: '📑 Demo Sheet' },
            ],
        });

        // Card 4: Copyable Code Sheet Card (CTA Copy only)
        cards.push({
            title: '💻 Bot Command Code Sheet',
            subtitle: 'Tap Copy Snippet below',
            image: menuImage || undefined,
            video: !menuImage && menuVideo ? menuVideo : undefined,
            body: `\`\`\`bash\n${sampleCode}\n\`\`\``,
            footer: brand.caption,
            buttons: [
                { text: '📋 Copy Snippet', copy: sampleCode },
            ],
        });

        await sendRichMenu(
            sock,
            chatId,
            {
                title: `${brand.botName} • Meta Showcase`,
                subtitle: brand.menuCaption || 'Swipe cards for Video, Image, Data Sheet & Code Snippet.',
                bodyText: brand.menuCaption || 'Swipe cards for Video, Image, Data Sheet & Code Snippet.',
                image: menuImage || undefined,
                video: menuVideo || undefined,
                mediaMode: brand.menuMediaMode,
                cards,
                footer: brand.caption,
            },
            { quoted: message }
        );
    }
);

// 2. .richsheet — Meta Table + Media + Code Rich Sheet
bot(
    {
        command: ['richsheet', 'metasheet', 'datasheet'],
        menuCommands: ['richsheet'],
        description: 'Generate a Meta-style Rich Sheet with media, data table & code block',
        category: 'tools',
    },
    async (sock, chatId, message, args) => {
        const sessionNum = sock?._sessionNumber || null;
        await menuMediaService.restoreCustomMenuMediaFromSupabase(sessionNum).catch(() => {});

        const prefix = extractPrefix(message);
        const brand = getBotBranding(sessionNum);
        const menuImage = menuMediaService.getMenuImageBuffer(sessionNum);
        const menuVideo = menuMediaService.getMenuVideoBuffer(sessionNum);
        const mediaInfo = menuMediaService.getMenuMediaInfo(sessionNum);

        const rawAfterCmd = extractRawInput(message).replace(/^[.!#/@]?(?:richsheet|metasheet|datasheet)\b/i, '').trim();

        // Optional custom pipe/semicolon sheet syntax: .richsheet Sheet Title | Col1, Col2; Val1, Val2
        if (rawAfterCmd && rawAfterCmd.includes(';')) {
            const [headPart, ...restRows] = rawAfterCmd.split(';');
            let customTitle = `${brand.botName} • Data Sheet`;
            let headerRow = headPart.trim();
            if (headerRow.includes('|')) {
                const pipeIdx = headerRow.indexOf('|');
                customTitle = headerRow.slice(0, pipeIdx).trim() || customTitle;
                headerRow = headerRow.slice(pipeIdx + 1).trim();
            }
            const parsedTable = [headerRow, ...restRows]
                .map((rowStr) => rowStr.split(',').map((cell) => cell.trim()).filter(Boolean))
                .filter((row) => row.length > 0);

            await sendRichSheet(
                sock,
                chatId,
                {
                    title: customTitle.slice(0, 60),
                    subtitle: `${brand.ownerName} • Custom Rich Sheet`,
                    footer: brand.caption,
                    image: brand.menuMediaMode !== 'video' ? menuImage : undefined,
                    video: brand.menuMediaMode !== 'image' ? menuVideo : undefined,
                    table: parsedTable,
                    suggest: [`${prefix}metamenu`, `${prefix}menu`],
                },
                { quoted: message }
            );
            return;
        }

        const customTopic = args.join(' ').trim();
        const cfg = loadConfig(sessionNum);
        const tableRows = [
            ['Property', 'Status', 'Detail'],
            ['Identity', brand.botName, brand.ownerName],
            ['Image Asset', mediaInfo.hasCustomImage ? 'Custom' : 'Default', formatBytes(mediaInfo.imageSize || mediaInfo.defaultImageSize)],
            ['Video Asset', mediaInfo.hasCustomVideo ? 'Custom' : 'Default', formatBytes(mediaInfo.videoSize || mediaInfo.defaultVideoSize)],
            ['Media Mode', mediaInfo.mediaMode.toUpperCase(), `Style ${cfg.BUTTON_STYLE || '1'}`],
        ];

        const snippetCode = [
            `const rich = new conn.AIRich(conn);`,
            `rich.setTitle("${customTopic || brand.botName}")`,
            `    .addVideo(menuVideo).addImage(menuImage)`,
            `    .addTable([["Key", "Value"], ["Mode", "${mediaInfo.mediaMode}"]])`,
            `    .addCode("js", "console.log('${brand.botName}')");`,
            `await rich.send(chatId);`,
        ].join('\n');

        await sendRichSheet(
            sock,
            chatId,
            {
                title: customTopic ? customTopic.slice(0, 60) : `${brand.botName} • Rich Sheet`,
                subtitle: 'Meta Image, Video, Table & Code Sheet',
                text: customTopic
                    ? `*${customTopic}* — Structured multimodal summary.`
                    : `Tip: Send \`${prefix}richsheet Title | Item, Price; Laptop, ₨ 140,000; Phone, ₨ 65,000\` to generate custom tables.`,
                footer: brand.caption,
                image: brand.menuMediaMode !== 'video' ? menuImage : undefined,
                video: brand.menuMediaMode !== 'image' ? menuVideo : undefined,
                table: tableRows,
                language: 'javascript',
                code: snippetCode,
                copyLabel: '📋 Copy Code',
                suggest: [
                    { id: `${prefix}metamenu`, text: '✨ Meta Showcase' },
                    { id: `${prefix}codesheet`, text: '💻 Code Sheet' },
                    { id: `${prefix}menu`, text: '📋 Main Menu' },
                ],
            },
            { quoted: message }
        );
    }
);

// 3. .codesheet — Formatted Code Block Card with Copy Code CTA
bot(
    {
        command: ['codesheet', 'codecard', 'snippet'],
        menuCommands: ['codesheet'],
        description: 'Render a Meta-style formatted Code Sheet card with Copy Code button',
        category: 'tools',
    },
    async (sock, chatId, message) => {
        const sessionNum = sock?._sessionNumber || null;
        await menuMediaService.restoreCustomMenuMediaFromSupabase(sessionNum).catch(() => {});

        const brand = getBotBranding(sessionNum);
        const menuImage = menuMediaService.getMenuImageBuffer(sessionNum);
        const menuVideo = menuMediaService.getMenuVideoBuffer(sessionNum);
        const preferVideo = brand.menuMediaMode === 'video' && Boolean(menuVideo);

        const rawAfterCmd = extractRawInput(message).replace(/^[.!#/@]?(?:codesheet|codecard|snippet)\b/i, '').trim();

        let lang = 'javascript';
        let codeBody = '';

        if (!rawAfterCmd) {
            codeBody = [
                `// ${brand.botName} — Meta Sheet & Branding Config`,
                `export const botBranding = {`,
                `  botName: "${brand.botName}",`,
                `  owner: "${brand.ownerName}",`,
                `  mediaMode: "${brand.menuMediaMode}",`,
                `  caption: "${brand.caption}",`,
                `};`,
            ].join('\n');
        } else {
            const firstSpace = rawAfterCmd.indexOf(' ');
            const firstNewline = rawAfterCmd.indexOf('\n');
            const splitIdx = firstNewline >= 0 && (firstSpace < 0 || firstNewline < firstSpace) ? firstNewline : firstSpace;
            const firstToken = splitIdx > 0 ? rawAfterCmd.slice(0, splitIdx).trim().toLowerCase() : '';
            const knownLangs = new Set(['js', 'javascript', 'ts', 'typescript', 'py', 'python', 'bash', 'sh', 'json', 'html', 'css', 'sql', 'php', 'go', 'java', 'cpp', 'c']);
            if (firstToken && knownLangs.has(firstToken) && rawAfterCmd.slice(splitIdx + 1).trim()) {
                lang = firstToken;
                codeBody = rawAfterCmd.slice(splitIdx + 1).trim();
            } else {
                codeBody = rawAfterCmd;
            }
        }

        const { sendButtonMessage } = require('../lib/buttonHelper');
        const cleanupLoader = await playTypewriterLoader(sock, chatId, {
            title: `Code Sheet • ${lang.toUpperCase()}`,
            subtitle: 'Formatting copyable code snippet…',
            kind: 'code',
            quoted: message,
        });
        try {
            await sendButtonMessage(
                sock,
                chatId,
                {
                    forceStyle: '6',
                    forceButtons: true,
                    singleMessage: true,
                    image: preferVideo ? undefined : (menuImage || undefined),
                    video: preferVideo ? menuVideo : undefined,
                    preferVideo,
                    mediaMode: brand.menuMediaMode,
                    title: `💻 Code Sheet • ${lang.toUpperCase()}`,
                    subtitle: `${brand.botName} • Copyable Snippet`,
                    text: `\`\`\`${lang}\n${codeBody.slice(0, 1500)}\n\`\`\``,
                    compactText: `\`\`\`${lang}\n${codeBody.slice(0, 1500)}\n\`\`\``,
                    footer: brand.caption,
                    buttons: [
                        { text: '📋 Copy Code', copy: codeBody.slice(0, 1500) },
                    ],
                    _skipAutoCaption: true,
                },
                { quoted: message }
            );
        } finally {
            await cleanupLoader();
        }
    }
);
