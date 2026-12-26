'use strict';

/**
 * GitHub & Vercel Template Deployment Commands
 * - .deploy / .website / .newsite / .cloneweb: Pick a saved template (Selector Drawer),
 *   enter desired website name (in-chat boxed prompt), submit for owner approval (or deploy directly if owner/sudo).
 * - .templates: View saved website templates.
 * - .approve <ID> / .reject <ID> [reason]: Owner/Sudo commands to approve or reject pending requests.
 */

const { bot } = require('../lib/pluginLoader');
const { sendButtonMessage } = require('../lib/buttonHelper');
const { sendFlowInputPrompt } = require('../lib/flowInputHelper');
const { checkOwnerOrSudo } = require('../lib/ownerSudoUtils');
const store = require('../lib/webDeploy/store');
const orchestrator = require('../lib/webDeploy/orchestrator');
const { startOutfitsWizard } = require('../lib/webDeploy/outfitsWizard');

function extractSenderDigits(chatId, message) {
    const raw =
        message?.key?.participantAlt ||
        message?.key?.participant ||
        message?.key?.remoteJidAlt ||
        (!String(chatId || '').endsWith('@g.us') ? chatId : '') ||
        '';
    return String(raw).split('@')[0].split(':')[0].replace(/\D/g, '');
}

function extractSenderJid(chatId, message) {
    if (String(chatId || '').endsWith('@g.us')) {
        return String(message?.key?.participant || message?.participant || chatId);
    }
    return String(chatId || '');
}

function resolveSessionDigits(sock) {
    const raw = sock?._sessionNumber || sock?.user?.id || '';
    return String(raw).split('@')[0].split(':')[0].replace(/\D/g, '');
}

async function sendTemplatesSelector(sock, chatId, message, heading = 'Website Templates') {
    const templates = store.listTemplates({ onlyEnabled: true });
    if (templates.length === 0) {
        await sock.sendMessage(
            chatId,
            {
                text:
                    `No website templates are saved yet.\n\n` +
                    `_Add your templates in *Settings → Templates & Deploy* (via GitHub URL or ZIP upload) and users can duplicate & deploy them straight from WhatsApp._`,
                _skipInteractiveUpgrade: true,
            },
            { quoted: message }
        );
        return;
    }

    const rows = templates.slice(0, 20).map((tpl) => ({
        id: `.deploy ${tpl.id}`,
        title: String(tpl.name).slice(0, 24),
        description: `${String(tpl.framework || 'auto').toUpperCase()} · ${tpl.description || (tpl.sourceType === 'zip' ? 'ZIP template' : tpl.sourceRepo)}`.slice(0, 72),
    }));

    const text =
        `Choose a website template below.\n` +
        `• *Outfits Store:* 4-step setup (Name, Location, Admin Login) & deploys instantly.\n` +
        `• *Other Templates:* Reserve *<name>.vercel.app* with owner approval.\n\n` +
        `• *Available Templates:* ${templates.length}`;

    await sendButtonMessage(
        sock,
        chatId,
        {
            title: heading,
            subtitle: 'GitHub + Vercel Auto-Deploy',
            text,
            compactText: text,
            footer: 'Powered By ZAID LTD.',
            menuTitle: 'Select Template',
            buttonText: 'Select Template',
            sectionTitle: 'Saved Templates',
            singleMessage: true,
            sections: [{ title: 'Templates', rows }],
        },
        { quoted: message }
    );
}

