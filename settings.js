// Dani MD - Settings
// All values are read from environment variables.
// Copy .env.example to .env and fill in your details,
// OR set them as environment variables on your hosting platform.

require('dotenv').config({ override: true });

const settings = {
  // ── Bot Identity ─────────────────────────────────────────────────────────
  botName:     process.env.BOT_NAME     || 'Dani MD',
  botOwner:    process.env.BOT_OWNER    || 'Dani Joiya',
  ownerName:   process.env.BOT_OWNER    || 'Dani Joiya',
  caption:     process.env.BOT_CAPTION  || 'Powered By Dani Joiya',
  packname:    process.env.PACK_NAME    || 'Dani MD',
  author:      process.env.PACK_AUTHOR  || 'Dani Joiya',
  description: 'Dani MD WhatsApp Bot — Powered By Dani Joiya.',
  version:     '1.0.0',

  // ── Owner & Session ──────────────────────────────────────────────────────
  // ownerNumber: your WhatsApp number with country code, no + or spaces
  ownerNumber: (process.env.OWNER_NUMBER || '923291001302').replace(/[^0-9]/g, '') || '923291001302',

  // ── Behaviour ────────────────────────────────────────────────────────────
  prefix:      process.env.PREFIX       || '.',
  timezone:    process.env.TIMEZONE     || 'Asia/Karachi',
  commandMode: process.env.COMMAND_MODE || 'public',   // 'public' or 'private'

  // ── Auto Features ────────────────────────────────────────────────────────
  AUTO_STATUS_REACT:  process.env.AUTO_STATUS_REACT  || 'false',
  AUTO_STATUS_REPLY:  process.env.AUTO_STATUS_REPLY  || 'false',
  AUTO_STATUS_MSG:    process.env.AUTO_STATUS_MSG     || 'Viewed By Dani MD — Powered By Dani Joiya',
  AUTOREAD:           process.env.AUTOREAD            || 'false',
  AUTOTYPE:           process.env.AUTOTYPE            || 'false',
  AUTORECORD:         process.env.AUTORECORD          || 'false',
  AUTORECORDTYPE:     process.env.AUTORECORDTYPE      || 'false',
  ALWAYSONLINE:       process.env.ALWAYSONLINE        || 'false',

  // ── API Keys ─────────────────────────────────────────────────────────────
  giphyApiKey: process.env.GIPHY_API_KEY || '',
};

module.exports = settings;

