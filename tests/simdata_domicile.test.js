'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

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

const RAMZAN_PAYLOAD = {
    success: true,
    developer: 'Ramzan Ahsan',
    group: 'https://chat.whatsapp.com/LoPLHHOgOI9GRJOGvD2AsN',
    query: '03054854754',
    query_type: 'NUMBER',
    extracted_cnic: '3110254468527',
    total_numbers_found: 2,
    sim_data: [
        { number: '03092372077', name: 'SHAHZADA GULFAM', cnic: '3110254468527', address: 'Model Town B, Bahawalpur', network: 'Jazz' },
        { number: '03206442043', name: 'SHAHZADA GULFAM', cnic: '3110254468527', address: 'Model Town B, Bahawalpur', network: 'Warid/Jazz' }
    ],
    truecaller: [
        { number: '03092372077', name: 'abu g liaqut ali' },
        { number: '03206442043', name: 'gull' }
    ]
};

test('detectSimOrCnicQuery and isPunjabCnic enforce PK phone & CNIC rules', () => {
    for (const input of ['03054854754', '+923054854754', '923054854754', '00923054854754', '0305-4854754']) {
        const res = simDatabase.detectSimOrCnicQuery(input);
        assert.ok(res);
        assert.equal(res.type, 'phone');
        assert.equal(res.query03, '03054854754');
    }

    assert.equal(simDatabase.isPunjabCnic('3110254468527'), true);
    assert.equal(simDatabase.isPunjabCnic('31102-5446852-7'), true);
    for (const nonPunjab of ['1310211444485', '2310211444485', '4210198765431', '5440011223345', '03054854754']) {
        assert.equal(simDatabase.isPunjabCnic(nonPunjab), false);
    }

    for (const invalid of ['0123456789012', '6310211444485', '9310211444485']) {
        assert.equal(simDatabase.detectSimOrCnicQuery(invalid), null);
    }
});

test('resolveSimDataApiBase and resolveDomicileApiBase enforce public HTTPS origins', () => {
    const prevSim = process.env.SIMDATA_API_URL;
    const prevDom = process.env.DOMICILE_API_URL;
    try {
        delete process.env.SIMDATA_API_URL;
        delete process.env.DOMICILE_API_URL;
        assert.equal(simDatabase.buildSimDataRequestUrl('03054854754'), 'https://ramzandev.cv/api/simdata?query=03054854754');
        assert.equal(simDatabase.buildDomicileRequestUrl('31102-5446852-7'), 'https://domicile.punjab.gov.pk/AjaxCall.aspx?ID=3110254468527');

        process.env.SIMDATA_API_URL = 'http://insecure.example.com/api';
        process.env.DOMICILE_API_URL = 'https://127.0.0.1/AjaxCall.aspx';
        assert.equal(simDatabase.resolveSimDataApiBase(), 'https://ramzandev.cv/api/simdata');
        assert.equal(simDatabase.resolveDomicileApiBase(), 'https://domicile.punjab.gov.pk/AjaxCall.aspx');

        process.env.DOMICILE_API_URL = 'https://169.254.169.254/latest/meta-data';
        assert.equal(simDatabase.resolveDomicileApiBase(), 'https://domicile.punjab.gov.pk/AjaxCall.aspx');
    } finally {
        if (prevSim === undefined) delete process.env.SIMDATA_API_URL;
        else process.env.SIMDATA_API_URL = prevSim;
        if (prevDom === undefined) delete process.env.DOMICILE_API_URL;
        else process.env.DOMICILE_API_URL = prevDom;
    }
});

