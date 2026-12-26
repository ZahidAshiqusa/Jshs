'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const AdmZip = require('adm-zip');

const store = require('../lib/cvBuilder/store');
const { generateCvPdfBuffer, sanitizePdfFilename } = require('../lib/cvBuilder/pdfRenderer');
const {
    CV_STEPS,
    handlePendingCvBuilderMessage,
    normalizePhoneDisplay,
    isValidEmail,
    _sessions,
} = require('../lib/cvBuilder/session');

function makeMockSock() {
    const sent = [];
    let counter = 1;
    return {
        sent,
        async sendMessage(jid, content, opts) {
            const id = `MSG_${counter++}`;
            sent.push({ jid, content, opts, id });
            return { key: { id, remoteJid: jid, fromMe: true } };
        },
    };
}

function makeTextMsg(remoteJid, text, { participant, quotedStanzaId } = {}) {
    return {
        key: { id: `IN_${Math.random().toString(36).slice(2, 8)}`, remoteJid, participant, fromMe: false },
        message: quotedStanzaId
            ? { extendedTextMessage: { text, contextInfo: { stanzaId: quotedStanzaId } } }
            : { conversation: text },
    };
}

test('built-in CV styles include all 6 layouts with readable preview images', () => {
    const styles = store.listAllStyles({ includeDisabled: false });
    assert.ok(styles.length >= 6);
    const layouts = new Set(styles.map((s) => s.layout));
    for (const required of ['sidebar', 'classic', 'accent', 'minimal', 'corporate', 'tech']) {
        assert.ok(layouts.has(required), `missing layout ${required}`);
    }
    for (const s of styles.filter((x) => x.source === 'builtin')) {
        const buf = store.getStylePreviewBuffer(s);
        assert.ok(Buffer.isBuffer(buf) && buf.length > 5000, `missing preview for ${s.id}`);
    }
});

test('ZIP style importer blocks Zip Slip traversal and imports valid manifest packs cleanly', () => {
    assert.throws(() => store.validateSafeZipEntryName('styles/../../evil.png'), /traversal/i);
    assert.throws(() => store.validateSafeZipEntryName('/etc/passwd'), /absolute/i);

    // Crafted archive with mutated Zip Slip entry name
    const evilZip = new AdmZip();
    evilZip.addFile('safe.png', Buffer.from([1, 2, 3, 4]));
    evilZip.getEntries()[0].entryName = 'styles/../../escape.png';
    assert.throws(() => store.importStylesFromZipBuffer(evilZip.toBuffer(), 'evil.zip'), /traversal/i);

    // Valid manifest pack
    const validZip = new AdmZip();
    const manifest = {
        styles: [
            {
                id: 'royal-burgundy',
                name: 'Royal Burgundy',
                tagline: 'Deep burgundy executive resume',
                layout: 'sidebar',
                colors: { primary: '#5B1A2B', accent: '#D4AF37' },
                preview: 'royal.jpg',
            },
        ],
    };
    const sampleImg = store.getStylePreviewBuffer(store.BUILTIN_STYLES[0]);
    validZip.addFile('styles.json', Buffer.from(JSON.stringify(manifest)));
    validZip.addFile('royal.jpg', sampleImg);

    const { pack, addedStyles } = store.importStylesFromZipBuffer(validZip.toBuffer(), 'royal-pack.zip');
    assert.equal(addedStyles.length, 1);
    assert.equal(addedStyles[0].colors.primary, '#5B1A2B');
    assert.ok(store.getStylePreviewBuffer(addedStyles[0]).length > 5000);

    // Cleanup test pack
    assert.equal(store.removeStylePack(pack.id), true);
    assert.equal(store.getStyleById(addedStyles[0].id), null);
});

test('pure-JS A4 PDF renderer creates valid %PDF- documents for all 6 layouts', async () => {
    assert.equal(sanitizePdfFilename('Zaid Ashiq / Eng.'), 'Zaid-Ashiq-Eng-CV.pdf');
    const photo = store.getStylePreviewBuffer(store.BUILTIN_STYLES[0]);
    const sampleData = {
        name: 'Zaid Ashiq',
        title: 'Senior Full-Stack Engineer',
        phone: '+92 300 1234567',
        email: 'zaid.ashiq@example.com',
        address: 'Lahore, Pakistan',
        summary: 'Experienced engineer delivering scalable web apps, APIs, and automation systems.',
        education: 'BS Computer Science, FAST-NUCES (2018-2022); FSc Pre-Engineering (2016-2018)',
        experience: Array.from({ length: 10 }, (_, i) => `Role ${i + 1}: Built production feature set ${i + 1} improving throughput and reliability across cloud services.`).join('\n'),
        skills: 'JavaScript, TypeScript, Node.js, React, PostgreSQL, Docker, AWS, UI/UX',
        languages: 'English (Fluent), Urdu (Native)',
        certifications: 'AWS Certified Developer; Google UX Design',
        references: 'Available upon request',
        photoBuffer: photo,
    };

    for (const style of store.BUILTIN_STYLES) {
        const pdf = await generateCvPdfBuffer(style, sampleData);
        assert.ok(Buffer.isBuffer(pdf) && pdf.length > 2500, `PDF too small for ${style.id}`);
        assert.equal(pdf.subarray(0, 5).toString('ascii'), '%PDF-', `invalid PDF header for ${style.id}`);
    }
});

