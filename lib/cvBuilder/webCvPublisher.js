'use strict';

const crypto = require('crypto');
const github = require('../webDeploy/githubService');
const vercel = require('../webDeploy/vercelService');
const { getStyleById, listAllStyles } = require('./store');
const { normalizePhotoBuffer } = require('./pdfRenderer');
const { buildWebCvSlugCandidates, buildWebCvFiles } = require('./webCvBuilder');

const SNAPSHOT_TTL_MS = 15 * 60 * 1000;
const MAX_SNAPSHOTS = 200;
const DEPLOY_COOLDOWN_MS = 2 * 60 * 1000;

const pendingSnapshots = new Map();
const senderCooldowns = new Map();

function cleanupExpiredSnapshots() {
    const now = Date.now();
    for (const [nonce, snap] of pendingSnapshots.entries()) {
        if (!snap || now > snap.expiresAt) {
            if (snap?.formData) snap.formData.photoBuffer = null;
            pendingSnapshots.delete(nonce);
        }
    }
    if (pendingSnapshots.size > MAX_SNAPSHOTS) {
        const overflow = pendingSnapshots.size - MAX_SNAPSHOTS;
        let removed = 0;
        for (const nonce of pendingSnapshots.keys()) {
            const snap = pendingSnapshots.get(nonce);
            if (snap?.inFlight) continue;
            if (snap?.formData) snap.formData.photoBuffer = null;
            pendingSnapshots.delete(nonce);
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

async function registerPendingWebCv({ chatId, senderKey, styleId, formData }) {
    cleanupExpiredSnapshots();
    const nonce = crypto.randomBytes(4).toString('hex');
    const cleanForm = {
        name: formData?.name || '',
        title: formData?.title || '',
        phone: formData?.phone || '',
        email: formData?.email || '',
        address: formData?.address || '',
        summary: formData?.summary || '',
        education: formData?.education || '',
        experience: formData?.experience || '',
        skills: formData?.skills || '',
        languages: formData?.languages || '',
        certifications: formData?.certifications || '',
        references: formData?.references || '',
        photoBuffer: formData?.photoBuffer ? await normalizePhotoBuffer(formData.photoBuffer) : null,
    };

    const candidates = buildWebCvSlugCandidates(cleanForm.name);
    const previewSlug = candidates[0];

    pendingSnapshots.set(nonce, {
        nonce,
        chatId,
        senderKey,
        styleId,
        formData: cleanForm,
        inFlight: false,
        expiresAt: Date.now() + SNAPSHOT_TTL_MS,
    });

    return {
        nonce,
        previewSlug,
        previewDomain: `${previewSlug}.vercel.app`,
    };
}

async function sendSafeText(sock, chatId, text, quoted) {
    if (!sock || typeof sock.sendMessage !== 'function') return;
    await sock.sendMessage(
        chatId,
        { text, _skipInteractiveUpgrade: true, _skipAutoCaption: true },
        quoted ? { quoted } : undefined
    ).catch(() => {});
}

async function resolveAndCreateGitHubRepo({ candidates, fullName, styleName, ghApi, vcApi }) {
    let lastRepoConflict = null;
    for (const candidate of candidates) {
        try {
            const avail = await vcApi.checkProjectAvailability(candidate);
            if (!avail.available) continue;
        } catch (err) {
            // Surface real auth errors immediately rather than swallowing
            if (/authentication|token|forbidden|unauthorized/i.test(String(err?.message || ''))) {
                throw err;
            }
            continue;
        }

        try {
            const repoInfo = await ghApi.createOwnerRepository({
                name: candidate,
                description: `${fullName} — Live Web CV (${styleName})`,
                isPrivate: false,
            });
            return { slug: candidate, repoInfo };
        } catch (err) {
            const msg = String(err?.message || '');
            if (/already exist|rejected|422/i.test(msg)) {
                lastRepoConflict = msg;
                continue;
            }
            throw err;
        }
    }
    throw new Error(lastRepoConflict || 'Could not reserve an available <name>199 domain on Vercel and GitHub.');
}

async function publishPendingWebCv(sock, chatId, senderKey, nonce, quotedMsg, deps = {}) {
    cleanupExpiredSnapshots();
    const ghApi = deps.github || github;
    const vcApi = deps.vercel || vercel;
    const bypassCooldown = Boolean(deps.bypassCooldown);

    const snap = pendingSnapshots.get(String(nonce || '').toLowerCase());
    if (!snap) {
        await sendSafeText(sock, chatId, 'This Web CV offer has expired or was already used. Send `.cv` to create a new CV.', quotedMsg);
        return { ok: false, reason: 'not_found' };
    }
    if (snap.chatId !== chatId || snap.senderKey !== senderKey) {
        await sendSafeText(sock, chatId, 'Only the user who created this CV can publish it.', quotedMsg);
        return { ok: false, reason: 'sender_mismatch' };
    }
    if (snap.inFlight) {
        await sendSafeText(sock, chatId, '⏳ Your Web CV is already being uploaded and deployed...', quotedMsg);
        return { ok: false, reason: 'in_flight' };
    }

    if (!bypassCooldown) {
        const lastAt = senderCooldowns.get(senderKey) || 0;
        const waitMs = DEPLOY_COOLDOWN_MS - (Date.now() - lastAt);
        if (waitMs > 0) {
            const secs = Math.ceil(waitMs / 1000);
            await sendSafeText(sock, chatId, `Please wait ${secs}s before creating another Web CV site.`, quotedMsg);
            return { ok: false, reason: 'cooldown' };
        }
    }

    if (!ghApi.getGitHubToken() || !vcApi.getVercelToken()) {
        await sendSafeText(
            sock,
            chatId,
            'GitHub and Vercel tokens are not configured on the server yet. Set `GITHUB_TOKEN` and `VERCEL_TOKEN` in server environment variables to enable live Web CV publishing.',
            quotedMsg
        );
        return { ok: false, reason: 'missing_tokens' };
    }

    snap.inFlight = true;
    senderCooldowns.set(senderKey, Date.now());

    const style = getStyleById(snap.styleId) || listAllStyles()[0];
    const fullName = snap.formData?.name || 'Applicant';

    try {
        await sendSafeText(
            sock,
            chatId,
            `🚀 Creating your live Web CV for *${fullName}* (*${style?.name || 'Modern Executive'}*)...\n• Reserving \`${buildWebCvSlugCandidates(fullName)[0]}.vercel.app\` & pushing to GitHub...`,
            quotedMsg
        );

        await ghApi.getAuthenticatedOwner();
        const candidates = buildWebCvSlugCandidates(fullName);
        const { slug, repoInfo } = await resolveAndCreateGitHubRepo({
            candidates,
            fullName,
            styleName: style?.name || 'Modern Executive',
            ghApi,
            vcApi,
        });

        const files = buildWebCvFiles({
            style,
            formData: snap.formData,
            slug,
            repoFullName: repoInfo.fullName,
        });

        await ghApi.pushFilesAtomically({
            owner: repoInfo.owner,
            repo: repoInfo.repo,
            branch: repoInfo.defaultBranch || 'main',
            files,
            commitMessage: `Publish ${fullName} Web CV (${style?.name || 'CV'})`,
        });

        const project = await vcApi.createLinkedProject({
            name: slug,
            githubFullName: repoInfo.fullName,
            framework: 'static',
        });

        const dep = await vcApi.triggerGitHubDeployment({
            projectId: project.projectId,
            projectName: project.name,
            repoId: project.repoId,
            ref: repoInfo.defaultBranch || 'main',
            framework: 'static',
        });

        const finalBuild = await vcApi.waitForDeploymentReady(dep.deploymentId, {
            timeoutMs: deps.timeoutMs || 100_000,
            pollIntervalMs: deps.pollIntervalMs || 3500,
        });

        if (finalBuild.state === 'ERROR' || finalBuild.state === 'CANCELED') {
            throw new Error(`Vercel build ended with ${finalBuild.state}${finalBuild.errorMessage ? `: ${finalBuild.errorMessage}` : '.'}`);
        }

        const liveUrl = project.defaultDomain || `https://${slug}.vercel.app`;
        const buildStatusNote = finalBuild.timedOut
            ? '_Build is finishing on Vercel — open your link in 1–2 minutes._'
            : '_Status: Live and ready to share!_';

        await sendSafeText(
            sock,
            chatId,
            [
                `┏━━━━━━━━━━━━━━━━━━━━━━━━┓`,
                `┃   *LIVE WEB CV READY*   ┃`,
                `┗━━━━━━━━━━━━━━━━━━━━━━━━┛`,
                ``,
                `👤 *Applicant:* ${fullName}`,
                `🎨 *Style:* ${style?.name || 'Modern Executive'}`,
                `🌐 *Live Domain:* ${liveUrl}`,
                `📦 *GitHub Repo:* ${repoInfo.htmlUrl}`,
                ``,
                buildStatusNote,
            ].join('\n'),
            quotedMsg
        );

        return { ok: true, slug, liveUrl, githubRepoUrl: repoInfo.htmlUrl };
    } catch (err) {
        const message = err?.message || 'Unexpected error while deploying Web CV.';
        await sendSafeText(sock, chatId, `❌ Web CV deployment failed:\n${message}`, quotedMsg);
        return { ok: false, error: message };
    } finally {
        if (snap.formData) snap.formData.photoBuffer = null;
        pendingSnapshots.delete(snap.nonce);
    }
}

function dismissPendingWebCv(chatId, senderKey, nonce) {
    const cleanNonce = String(nonce || '').toLowerCase();
    const snap = pendingSnapshots.get(cleanNonce);
    if (!snap) return { ok: false, reason: 'not_found' };
    if (snap.chatId !== chatId || snap.senderKey !== senderKey) {
        return { ok: false, reason: 'sender_mismatch' };
    }
    if (snap.inFlight) return { ok: false, reason: 'in_flight' };
    if (snap.formData) snap.formData.photoBuffer = null;
    pendingSnapshots.delete(cleanNonce);
    return { ok: true };
}

module.exports = {
    registerPendingWebCv,
    publishPendingWebCv,
    dismissPendingWebCv,
    _pendingSnapshots: pendingSnapshots,
    _senderCooldowns: senderCooldowns,
};