test('parseDomicileResponse handles JSON, ASP.NET {d}, HTML tables, plain text, and strips scripts/not-found', () => {
    const jsonCards = simDatabase.parseDomicileResponse(JSON.stringify({
        Name: 'Ahmed Raza',
        Father_Name: 'Muhammad Akram',
        CNIC: '3110254468527',
        District: 'Bahawalpur',
        Tehsil: 'Bahawalnagar',
        Status: 'Approved',
        Note: 'N/A'
    }), '3110254468527');
    assert.equal(jsonCards.length, 1);
    assert.equal(jsonCards[0].pairs.some((p) => p.key === 'District' && p.value === 'Bahawalpur'), true);
    assert.equal(jsonCards[0].pairs.some((p) => p.key === 'Note'), false);

    const wrappedCards = simDatabase.parseDomicileResponse(JSON.stringify({
        d: JSON.stringify({ Name: 'Sana Malik', District: 'Lahore' })
    }));
    assert.equal(wrappedCards.length, 1);
    assert.equal(wrappedCards[0].pairs[0].value, 'Sana Malik');

    const htmlCards = simDatabase.parseDomicileResponse(
        '<script>alert(1)</script><table><tr><th>Applicant Name</th><td>Bilal Khan</td></tr><tr><td>District</td><td>Multan</td></tr></table>'
    );
    assert.equal(htmlCards.length, 1);
    assert.equal(htmlCards[0].pairs.length, 2);
    assert.equal(JSON.stringify(htmlCards).includes('alert'), false);

    const kvCards = simDatabase.parseDomicileResponse('Name: Usman Tariq | District: Faisalabad | Status: Verified');
    assert.equal(kvCards.length, 1);
    assert.equal(kvCards[0].pairs.length, 3);

    for (const empty of ['', 'null', 'No record found', 'Record Not Found', '<html><body><input name="__VIEWSTATE"></body></html>']) {
        assert.deepEqual(simDatabase.parseDomicileResponse(empty), []);
    }
});

test('performSimOrCnicLookup triggers Domicile only for Punjab CNICs (3...) and skips gracefully on timeout', async () => {
    const origFetch = global.fetch;
    try {
        // 1. Mobile lookup -> RamzanDev only, NEVER calls Domicile
        const mobileUrls = [];
        global.fetch = async (url) => {
            mobileUrls.push(String(url));
            return { ok: true, status: 200, json: async () => RAMZAN_PAYLOAD };
        };
        const mRes = await simDatabase.performSimOrCnicLookup('+923054854754');
        assert.equal(mobileUrls.length, 1);
        assert.equal(mobileUrls[0], 'https://ramzandev.cv/api/simdata?query=03054854754');
        assert.equal(mRes.ok, true);
        assert.equal(mRes.domicileStatus, 'skipped');
        assert.equal(mRes.domicileCards.length, 0);
        assert.equal(JSON.stringify(mRes).includes('Ramzan Ahsan'), false);
        assert.equal(JSON.stringify(mRes).includes('chat.whatsapp.com'), false);

        // 2. Non-Punjab CNIC (starting with 4) -> skips Domicile
        const sindhUrls = [];
        global.fetch = async (url) => {
            sindhUrls.push(String(url));
            return { ok: true, status: 200, json: async () => RAMZAN_PAYLOAD };
        };
        const sRes = await simDatabase.performSimOrCnicLookup('42101-9876543-1');
        assert.equal(sindhUrls.length, 1);
        assert.equal(sRes.domicileStatus, 'skipped');

        // 3. Punjab CNIC (starting with 3) -> calls BOTH in parallel, Domicile returns record
        const punjabUrls = [];
        global.fetch = async (url) => {
            const u = String(url);
            punjabUrls.push(u);
            if (u.includes('domicile.punjab.gov.pk')) {
                return {
                    ok: true,
                    status: 200,
                    text: async () => JSON.stringify({ Name: 'SHAHZADA GULFAM', District: 'Bahawalnagar', Status: 'Verified' })
                };
            }
            return { ok: true, status: 200, json: async () => RAMZAN_PAYLOAD };
        };
        const pRes = await simDatabase.performSimOrCnicLookup('31102-5446852-7');
        assert.equal(punjabUrls.length, 2);
        assert.equal(punjabUrls.some((u) => u === 'https://ramzandev.cv/api/simdata?query=3110254468527'), true);
        assert.equal(punjabUrls.some((u) => u === 'https://domicile.punjab.gov.pk/AjaxCall.aspx?ID=3110254468527'), true);
        assert.equal(pRes.ok, true);
        assert.equal(pRes.detailCards.length, 2);
        assert.equal(pRes.truecallerCards.length, 2);
        assert.equal(pRes.domicileStatus, 'found');
        assert.equal(pRes.domicileCards.length, 1);

        // 4. Punjab CNIC where Domicile times out -> still delivers SIM & Truecaller cleanly
        global.fetch = async (url) => {
            const u = String(url);
            if (u.includes('domicile.punjab.gov.pk')) {
                throw new Error('Timeout');
            }
            return { ok: true, status: 200, json: async () => RAMZAN_PAYLOAD };
        };
        const tRes = await simDatabase.performSimOrCnicLookup('3110254468527');
        assert.equal(tRes.ok, true);
        assert.equal(tRes.detailCards.length, 2);
        assert.equal(tRes.truecallerCards.length, 2);
        assert.equal(tRes.domicileStatus, 'unavailable');
        assert.equal(tRes.domicileCards.length, 0);

        // 5. Punjab CNIC where RamzanDev has no record but Domicile returns verified data
        global.fetch = async (url) => {
            const u = String(url);
            if (u.includes('domicile.punjab.gov.pk')) {
                return { ok: true, status: 200, text: async () => 'Name: Ali Hassan | District: Lahore' };
            }
            return { ok: true, status: 200, json: async () => ({ success: false, sim_data: [], truecaller: [] }) };
        };
        const dOnly = await simDatabase.performSimOrCnicLookup('3520212345671');
        assert.equal(dOnly.ok, true);
        assert.equal(dOnly.detailCards.length, 0);
        assert.equal(dOnly.truecallerCards.length, 0);
        assert.equal(dOnly.domicileCards.length, 1);
    } finally {
        global.fetch = origFetch;
    }
});

