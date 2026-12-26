'use strict';

const crypto = require('crypto');
const { normalizeMessageContent } = require('baileys');
const store = require('./store');
const github = require('./githubService');
const vercel = require('./vercelService');
const { rewriteOutfitsTemplateFiles } = require('./outfitsRewriter');

const SESSION_TTL_MS = 15 * 60 * 1000;
const MAX_SESSIONS = 250;
const DEPLOY_COOLDOWN_MS = 2 * 60 * 1000;

const OUTFITS_STEPS = [
    {
        key: 'siteName',
        label: 'Website Name',
        prompt: 'Reply with your new *Website Name*.\nExample: _Royal Wear_\nYour domain will be *royal-wear.vercel.app*.',
    },
    {
        key: 'location',
        label: 'Store Location',
        prompt: 'Reply with your *Location / City*.\nExample: _Lahore_ or _Multan, Punjab_',
    },
    {
        key: 'adminUsername',
        label: 'Admin Username',
        prompt: 'Reply with your desired *Admin Username* for `/admin`.\nExample: _admin_ or _owner@royalwear.pk_',
    },
    {
        key: 'adminPassword',
        label: 'Admin Password',
        prompt: 'Reply with your desired *Admin Password* for `/admin` (minimum 6 characters).\n_Stored securely as encrypted Vercel environment variables — never uploaded to GitHub._',
    },
];

const sessions = new Map();
const senderCooldowns = new Map();

function normalizeSenderId(raw) {
    return String(raw || '').split(':')[0].split('@')[0].replace(/[^\w-]/g, '').toLowerCase() || 'user';
}

function getSenderKey(msg) {
    if (msg?.key?.fromMe) return 'me';
    return normalizeSenderId(msg?.key?.participant || msg?.key?.remoteJid);
}

function getSessionKey(chatId, senderKey) {
    return `${String(chatId || '').trim()}::${senderKey}`;
}

function isGroupChat(chatId) {
    return String(chatId || '').endsWith('@g.us');
}

function cleanupState() {
    const now = Date.now();
    for (const [k, s] of sessions.entries()) {
        if (!s || now > s.expiresAt) {
            if (s?.data) s.data.adminPassword = null;
            sessions.delete(k);
        }
    }
    if (sessions.size > MAX_SESSIONS) {
        const overflow = sessions.size - MAX_SESSIONS;
        let removed = 0;
        for (const k of sessions.keys()) {
            const s = sessions.get(k);
            if (s?.inFlight) continue;
            if (s?.data) s.data.adminPassword = null;
            sessions.delete(k);
            removed++;
            if (removed >= overflow) break;
        }
    }
    for (const [k, ts] of senderCooldowns.entries()) {
        if (now - ts > DEPLOY_COOLDOWN_MS) {
            senderCooldowns.delete(k);
        }
    }
}

function extractRawText(msg) {
    const m = normalizeMessageContent(msg?.message) || msg?.message || {};
    if (m?.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson) {
        try {
            const p = JSON.parse(m.interactiveResponseMessage.nativeFlowResponseMessage.paramsJson);
            const id = String(p.id || p.selectedRowId || p.selectedId || '').trim();
            if (id) return id;
        } catch (_) {}
    }
    return String(
        m?.conversation ||
        m?.extendedTextMessage?.text ||
        m?.buttonsResponseMessage?.selectedButtonId ||
        m?.templateButtonReplyMessage?.selectedId ||
        m?.listResponseMessage?.singleSelectReply?.selectedRowId ||
        ''
    ).trim();
}

function getQuotedStanzaId(msg) {
    const m = normalizeMessageContent(msg?.message) || msg?.message || {};
    return (
        m?.extendedTextMessage?.contextInfo?.stanzaId ||
        m?.buttonsResponseMessage?.contextInfo?.stanzaId ||
        m?.interactiveResponseMessage?.contextInfo?.stanzaId ||
        ''
    );
}

function buildDomainCandidates(baseSlug) {
    const root = String(baseSlug || 'outfits-store').slice(0, 44).replace(/-+$/g, '');
    return [
        root,
        `${root}-2`,
        `${root}-3`,
        `${root}-4`,
        `${root}-${Math.floor(10 + Math.random() * 89)}`,
    ];
}

async function sendSafeText(sock, chatId, text, quoted) {
    if (!sock || typeof sock.sendMessage !== 'function') return null;
    return await sock.sendMessage(
        chatId,
        { text, _skipInteractiveUpgrade: true, _skipAutoCaption: true },
        quoted ? { quoted } : undefined
    ).catch(() => null);
}

