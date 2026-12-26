'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    normalizeWhatsAppNumber,
    isAllowedWhatsAppNumber,
    assertAllowedWhatsAppNumber,
    getAllowedWhatsAppNumbers,
} = require('../lib/allowedWhatsApp');

test('normalizes Pakistani local and international formats identically', () => {
    assert.equal(normalizeWhatsAppNumber('03299931199'), '923299931199');
    assert.equal(normalizeWhatsAppNumber('+92 329 9931199'), '923299931199');
    assert.equal(normalizeWhatsAppNumber('00923299931199'), '923299931199');
    assert.equal(normalizeWhatsAppNumber('9203299931199'), '923299931199');
    assert.equal(normalizeWhatsAppNumber('3299931199'), '923299931199');
    assert.equal(normalizeWhatsAppNumber('92329-993-1199'), '923299931199');
});

test('strictly allows only +923299931199 by default and blocks every other number with 403', () => {
    const prev = process.env.ALLOWED_WHATSAPP_NUMBERS;
    delete process.env.ALLOWED_WHATSAPP_NUMBERS;
    try {
        const set = getAllowedWhatsAppNumbers();
        assert.deepEqual(Array.from(set), ['923299931199']);

        assert.equal(isAllowedWhatsAppNumber('+923299931199'), true);
        assert.equal(isAllowedWhatsAppNumber('03299931199'), true);
        assert.equal(isAllowedWhatsAppNumber('00923299931199'), true);
        assert.equal(assertAllowedWhatsAppNumber('03299931199'), '923299931199');

        for (const blocked of ['+923001234567', '03001234567', '923299931198', '14155552671', '', 'abc']) {
            assert.equal(isAllowedWhatsAppNumber(blocked), false, `Expected ${blocked} to be blocked`);
            assert.throws(
                () => assertAllowedWhatsAppNumber(blocked),
                (err) => err && err.status === 403 && err.code === 'WHATSAPP_NUMBER_NOT_ALLOWED'
            );
        }
    } finally {
        if (prev === undefined) delete process.env.ALLOWED_WHATSAPP_NUMBERS;
        else process.env.ALLOWED_WHATSAPP_NUMBERS = prev;
    }
});

test('sessionManager blocks unauthorized numbers before creating sockets or folders', async () => {
    const sessionManager = require('../lib/sessionManager');
    await assert.rejects(
        () => sessionManager.generatePairingCode('03001234567'),
        (err) => err && err.status === 403 && /923299931199/.test(err.message)
    );
    await assert.rejects(
        () => sessionManager.activateSession('ZAID~923001234567~abc123', ''),
        (err) => err && err.status === 403 && /923299931199/.test(err.message)
    );
    await assert.rejects(
        () => sessionManager.activateSession('ZAID~923299931199~abc123', '923001234567'),
        (err) => err && err.status === 403 && /923299931199/.test(err.message)
    );
});
