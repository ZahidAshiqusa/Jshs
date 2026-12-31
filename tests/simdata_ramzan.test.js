'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const buttonHelperPath = require.resolve(path.join(__dirname, '..', 'lib', 'buttonHelper.js'));
const simDbPath = require.resolve(path.join(__dirname, '..', 'lib', 'simDatabase.js'));

const dispatchedAlbums = [];
require.cache[buttonHelperPath] = {
    id: buttonHelperPath,
    filename: buttonHelperPath,
    loaded: true,
    exports: {
        sendButtonMessage: async (sock, chatId, payload, options) => {
            dispatchedAlbums.push({ chatId, payload, options });
            return { key: { id: `mock-${dispatchedAlbums.length}` } };
        }
    }
};
delete require.cache[simDbPath];

const simDatabase = require('../lib/simDatabase');

const SCREENSHOT_PAYLOAD = {
    success: true,
    developer: 'Ramzan Ahsan',
    group: 'https://chat.whatsapp.com/LoPLHHogOI9GRJOGvD2AsN',
    query: '03054854754',
    query_type: 'NUMBER',
    extracted_cnic: '3310211444485',
    total_numbers_found: 5,
    sim_data: [
        { number: '03092372077', name: 'SHAHZADA GULFAM .', cnic: '3310211444485', address: 'House No P-835 luqman abad , 207 City FAISALABAD Tehsil FAISALABAD', network: 'Jazz' },
        { number: '03206442043', name: 'SHAHZADA GULFAM .', cnic: '3310211444485', address: 'House No P-835 luqman abad , 207 City FAISALABAD Tehsil FAISALABAD', network: 'Warid/Jazz' },
        { number: '03230510754', name: 'SHAHZADA GULFAM .', cnic: '3310211444485', address: 'House No P-835 luqman abad , 207 City FAISALABAD Tehsil FAISALABAD', network: 'Warid/Jazz' },
        { number: '03020678739', name: 'SHAHZADA GULFAM .', cnic: '3310211444485', address: 'House No P-835 luqman abad , 207 City FAISALABAD Tehsil FAISALABAD', network: 'Jazz' },
        { number: '03054854754', name: 'SHAHZADA GULFAM .', cnic: '3310211444485', address: 'House No P-835 luqman abad , 207 City FAISALABAD Tehsil FAISALABAD', network: 'Jazz' }
    ],
    truecaller: [
        { number: '03092372077', name: 'abu g liaqut ali' },
        { number: '03206442043', name: 'gull' },
        { number: '03230510754', name: 'Unknown' },
        { number: '03020678739', name: 'shomaiza shafiq' },
        { number: '03054854754', name: 'pubg girl' }
    ]
};

test('detectSimOrCnicQuery normalizes PK mobile numbers and enforces CNIC starting 1-5', () => {
    for (const input of ['03054854754', '+923054854754', '923054854754', '00923054854754', '0305-4854754']) {
        const res = simDatabase.detectSimOrCnicQuery(input);
        assert.ok(res, `Expected phone match for ${input}`);
        assert.equal(res.type, 'phone');
        assert.equal(res.query03, '03054854754');
        assert.equal(res.query923, '923054854754');
    }

    for (const cnic of ['1310211444485', '2310211444485', '3310211444485', '33102-1144485-5', '4310211444485', '5310211444485']) {
        const res = simDatabase.detectSimOrCnicQuery(cnic);
        assert.ok(res, `Expected CNIC match for ${cnic}`);
        assert.equal(res.type, 'cnic');
        assert.equal(res.query03.length, 13);
        assert.match(res.query03, /^[1-5]\d{12}$/);
    }

    for (const invalid of ['0123456789012', '6310211444485', '7310211444485', '8310211444485', '9310211444485', '123456789012']) {
        const res = simDatabase.detectSimOrCnicQuery(invalid);
        assert.equal(res, null, `Expected rejection for ${invalid}`);
    }
});

test('resolveSimDataApiBase and buildSimDataRequestUrl default to ramzandev.cv and reject insecure URLs', () => {
    const prev = process.env.SIMDATA_API_URL;
    try {
        delete process.env.SIMDATA_API_URL;
        assert.equal(simDatabase.resolveSimDataApiBase(), 'https://ramzandev.cv/api/simdata');
        assert.equal(
            simDatabase.buildSimDataRequestUrl('03054854754'),
            'https://ramzandev.cv/api/simdata?query=03054854754'
        );

        process.env.SIMDATA_API_URL = 'http://insecure.example.com/api';
        assert.equal(simDatabase.resolveSimDataApiBase(), 'https://ramzandev.cv/api/simdata');

        process.env.SIMDATA_API_URL = 'https://proxy.example.com/v2/simdata';
        assert.equal(
            simDatabase.buildSimDataRequestUrl('3310211444485'),
            'https://proxy.example.com/v2/simdata?query=3310211444485'
        );
    } finally {
        if (prev === undefined) delete process.env.SIMDATA_API_URL;
        else process.env.SIMDATA_API_URL = prev;
    }
});

test('parseRamzanSimDataPayload strips third-party branding and keeps all SIM + Truecaller entries', () => {
    const parsed = simDatabase.parseRamzanSimDataPayload(SCREENSHOT_PAYLOAD, '03054854754');
    assert.equal(parsed.success, true);
    assert.equal(parsed.queryType, 'NUMBER');
    assert.equal(parsed.extractedCnic, '3310211444485');
    assert.equal(parsed.totalNumbersFound, 5);
    assert.equal(parsed.simRecords.length, 5);
    assert.equal(parsed.truecallerRecords.length, 5);
    assert.equal(parsed.truecallerRecords[2].name, 'Unknown');

    const serialized = JSON.stringify(parsed);
    assert.equal(serialized.includes('Ramzan Ahsan'), false);
    assert.equal(serialized.includes('chat.whatsapp.com'), false);
});

