// ZAID MD - Settings
// All values are read from environment variables (.env.zeb / .env / platform env).

const path = require('path');
const dotenv = require('dotenv');
dotenv.config({ path: path.join(__dirname, '.env.zeb') });
dotenv.config({ override: false });

const settings = {
  // ── Bot Identity ─────────────────────────────────────────────────────────
  botName:     process.env.BOT_NAME     || 'ZAID MD',
  botOwner:    process.env.BOT_OWNER    || 'ZAID LTD.',
  ownerName:   process.env.BOT_OWNER    || 'ZAID LTD.',
  caption:     process.env.BOT_CAPTION  || 'Powered By ZAID LTD.',
  packname:    process.env.PACK_NAME    || 'ZAID MD',
  author:      process.env.PACK_AUTHOR  || 'ZAID LTD.',
  description: 'ZAID MD WhatsApp Bot — Powered By ZAID LTD.',
  version:     '1.0.0',

  // ── Owner & Session ──────────────────────────────────────────────────────
  // ownerNumber: your WhatsApp number with country code, no + or spaces
  ownerNumber: (process.env.OWNER_NUMBER || '923299931199').replace(/[^0-9]/g, '') || '923299931199',

  // ── Behaviour ────────────────────────────────────────────────────────────
  prefix:      process.env.PREFIX       || '.',
  timezone:    process.env.TIMEZONE     || 'Asia/Karachi',
  commandMode: process.env.COMMAND_MODE || 'public',   // 'public' or 'private'

  // ── Auto Features ────────────────────────────────────────────────────────
  AUTO_STATUS_REACT:  process.env.AUTO_STATUS_REACT  || 'false',
  AUTO_STATUS_REPLY:  process.env.AUTO_STATUS_REPLY  || 'false',
  AUTO_STATUS_MSG:    process.env.AUTO_STATUS_MSG     || 'Viewed By ZAID MD — Powered By ZAID LTD.',
  AUTOREAD:           process.env.AUTOREAD            || 'false',
  AUTOTYPE:           process.env.AUTOTYPE            || 'false',
  AUTORECORD:         process.env.AUTORECORD          || 'false',
  AUTORECORDTYPE:     process.env.AUTORECORDTYPE      || 'false',
  ALWAYSONLINE:       process.env.ALWAYSONLINE        || 'false',

  // ── API Keys ─────────────────────────────────────────────────────────────
  giphyApiKey: process.env.GIPHY_API_KEY || '',
};

module.exports = settings;
