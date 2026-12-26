'use strict';

const crypto = require('crypto');
const { downloadContentFromMessage, normalizeMessageContent } = require('baileys');
const { sendButtonMessage } = require('../buttonHelper');
const { listAllStyles, getStyleById, getStylePreviewBuffer } = require('./store');
const { generateCvPdfBuffer, sanitizePdfFilename } = require('./pdfRenderer');
const {
    registerPendingWebCv,
    publishPendingWebCv,
    dismissPendingWebCv,
} = require('./webCvPublisher');

const SESSION_TTL_MS = 15 * 60 * 1000;
const MAX_SESSIONS = 300;
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const ALBUM_PAGE_SIZE = 10;

const CV_STEPS = [
    {
        key: 'photo',
        label: 'Profile Picture',
        type: 'image',
        optional: true,
        prompt: 'Send a clear portrait photo for your CV.\nOr tap *Next / Skip* to create your CV with initials.',
    },
    {
        key: 'name',
        label: 'Full Name',
        type: 'text',
        optional: false,
        prompt: 'Reply with your *Full Name*.\nExample: _Zaid Ashiq_',
    },
    {
        key: 'phone',
        label: 'Phone Number',
        type: 'phone',
        optional: false,
        prompt: 'Reply with your *Phone Number*.\nExample: _03001234567_ or _+92 300 1234567_',
    },
    {
        key: 'title',
        label: 'Job Title / Headline',
        type: 'text',
        optional: true,
        prompt: 'Reply with your target *Job Title or Headline*.\nExample: _Senior Software Engineer_',
    },
    {
        key: 'email',
        label: 'Email Address',
        type: 'email',
        optional: true,
        prompt: 'Reply with your *Email Address*.\nExample: _zaid.ashiq@email.com_',
    },
    {
        key: 'address',
        label: 'City / Address',
        type: 'text',
        optional: true,
        prompt: 'Reply with your *City or Full Address*.\nExample: _Lahore, Pakistan_',
    },
    {
        key: 'summary',
        label: 'Professional Summary',
        type: 'text',
        optional: true,
        prompt: 'Write a short 2–3 line *Professional Summary / Objective* about your experience and goals.',
    },
    {
        key: 'education',
        label: 'Education',
        type: 'text',
        optional: true,
        prompt: 'Reply with your *Education* (separate multiple entries with a new line or `;`).\nExample: _BS Computer Science, FAST-NUCES (2018-2022)_',
    },
    {
        key: 'experience',
        label: 'Work Experience',
        type: 'text',
        optional: true,
        prompt: 'Reply with your *Work Experience* (separate multiple roles with a new line or `;`).\nExample: _Web Developer at TechCorp (2022-Present) — Built APIs & dashboards_',
    },
    {
        key: 'skills',
        label: 'Skills',
        type: 'text',
        optional: true,
        prompt: 'Reply with your *Skills* separated by commas.\nExample: _JavaScript, React, Node.js, UI/UX, Teamwork_',
    },
    {
        key: 'languages',
        label: 'Languages',
        type: 'text',
        optional: true,
        prompt: 'Reply with *Languages* you speak.\nExample: _English (Fluent), Urdu (Native)_',
    },
    {
        key: 'certifications',
        label: 'Certifications',
        type: 'text',
        optional: true,
        prompt: 'Reply with any *Certifications or Courses* (separate with a new line or `;`).\nExample: _AWS Certified Developer; Google UX Certificate_',
    },
    {
        key: 'references',
        label: 'References',
        type: 'text',
        optional: true,
        prompt: 'Reply with *References* details or type _Available upon request_.',
    },
];

const sessions = new Map();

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

function cleanupExpiredSessions() {
    const now = Date.now();
    for (const [k, s] of sessions.entries()) {
        if (!s || now > s.expiresAt) {
            if (s?.data) s.data.photoBuffer = null;
            sessions.delete(k);
        }
    }
    if (sessions.size > MAX_SESSIONS) {
        const overflow = sessions.size - MAX_SESSIONS;
        let removed = 0;
        for (const k of sessions.keys()) {
            const s = sessions.get(k);
            if (s?.data) s.data.photoBuffer = null;
            sessions.delete(k);
            removed++;
            if (removed >= overflow) break;
        }
    }
}

function normalizePhoneDisplay(raw) {
    const trimmed = String(raw || '').trim();
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) return null;
    // Pakistani local format 03XXXXXXXXX -> +92 3XX XXXXXXX
    if (/^03\d{9}$/.test(digits)) {
        return `+92 ${digits.slice(1, 4)} ${digits.slice(4)}`;
    }
    // Pakistani 923XXXXXXXXX -> +92 3XX XXXXXXX
    if (/^923\d{9}$/.test(digits)) {
        return `+92 ${digits.slice(2, 5)} ${digits.slice(5)}`;
    }
    return trimmed.startsWith('+') ? `+${digits}` : trimmed;
}

