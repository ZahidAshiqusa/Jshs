'use strict';

const store = require('./store');
const github = require('./githubService');
const vercel = require('./vercelService');
const { getOwnerDmJid } = require('../ownerSudoUtils');

async function getFullStatus() {
    const [githubStatus, vercelStatus] = await Promise.all([
        github.getIntegrationStatus(),
        vercel.getIntegrationStatus(),
    ]);
    const templates = store.listTemplates();
    const pendingRequests = store.listDeployRequests({ status: 'pending_approval', limit: 100 });
    return {
        github: githubStatus,
        vercel: vercelStatus,
        ready: Boolean(githubStatus.configured && vercelStatus.configured),
        templatesCount: templates.length,
        enabledTemplatesCount: templates.filter((t) => t.enabled !== false).length,
        pendingApprovalsCount: pendingRequests.length,
    };
}

async function sendSafeText(sock, jid, text, quoted) {
    if (!sock || !jid || typeof sock.sendMessage !== 'function') return;
    await sock.sendMessage(
        jid,
        {
            text,
            _skipInteractiveUpgrade: true,
            _skipAutoCaption: true,
        },
        quoted ? { quoted } : undefined
    ).catch(() => {});
}

async function sendApprovalCardToOwner(sock, requestRecord, quotedMessage = undefined) {
    if (!sock || typeof sock.sendMessage !== 'function') return;
    const ownerJid = getOwnerDmJid(sock);
    const body =
        `┏━━━━━━━━━━━━━━━━━━━━━━━━┓\n` +
        `┃  *New Website Request*\n` +
        `┗━━━━━━━━━━━━━━━━━━━━━━━━┛\n\n` +
        `• *Request ID:* ${requestRecord.id}\n` +
        `• *Template:* ${requestRecord.templateName}\n` +
        `• *Site Name:* ${requestRecord.siteName}\n` +
        `• *Vercel Domain:* https://${requestRecord.targetDomain}\n` +
        `• *Requested By:* +${requestRecord.requesterNumber || 'user'}\n\n` +
        `_Approving creates a new repo on your GitHub account and links it to Vercel with auto-deploy._`;

    try {
        await sock.sendMessage(
            ownerJid,
            {
                interactive: {
                    header: {
                        title: `Deploy Approval • ${requestRecord.id}`,
                        subtitle: requestRecord.targetDomain,
                    },
                    body,
                    footer: 'Owner Approval Required',
                    nativeFlow: {
                        buttons: [
                            { type: 'quick_reply', id: `.approve ${requestRecord.id}`, text: 'Approve & Deploy' },
                            { type: 'quick_reply', id: `.reject ${requestRecord.id}`, text: 'Reject' },
                        ],
                        messageVersion: 1,
                    },
                },
                _skipInteractiveUpgrade: true,
                _skipAutoCaption: true,
            },
            quotedMessage && ownerJid === quotedMessage?.key?.remoteJid ? { quoted: quotedMessage } : undefined
        );
    } catch (_) {
        await sendSafeText(
            sock,
            ownerJid,
            `${body}\n\nReply *.approve ${requestRecord.id}* or *.reject ${requestRecord.id}*`
        );
    }
}

