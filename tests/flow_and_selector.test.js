'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('flowInputHelper: signs, verifies, rejects tampered/expired tokens and parses nfm_reply only', async () => {
    const flow = require('../lib/flowInputHelper');

    const token = flow.createFlowToken({
        command: 'yts',
        prefix: '.',
        senderJid: '923001234567@s.whatsapp.net',
        ttlMs: 60_000,
    });
    assert.ok(token.startsWith('zfl_'));

    const verified = flow.verifyFlowToken(token);
    assert.equal(verified.command, 'yts');
    assert.equal(verified.prefix, '.');
    assert.equal(verified.sender, '923001234567');

    // Tampered token must fail
    const tampered = `${token.slice(0, -2)}AA`;
    assert.equal(flow.verifyFlowToken(tampered), null);

    // Valid nfm_reply wrapped in ephemeralMessage
    const replyMsg = {
        ephemeralMessage: {
            message: {
                interactiveResponseMessage: {
                    nativeFlowResponseMessage: {
                        name: 'galaxy_message',
                        paramsJson: JSON.stringify({
                            response_json: JSON.stringify({
                                flow_token: token,
                                query: 'Pasoori Coke Studio',
                            }),
                        }),
                    },
                },
            },
        },
    };
    const parsed = flow.parseNativeFlowReply(replyMsg);
    assert.ok(parsed);
    assert.equal(parsed.command, '.yts Pasoori Coke Studio');
    assert.equal(parsed.query, 'Pasoori Coke Studio');

    // Plain text reply MUST return null (Flow-only guarantee)
    assert.equal(flow.parseNativeFlowReply({ conversation: 'Pasoori Coke Studio' }), null);
    assert.equal(
        flow.parseNativeFlowReply({ extendedTextMessage: { text: 'Pasoori Coke Studio' } }),
        null
    );

    // Invalid token inside nfm_reply MUST return null
    const badReply = {
        interactiveResponseMessage: {
            nativeFlowResponseMessage: {
                name: 'galaxy_message',
                paramsJson: JSON.stringify({
                    response_json: JSON.stringify({
                        flow_token: tampered,
                        query: 'Faded',
                    }),
                }),
            },
        },
    };
    assert.equal(flow.parseNativeFlowReply(badReply), null);

    // Schema shape (matches banking-style "Enter Song Name" -> "Send Answer")
    const schema = flow.getWhatsAppFlowJsonSchema();
    assert.equal(schema.version, '6.0');
    assert.equal(schema.screens[0].id, 'QUERY_SCREEN');
    assert.equal(schema.screens[0].title, 'Enter Song Name');
    assert.equal(schema.screens[0].data.submit_label.__example__, 'Send Answer');
    assert.ok(schema.screens[0].layout.children.some((c) => c.type === 'TextInput' && c.name === 'query'));
});