async function handleDeployCommand(sock, chatId, message, args, query) {
    const trimmed = String(query || '').trim();
    const parts = trimmed ? trimmed.split(/\s+/) : [];

    // 1. No args -> open Selector-Only template picker
    if (parts.length === 0) {
        await sendTemplatesSelector(sock, chatId, message, 'Deploy New Website');
        return;
    }

    // 2. Template selected without website name -> open in-chat boxed OTP-style prompt
    const template = store.getTemplate(parts[0]);
    if (!template || template.enabled === false) {
        await sendTemplatesSelector(sock, chatId, message, 'Select a Valid Template');
        return;
    }

    if (template.wizardType === 'outfits') {
        await startOutfitsWizard(sock, chatId, message);
        return;
    }

    if (parts.length === 1) {
        await sendFlowInputPrompt(
            sock,
            chatId,
            {
                command: 'deploy',
                prefixArgs: template.id,
                headerTitle: `${template.name}`.slice(0, 28),
                heading: `Deploy ${template.name}`,
                fieldLabel: 'Website Name',
                helperText: 'Ali Coffee Shop',
                ctaLabel: 'Enter Website Name',
                submitLabel: 'Send Answer',
                description: `Type your desired website name to reserve <name>.vercel.app from ${template.name}.`,
            },
            message
        );
        return;
    }

    // 3. Template + Website Name provided -> validate slug & create deploy request
    const rawSiteName = parts.slice(1).join(' ');
    const slugCheck = store.validateSiteSlug(rawSiteName);
    if (!slugCheck.ok) {
        await sock.sendMessage(
            chatId,
            {
                text: `${slugCheck.error}\n\nSend *.deploy ${template.id}* again to try another name.`,
                _skipInteractiveUpgrade: true,
            },
            { quoted: message }
        );
        return;
    }

    const status = await orchestrator.getFullStatus();
    if (!status.ready) {
        const missing = [];
        if (!status.github.configured) missing.push('GitHub (GITHUB_TOKEN)');
        if (!status.vercel.configured) missing.push('Vercel (VERCEL_TOKEN)');
        await sock.sendMessage(
            chatId,
            {
                text:
                    `Website deployment is not ready yet — missing server configuration for: *${missing.join(', ')}*.\n` +
                    `_Ask the bot owner to set them in server environment variables._`,
                _skipInteractiveUpgrade: true,
            },
            { quoted: message }
        );
        return;
    }

    const isPrivileged = await checkOwnerOrSudo(sock, message);
    const requesterNumber = extractSenderDigits(chatId, message);
    const requesterJid = extractSenderJid(chatId, message);
    const sessionNumber = resolveSessionDigits(sock);

    const requestRecord = store.createDeployRequest({
        templateId: template.id,
        templateName: template.name,
        siteName: slugCheck.displayName,
        siteSlug: slugCheck.slug,
        requesterJid,
        requesterChatJid: chatId,
        requesterNumber,
        sessionNumber,
        status: 'pending_approval',
    });

    if (isPrivileged) {
        await sock.sendMessage(
            chatId,
            {
                text:
                    `Starting deployment *${requestRecord.id}* for *${requestRecord.siteName}*\n` +
                    `Target domain: https://${requestRecord.targetDomain}`,
                _skipInteractiveUpgrade: true,
            },
            { quoted: message }
        );
        orchestrator.runDeploymentPipeline(requestRecord.id, {
            approvedBy: `owner:${requesterNumber || 'self'}`,
            sock,
        }).catch(() => {});
        return;
    }

    // Standard user: hold for owner approval & send interactive approval card to owner DM
    await sock.sendMessage(
        chatId,
        {
            text:
                `┏━━━━━━━━━━━━━━━━━━━━━━━━┓\n` +
                `┃  *Approval Requested*\n` +
                `┗━━━━━━━━━━━━━━━━━━━━━━━━┛\n\n` +
                `• *Request ID:* ${requestRecord.id}\n` +
                `• *Template:* ${requestRecord.templateName}\n` +
                `• *Website Name:* ${requestRecord.siteName}\n` +
                `• *Target URL:* https://${requestRecord.targetDomain}\n\n` +
                `_Your request has been sent to the owner. Once approved, your live link will arrive in this chat._`,
            _skipInteractiveUpgrade: true,
        },
        { quoted: message }
    );

    await orchestrator.sendApprovalCardToOwner(sock, requestRecord, message);
}

bot(
    {
        command: ['deploy', 'website', 'newsite', 'cloneweb'],
        menuCommands: ['.deploy', '.templates'],
        description: 'Duplicate a saved website template to GitHub and deploy to Vercel (.vercel.app) with owner approval',
        category: 'tools',
    },
    async (sock, chatId, message, args, query) => {
        await handleDeployCommand(sock, chatId, message, args, query);
    }
);

bot(
    {
        command: ['templates', 'tpls'],
        menuCommands: ['.templates'],
        description: 'Browse saved website templates available for GitHub & Vercel deployment',
        category: 'tools',
    },
    async (sock, chatId, message) => {
        await sendTemplatesSelector(sock, chatId, message, 'Saved Website Templates');
    }
);

