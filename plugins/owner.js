// Dani Joiya Owner Command
const settings = require('../settings');
const { bot } = require('../lib/pluginLoader');

bot({
  command: ['owner'],
  description: 'Get owner information',
  category: 'general',
}, async (sock, chatId) => {
  await sock.sendMessage(chatId, {
    text: '*👑 Dani Joiya Owner*\n\n👤 *Name:* Dani Joiya\n📞 *Number:* +' + (settings.ownerNumber || '923291001302'),
  });
});