test('flowInputHelper: in-chat boxed OTP card works with zero external website, Cancel button, DM reply, group quote-only, and optional Meta Flow', async () => {
    const flow = require('../lib/flowInputHelper');
    const prevFlowId = process.env.WA_FLOW_ID_INPUT;
    try {
        delete process.env.WA_FLOW_ID_INPUT;

        const status = flow.getFlowInputStatus();
        assert.equal(status.mode, 'in_chat_boxed');
        assert.equal(status.externalWebsiteRemoved, true);
        assert.equal(status.promptTtlMinutes, 5);

        const dmJid = '923001234567@s.whatsapp.net';
        const groupJid = '120363000000000000@g.us';
        const groupMember = '923009876543@s.whatsapp.net';
        const otherMember = '923005554444@s.whatsapp.net';
        const sent = [];

        const mockSock = {
            _sessionNumber: '923299931199',
            user: { id: '923299931199:1@s.whatsapp.net' },
            sendMessage: async (jid, payload) => {
                sent.push({ jid, payload });
                return { key: { id: `box_${sent.length}`, remoteJid: jid } };
            },
            relayMessage: async () => {
                throw new Error('should send in-chat boxed card when WA_FLOW_ID_INPUT is unset');
            },
        };

        // 1. DM flow: sends boxed OTP card with Cancel quick_reply button and NO cta_url link
        await flow.sendFlowInputPrompt(mockSock, dmJid, {
            command: 'play',
            headerTitle: 'Play Song MP3',
            fieldLabel: 'Song Name',
            helperText: 'Alan Walker Faded',
        });
        assert.equal(sent.length, 1);
        const dmCard = sent[0].payload.interactive;
        assert.ok(dmCard.body.includes('5 mins'));
        assert.ok(!dmCard.body.includes('/flow-input'));
        assert.equal(dmCard.nativeFlow.buttons.length, 1);
        assert.equal(dmCard.nativeFlow.buttons[0].type, 'quick_reply');
        assert.equal(dmCard.nativeFlow.buttons[0].text, 'Cancel');
        const cancelId = dmCard.nativeFlow.buttons[0].id;
        assert.ok(cancelId.startsWith(flow.CANCEL_ID_PREFIX));

        // 2. Typing another bot command (e.g. .menu) clears the prompt and returns false so .menu runs normally
        const menuHandled = await flow.handlePendingInChatInput(mockSock, {
            key: { remoteJid: dmJid, fromMe: false, id: 'm_menu' },
            message: { conversation: '.menu' },
        });
        assert.equal(menuHandled, false);
        assert.equal(flow.getPendingPromptForSender('923299931199', dmJid, dmJid), null);

        // 3. Re-open DM prompt and answer with plain next message
        await flow.sendFlowInputPrompt(mockSock, dmJid, { command: 'play' });
        const dispatched = [];
        const dmAnswerHandled = await flow.handlePendingInChatInput(
            mockSock,
            {
                key: { remoteJid: dmJid, fromMe: false, id: 'm_song' },
                message: { conversation: 'Pasoori Coke Studio' },
            },
            {
                dispatch: async (ctx) => dispatched.push(ctx),
            }
        );
        assert.equal(dmAnswerHandled, true);
        assert.equal(dispatched.length, 1);
        assert.equal(dispatched[0].record.command, 'play');
        assert.equal(dispatched[0].query, 'Pasoori Coke Studio');

        // Replay / follow-up message after consumption MUST NOT trigger again
        const secondMsgHandled = await flow.handlePendingInChatInput(
            mockSock,
            {
                key: { remoteJid: dmJid, fromMe: false, id: 'm_extra' },
                message: { conversation: 'random chat message' },
            },
            {
                dispatch: async (ctx) => dispatched.push(ctx),
            }
        );
        assert.equal(secondMsgHandled, false);
        assert.equal(dispatched.length, 1);

        // 4. Cancel button clears pending prompt and sends confirmation
        const cancelSentBefore = sent.length;
        await flow.sendFlowInputPrompt(mockSock, dmJid, { command: 'yts' });
        const freshCancelId = sent[sent.length - 1].payload.interactive.nativeFlow.buttons[0].id;
        const cancelled = await flow.handlePendingInChatInput(mockSock, {
            key: { remoteJid: dmJid, fromMe: false, id: 'm_cancel' },
            message: { templateButtonReplyMessage: { selectedId: freshCancelId } },
        });
        assert.equal(cancelled, true);
        assert.equal(flow.getPendingPromptForSender('923299931199', dmJid, dmJid), null);
        assert.match(sent[sent.length - 1].payload.text, /Cancelled/);
        assert.ok(sent.length > cancelSentBefore + 1);

        // 5. Group chat: ignores unquoted chatter AND quotes from other members, accepts exact quote from requester
        const groupBox = await flow.sendFlowInputPrompt(
            mockSock,
            groupJid,
            { command: 'song' },
            { key: { remoteJid: groupJid, participant: groupMember, id: 'g_cmd' } }
        );
        const groupBoxId = groupBox.key.id;

        const ignoredUnquoted = await flow.handlePendingInChatInput(mockSock, {
            key: { remoteJid: groupJid, participant: groupMember, id: 'g_chat' },
            message: { conversation: 'hello everyone' },
        });
        assert.equal(ignoredUnquoted, false);

        const ignoredOtherUser = await flow.handlePendingInChatInput(mockSock, {
            key: { remoteJid: groupJid, participant: otherMember, id: 'g_other' },
            message: {
                extendedTextMessage: {
                    text: 'Faded',
                    contextInfo: { stanzaId: groupBoxId },
                },
            },
        });
        assert.equal(ignoredOtherUser, false);

        const groupDispatched = [];
        const acceptedQuote = await flow.handlePendingInChatInput(
            mockSock,
            {
                key: { remoteJid: groupJid, participant: groupMember, id: 'g_reply' },
                message: {
                    extendedTextMessage: {
                        text: 'Faded Alan Walker',
                        contextInfo: { stanzaId: groupBoxId },
                    },
                },
            },
            {
                dispatch: async (ctx) => groupDispatched.push(ctx),
            }
        );
        assert.equal(acceptedQuote, true);
        assert.equal(groupDispatched.length, 1);
        assert.equal(groupDispatched[0].query, 'Faded Alan Walker');

        // 6. URL command rejects javascript: URLs while keeping prompt alive until valid https:// link
        await flow.sendFlowInputPrompt(mockSock, dmJid, { command: 'ig' });
        const badUrlHandled = await flow.handlePendingInChatInput(mockSock, {
            key: { remoteJid: dmJid, fromMe: false, id: 'm_badurl' },
            message: { conversation: 'javascript:alert(1)' },
        });
        assert.equal(badUrlHandled, true);
        assert.match(sent[sent.length - 1].payload.text, /valid \*https:\/\//i);
        assert.ok(flow.getPendingPromptForSender('923299931199', dmJid, dmJid));

        const goodUrlDispatched = [];
        const goodUrlHandled = await flow.handlePendingInChatInput(
            mockSock,
            {
                key: { remoteJid: dmJid, fromMe: false, id: 'm_goodurl' },
                message: { conversation: 'https://instagram.com/reel/abc123/' },
            },
            { dispatch: async (ctx) => goodUrlDispatched.push(ctx) }
        );
        assert.equal(goodUrlHandled, true);
        assert.equal(goodUrlDispatched.length, 1);

        // 7. Disallowed command must be rejected
        assert.throws(() => {
            flow.registerPendingPrompt({
                command: 'restart',
                sessionNumber: '923299931199',
                chatJid: dmJid,
            });
        });

        // 8. Optional Meta Flow path still works when WA_FLOW_ID_INPUT is explicitly configured
        process.env.WA_FLOW_ID_INPUT = '123456789012345';
        const relayed = [];
        const mockRelaySock = {
            user: { id: '923299931199:1@s.whatsapp.net' },
            sendMessage: async () => {
                throw new Error('should relay native galaxy_message when WA_FLOW_ID_INPUT is set');
            },
            relayMessage: async (jid, msg) => {
                relayed.push({ jid, msg });
            },
        };
        await flow.sendFlowInputPrompt(mockRelaySock, dmJid, {
            command: 'play',
            headerTitle: 'Play Song',
            ctaLabel: 'Enter Song Name',
            fieldLabel: 'Song Name',
            submitLabel: 'Send Answer',
        });
        assert.equal(relayed.length, 1);
        const metaBtn = relayed[0].msg.viewOnceMessage.message.interactiveMessage.nativeFlowMessage.buttons[0];
        assert.equal(metaBtn.name, 'galaxy_message');
        const params = JSON.parse(metaBtn.buttonParamsJson);
        assert.equal(params.flow_id, '123456789012345');
        assert.equal(params.flow_cta, 'Enter Song Name');
        assert.equal(params.flow_action_payload.data.submit_label, 'Send Answer');
        assert.ok(flow.verifyFlowToken(params.flow_token));
    } finally {
        if (prevFlowId === undefined) delete process.env.WA_FLOW_ID_INPUT;
        else process.env.WA_FLOW_ID_INPUT = prevFlowId;
    }
});

test('config & buttonHelper: enforce Selector-Only menu style and never throw cfg ReferenceError', async () => {
    const config = require('../lib/config');
    assert.equal(config.DEFAULT_CONFIG.BUTTON_STYLE, '2');
    assert.equal(config.DEFAULT_CONFIG.BUTTONMODE, 'on');

    const tmpCfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zaid-cfg-'));
    const testSid = `999${Date.now().toString().slice(-6)}`;
    try {
        config.saveConfig({ ...config.DEFAULT_CONFIG, BUTTONMODE: 'off', BUTTON_STYLE: '5' }, testSid);
        const reloaded = config.loadConfig(testSid);
        assert.equal(reloaded.BUTTONMODE, 'on');
        assert.equal(reloaded.BUTTON_STYLE, '2');
    } finally {
        const { DATA_DIR } = require('../lib/storagePaths');
        const cfgFile = path.join(DATA_DIR, `config_${testSid}.json`);
        if (fs.existsSync(cfgFile)) fs.rmSync(cfgFile, { force: true });
        fs.rmSync(tmpCfgDir, { recursive: true, force: true });
    }

    const { getButtonConfig, sendButtonMessage } = require('../lib/buttonHelper');
    const bc = getButtonConfig(null);
    assert.equal(bc.enabled, true);
    assert.equal(bc.style, '2');

    const sent = [];
    const mockSock = {
        user: { id: '923299931199:1@s.whatsapp.net' },
        sendMessage: async (jid, payload) => {
            sent.push({ jid, payload });
            return { key: { id: 'btn_1' } };
        },
    };
    await sendButtonMessage(mockSock, '923001234567@s.whatsapp.net', {
        title: 'Test Selector',
        text: 'Pick a command',
        menuTitle: 'Select Category',
        forceStyle: '6', // Must still coerce to Selector-Only ('2')
        sections: [
            {
                title: 'Main',
                rows: [{ id: '.menu', title: 'Main Menu', description: 'Open menu' }],
            },
        ],
    });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].payload.interactive.nativeFlow.buttons[0].type, 'single_select');

    const bset = require('../plugins/bset');
    const intercepted = await bset.handlePendingBsetReply(
        mockSock,
        '923001234567@s.whatsapp.net',
        { message: { conversation: '3' } }
    );
    assert.equal(intercepted, false);
});