async function sendStepCard(sock, chatId, session, quotedMsg) {
    const step = OUTFITS_STEPS[session.stepIndex];
    if (!step) return;

    const nonce = crypto.randomBytes(4).toString('hex');
    session.nonce = nonce;
    session.expiresAt = Date.now() + SESSION_TTL_MS;

    const groupHint = isGroupChat(chatId)
        ? '\n\n_Group tip: Reply directly to this card. (For privacy, we recommend creating admin passwords in private DM.)_'
        : '';

    const body = [
        `┌──────────────────────────┐`,
        `│ *${step.label.toUpperCase()}* (${session.stepIndex + 1}/${OUTFITS_STEPS.length})`,
        `│ _Outfits Store Builder_`,
        `└──────────────────────────┘`,
        ``,
        step.prompt + groupHint,
        ``,
        `⏱️ Expires in 15 min`,
    ].join('\n');

    let sent = null;
    try {
        sent = await sock.sendMessage(
            chatId,
            {
                interactive: {
                    header: { title: 'Outfits Store Setup' },
                    body,
                    footer: 'ZAID MD • GitHub + Vercel Deploy',
                    nativeFlow: {
                        buttons: [
                            { type: 'quick_reply', id: `.ofcancel_${nonce}`, text: 'Cancel' },
                        ],
                        messageVersion: 1,
                    },
                },
            },
            quotedMsg ? { quoted: quotedMsg } : undefined
        );
    } catch (_) {
        sent = await sendSafeText(
            sock,
            chatId,
            `${body}\n\n• Cancel setup: \`.ofcancel_${nonce}\``,
            quotedMsg
        );
    }

    session.promptMessageId = sent?.key?.id || null;
}

async function startOutfitsWizard(sock, chatId, msg) {
    cleanupState();
    const senderKey = getSenderKey(msg);
    const key = getSessionKey(chatId, senderKey);
    const session = {
        chatId,
        senderKey,
        stepIndex: 0,
        nonce: null,
        promptMessageId: null,
        inFlight: false,
        expiresAt: Date.now() + SESSION_TTL_MS,
        data: {},
    };
    sessions.set(key, session);
    await sendStepCard(sock, chatId, session, msg);
    return true;
}

async function resolveUniqueRepo({ candidates, siteName, location, ghApi, vcApi }) {
    let lastConflict = null;
    for (const candidate of candidates) {
        try {
            const avail = await vcApi.checkProjectAvailability(candidate);
            if (!avail.available) continue;
        } catch (err) {
            if (/authentication|token|forbidden|unauthorized/i.test(String(err?.message || ''))) {
                throw err;
            }
            continue;
        }
        try {
            const repoInfo = await ghApi.createOwnerRepository({
                name: candidate,
                description: `${siteName} (${location}) — Outfits Storefront`,
                isPrivate: false,
            });
            return { slug: candidate, repoInfo };
        } catch (err) {
            const msg = String(err?.message || '');
            if (/already exist|rejected|422/i.test(msg)) {
                lastConflict = msg;
                continue;
            }
            throw err;
        }
    }
    throw new Error(lastConflict || 'Could not reserve an available custom Vercel domain & GitHub repository name.');
}