async function runDeploymentPipeline(requestId, { approvedBy = 'owner', sock = null } = {}) {
    const locked = store.tryTransitionRequestStatus(
        requestId,
        ['pending_approval'],
        'deploying',
        { approvedBy, error: null }
    );
    if (!locked.ok) {
        return {
            ok: false,
            reason: locked.reason,
            record: locked.record,
            error:
                locked.reason === 'not_found'
                    ? `Request ${requestId} was not found.`
                    : `Request ${requestId} is already in "${locked.record?.status}" state.`,
        };
    }

    const reqRec = locked.record;
    const ownerJid = sock ? getOwnerDmJid(sock) : null;
    const notifyBoth = async (msgText) => {
        if (!sock) return;
        if (reqRec.requesterChatJid) {
            await sendSafeText(sock, reqRec.requesterChatJid, msgText);
        }
        if (ownerJid && ownerJid !== reqRec.requesterChatJid) {
            await sendSafeText(sock, ownerJid, msgText);
        }
    };

    try {
        const template = store.getTemplate(reqRec.templateId);
        if (!template) {
            throw new Error(`Template "${reqRec.templateName}" was removed before deployment.`);
        }

        await notifyBoth(
            `Deploying *${reqRec.siteName}* (${reqRec.targetDomain})...\n` +
            `Step 1/3: Creating GitHub repository on owner account.`
        );

        // 1. Verify GitHub owner & check Vercel name availability before creating repo
        await github.getAuthenticatedOwner();
        const availability = await vercel.checkProjectAvailability(reqRec.siteSlug);
        if (!availability.available) {
            throw new Error(availability.reason);
        }

        // 2. Load template files
        let files = [];
        let detectedFramework = template.framework || 'auto';
        if (template.sourceType === 'zip') {
            files = store.readZipTemplateFiles(template);
            if (detectedFramework === 'auto') {
                detectedFramework = store.detectFrameworkFromFiles(files);
            }
        } else {
            const fetched = await github.fetchGitHubTemplateFiles({
                sourceRepo: template.sourceRepo,
                branch: template.branch || 'main',
                rootDir: template.rootDir || '',
            });
            files = fetched.files;
            if (detectedFramework === 'auto') {
                detectedFramework = fetched.framework;
            }
        }

        // 3. Create NEW repository strictly under the owner's GitHub account
        const repoInfo = await github.createOwnerRepository({
            name: reqRec.siteSlug,
            description: `${reqRec.siteName} — deployed from ${template.name}`,
            isPrivate: false,
        });

        store.updateDeployRequest(reqRec.id, {
            githubRepoFullName: repoInfo.fullName,
            githubRepoUrl: repoInfo.htmlUrl,
        });

        // 4. Push all template files atomically into the new owner repository
        const replacements = {
            '{{SITE_NAME}}': reqRec.siteName,
            '{{SITE_SLUG}}': reqRec.siteSlug,
            '{{SITE_DOMAIN}}': reqRec.targetDomain,
        };
        await github.pushFilesAtomically({
            owner: repoInfo.owner,
            repo: repoInfo.repo,
            branch: repoInfo.defaultBranch,
            files,
            replacements,
            commitMessage: `Deploy ${reqRec.siteName} from template ${template.name}`,
        });

        await sendSafeText(
            sock,
            reqRec.requesterChatJid,
            `Step 2/3: Template uploaded to GitHub. Linking *${reqRec.targetDomain}* on Vercel with auto-deploy...`
        );

        // 5. Create Vercel project linked to the new GitHub repo (enables auto-deploy on future pushes)
        const project = await vercel.createLinkedProject({
            name: reqRec.siteSlug,
            githubFullName: repoInfo.fullName,
            framework: detectedFramework,
        });

        const deployInfo = await vercel.triggerGitHubDeployment({
            projectId: project.projectId,
            projectName: project.name,
            repoId: project.repoId,
            ref: repoInfo.defaultBranch,
            framework: detectedFramework,
        });

        store.updateDeployRequest(reqRec.id, {
            vercelProjectId: project.projectId,
            vercelDeploymentId: deployInfo.deploymentId,
            deploymentState: deployInfo.readyState,
            liveUrl: project.defaultDomain,
        });

        await sendSafeText(
            sock,
            reqRec.requesterChatJid,
            `Step 3/3: Building on Vercel... your live link will arrive shortly.`
        );

        // 6. Wait for initial build completion
        const finalBuild = await vercel.waitForDeploymentReady(deployInfo.deploymentId, {
            timeoutMs: 110_000,
            pollIntervalMs: 4000,
        });

        if (finalBuild.state === 'ERROR' || finalBuild.state === 'CANCELED') {
            throw new Error(
                `Vercel build ended with ${finalBuild.state}${finalBuild.errorMessage ? `: ${finalBuild.errorMessage}` : '.'}`
            );
        }

        const liveUrl = project.defaultDomain;
        const completed = store.updateDeployRequest(reqRec.id, {
            status: 'live',
            deploymentState: finalBuild.state,
            liveUrl,
            error: null,
        });

        const buildNote = finalBuild.timedOut
            ? `Build is still finishing on Vercel — open the link in 1–2 minutes.`
            : `Status: Live and ready.`;

        await notifyBoth(
            `┏━━━━━━━━━━━━━━━━━━━━━━━━┓\n` +
            `┃  *Website Deployed*\n` +
            `┗━━━━━━━━━━━━━━━━━━━━━━━━┛\n\n` +
            `• *Request ID:* ${reqRec.id}\n` +
            `• *Website:* ${reqRec.siteName}\n` +
            `• *Live URL:* ${liveUrl}\n` +
            `• *GitHub Repo:* ${repoInfo.htmlUrl}\n` +
            `• *Auto-Deploy:* Enabled on every push to *${repoInfo.defaultBranch}*\n\n` +
            `_${buildNote}_`
        );

        return { ok: true, record: completed };
    } catch (err) {
        const message = err?.message || 'Deployment failed unexpectedly.';
        const failed = store.updateDeployRequest(reqRec.id, {
            status: 'failed',
            error: message,
        });
        await notifyBoth(
            `Deployment *${reqRec.id}* (${reqRec.siteName}) failed:\n${message}`
        );
        return { ok: false, error: message, record: failed };
    }
}

async function rejectDeploymentRequest(requestId, { rejectedBy = 'owner', reason = 'Rejected by owner.', sock = null } = {}) {
    const locked = store.tryTransitionRequestStatus(
        requestId,
        ['pending_approval'],
        'rejected',
        { approvedBy: rejectedBy, rejectedReason: reason }
    );
    if (!locked.ok) {
        return {
            ok: false,
            reason: locked.reason,
            record: locked.record,
            error:
                locked.reason === 'not_found'
                    ? `Request ${requestId} was not found.`
                    : `Request ${requestId} is already in "${locked.record?.status}" state.`,
        };
    }

    const reqRec = locked.record;
    if (sock && reqRec.requesterChatJid) {
        await sendSafeText(
            sock,
            reqRec.requesterChatJid,
            `Your website request *${reqRec.id}* (${reqRec.siteName}) was declined by the owner.`
        );
    }
    return { ok: true, record: reqRec };
}

module.exports = {
    getFullStatus,
    sendApprovalCardToOwner,
    runDeploymentPipeline,
    rejectDeploymentRequest,
};
