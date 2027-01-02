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

test('allows any valid WhatsApp number by default when ALLOWED_WHATSAPP_NUMBERS is unset', () => {
    const prev = process.env.ALLOWED_WHATSAPP_NUMBERS;
    delete process.env.ALLOWED_WHATSAPP_NUMBERS;
    try {
        assert.equal(getAllowedWhatsAppNumbers(), null);
        assert.equal(isAllowedWhatsAppNumber('+923299931199'), true);
        assert.equal(isAllowedWhatsAppNumber('03001234567'), true);
        assert.equal(isAllowedWhatsAppNumber('14155552671'), true);
        assert.equal(assertAllowedWhatsAppNumber('03001234567'), '923001234567');

        for (const bad of ['', 'abc', '123']) {
            assert.equal(isAllowedWhatsAppNumber(bad), false);
            assert.throws(() => assertAllowedWhatsAppNumber(bad), (err) => err && err.status === 400);
        }
    } finally {
        if (prev === undefined) delete process.env.ALLOWED_WHATSAPP_NUMBERS;
        else process.env.ALLOWED_WHATSAPP_NUMBERS = prev;
    }
});

test('supports optional opt-in ALLOWED_WHATSAPP_NUMBERS env restriction', () => {
    const prev = process.env.ALLOWED_WHATSAPP_NUMBERS;
    process.env.ALLOWED_WHATSAPP_NUMBERS = '+923299931199';
    try {
        assert.equal(isAllowedWhatsAppNumber('+923299931199'), true);
        assert.equal(isAllowedWhatsAppNumber('03001234567'), false);
        assert.throws(
            () => assertAllowedWhatsAppNumber('03001234567'),
            (err) => err && err.status === 403 && err.code === 'WHATSAPP_NUMBER_NOT_ALLOWED'
        );
    } finally {
        if (prev === undefined) delete process.env.ALLOWED_WHATSAPP_NUMBERS;
        else process.env.ALLOWED_WHATSAPP_NUMBERS = prev;
    }
});
