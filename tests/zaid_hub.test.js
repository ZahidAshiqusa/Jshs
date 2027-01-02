'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { baileysHub, isPersonalDmJid } = require('../lib/baileysHub');
const { detectPlatform, isPrivateOrBlockedIp, assertSafePublicUrl } = require('../lib/smartDownloader');

test('isPersonalDmJid enforces personal 1-on-1 DMs only', () => {
    assert.equal(isPersonalDmJid('923001234567@s.whatsapp.net'), true);
    assert.equal(isPersonalDmJid('1234567890@lid'), true);
    assert.equal(isPersonalDmJid('120363000000000000@g.us'), false);
    assert.equal(isPersonalDmJid('120363000000000000@newsletter'), false);
    assert.equal(isPersonalDmJid('status@broadcast'), false);
    assert.equal(isPersonalDmJid('923001234567@broadcast'), false);
});

test('sendRichMessage strictly blocks View Once text and media outside personal DMs', async () => {
    const mockSock = {
        user: { id: '923299931199:1@s.whatsapp.net' },
        sendMessage: async (jid, content) => ({ key: { id: 'm1', remoteJid: jid, fromMe: true }, message: content }),
        relayMessage: async () => {},
    };

    for (const nonDm of ['120363000000000000@g.us', '120363000000000000@newsletter', 'status@broadcast']) {
        await assert.rejects(
            () => baileysHub.sendRichMessage(mockSock, { jid: nonDm, kind: 'text', text: 'secret', viewOnce: true }),
            (err) => err && err.status === 400 && err.code === 'VIEW_ONCE_DM_ONLY'
        );
        await assert.rejects(
            () => baileysHub.sendRichMessage(mockSock, { jid: nonDm, kind: 'image', buffer: Buffer.from('img'), viewOnce: true }),
            (err) => err && err.status === 400 && err.code === 'VIEW_ONCE_DM_ONLY'
        );
    }

    const okDm = await baileysHub.sendRichMessage(mockSock, {
        jid: '923001234567@s.whatsapp.net',
        kind: 'image',
        buffer: Buffer.from('img-bytes'),
        caption: 'once',
        viewOnce: true,
    });
    assert.equal(okDm.ok, true);
    assert.equal(okDm.viewOnce, true);
});

test('smartDownloader detects all major platforms and blocks private/internal URLs', async () => {
    assert.equal(detectPlatform('https://www.youtube.com/watch?v=abc').platform, 'youtube');
    assert.equal(detectPlatform('https://youtu.be/abc').platform, 'youtube');
    assert.equal(detectPlatform('https://vm.tiktok.com/ZM123/').platform, 'tiktok');
    assert.equal(detectPlatform('https://www.instagram.com/reel/abc/').platform, 'instagram');
    assert.equal(detectPlatform('https://fb.watch/xyz/').platform, 'facebook');
    assert.equal(detectPlatform('https://x.com/user/status/123').platform, 'twitter');
    assert.equal(detectPlatform('https://pin.it/abc').platform, 'pinterest');
    assert.equal(detectPlatform('https://www.snapchat.com/spotlight/123').platform, 'snapchat');
    assert.equal(detectPlatform('https://cdn.example.com/clip.mp4').platform, 'direct');

    for (const ip of ['127.0.0.1', '10.0.0.5', '172.16.1.1', '192.168.1.10', '169.254.169.254', '::1', '0.0.0.0']) {
        assert.equal(isPrivateOrBlockedIp(ip), true, `Expected ${ip} blocked`);
    }
    assert.equal(isPrivateOrBlockedIp('8.8.8.8'), false);

    for (const badUrl of ['http://127.0.0.1:3000/api/health', 'http://localhost/secret', 'http://169.254.169.254/latest', 'file:///etc/passwd', 'javascript:alert(1)']) {
        await assert.rejects(() => assertSafePublicUrl(badUrl));
    }
});

test('baileysHub reports Baileys 7.4.0 capabilities and supports local backup export', () => {
    const cap = baileysHub.getCapabilitiesCatalog();
    assert.equal(cap.baileysVersion, '7.4.0');
    assert.ok(cap.messaging.some((x) => /View Once Text/i.test(x)));
    assert.ok(cap.interactive.some((x) => /Buttons/i.test(x)));
    assert.ok(cap.interactive.some((x) => /Selector/i.test(x)));
    const backup = baileysHub.exportLocalBackup();
    assert.equal(backup.app, 'Zaid MD');
    assert.ok(Array.isArray(backup.chats));
});