bot(
    {
        command: ['outfits', 'outfitweb', 'clothingweb', 'outfitsstore'],
        menuCommands: ['outfits'],
        description: 'Deploy a rebranded Outfits Store website (Name, Location, Admin Login) to GitHub & Vercel',
        category: 'tools',
    },
    async (sock, chatId, message) => {
        await startOutfitsWizard(sock, chatId, message);
    }
);

bot(
    {
        command: ['approve'],
        menuCommands: ['.approve <id>'],
        description: 'Owner/Sudo: approve a pending website deployment request',
        category: 'owner',
    },
    async (sock, chatId, message, args) => {
        const allowed = await checkOwnerOrSudo(sock, message);
        if (!allowed) {
            return await sock.sendMessage(
                chatId,
                { text: 'Only the bot owner or sudo users can approve deployments.', _skipInteractiveUpgrade: true },
                { quoted: message }
            );
        }
        const requestId = String(args?.[0] || '').trim().toUpperCase();
        if (!requestId) {
            const pending = store.listDeployRequests({ status: 'pending_approval', limit: 10 });
            if (pending.length === 0) {
                return await sock.sendMessage(
                    chatId,
                    { text: 'No pending website deployment requests right now.', _skipInteractiveUpgrade: true },
                    { quoted: message }
                );
            }
            const list = pending.map((r) => `• *${r.id}* — ${r.siteName} (${r.targetDomain})`).join('\n');
            return await sock.sendMessage(
                chatId,
                { text: `Pending Requests:\n${list}\n\nSend *.approve <ID>* to deploy.`, _skipInteractiveUpgrade: true },
                { quoted: message }
            );
        }

        const existing = store.getDeployRequest(requestId);
        if (!existing) {
            return await sock.sendMessage(
                chatId,
                { text: `Request *${requestId}* was not found.`, _skipInteractiveUpgrade: true },
                { quoted: message }
            );
        }
        if (existing.status !== 'pending_approval') {
            return await sock.sendMessage(
                chatId,
                { text: `Request *${requestId}* is already *${existing.status}*.`, _skipInteractiveUpgrade: true },
                { quoted: message }
            );
        }

        const approver = extractSenderDigits(chatId, message) || 'owner';
        await sock.sendMessage(
            chatId,
            { text: `Approved *${requestId}* — deploying *${existing.siteName}* to GitHub & Vercel now...`, _skipInteractiveUpgrade: true },
            { quoted: message }
        );

        orchestrator.runDeploymentPipeline(requestId, {
            approvedBy: `wa:${approver}`,
            sock,
        }).catch(() => {});
    }
);

bot(
    {
        command: ['reject'],
        menuCommands: ['.reject <id>'],
        description: 'Owner/Sudo: reject a pending website deployment request',
        category: 'owner',
    },
    async (sock, chatId, message, args) => {
        const allowed = await checkOwnerOrSudo(sock, message);
        if (!allowed) {
            return await sock.sendMessage(
                chatId,
                { text: 'Only the bot owner or sudo users can reject deployments.', _skipInteractiveUpgrade: true },
                { quoted: message }
            );
        }
        const requestId = String(args?.[0] || '').trim().toUpperCase();
        if (!requestId) {
            return await sock.sendMessage(
                chatId,
                { text: 'Usage: *.reject <RequestID>* [optional reason]', _skipInteractiveUpgrade: true },
                { quoted: message }
            );
        }
        const reason = args.slice(1).join(' ').trim() || 'Rejected by owner.';
        const rejector = extractSenderDigits(chatId, message) || 'owner';
        const res = await orchestrator.rejectDeploymentRequest(requestId, {
            rejectedBy: `wa:${rejector}`,
            reason,
            sock,
        });
        await sock.sendMessage(
            chatId,
            {
                text: res.ok
                    ? `Rejected request *${requestId}* (${res.record.siteName}).`
                    : res.error,
                _skipInteractiveUpgrade: true,
            },
            { quoted: message }
        );
    }
);

module.exports = { handleDeployCommand, sendTemplatesSelector };