function isValidEmail(raw) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(raw || '').trim());
}

function extractMessageContent(msg) {
    return normalizeMessageContent(msg?.message) || msg?.message || {};
}

function extractRawText(msg) {
    const m = extractMessageContent(msg);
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
        m?.imageMessage?.caption ||
        m?.videoMessage?.caption ||
        m?.buttonsResponseMessage?.selectedButtonId ||
        m?.templateButtonReplyMessage?.selectedId ||
        m?.listResponseMessage?.singleSelectReply?.selectedRowId ||
        ''
    ).trim();
}

function getQuotedStanzaId(msg) {
    const m = extractMessageContent(msg);
    return (
        m?.extendedTextMessage?.contextInfo?.stanzaId ||
        m?.imageMessage?.contextInfo?.stanzaId ||
        m?.documentMessage?.contextInfo?.stanzaId ||
        m?.buttonsResponseMessage?.contextInfo?.stanzaId ||
        m?.interactiveResponseMessage?.contextInfo?.stanzaId ||
        ''
    );
}

async function downloadImageBufferFromMsg(msg) {
    const m = extractMessageContent(msg);
    const imgMsg = m?.imageMessage;
    if (!imgMsg) return { ok: false, reason: 'no_image' };

    const declaredSize = Number(imgMsg.fileLength || 0);
    if (declaredSize > MAX_PHOTO_BYTES) {
        return { ok: false, reason: 'too_large' };
    }
    const mime = String(imgMsg.mimetype || 'image/jpeg').toLowerCase();
    if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(mime)) {
        return { ok: false, reason: 'bad_type' };
    }

    const stream = await downloadContentFromMessage(imgMsg, 'image');
    const chunks = [];
    let total = 0;
    for await (const chunk of stream) {
        total += chunk.length;
        if (total > MAX_PHOTO_BYTES) {
            return { ok: false, reason: 'too_large' };
        }
        chunks.push(chunk);
    }
    const buffer = Buffer.concat(chunks);
    if (buffer.length < 32) return { ok: false, reason: 'empty' };
    return { ok: true, buffer };
}

async function sendCvStyleAlbum(sock, chatId, quotedMsg, page = 0) {
    const allStyles = listAllStyles({ includeDisabled: false });
    if (!allStyles.length) {
        await sock.sendMessage(chatId, { text: 'No CV styles are available yet.' }, quotedMsg ? { quoted: quotedMsg } : undefined);
        return;
    }

    const totalPages = Math.max(1, Math.ceil(allStyles.length / ALBUM_PAGE_SIZE));
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    const slice = allStyles.slice(safePage * ALBUM_PAGE_SIZE, (safePage + 1) * ALBUM_PAGE_SIZE);

    const cards = slice.map((style) => {
        const previewBuf = getStylePreviewBuffer(style);
        return {
            title: style.name.slice(0, 50),
            subtitle: style.source === 'zip' ? 'Custom ZIP Style • Zaid Ashiq' : 'Sample: Zaid Ashiq',
            body: `${style.tagline || 'Print-ready A4 resume layout'}\n\nTap *Choose style* below to build your PDF CV.`,
            footer: 'ZAID MD • CV Builder',
            ...(previewBuf ? { image: previewBuf } : {}),
            buttons: [
                {
                    id: `.cvstyle_${style.id}`,
                    text: 'Choose style',
                },
            ],
        };
    });

    const pageNote = totalPages > 1 ? ` (Page ${safePage + 1}/${totalPages})` : '';
    const headerText = `╭──────────────────────╮\n│   *CV BUILDER MENU*   │\n╰──────────────────────╯\n\nSwipe through *${allStyles.length}* CV designs${pageNote} previewed with *Zaid Ashiq*.\nTap *Choose style* under any card to begin!`;

    await sendButtonMessage(
        sock,
        chatId,
        {
            forceStyle: '5',
            forceButtons: true,
            cards,
            carouselBody: headerText,
            footer: 'ZAID MD • A4 PDF CV Builder',
            _skipAutoCaption: true,
        },
        quotedMsg ? { quoted: quotedMsg } : undefined
    );

    if (safePage + 1 < totalPages) {
        const nextBtn = [
            { type: 'quick_reply', id: `.cvmore_${safePage + 1}`, text: 'View More Styles' },
        ];
        try {
            await sock.sendMessage(chatId, {
                interactive: {
                    body: `Showing styles ${safePage * ALBUM_PAGE_SIZE + 1}–${safePage * ALBUM_PAGE_SIZE + slice.length} of ${allStyles.length}.`,
                    footer: 'ZAID MD • CV Builder',
                    nativeFlow: { buttons: nextBtn, messageVersion: 1 },
                },
            });
        } catch (_) {
            await sock.sendMessage(chatId, { text: `More styles available! Send \`.cvmore_${safePage + 1}\` to view the next page.` });
        }
    }
}

