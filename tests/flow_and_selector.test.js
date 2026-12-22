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

    // Schema shape
    const schema = flow.getWhatsAppFlowJsonSchema();
    assert.equal(schema.version, '6.0');
    assert.equal(schema.screens[0].id, 'QUERY_SCREEN');
    assert.ok(schema.screens[0].layout.children.some((c) => c.type === 'TextInput' && c.name === 'query'));
});

test('flowInputHelper: zero-secret cta_url popup form works without WA_FLOW_ID_INPUT and enforces single-use + allowlist', async () => {
    const flow = require('../lib/flowInputHelper');
    const prevFlowId = process.env.WA_FLOW_ID_INPUT;
    const prevAppUrl = process.env.APP_URL;
    const prevRailwayDomain = process.env.RAILWAY_PUBLIC_DOMAIN;
    try {
        delete process.env.WA_FLOW_ID_INPUT;
        delete process.env.APP_URL;
        process.env.RAILWAY_PUBLIC_DOMAIN = 'zaid-bot.up.railway.app';

        // Public URL auto-detection from Railway env
        const resolved = flow.resolvePublicBaseUrl();
        assert.equal(resolved.url, 'https://zaid-bot.up.railway.app');
        assert.equal(resolved.source, 'env');

        const sent = [];
        const mockSock = {
            _sessionNumber: '923299931199',
            user: { id: '923299931199:1@s.whatsapp.net' },
            sendMessage: async (jid, payload) => {
                sent.push({ jid, payload });
                return { key: { id: 'msg_1' } };
            },
            relayMessage: async () => {
                throw new Error('should send interactive cta_url first');
            },
        };

        await flow.sendFlowInputPrompt(mockSock, '923001234567@s.whatsapp.net', {
            command: 'yts',
            headerTitle: 'YouTube Search',
            ctaLabel: 'Enter Song Name',
            fieldLabel: 'Song Name',
            example: 'Alan Walker Faded',
        });
        assert.equal(sent.length, 1);
        const btn = sent[0].payload.interactive.nativeFlow.buttons[0];
        assert.equal(btn.type, 'cta_url');
        assert.equal(btn.text, 'Enter Song Name');
        assert.ok(btn.url.startsWith('https://zaid-bot.up.railway.app/flow-input?t='));

        const token = new URL(btn.url).searchParams.get('t');
        const sessionState = flow.getPopupSessionState(token);
        assert.equal(sessionState.ok, true);
        assert.equal(sessionState.session.command, 'yts');
        assert.equal(sessionState.session.fieldLabel, 'Song Name');

        // First submit succeeds
        const firstSubmit = flow.consumePopupSession(token, 'Pasoori Coke Studio');
        assert.equal(firstSubmit.ok, true);
        assert.equal(firstSubmit.query, 'Pasoori Coke Studio');

        // Replay MUST be rejected
        const replay = flow.consumePopupSession(token, 'Faded');
        assert.equal(replay.ok, false);
        assert.equal(replay.reason, 'already_used');

        // URL command rejects javascript: and non-URLs
        const igSession = flow.createPopupSession({
            command: 'ig',
            prefix: '.',
            sessionNumber: '923299931199',
            chatJid: '923001234567@s.whatsapp.net',
        });
        assert.equal(flow.consumePopupSession(igSession.token, 'javascript:alert(1)').ok, false);
        assert.equal(flow.consumePopupSession(igSession.token, 'https://instagram.com/reel/abc123/').ok, true);

        // Disallowed command must be rejected
        assert.throws(() => {
            flow.createPopupSession({
                command: 'restart',
                sessionNumber: '923299931199',
                chatJid: '923001234567@s.whatsapp.net',
            });
        });

        // Optional Meta Flow path still works when WA_FLOW_ID_INPUT is explicitly configured
        process.env.WA_FLOW_ID_INPUT = '123456789012345';
        const relayed = [];
        const mockRelaySock = {
            user: { id: '923299931199:1@s.whatsapp.net' },
            sendMessage: async () => {
                throw new Error('should relay native galaxy_message instead of cta_url when WA_FLOW_ID_INPUT is set');
            },
            relayMessage: async (jid, msg) => {
                relayed.push({ jid, msg });
            },
        };

        await flow.sendFlowInputPrompt(mockRelaySock, '923001234567@s.whatsapp.net', {
            command: 'play',
            headerTitle: 'Play Song',
            ctaLabel: 'Enter Song Name',
            fieldLabel: 'Song Name',
        });
        assert.equal(relayed.length, 1);
        const metaBtn = relayed[0].msg.viewOnceMessage.message.interactiveMessage.nativeFlowMessage.buttons[0];
        assert.equal(metaBtn.name, 'galaxy_message');
        const params = JSON.parse(metaBtn.buttonParamsJson);
        assert.equal(params.flow_id, '123456789012345');
        assert.ok(flow.verifyFlowToken(params.flow_token));
    } finally {
        if (prevFlowId === undefined) delete process.env.WA_FLOW_ID_INPUT;
        else process.env.WA_FLOW_ID_INPUT = prevFlowId;
        if (prevAppUrl === undefined) delete process.env.APP_URL;
        else process.env.APP_URL = prevAppUrl;
        if (prevRailwayDomain === undefined) delete process.env.RAILWAY_PUBLIC_DOMAIN;
        else process.env.RAILWAY_PUBLIC_DOMAIN = prevRailwayDomain;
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

test('prediction/database: pure-JS JSON fallback works when ZAID_FORCE_JSON_DB=1', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zaid-json-db-'));
    const prevDataDir = process.env.DATA_DIR;
    const prevForceJson = process.env.ZAID_FORCE_JSON_DB;
    const prevRailwayVol = process.env.RAILWAY_VOLUME_MOUNT_PATH;
    const dbModPath = require.resolve('../lib/prediction/database');
    const storagePathsModPath = require.resolve('../lib/storagePaths');

    try {
        process.env.DATA_DIR = tmpDir;
        process.env.ZAID_FORCE_JSON_DB = '1';
        delete process.env.RAILWAY_VOLUME_MOUNT_PATH;
        delete require.cache[dbModPath];
        delete require.cache[storagePathsModPath];

        const db = require('../lib/prediction/database');
        assert.equal(db.getStorageMode(), 'json_fallback');

        const baseTs = 1_700_000_000;
        const candles = [
            { timestamp: baseTs, open: 1.25, high: 1.252, low: 1.249, close: 1.251, volume: 10 },
            { timestamp: baseTs + 60, open: 1.251, high: 1.253, low: 1.25, close: 1.2525, volume: 15 },
        ];
        assert.equal(db.saveCandles('twelvedata', 'GBP/USD', '1min', candles), 2);
        assert.equal(db.getCandles('twelvedata', 'GBP/USD', '1min', 10).length, 2);

        const matched = [
            {
                timestamp: baseTs,
                symbol: 'GBP/USD',
                interval: '1min',
                tdClose: 1.251,
                yfClose: 1.2511,
                priceDiff: 0.0001,
                priceDiffPct: 0.008,
                consensusPrice: 1.25105,
                agreementFlag: 1,
                open: 1.25,
                high: 1.252,
                low: 1.249,
                close: 1.25105,
                volume: 10,
            },
        ];
        assert.equal(db.saveMatchedCandles(matched), 1);
        assert.equal(db.getMatchedCandles('GBP/USD', '1min', 10).length, 1);

        const saved = db.recordPrediction({
            symbol: 'GBP/USD',
            interval: '1min',
            direction: 'UP',
            confidence: 0.82,
            entryPrice: 1.251,
            targetPrice: 1.2525,
            stopLoss: 1.25,
            horizonCandles: 3,
            timestamp: baseTs,
        });
        assert.ok(saved);

        const settings = db.saveSignalSettings({
            activePair: 'GBP/USD',
            broadcastEnabled: false,
            minConfidence: 0.72,
        });
        assert.equal(settings.activePair, 'GBP/USD');
        assert.equal(db.getSignalSettings().minConfidence, 0.72);

        const predCsv = db.exportPredictionsCsv('GBP/USD');
        assert.match(predCsv, /GBP\/USD/);
        const candleCsv = db.exportMatchedCandlesCsv('GBP/USD', '1min');
        assert.match(candleCsv, /consensus_price|GBP\/USD/i);

        db.closeDb();
    } finally {
        if (prevDataDir === undefined) delete process.env.DATA_DIR;
        else process.env.DATA_DIR = prevDataDir;
        if (prevForceJson === undefined) delete process.env.ZAID_FORCE_JSON_DB;
        else process.env.ZAID_FORCE_JSON_DB = prevForceJson;
        if (prevRailwayVol === undefined) delete process.env.RAILWAY_VOLUME_MOUNT_PATH;
        else process.env.RAILWAY_VOLUME_MOUNT_PATH = prevRailwayVol;
        delete require.cache[dbModPath];
        delete require.cache[storagePathsModPath];
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});