test('full DM flow validates phone/email, skips optional fields, generates PDF, and clears session', async () => {
    _sessions.clear();
    assert.equal(normalizePhoneDisplay('03001234567'), '+92 300 1234567');
    assert.equal(normalizePhoneDisplay('+1 555 010 9999'), '+15550109999');
    assert.equal(normalizePhoneDisplay('12'), null);
    assert.equal(isValidEmail('zaid@example.com'), true);
    assert.equal(isValidEmail('bad-email'), false);

    const sock = makeMockSock();
    const chatId = '923001112222@s.whatsapp.net';

    // Choose style
    assert.equal(await handlePendingCvBuilderMessage(sock, makeTextMsg(chatId, '.cvstyle_modern-executive')), true);
    const getLastNonce = () => {
        const last = sock.sent[sock.sent.length - 1];
        const btns = last?.content?.interactive?.nativeFlow?.buttons || [];
        const skipOrCancel = btns.find((b) => /\.cv(skip|cancel)_/.test(b.id));
        return skipOrCancel.id.split('_')[1];
    };

    // Step 0: photo -> Skip
    await handlePendingCvBuilderMessage(sock, makeTextMsg(chatId, `.cvskip_${getLastNonce()}`));
    // Step 1: name
    await handlePendingCvBuilderMessage(sock, makeTextMsg(chatId, 'Zaid Ashiq'));
    // Step 2: phone
    await handlePendingCvBuilderMessage(sock, makeTextMsg(chatId, '03001234567'));

    // Skip remaining optional steps (3 .. CV_STEPS.length - 1)
    for (let i = 3; i < CV_STEPS.length; i++) {
        await handlePendingCvBuilderMessage(sock, makeTextMsg(chatId, `.cvskip_${getLastNonce()}`));
    }

    const pdfMsg = sock.sent.find((m) => m.content?.mimetype === 'application/pdf');
    assert.ok(pdfMsg, 'Expected generated PDF document to be sent');
    assert.equal(pdfMsg.content.fileName, 'Zaid-Ashiq-CV.pdf');
    assert.equal(pdfMsg.content.document.subarray(0, 5).toString('ascii'), '%PDF-');
    assert.equal(_sessions.size, 0, 'Session must be cleared after PDF delivery');
});

test('group chats strictly require quoting active prompt card and cancel clears session', async () => {
    _sessions.clear();
    const sock = makeMockSock();
    const groupJid = '120363000000000000@g.us';
    const userA = '923001111111@s.whatsapp.net';

    await handlePendingCvBuilderMessage(sock, makeTextMsg(groupJid, '.cvstyle_classic-serif', { participant: userA }));
    const promptId = sock.sent[sock.sent.length - 1].id;
    const cancelBtn = sock.sent[sock.sent.length - 1].content.interactive.nativeFlow.buttons.find((b) => b.id.startsWith('.cvcancel_'));

    // Unquoted message in group must be ignored
    assert.equal(await handlePendingCvBuilderMessage(sock, makeTextMsg(groupJid, 'random chat', { participant: userA })), false);
    assert.equal(_sessions.size, 1);

    // Quoted skip advances step
    const skipBtn = sock.sent[sock.sent.length - 1].content.interactive.nativeFlow.buttons.find((b) => b.id.startsWith('.cvskip_'));
    assert.equal(await handlePendingCvBuilderMessage(sock, makeTextMsg(groupJid, skipBtn.id, { participant: userA, quotedStanzaId: promptId })), true);

    // Cancel clears session
    const nextCancel = sock.sent[sock.sent.length - 1].content.interactive.nativeFlow.buttons.find((b) => b.id.startsWith('.cvcancel_'));
    assert.equal(await handlePendingCvBuilderMessage(sock, makeTextMsg(groupJid, nextCancel.id, { participant: userA })), true);
    assert.equal(_sessions.size, 0);
    assert.ok(cancelBtn);
});