async function sendStepPrompt(sock, chatId, session, quotedMsg) {
    const step = CV_STEPS[session.stepIndex];
    if (!step) return;

    const total = CV_STEPS.length;
    const stepNum = session.stepIndex + 1;
    const nonce = crypto.randomBytes(4).toString('hex');
    session.nonce = nonce;
    session.expiresAt = Date.now() + SESSION_TTL_MS;

    const groupHint = isGroupChat(chatId)
        ? '\n\n_Group tip: Reply directly to this boxed card._'
        : '';
    const reqTag = step.optional ? 'Optional' : 'Required';

    const body = [
        `┌──────────────────────────┐`,
        `│ *${step.label.toUpperCase()}* (${stepNum}/${total})`,
        `│ _${reqTag}_`,
        `└──────────────────────────┘`,
        ``,
        step.prompt + groupHint,
        ``,
        `⏱️ Expires in 15 min`,
    ].join('\n');

    const buttons = [];
    if (step.optional) {
        buttons.push({
            type: 'quick_reply',
            id: `.cvskip_${nonce}`,
            text: step.key === 'photo' ? 'Skip Photo' : 'Next',
        });
    }
    buttons.push({
        type: 'quick_reply',
        id: `.cvcancel_${nonce}`,
        text: 'Cancel',
    });

    let sent = null;
    try {
        sent = await sock.sendMessage(
            chatId,
            {
                interactive: {
                    header: { title: `CV Builder • ${session.styleName}`.slice(0, 60) },
                    body,
                    footer: 'ZAID MD • In-Chat CV Studio',
                    nativeFlow: {
                        buttons,
                        messageVersion: 1,
                    },
                },
            },
            quotedMsg ? { quoted: quotedMsg } : undefined
        );
    } catch (_) {
        const fallbackLines = [
            body,
            '',
            ...(step.optional ? [`• Skip this field: \`.cvskip_${nonce}\``] : []),
            `• Cancel builder: \`.cvcancel_${nonce}\``,
        ];
        sent = await sock.sendMessage(
            chatId,
            { text: fallbackLines.join('\n'), _skipInteractiveUpgrade: true },
            quotedMsg ? { quoted: quotedMsg } : undefined
        );
    }

    session.promptMessageId = sent?.key?.id || null;
}

async function finishAndSendCv(sock, chatId, sessionKey, session, quotedMsg) {
    sessions.delete(sessionKey);
    const style = getStyleById(session.styleId) || listAllStyles()[0];
    const formData = { ...session.data };
    // Release session references promptly
    session.data = {};

    try {
        await sock.sendMessage(
            chatId,
            { text: `⏳ Building your print-ready A4 PDF CV using *${style?.name || 'Modern Executive'}*...` },
            quotedMsg ? { quoted: quotedMsg } : undefined
        );
    } catch (_) {}

    try {
        const pdfBuffer = await generateCvPdfBuffer(style, formData);
        const fileName = sanitizePdfFilename(formData.name);
        const caption = [
            `✅ *Your CV is ready!*`,
            `👤 *Name:* ${formData.name}`,
            `🎨 *Style:* ${style?.name || 'Modern Executive'}`,
            `📄 *Format:* Print-ready A4 PDF`,
            ``,
            `_Want another design? Send \`.cv\` anytime._`,
        ].join('\n');

        await sock.sendMessage(
            chatId,
            {
                document: pdfBuffer,
                mimetype: 'application/pdf',
                fileName,
                caption,
                _skipAutoCaption: true,
                _skipInteractiveUpgrade: true,
            },
            quotedMsg ? { quoted: quotedMsg } : undefined
        );

        // Offer instant one-tap Web CV deployment on GitHub + Vercel
        try {
            const offer = await registerPendingWebCv({
                chatId,
                senderKey: session.senderKey,
                styleId: style?.id || session.styleId,
                formData,
            });
            const offerBody = [
                `🌐 *Want a Live Web Version of this CV?*`,
                ``,
                `Publish *${formData.name}*'s ${style?.name || 'CV'} layout to a new GitHub repo and Vercel live site:`,
                `🔗 Preview link: *https://${offer.previewDomain}*`,
                ``,
                `_Tap *Create Web CV* below to publish immediately (expires in 15 min)._`,
            ].join('\n');

            try {
                await sock.sendMessage(
                    chatId,
                    {
                        interactive: {
                            header: { title: 'Publish Live Web CV' },
                            body: offerBody,
                            footer: 'ZAID MD • Instant GitHub + Vercel Deploy',
                            nativeFlow: {
                                buttons: [
                                    { type: 'quick_reply', id: `.cvweb_${offer.nonce}`, text: 'Create Web CV' },
                                    { type: 'quick_reply', id: `.cvwebno_${offer.nonce}`, text: 'No Thanks' },
                                ],
                                messageVersion: 1,
                            },
                        },
                    },
                    quotedMsg ? { quoted: quotedMsg } : undefined
                );
            } catch (_) {
                await sock.sendMessage(
                    chatId,
                    {
                        text: `${offerBody}\n\n• Publish now: \`.cvweb_${offer.nonce}\`\n• Dismiss: \`.cvwebno_${offer.nonce}\``,
                        _skipInteractiveUpgrade: true,
                    },
                    quotedMsg ? { quoted: quotedMsg } : undefined
                );
            }
        } catch (_) {}
    } catch (err) {
        console.error('[cvBuilder] PDF generation failed:', err?.message || err);
        await sock.sendMessage(
            chatId,
            { text: `❌ Could not generate your CV PDF right now. Please try \`.cv\` again.` },
            quotedMsg ? { quoted: quotedMsg } : undefined
        );
    } finally {
        formData.photoBuffer = null;
    }
}