async function executeOutfitsDeploy(sock, chatId, sessionKey, session, quotedMsg, deps = {}) {
    const ghApi = deps.github || github;
    const vcApi = deps.vercel || vercel;
    const bypassCooldown = Boolean(deps.bypassCooldown);

    if (!bypassCooldown) {
        const lastAt = senderCooldowns.get(session.senderKey) || 0;
        const waitMs = DEPLOY_COOLDOWN_MS - (Date.now() - lastAt);
        if (waitMs > 0) {
            const secs = Math.ceil(waitMs / 1000);
            sessions.delete(sessionKey);
            if (session.data) session.data.adminPassword = null;
            await sendSafeText(sock, chatId, `Please wait ${secs}s before deploying another Outfits store.`, quotedMsg);
            return { ok: false, reason: 'cooldown' };
        }
    }

    if (!ghApi.getGitHubToken() || !vcApi.getVercelToken()) {
        sessions.delete(sessionKey);
        if (session.data) session.data.adminPassword = null;
        await sendSafeText(
            sock,
            chatId,
            'GitHub and Vercel tokens are not configured on the server yet. Set `GITHUB_TOKEN` and `VERCEL_TOKEN` in server environment variables to deploy Outfits stores automatically.',
            quotedMsg
        );
        return { ok: false, reason: 'missing_tokens' };
    }

    session.inFlight = true;
    senderCooldowns.set(session.senderKey, Date.now());

    const siteName = session.data.siteName;
    const baseSlug = session.data.siteSlug;
    const location = session.data.location;
    const adminUsername = session.data.adminUsername;
    const adminPassword = session.data.adminPassword;
    const sessionSecret = crypto.randomBytes(32).toString('hex');

    try {
        await sendSafeText(
            sock,
            chatId,
            `🚀 Deploying *${siteName}* (${location})...\n• Fetching Outfits Store template, rebranding loading curtain & storefront (keeping WhatsApp number unchanged)...`,
            quotedMsg
        );

        await ghApi.getAuthenticatedOwner();
        const template = store.getTemplate('tpl_outfits_cwf');
        const fetched = await ghApi.fetchGitHubTemplateFiles({
            sourceRepo: template?.sourceRepo || 'ZahidAshiqusa/Cwf',
            branch: template?.branch || 'main',
            rootDir: template?.rootDir || '',
        });

        const rewritten = rewriteOutfitsTemplateFiles(fetched.files, {
            siteName,
            location,
        });

        const candidates = buildDomainCandidates(baseSlug);
        const { slug, repoInfo } = await resolveUniqueRepo({
            candidates,
            siteName,
            location,
            ghApi,
            vcApi,
        });

        await ghApi.pushFilesAtomically({
            owner: repoInfo.owner,
            repo: repoInfo.repo,
            branch: repoInfo.defaultBranch || 'main',
            files: rewritten.files,
            commitMessage: `Deploy ${siteName} (${location}) from Outfits Store template`,
        });

        const project = await vcApi.createLinkedProject({
            name: slug,
            githubFullName: repoInfo.fullName,
            framework: 'nextjs',
        });

        // Push Admin login credentials & session secret as encrypted Vercel env vars (never in GitHub!)
        await vcApi.setProjectEnvVars(project.projectId, [
            { key: 'ADMIN_USERNAME', value: adminUsername, type: 'encrypted', target: ['production', 'preview'] },
            { key: 'ADMIN_PASSWORD', value: adminPassword, type: 'encrypted', target: ['production', 'preview'] },
            { key: 'SESSION_SECRET', value: sessionSecret, type: 'encrypted', target: ['production', 'preview'] },
        ]);

        const dep = await vcApi.triggerGitHubDeployment({
            projectId: project.projectId,
            projectName: project.name,
            repoId: project.repoId,
            ref: repoInfo.defaultBranch || 'main',
            framework: 'nextjs',
        });

        const finalBuild = await vcApi.waitForDeploymentReady(dep.deploymentId, {
            timeoutMs: deps.timeoutMs || 150_000,
            pollIntervalMs: deps.pollIntervalMs || 5000,
        });

        if (finalBuild.state === 'ERROR' || finalBuild.state === 'CANCELED') {
            throw new Error(`Vercel build ended with ${finalBuild.state}${finalBuild.errorMessage ? `: ${finalBuild.errorMessage}` : '.'}`);
        }

        const webUrl = project.defaultDomain || `https://${slug}.vercel.app`;
        const adminUrl = `${webUrl.replace(/\/+$/, '')}/admin`;
        const statusLine = finalBuild.timedOut
            ? '_Build is finishing on Vercel — open your link in 1–2 minutes._'
            : '_Status: Live and ready!_';

        await sendSafeText(
            sock,
            chatId,
            [
                `┏━━━━━━━━━━━━━━━━━━━━━━━━━━┓`,
                `┃   *OUTFITS STORE LIVE*   ┃`,
                `┗━━━━━━━━━━━━━━━━━━━━━━━━━━┛`,
                ``,
                `🏷️ *Website:* ${siteName}`,
                `📍 *Location:* ${location}`,
                `🌐 *Web URL:* ${webUrl}`,
                `🔐 *Admin URL:* ${adminUrl}`,
                `👤 *Admin Username:* ${adminUsername}`,
                `🔑 *Admin Password:* ${adminPassword}`,
                `📦 *GitHub Repo:* ${repoInfo.htmlUrl}`,
                rewritten.preservedWhatsapp ? `📞 *WhatsApp Number:* Kept unchanged (${rewritten.preservedWhatsapp})` : '',
                ``,
                statusLine,
            ].filter(Boolean).join('\n'),
            quotedMsg
        );

        return {
            ok: true,
            slug,
            webUrl,
            adminUrl,
            githubRepoUrl: repoInfo.htmlUrl,
            preservedWhatsapp: rewritten.preservedWhatsapp,
        };
    } catch (err) {
        const message = err?.message || 'Unexpected error while deploying Outfits store.';
        await sendSafeText(sock, chatId, `❌ Outfits Store deployment failed:\n${message}`, quotedMsg);
        return { ok: false, error: message };
    } finally {
        if (session.data) session.data.adminPassword = null;
        sessions.delete(sessionKey);
    }
}

