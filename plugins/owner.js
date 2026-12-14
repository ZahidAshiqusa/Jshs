// ZAID LTD. Owner Command
const settings = require('../settings');
const { bot } = require('../lib/pluginLoader');

bot({
  command: ['owner'],
  description: 'Get owner information',
  category: 'general',
}, async (sock, chatId) => {
  await sock.sendMessage(chatId, {
    text: '*👑 ZAID LTD. Owner*\n\n👤 *Name:* ZAID LTD.\n📞 *Number:* +' + (settings.ownerNumber || '923299931199'),
  });
});