test('performSimOrCnicLookup handles success, not-found, and timeout/HTTP errors cleanly without fallback', async () => {
    const origFetch = global.fetch;
    const requestedUrls = [];
    try {
        // 1. Success path with exact screenshot payload
        global.fetch = async (url) => {
            requestedUrls.push(String(url));
            return { ok: true, status: 200, json: async () => SCREENSHOT_PAYLOAD };
        };
        const okRes = await simDatabase.performSimOrCnicLookup('+923054854754');
        assert.equal(requestedUrls[0], 'https://ramzandev.cv/api/simdata?query=03054854754');
        assert.equal(okRes.ok, true);
        assert.equal(okRes.apiError, false);
        assert.equal(okRes.notFound, false);
        assert.equal(okRes.extractedCnic, '3310211444485');
        assert.equal(okRes.detailCards.length, 5);
        assert.equal(okRes.truecallerCards.length, 5);
        assert.equal(okRes.whatsappText.includes('Ramzan Ahsan'), false);
        assert.equal(okRes.whatsappText.includes('chat.whatsapp.com'), false);

        // 2. CNIC lookup (dashed input normalized to 13 digits)
        const cnicRes = await simDatabase.performSimOrCnicLookup('33102-1144485-5');
        assert.equal(requestedUrls[1], 'https://ramzandev.cv/api/simdata?query=3310211444855');
        assert.equal(cnicRes.type, 'cnic');
        assert.equal(cnicRes.ok, true);

        // 3. Not found path (success: false)
        global.fetch = async () => ({
            ok: true,
            status: 200,
            json: async () => ({ success: false, sim_data: [], truecaller: [] })
        });
        const nfRes = await simDatabase.performSimOrCnicLookup('03001234567');
        assert.equal(nfRes.ok, false);
        assert.equal(nfRes.notFound, true);
        assert.equal(nfRes.apiError, false);
        assert.equal(nfRes.whatsappText, 'No record found');
        assert.equal(nfRes.detailCards.length, 0);
        assert.equal(nfRes.truecallerCards.length, 0);

        // 4. Timeout / HTTP 500 path
        global.fetch = async () => ({ ok: false, status: 500, json: async () => ({}) });
        const errRes = await simDatabase.performSimOrCnicLookup('03001234567');
        assert.equal(errRes.ok, false);
        assert.equal(errRes.notFound, false);
        assert.equal(errRes.apiError, true);
        assert.equal(errRes.whatsappText, 'Lookup service is temporarily unavailable. Please try again.');
    } finally {
        global.fetch = origFetch;
    }
});

test('sendSimLookupWhatsAppReply dispatches two separate swipeable albums and caches DP checks once per number', async () => {
    const origFetch = global.fetch;
    dispatchedAlbums.length = 0;

    const checkedJids = [];
    const sentTexts = [];
    const mockSock = {
        onWhatsApp: async (jid) => {
            checkedJids.push(jid);
            return [{ exists: jid === '923092372077@s.whatsapp.net', jid }];
        },
        profilePictureUrl: async () => null,
        sendMessage: async (chatId, msg) => {
            sentTexts.push({ chatId, msg });
            return { key: { id: `txt-${sentTexts.length}` } };
        }
    };

    try {
        global.fetch = async () => ({ ok: true, status: 200, json: async () => SCREENSHOT_PAYLOAD });
        const lookup = await simDatabase.performSimOrCnicLookup('03054854754');
        await simDatabase.sendSimLookupWhatsAppReply(mockSock, '923299931199@s.whatsapp.net', lookup);

        assert.equal(dispatchedAlbums.length, 2, 'Expected two separate swipeable albums');
        assert.match(dispatchedAlbums[0].payload.carouselBody, /\*SIM Details Results\*/);
        assert.equal(dispatchedAlbums[0].payload.cards.length, 5);
        assert.equal(dispatchedAlbums[0].payload.cards[0].buttons[0].text, 'Copy Details');
        assert.equal(dispatchedAlbums[0].payload.footer, 'Owner: Zaid LTD.');

        assert.match(dispatchedAlbums[1].payload.carouselBody, /\*Truecaller Results\*/);
        assert.equal(dispatchedAlbums[1].payload.cards.length, 5);
        assert.equal(dispatchedAlbums[1].payload.cards[0].buttons[0].text, 'Copy Caller');
        assert.equal(dispatchedAlbums[1].payload.footer, 'Owner: Zaid LTD.');

        // Verify shared DP cache: 5 unique numbers checked ONCE across both albums (10 cards total)
        assert.equal(checkedJids.length, 5);
        assert.equal(new Set(checkedJids).size, 5);

        // Verify clean error and not-found text replies
        await simDatabase.sendSimLookupWhatsAppReply(mockSock, '923299931199@s.whatsapp.net', {
            ok: false,
            apiError: true,
            error: 'Lookup service is temporarily unavailable. Please try again.'
        });
        await simDatabase.sendSimLookupWhatsAppReply(mockSock, '923299931199@s.whatsapp.net', {
            ok: false,
            notFound: true
        });
        assert.equal(sentTexts[0].msg.text, 'Lookup service is temporarily unavailable. Please try again.');
        assert.equal(sentTexts[1].msg.text, 'No record found');
    } finally {
        global.fetch = origFetch;
    }
});