test('Web CV builder generates <full-name>199 slugs, escapes XSS, matches all 6 style layouts, and enforces CSP', () => {
    const {
        buildWebCvSlugCandidates,
        buildWebCvFiles,
    } = require('../lib/cvBuilder/webCvBuilder');

    const slugs = buildWebCvSlugCandidates('Zaid Ashiq');
    assert.equal(slugs[0], 'zaid-ashiq199');
    assert.equal(slugs[1], 'zaid-ashiq199-2');

    const photo = store.getStylePreviewBuffer(store.BUILTIN_STYLES[0]);
    for (const style of store.BUILTIN_STYLES) {
        const files = buildWebCvFiles({
            style,
            slug: 'zaid-ashiq199',
            repoFullName: 'owner/zaid-ashiq199',
            formData: {
                name: 'Zaid <script>alert(1)</script> Ashiq',
                title: 'Senior Engineer',
                phone: '+92 300 1234567',
                email: 'zaid@example.com',
                address: 'Lahore',
                summary: 'Focused on <b>scalable</b> web platforms.',
                skills: 'Node.js, React, PostgreSQL',
                experience: 'Lead Engineer at Acme',
                education: 'BS CS',
                languages: 'English, Urdu',
                certifications: 'AWS Solutions Architect',
                references: 'Available upon request',
                photoBuffer: photo,
            },
        });
        const byPath = new Map(files.map((f) => [f.path, f.content.toString('utf8')]));
        const html = byPath.get('index.html');
        const css = byPath.get('styles.css');
        const vercelCfg = JSON.parse(byPath.get('vercel.json'));

        assert.ok(html.includes('&lt;script&gt;alert(1)&lt;&#x2F;script&gt;'), `XSS must be escaped for ${style.id}`);
        assert.ok(!html.includes('<script>alert(1)'), `raw script tag forbidden for ${style.id}`);
        assert.ok(html.includes('./avatar.jpg'), `photo reference missing for ${style.id}`);
        assert.ok(css.includes(style.colors.primary), `style primary color missing for ${style.id}`);
        assert.ok(byPath.has('app.js'));
        assert.ok(vercelCfg.headers[0].headers.some((h) => h.key === 'Content-Security-Policy'));
    }
});

test('post-PDF offer card offers Create Web CV / No Thanks, blocks unauthorized clicks, handles collisions & missing tokens cleanly', async () => {
    const {
        registerPendingWebCv,
        publishPendingWebCv,
        dismissPendingWebCv,
        _pendingSnapshots,
        _senderCooldowns,
    } = require('../lib/cvBuilder/webCvPublisher');

    _pendingSnapshots.clear();
    _senderCooldowns.clear();

    const sock = makeMockSock();
    const chatId = '923001112222@s.whatsapp.net';

    // After finishing PDF, Web CV offer is registered & dismissable
    const offerA = await registerPendingWebCv({
        chatId,
        senderKey: '923001112222',
        styleId: 'clean-tech',
        formData: { name: 'Zaid Ashiq', phone: '+92 300 1234567', skills: 'Node.js' },
    });
    assert.equal(offerA.previewDomain, 'zaid-ashiq199.vercel.app');
    assert.equal(dismissPendingWebCv(chatId, 'intruder', offerA.nonce).reason, 'sender_mismatch');
    assert.equal(dismissPendingWebCv(chatId, '923001112222', offerA.nonce).ok, true);
    assert.equal(_pendingSnapshots.size, 0);

    // Missing tokens safely reported
    const offerB = await registerPendingWebCv({
        chatId,
        senderKey: '923001112222',
        styleId: 'modern-executive',
        formData: { name: 'Zaid Ashiq', phone: '+92 300 1234567' },
    });
    const missingRes = await publishPendingWebCv(sock, chatId, '923001112222', offerB.nonce, null, {
        bypassCooldown: true,
        github: { getGitHubToken: () => '' },
        vercel: { getVercelToken: () => '' },
    });
    assert.equal(missingRes.reason, 'missing_tokens');

    // Mock successful deployment with zaid-ashiq199 already taken -> resolves to zaid-ashiq199-2
    let pushedFiles = null;
    const mockGh = {
        getGitHubToken: () => 'ghp_test_token',
        getAuthenticatedOwner: async () => ({ login: 'zaid-owner' }),
        createOwnerRepository: async ({ name }) => ({
            owner: 'zaid-owner',
            repo: name,
            fullName: `zaid-owner/${name}`,
            htmlUrl: `https://github.com/zaid-owner/${name}`,
            defaultBranch: 'main',
        }),
        pushFilesAtomically: async ({ files }) => {
            pushedFiles = files;
            return { commitSha: 'abc123', filesUploaded: files.length };
        },
    };
    const mockVc = {
        getVercelToken: () => 'vercel_test_token',
        checkProjectAvailability: async (slug) => (
            slug === 'zaid-ashiq199' ? { available: false } : { available: true }
        ),
        createLinkedProject: async ({ name }) => ({
            projectId: 'prj_123',
            name,
            repoId: 999,
            defaultDomain: `https://${name}.vercel.app`,
        }),
        triggerGitHubDeployment: async ({ projectName }) => ({
            deploymentId: 'dpl_123',
            url: `https://${projectName}.vercel.app`,
            readyState: 'QUEUED',
        }),
        waitForDeploymentReady: async () => ({
            state: 'READY',
            url: 'https://zaid-ashiq199-2.vercel.app',
        }),
    };

    const okRes = await publishPendingWebCv(sock, chatId, '923001112222', offerB.nonce, null, {
        bypassCooldown: true,
        github: mockGh,
        vercel: mockVc,
        pollIntervalMs: 10,
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.slug, 'zaid-ashiq199-2');
    assert.equal(okRes.liveUrl, 'https://zaid-ashiq199-2.vercel.app');
    assert.equal(okRes.githubRepoUrl, 'https://github.com/zaid-owner/zaid-ashiq199-2');
    assert.ok(Array.isArray(pushedFiles) && pushedFiles.length >= 5);
    assert.equal(_pendingSnapshots.size, 0, 'Snapshot must be purged after publish');
});