test('sendSimLookupWhatsAppReply dispatches 3 separate albums (SIM, Truecaller, Domicile) with shared DP cache', async () => {
    const origFetch = global.fetch;
    dispatchedAlbums.length = 0;

    const checkedJids = [];
    const mockSock = {
        onWhatsApp: async (jid) => {
            checkedJids.push(jid);
            return [{ exists: jid === '923092372077@s.whatsapp.net', jid }];
        },
        profilePictureUrl: async () => null,
        sendMessage: async () => ({ key: { id: 'txt-1' } })
    };

    try {
        global.fetch = async (url) => {
            if (String(url).includes('domicile.punjab.gov.pk')) {
                return { ok: true, status: 200, text: async () => JSON.stringify({ Name: 'SHAHZADA GULFAM', District: 'Bahawalnagar' }) };
            }
            return { ok: true, status: 200, json: async () => RAMZAN_PAYLOAD };
        };
        const lookup = await simDatabase.performSimOrCnicLookup('3110254468527');
        await simDatabase.sendSimLookupWhatsAppReply(mockSock, '923299931199@s.whatsapp.net', lookup);

        assert.equal(dispatchedAlbums.length, 3, 'Expected 3 separate swipeable albums');
        assert.match(dispatchedAlbums[0].payload.carouselBody, /\*SIM Details Results\*/);
        assert.equal(dispatchedAlbums[0].payload.cards[0].buttons[0].text, 'Copy Details');
        assert.match(dispatchedAlbums[1].payload.carouselBody, /\*Truecaller Results\*/);
        assert.equal(dispatchedAlbums[1].payload.cards[0].buttons[0].text, 'Copy Caller');
        assert.match(dispatchedAlbums[2].payload.carouselBody, /\*Domicile Verification\*/);
        assert.equal(dispatchedAlbums[2].payload.cards[0].buttons[0].text, 'Copy Domicile');

        // Shared DP cache across SIM and Truecaller albums (2 unique numbers)
        assert.equal(checkedJids.length, 2);
        assert.equal(new Set(checkedJids).size, 2);

        // Verify Loading 1/29 edit flow was removed from dani_custom_commands.js
        const cmdSrc = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'dani_custom_commands.js'), 'utf8');
        assert.equal(cmdSrc.includes('Loading 1/29'), false);
        assert.equal(cmdSrc.includes('createMilestoneTracker'), false);
    } finally {
        global.fetch = origFetch;
    }
});