async function startCvSession(sock, chatId, msg, styleId) {
    cleanupExpiredSessions();
    const style = getStyleById(styleId);
    if (!style) {
        await sock.sendMessage(chatId, { text: 'That CV style is no longer available. Send `.cv` to view current styles.' }, { quoted: msg });
        return true;
    }

    const senderKey = getSenderKey(msg);
    const key = getSessionKey(chatId, senderKey);
    const session = {
        chatId,
        senderKey,
        styleId: style.id,
        styleName: style.name,
        stepIndex: 0,
        nonce: null,
        promptMessageId: null,
        expiresAt: Date.now() + SESSION_TTL_MS,
        data: {},
    };
    sessions.set(key, session);
    await sendStepPrompt(sock, chatId, session, msg);
    return true;
}

async function handlePendingCvBuilderMessage(sock, msg) {
    const chatId = msg?.key?.remoteJid;
    if (!chatId || !msg?.message) return false;
    cleanupExpiredSessions();

    const rawText = extractRawText(msg);
    const senderKey = getSenderKey(msg);
    const sessionKey = getSessionKey(chatId, senderKey);

    // 1. Style album pagination: .cvmore_<page>
    const moreMatch = rawText.match(/^\.cvmore_(\d+)$/i);
    if (moreMatch) {
        await sendCvStyleAlbum(sock, chatId, msg, Number(moreMatch[1] || 0));
        return true;
    }

    // 2. Choose style button click: .cvstyle_<styleId>
    const styleMatch = rawText.match(/^\.cvstyle_([a-z0-9-]+)$/i);
    if (styleMatch) {
        return await startCvSession(sock, chatId, msg, styleMatch[1].toLowerCase());
    }

    // 2b. One-tap post-PDF Web CV publish / dismiss actions
    const webPublishMatch = rawText.match(/^\.cvweb_([a-f0-9]+)$/i);
    if (webPublishMatch) {
        await publishPendingWebCv(sock, chatId, senderKey, webPublishMatch[1], msg);
        return true;
    }

    const webDismissMatch = rawText.match(/^\.cvwebno_([a-f0-9]+)$/i);
    if (webDismissMatch) {
        const res = dismissPendingWebCv(chatId, senderKey, webDismissMatch[1]);
        if (res.ok) {
            await sock.sendMessage(chatId, { text: 'Okay! Your PDF CV stays ready in chat. Send `.cv` anytime.' }, { quoted: msg });
        } else if (res.reason === 'sender_mismatch') {
            await sock.sendMessage(chatId, { text: 'Only the CV creator can dismiss this offer.' }, { quoted: msg });
        }
        return true;
    }

    // 3. Check active session for this user in this chat
    const session = sessions.get(sessionKey);
    if (!session) return false;

    // 4. Cancel button: .cvcancel_<nonce>
    const cancelMatch = rawText.match(/^\.cvcancel_([a-f0-9]+)$/i);
    if (cancelMatch) {
        if (session.nonce && cancelMatch[1].toLowerCase() === session.nonce.toLowerCase()) {
            if (session.data) session.data.photoBuffer = null;
            sessions.delete(sessionKey);
            await sock.sendMessage(chatId, { text: 'CV Builder cancelled. Send `.cv` anytime to start again.' }, { quoted: msg });
            return true;
        }
        return false;
    }

    // 5. Skip / Next button: .cvskip_<nonce>
    const skipMatch = rawText.match(/^\.cvskip_([a-f0-9]+)$/i);
    if (skipMatch) {
        if (session.nonce && skipMatch[1].toLowerCase() === session.nonce.toLowerCase()) {
            const currentStep = CV_STEPS[session.stepIndex];
            if (!currentStep?.optional) {
                await sock.sendMessage(chatId, { text: `*${currentStep.label}* is required and cannot be skipped.` }, { quoted: msg });
                return true;
            }
            session.stepIndex += 1;
            if (session.stepIndex >= CV_STEPS.length) {
                await finishAndSendCv(sock, chatId, sessionKey, session, msg);
            } else {
                await sendStepPrompt(sock, chatId, session, msg);
            }
            return true;
        }
        return false;
    }

    // 6. Group chat quote-only safety
    if (isGroupChat(chatId)) {
        const quotedId = getQuotedStanzaId(msg);
        if (!quotedId || quotedId !== session.promptMessageId) {
            return false;
        }
    }

    // 7. Yield if user sends another bot command (and clear stale session)
    if (/^[.!#/@][a-z]/i.test(rawText) && !/^\.cv(skip|cancel|style|more)_/i.test(rawText)) {
        if (session.data) session.data.photoBuffer = null;
        sessions.delete(sessionKey);
        return false;
    }

    const step = CV_STEPS[session.stepIndex];
    if (!step) {
        sessions.delete(sessionKey);
        return false;
    }

    // 8. Validate & store answer for current step
    if (step.type === 'image') {
        const m = extractMessageContent(msg);
        if (!m?.imageMessage) {
            await sock.sendMessage(
                chatId,
                { text: 'Please send a *photo* (JPEG/PNG/WebP) or tap *Skip Photo* to continue without one.' },
                { quoted: msg }
            );
            return true;
        }
        try {
            const dl = await downloadImageBufferFromMsg(msg);
            if (!dl.ok) {
                const reasonMsg = dl.reason === 'too_large'
                    ? 'That image is over 8 MB. Please send a smaller photo or tap *Skip Photo*.'
                    : 'Could not read that image. Send a JPEG/PNG photo or tap *Skip Photo*.';
                await sock.sendMessage(chatId, { text: reasonMsg }, { quoted: msg });
                return true;
            }
            session.data.photoBuffer = dl.buffer;
        } catch (_) {
            await sock.sendMessage(chatId, { text: 'Failed to download your photo. Please try again or tap *Skip Photo*.' }, { quoted: msg });
            return true;
        }
    } else if (step.type === 'phone') {
        const normalized = normalizePhoneDisplay(rawText);
        if (!normalized) {
            await sock.sendMessage(chatId, { text: 'Please enter a valid phone number (7–15 digits). Example: _03001234567_' }, { quoted: msg });
            return true;
        }
        session.data.phone = normalized;
    } else if (step.type === 'email') {
        if (!isValidEmail(rawText)) {
            await sock.sendMessage(chatId, { text: 'Please enter a valid email address (or tap *Next* to skip). Example: _name@example.com_' }, { quoted: msg });
            return true;
        }
        session.data.email = rawText.trim().slice(0, 120);
    } else {
        if (!rawText) {
            if (!step.optional) {
                await sock.sendMessage(chatId, { text: `*${step.label}* cannot be empty. Please reply with text.` }, { quoted: msg });
            } else {
                await sock.sendMessage(chatId, { text: `Please reply with text for *${step.label}*, or tap *Next* to skip.` }, { quoted: msg });
            }
            return true;
        }
        session.data[step.key] = rawText.slice(0, 2000);
    }

    session.stepIndex += 1;
    if (session.stepIndex >= CV_STEPS.length) {
        await finishAndSendCv(sock, chatId, sessionKey, session, msg);
    } else {
        await sendStepPrompt(sock, chatId, session, msg);
    }
    return true;
}

module.exports = {
    CV_STEPS,
    sendCvStyleAlbum,
    startCvSession,
    handlePendingCvBuilderMessage,
    normalizePhoneDisplay,
    isValidEmail,
    _sessions: sessions,
};
