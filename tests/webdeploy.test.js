'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const AdmZip = require('adm-zip');

function loadIsolatedStore(tmpDir) {
    process.env.DATA_DIR = tmpDir;
    delete process.env.RAILWAY_VOLUME_MOUNT_PATH;
    const paths = [
        '../lib/storagePaths',
        '../lib/webDeploy/store',
        '../lib/webDeploy/githubService',
        '../lib/webDeploy/vercelService',
    ];
    for (const p of paths) {
        delete require.cache[require.resolve(p)];
    }
    return {
        store: require('../lib/webDeploy/store'),
        github: require('../lib/webDeploy/githubService'),
        vercel: require('../lib/webDeploy/vercelService'),
    };
}

test('webDeploy store: validates slugs, GitHub URLs, safe ZIP extraction, Zip Slip protection, and atomic transitions', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zaid-webdeploy-'));
    const prevDataDir = process.env.DATA_DIR;
    const prevVol = process.env.RAILWAY_VOLUME_MOUNT_PATH;

    try {
        const { store } = loadIsolatedStore(tmpDir);

        // Slug validation
        const okSlug = store.validateSiteSlug('Ali Coffee Shop!');
        assert.equal(okSlug.ok, true);
        assert.equal(okSlug.slug, 'ali-coffee-shop');
        assert.equal(okSlug.targetDomain, 'ali-coffee-shop.vercel.app');

        assert.equal(store.validateSiteSlug('a').ok, false);
        assert.equal(store.validateSiteSlug('admin').ok, false);

        // Strict GitHub URL allowlist
        assert.deepEqual(store.parseGitHubRepoUrl('https://github.com/zaidltd/portfolio-starter'), {
            owner: 'zaidltd',
            repo: 'portfolio-starter',
            fullName: 'zaidltd/portfolio-starter',
            url: 'https://github.com/zaidltd/portfolio-starter',
        });
        assert.equal(store.parseGitHubRepoUrl('https://gitlab.com/zaid/site'), null);
        assert.equal(store.parseGitHubRepoUrl('https://user:pass@github.com/zaid/site'), null);
        assert.equal(store.parseGitHubRepoUrl('javascript:alert(1)'), null);
        assert.equal(store.parseGitHubRepoUrl('http://127.0.0.1/zaid/site'), null);

        // Starts with only the built-in Outfits Store template (0 custom templates)
        assert.equal(store.listTemplates().filter((t) => !t.builtIn).length, 0);
        assert.equal(store.listTemplates().some((t) => t.id === 'tpl_outfits_cwf'), true);

        // GitHub template CRUD
        const ghTpl = store.addGitHubTemplate({
            name: 'Agency Starter',
            description: 'Modern landing template',
            repoUrl: 'https://github.com/zaidltd/agency-starter',
            branch: 'main',
        });
        assert.equal(ghTpl.sourceType, 'github');
        assert.equal(ghTpl.sourceRepo, 'zaidltd/agency-starter');
        assert.equal(store.listTemplates().filter((t) => !t.builtIn).length, 1);

        // Safe ZIP template extraction (wrapper folder stripped, .env & node_modules skipped, Vite detected)
        const zip = new AdmZip();
        zip.addFile(
            'my-site/package.json',
            Buffer.from(JSON.stringify({ name: 'demo', devDependencies: { vite: '^6.0.0' } }))
        );
        zip.addFile('my-site/index.html', Buffer.from('<h1>{{SITE_NAME}}</h1>'));
        zip.addFile('my-site/.env', Buffer.from('SECRET=should_not_copy'));
        zip.addFile('my-site/node_modules/pkg/index.js', Buffer.from('ignored'));
        const zipPath = path.join(tmpDir, 'template.zip');
        zip.writeZip(zipPath);

        const zipTpl = store.addZipTemplate({
            name: 'Cafe Vite',
            description: 'Fast cafe landing page',
            zipFilePath: zipPath,
        });
        assert.equal(zipTpl.sourceType, 'zip');
        assert.equal(zipTpl.framework, 'vite');
        assert.equal(zipTpl.fileCount, 2);
        const extractedFiles = store.readZipTemplateFiles(zipTpl);
        assert.deepEqual(extractedFiles.map((f) => f.path).sort(), ['index.html', 'package.json']);

        // Zip Slip attempt must fail cleanly
        const evilZip = new AdmZip();
        evilZip.addFile('placeholder.txt', Buffer.from('bad'));
        evilZip.getEntries()[0].entryName = 'pkg/../../escape.txt';
        const evilZipPath = path.join(tmpDir, 'evil.zip');
        evilZip.writeZip(evilZipPath);
        assert.throws(() => {
            store.addZipTemplate({ name: 'Evil Zip', zipFilePath: evilZipPath });
        });

        // Atomic approval transition prevents double-deploy
        const reqRec = store.createDeployRequest({
            templateId: zipTpl.id,
            templateName: zipTpl.name,
            siteName: 'Ali Coffee Shop',
            siteSlug: 'ali-coffee-shop',
            requesterJid: '923001112233@s.whatsapp.net',
            requesterNumber: '923001112233',
        });
        assert.equal(reqRec.status, 'pending_approval');

        const firstLock = store.tryTransitionRequestStatus(reqRec.id, 'pending_approval', 'deploying');
        assert.equal(firstLock.ok, true);
        const secondLock = store.tryTransitionRequestStatus(reqRec.id, 'pending_approval', 'deploying');
        assert.equal(secondLock.ok, false);
        assert.equal(secondLock.reason, 'invalid_state');

        // Delete ZIP template removes stored files
        assert.equal(store.deleteTemplate(zipTpl.id), true);
        assert.equal(store.deleteTemplate(ghTpl.id), true);
        assert.equal(store.listTemplates().filter((t) => !t.builtIn).length, 0);
    } finally {
        if (prevDataDir === undefined) delete process.env.DATA_DIR;
        else process.env.DATA_DIR = prevDataDir;
        if (prevVol === undefined) delete process.env.RAILWAY_VOLUME_MOUNT_PATH;
        else process.env.RAILWAY_VOLUME_MOUNT_PATH = prevVol;
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('webDeploy services report missing tokens safely and flow prompt forwards template prefixArgs', async () => {
    const prevGh = process.env.GITHUB_TOKEN;
    const prevVc = process.env.VERCEL_TOKEN;
    const prevFlow = process.env.WA_FLOW_ID_INPUT;

    try {
        delete process.env.GITHUB_TOKEN;
        delete process.env.VERCEL_TOKEN;
        delete process.env.WA_FLOW_ID_INPUT;

        const github = require('../lib/webDeploy/githubService');
        const vercel = require('../lib/webDeploy/vercelService');
        const ghStatus = await github.getIntegrationStatus();
        const vcStatus = await vercel.getIntegrationStatus();
        assert.equal(ghStatus.configured, false);
        assert.equal(vcStatus.configured, false);

        // Plugin registers cleanly
        const pluginLoader = require('../lib/pluginLoader');
        require('../plugins/webdeploy');
        for (const cmd of ['deploy', 'website', 'templates', 'approve', 'reject']) {
            assert.ok(pluginLoader.pluginMap.has(cmd), `Expected command .${cmd} to be registered`);
        }

        // In-chat boxed prompt forwards template ID prefixArgs into website name submission
        const flow = require('../lib/flowInputHelper');
        const dmJid = '923007778899@s.whatsapp.net';
        const mockSock = {
            _sessionNumber: '923299931199',
            user: { id: '923299931199:1@s.whatsapp.net' },
            sendMessage: async (jid) => ({ key: { id: 'wd_box_1', remoteJid: jid } }),
        };
        await flow.sendFlowInputPrompt(mockSock, dmJid, {
            command: 'deploy',
            prefixArgs: 'tpl_ab12cd34',
            headerTitle: 'Cafe Vite',
            fieldLabel: 'Website Name',
        });

        let captured = null;
        const handled = await flow.handlePendingInChatInput(
            mockSock,
            {
                key: { remoteJid: dmJid, fromMe: false, id: 'wd_ans_1' },
                message: { conversation: 'Karachi Bakers' },
            },
            { dispatch: async (ctx) => { captured = ctx; } }
        );
        assert.equal(handled, true);
        assert.equal(captured.query, 'tpl_ab12cd34 Karachi Bakers');
        assert.equal(captured.rawUserInput, 'Karachi Bakers');
    } finally {
        if (prevGh === undefined) delete process.env.GITHUB_TOKEN;
        else process.env.GITHUB_TOKEN = prevGh;
        if (prevVc === undefined) delete process.env.VERCEL_TOKEN;
        else process.env.VERCEL_TOKEN = prevVc;
        if (prevFlow === undefined) delete process.env.WA_FLOW_ID_INPUT;
        else process.env.WA_FLOW_ID_INPUT = prevFlow;
    }
});