async function handlePendingOutfitsWizardMessage(sock, msg, deps = {}) {
    const chatId = msg?.key?.remoteJid;
    if (!chatId || !msg?.message) return false;
    cleanupState();

    const senderKey = getSenderKey(msg);
    const sessionKey = getSessionKey(chatId, senderKey);
    const session = sessions.get(sessionKey);
    if (!session) return false;

    const rawText = extractRawText(msg);

    // 1. Cancel button
    const cancelMatch = rawText.match(/^\.ofcancel_([a-f0-9]+)$/i);
    if (cancelMatch) {
        if (session.nonce && cancelMatch[1].toLowerCase() === session.nonce.toLowerCase()) {
            if (session.inFlight) {
                await sendSafeText(sock, chatId, 'Deployment is already in progress and cannot be cancelled now.', msg);
                return true;
            }
            if (session.data) session.data.adminPassword = null;
            sessions.delete(sessionKey);
            await sendSafeText(sock, chatId, 'Outfits Store setup cancelled.', msg);
            return true;
        }
        return false;
    }

    if (session.inFlight) return false;

    // 2. Group chat quote-only safety
    if (isGroupChat(chatId)) {
        const quotedId = getQuotedStanzaId(msg);
        if (!quotedId || quotedId !== session.promptMessageId) {
            return false;
        }
    }

    // 3. Yield if user sends another bot command (clear stale session)
    if (/^[.!#/@][a-z]/i.test(rawText) && !/^\.ofcancel_/i.test(rawText)) {
        if (session.data) session.data.adminPassword = null;
        sessions.delete(sessionKey);
        return false;
    }

    const step = OUTFITS_STEPS[session.stepIndex];
    if (!step) {
        sessions.delete(sessionKey);
        return false;
    }

    // 4. Validate input per step
    if (step.key === 'siteName') {
        const slugCheck = store.validateSiteSlug(rawText);
        if (!slugCheck.ok) {
            await sendSafeText(sock, chatId, slugCheck.error, msg);
            return true;
        }
        session.data.siteName = slugCheck.displayName.slice(0, 48);
        session.data.siteSlug = slugCheck.slug;
    } else if (step.key === 'location') {
        const cleanLoc = String(rawText || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 40);
        if (cleanLoc.length < 2) {
            await sendSafeText(sock, chatId, 'Please enter a valid city or location name (at least 2 characters).', msg);
            return true;
        }
        session.data.location = cleanLoc;
    } else if (step.key === 'adminUsername') {
        const cleanUser = String(rawText || '').trim();
        if (!/^[A-Za-z0-9._@-]{3,40}$/.test(cleanUser)) {
            await sendSafeText(sock, chatId, 'Username must be 3–40 characters using letters, numbers, `.`, `_`, `-`, or `@`.', msg);
            return true;
        }
        session.data.adminUsername = cleanUser;
    } else if (step.key === 'adminPassword') {
        const cleanPass = String(rawText || '').trim();
        if (cleanPass.length < 6 || cleanPass.length > 64) {
            await sendSafeText(sock, chatId, 'Admin password must be between 6 and 64 characters.', msg);
            return true;
        }
        session.data.adminPassword = cleanPass;
    }

    session.stepIndex += 1;
    if (session.stepIndex >= OUTFITS_STEPS.length) {
        await executeOutfitsDeploy(sock, chatId, sessionKey, session, msg, deps);
    } else {
        await sendStepCard(sock, chatId, session, msg);
    }
    return true;
}

module.exports = {
    OUTFITS_STEPS,
    startOutfitsWizard,
    handlePendingOutfitsWizardMessage,
    executeOutfitsDeploy,
    buildDomainCandidates,
    _sessions: sessions,
    _senderCooldowns: senderCooldowns,
};
