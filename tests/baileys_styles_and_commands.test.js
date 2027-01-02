'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { baileysHub, extractTextAndKind, safeHttpUrl } = require('../lib/baileysHub');

test('safeHttpUrl allows http/https and blocks dangerous schemes', () => {
    assert.equal(safeHttpUrl('https://example.com/learn'), 'https://example.com/learn');
    assert.equal(safeHttpUrl('http://example.com'), 'http://example.com/');
    assert.equal(safeHttpUrl('javascript:alert(1)'), '');
    assert.equal(safeHttpUrl('data:text/html,<script>1</script>'), '');
    assert.equal(safeHttpUrl(''), '');
});

test('extractTextAndKind parses WhatsApp messageStubType into service banners', () => {
    const e2e = extractTextAndKind({ messageStubType: 'E2E_ENCRYPTED' });
    assert.equal(e2e.kind, 'service');
    assert.equal(e2e.meta.tone, 'amber');
    assert.equal(e2e.meta.icon, 'lock');
    assert.match(e2e.text, /end-to-end encrypted/i);

    const grp = extractTextAndKind({ messageStubType: 'GROUP_CREATE' });
    assert.equal(grp.kind, 'service');
    assert.equal(grp.meta.tone, 'neutral');
    assert.match(grp.text, /Group created/i);
});

test('extractTextAndKind parses fresh and legacy Baileys 7.4.0 message types', () => {
    assert.equal(extractTextAndKind({ message: { groupInviteMessage: { groupName: 'Devs', inviteCode: 'ABC' } } }).kind, 'group_invite');
    assert.equal(extractTextAndKind({ message: { newsletterAdminInviteMessage: { newsletterName: 'News', newsletterJid: '1@newsletter' } } }).kind, 'newsletter_invite');
    assert.equal(extractTextAndKind({ message: { productMessage: { product: { title: 'Widget' } } } }).kind, 'product');
    assert.equal(extractTextAndKind({ message: { invoiceMessage: { note: 'Paid' } } }).kind, 'invoice');
    assert.equal(extractTextAndKind({ message: { limitSharingMessage: { sharingLimited: true } } }).kind, 'service');
    assert.equal(extractTextAndKind({ message: { albumMessage: { expectedImageCount: 3, expectedVideoCount: 1 } } }).kind, 'album');
    assert.equal(extractTextAndKind({ message: { stickerPackMessage: { name: 'Cats', publisher: 'Zaid' } } }).kind, 'sticker_pack');
});

test('sendRichMessage supports local service banner without socket and real Baileys 7.4.0 + legacy modes with mock socket', async () => {
    const localRes = await baileysHub.sendRichMessage(null, {
        jid: '923001234567@s.whatsapp.net',
        kind: 'service',
        mode: 'local',
        text: 'Messages and calls are end-to-end encrypted.',
        learnMoreUrl: 'https://whatsapp.com/security',
        tone: 'amber',
        icon: 'lock',
    });
    assert.equal(localRes.ok, true);
    assert.equal(localRes.mode, 'local');

    const sentPayloads = [];
    const relayed = [];
    const mockSock = {
        user: { id: '923000000000:1@s.whatsapp.net' },
        sendMessage: async (jid, content) => {
            sentPayloads.push({ jid, content });
            return { key: { remoteJid: jid, fromMe: true, id: `m_${sentPayloads.length}` }, message: { conversation: 'ok' } };
        },
        relayMessage: async (jid, message) => {
            relayed.push({ jid, message });
        },
    };

    await baileysHub.sendRichMessage(mockSock, { jid: '923001234567', kind: 'service', mode: 'limit_sharing', enabled: true });
    assert.equal(sentPayloads.at(-1).content.limitSharing, true);

    await baileysHub.sendRichMessage(mockSock, { jid: '923001234567', kind: 'service', mode: 'disappearing', durationSeconds: 604800 });
    assert.equal(sentPayloads.at(-1).content.disappearingMessagesInChat, 604800);

    await baileysHub.sendRichMessage(mockSock, { jid: '923001234567', kind: 'service', mode: 'chat_theme', colorScheme: 'Emerald' });
    assert.deepEqual(sentPayloads.at(-1).content.chatTheme, { colorScheme: 'Emerald' });

    await baileysHub.sendRichMessage(mockSock, { jid: '923001234567', kind: 'legacy_buttons', title: 'Old', body: 'Pick one', buttons: [{ text: 'Yes' }, { text: 'No' }] });
    assert.ok(sentPayloads.at(-1).content.replyButtons);

    await baileysHub.sendRichMessage(mockSock, { jid: '923001234567', kind: 'legacy_template', title: 'Tpl', body: 'Visit', buttons: [{ type: 'url', text: 'Open', value: 'https://example.com' }] });
    assert.ok(sentPayloads.at(-1).content.template);

    await baileysHub.sendRichMessage(mockSock, { jid: '923001234567', kind: 'legacy_list', title: 'List', body: 'Select', sections: [{ title: 'Sec', rows: [{ title: 'Row 1', id: 'r1' }] }] });
    assert.ok(sentPayloads.at(-1).content.list);

    await baileysHub.sendRichMessage(mockSock, { jid: '923001234567', kind: 'invoice', title: 'Order', amount: '140000' });
    assert.match(sentPayloads.at(-1).content.interactive.body, /₨ 140,000/);

    await baileysHub.sendRichMessage(mockSock, { jid: '923001234567', kind: 'form', title: 'Survey', body: 'Fill', fields: [{ label: 'Name', type: 'text', required: true }] });
    assert.ok(relayed.at(-1).message.interactiveMessage.nativeFlowMessage.buttons[0].name === 'form_message');

    await baileysHub.sendRichMessage(mockSock, { jid: '923001234567', kind: 'group_invite', groupJid: '12345@g.us', inviteCode: 'ABCXYZ', groupName: 'Zaid Group' });
    assert.ok(relayed.at(-1).message.groupInviteMessage);

    await baileysHub.sendRichMessage(mockSock, { jid: '923001234567', kind: 'newsletter_invite', newsletterJid: '12345@newsletter', newsletterName: 'Zaid Channel' });
    assert.ok(relayed.at(-1).message.newsletterAdminInviteMessage);

    // View Once remains blocked in groups
    await assert.rejects(
        () => baileysHub.sendRichMessage(mockSock, { jid: '12345@g.us', kind: 'text', text: 'secret', viewOnce: true }),
        /personal 1-on-1 DMs/i
    );
});

test('commands.txt and minimal .env.example are generated cleanly', () => {
    const commandsPath = path.join(__dirname, '..', 'commands.txt');
    assert.equal(fs.existsSync(commandsPath), true);
    const cmdsText = fs.readFileSync(commandsPath, 'utf8');
    assert.match(cmdsText, /Total Registered Commands:\s*\d+/);
    assert.match(cmdsText, /^\.service\b/m);
    assert.match(cmdsText, /^\.bstyle\b/m);
    assert.match(cmdsText, /^\.ping\b/m);

    const envText = fs.readFileSync(path.join(__dirname, '..', '.env.example'), 'utf8');
    const activeVars = envText.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => l.split('=')[0]);
    assert.deepEqual(activeVars, ['OWNER_NUMBER', 'PORT', 'DATA_DIR']);
});
