'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const store = require('../lib/webDeploy/store');
const vercel = require('../lib/webDeploy/vercelService');
const { rewriteOutfitsTemplateFiles } = require('../lib/webDeploy/outfitsRewriter');
const {
    startOutfitsWizard,
    handlePendingOutfitsWizardMessage,
    _sessions,
    _senderCooldowns,
} = require('../lib/webDeploy/outfitsWizard');

function makeMockSock() {
    const sent = [];
    let counter = 1;
    return {
        sent,
        async sendMessage(jid, content, opts) {
            const id = `OF_${counter++}`;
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

test('built-in Outfits Store template is registered and backed by ZahidAshiqusa/Cwf', () => {
    const all = store.listTemplates({ onlyEnabled: true });
    const tpl = all.find((t) => t.id === 'tpl_outfits_cwf');
    assert.ok(tpl, 'Expected built-in Outfits Store template in listTemplates()');
    assert.equal(tpl.sourceRepo, 'ZahidAshiqusa/Cwf');
    assert.equal(tpl.framework, 'nextjs');
    assert.equal(tpl.wizardType, 'outfits');
    assert.equal(store.getTemplate('outfits-store').id, 'tpl_outfits_cwf');
});

test('outfitsRewriter rebrands Preloader, layout, store.json, seed.ts while preserving whatsappNumber and identifiers', () => {
    const sampleFiles = [
        {
            path: 'data/store.json',
            content: Buffer.from(JSON.stringify({
                settings: {
                    brandName: 'SB Outfit',
                    brandSubtitle: 'HASILPUR',
                    tagline: "Winter '26 · SB Outfit",
                    announcementText: 'FREE DELIVERY ACROSS HASILPUR',
                    heroDescription: 'Delivered across Hasilpur.',
                    whatsappNumber: '03219876543',
                    instagramHandle: '@sboutfit.hasilpur',
                    storeCity: 'Hasilpur',
                    storeAddress: 'Main Baldia Road, Hasilpur, Punjab',
                    customerCountLabel: '1,400+ Hasilpur orders',
                    enablePreloader: true,
                },
                products: [
                    { name: 'Hasilpur Parka', slug: 'hasilpur-edition-down-parka', description: 'Crafted in Hasilpur' },
                ],
            })),
        },
        {
            path: 'components/storefront/Preloader.tsx',
            content: Buffer.from(
                `const BRAND_LETTERS = 'SB Outfit'.split('');\n` +
                `<div aria-label="Loading SBOutfit Hasilpur">\n` +
                `<p>Hasilpur Atelier</p>\n` +
                `</div>\n`
            ),
        },
        {
            path: 'app/layout.tsx',
            content: Buffer.from(
                `export const metadata = {\n` +
                `  title: "SBOutfit Hasilpur — Winter '26",\n` +
                `  description: "Free delivery across Hasilpur.",\n` +
                `};\n`
            ),
        },
        {
            path: 'lib/server/auth.ts',
            content: Buffer.from(`globalThis.__sbOutfitSessionSecret = 'keep';`),
        },
        {
            path: 'lib/server/seed.ts',
            content: Buffer.from(
                `brandName: 'SB Outfit',\n` +
                `brandSubtitle: 'HASILPUR',\n` +
                `whatsappNumber: '03219876543',\n` +
                `storeCity: 'Hasilpur',\n` +
                `instagramHandle: '@sboutfit.hasilpur',\n`
            ),
        },
    ];

    const res = rewriteOutfitsTemplateFiles(sampleFiles, {
        siteName: "Ali's Royal Wear",
        location: 'Lahore',
    });

    const byPath = new Map(res.files.map((f) => [f.path, f.content.toString('utf8')]));
    const storeJson = JSON.parse(byPath.get('data/store.json'));
    const preloader = byPath.get('components/storefront/Preloader.tsx');
    const layout = byPath.get('app/layout.tsx');
    const auth = byPath.get('lib/server/auth.ts');
    const seed = byPath.get('lib/server/seed.ts');

    // Brand & location updated everywhere
    assert.equal(storeJson.settings.brandName, "Ali's Royal Wear");
    assert.equal(storeJson.settings.brandSubtitle, 'LAHORE');
    assert.equal(storeJson.settings.storeCity, 'Lahore');
    assert.equal(storeJson.settings.whatsappNumber, '03219876543', 'whatsappNumber MUST stay identical');
    assert.equal(res.preservedWhatsapp, '03219876543');

    // Loading curtain Preloader updated with escaped single quote
    assert.ok(preloader.includes("const BRAND_LETTERS = 'Ali\\'s Royal Wear'.split('');"));
    assert.ok(preloader.includes('aria-label="Loading Ali\'s Royal Wear Lahore"'));
    assert.ok(preloader.includes('Lahore Atelier'));

    // Layout title & description updated
    assert.ok(layout.includes("Ali's Royal Wear Lahore"));
    assert.ok(layout.includes('Lahore'));

    // Internal JS identifier MUST NOT be corrupted
    assert.ok(auth.includes('__sbOutfitSessionSecret'));

    // Seed preserves whatsappNumber & escapes apostrophe cleanly
    assert.ok(seed.includes("whatsappNumber: '03219876543'"));
    assert.ok(seed.includes("brandName: 'Ali\\'s Royal Wear'"));
    assert.ok(seed.includes("storeCity: 'Lahore'"));
});

test('vercelService.setProjectEnvVars rejects invalid keys safely', async () => {
    await assert.rejects(
        () => vercel.setProjectEnvVars('prj_1', [{ key: 'bad-key', value: 'x' }]),
        /Invalid environment variable key/
    );
});

test('4-step Outfits wizard enforces group quote safety, pushes encrypted Vercel env vars, returns URLs & credentials, and wipes password', async () => {
    _sessions.clear();
    _senderCooldowns.clear();

    const sock = makeMockSock();
    const groupJid = '120363000000000000@g.us';
    const user = '923001234567@s.whatsapp.net';

    await startOutfitsWizard(sock, groupJid, makeTextMsg(groupJid, '.outfits', { participant: user }));
    assert.equal(_sessions.size, 1);

    // Unquoted bystander message in group must be ignored
    const q1 = sock.sent[sock.sent.length - 1].id;
    assert.equal(await handlePendingOutfitsWizardMessage(sock, makeTextMsg(groupJid, 'random noise', { participant: user })), false);

    // Step 1: Website Name
    assert.equal(await handlePendingOutfitsWizardMessage(sock, makeTextMsg(groupJid, 'Royal Wear', { participant: user, quotedStanzaId: q1 })), true);
    const q2 = sock.sent[sock.sent.length - 1].id;

    // Step 2: Location
    assert.equal(await handlePendingOutfitsWizardMessage(sock, makeTextMsg(groupJid, 'Lahore', { participant: user, quotedStanzaId: q2 })), true);
    const q3 = sock.sent[sock.sent.length - 1].id;

    // Step 3: Admin Username
    assert.equal(await handlePendingOutfitsWizardMessage(sock, makeTextMsg(groupJid, 'royaladmin', { participant: user, quotedStanzaId: q3 })), true);
    const q4 = sock.sent[sock.sent.length - 1].id;

    let capturedEnv = null;
    let pushedFiles = null;
    const mockDeps = {
        bypassCooldown: true,
        pollIntervalMs: 10,
        github: {
            getGitHubToken: () => 'ghp_test',
            getAuthenticatedOwner: async () => ({ login: 'zaid-owner' }),
            fetchGitHubTemplateFiles: async () => ({
                branch: 'main',
                files: [
                    {
                        path: 'data/store.json',
                        content: Buffer.from(JSON.stringify({
                            settings: {
                                brandName: 'SB Outfit',
                                brandSubtitle: 'HASILPUR',
                                storeCity: 'Hasilpur',
                                whatsappNumber: '03000000000',
                            },
                        })),
                    },
                    {
                        path: 'components/storefront/Preloader.tsx',
                        content: Buffer.from(`const BRAND_LETTERS = 'SB Outfit'.split('');\naria-label="Loading SBOutfit Hasilpur"\nHasilpur Atelier`),
                    },
                ],
            }),
            createOwnerRepository: async ({ name }) => ({
                owner: 'zaid-owner',
                repo: name,
                fullName: `zaid-owner/${name}`,
                htmlUrl: `https://github.com/zaid-owner/${name}`,
                defaultBranch: 'main',
            }),
            pushFilesAtomically: async ({ files }) => {
                pushedFiles = files;
                return { commitSha: 'def456', filesUploaded: files.length };
            },
        },
        vercel: {
            getVercelToken: () => 'vercel_test',
            checkProjectAvailability: async (slug) => ({ available: slug !== 'royal-wear' }),
            createLinkedProject: async ({ name }) => ({
                projectId: 'prj_outfits_1',
                name,
                repoId: 777,
                defaultDomain: `https://${name}.vercel.app`,
            }),
            setProjectEnvVars: async (projectId, vars) => {
                capturedEnv = { projectId, vars };
                return { count: vars.length };
            },
            triggerGitHubDeployment: async ({ projectName }) => ({
                deploymentId: 'dpl_outfits_1',
                url: `https://${projectName}.vercel.app`,
            }),
            waitForDeploymentReady: async () => ({ state: 'READY', url: 'https://royal-wear-2.vercel.app' }),
        },
    };

    // Step 4: Admin Password -> triggers instant deploy
    assert.equal(
        await handlePendingOutfitsWizardMessage(
            sock,
            makeTextMsg(groupJid, 'StrongPass123!', { participant: user, quotedStanzaId: q4 }),
            mockDeps
        ),
        true
    );

    // Password & secrets pushed only via encrypted Vercel env vars, never in GitHub files
    assert.ok(capturedEnv);
    assert.equal(capturedEnv.projectId, 'prj_outfits_1');
    const envMap = new Map(capturedEnv.vars.map((v) => [v.key, v]));
    assert.equal(envMap.get('ADMIN_USERNAME').value, 'royaladmin');
    assert.equal(envMap.get('ADMIN_USERNAME').type, 'encrypted');
    assert.equal(envMap.get('ADMIN_PASSWORD').value, 'StrongPass123!');
    assert.equal(envMap.get('ADMIN_PASSWORD').type, 'encrypted');
    assert.ok(envMap.get('SESSION_SECRET').value.length >= 32);

    const storeOut = JSON.parse(pushedFiles.find((f) => f.path === 'data/store.json').content.toString('utf8'));
    assert.equal(storeOut.settings.brandName, 'Royal Wear');
    assert.equal(storeOut.settings.storeCity, 'Lahore');
    assert.equal(storeOut.settings.whatsappNumber, '03000000000');

    // Final WhatsApp message returns Web URL, Admin URL, Username, Password, GitHub Repo
    const finalMsg = sock.sent[sock.sent.length - 1].content.text;
    assert.ok(finalMsg.includes('https://royal-wear-2.vercel.app'));
    assert.ok(finalMsg.includes('https://royal-wear-2.vercel.app/admin'));
    assert.ok(finalMsg.includes('royaladmin'));
    assert.ok(finalMsg.includes('StrongPass123!'));
    assert.ok(finalMsg.includes('https://github.com/zaid-owner/royal-wear-2'));
    assert.ok(finalMsg.includes('03000000000'));
    assert.equal(_sessions.size, 0, 'Session and password must be wiped immediately');
});
