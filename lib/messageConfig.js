'use strict';

/**
 * Clean Message Context Configuration
 * Channel-forwarded metadata and hardcoded WhatsApp channel links are disabled.
 */

const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./storagePaths');

const OFFICIAL_CHANNEL_CACHE_PATH = path.join(DATA_DIR, 'official_channel.json');
try {
    if (fs.existsSync(OFFICIAL_CHANNEL_CACHE_PATH)) {
        fs.unlinkSync(OFFICIAL_CHANNEL_CACHE_PATH);
    }
} catch (_) {}

function sanitizeContextInfo(extraContextInfo) {
    if (!extraContextInfo || typeof extraContextInfo !== 'object') {
        return undefined;
    }
    const cleaned = { ...extraContextInfo };
    const hadNewsletterForward = Boolean(cleaned.forwardedNewsletterMessageInfo);
    delete cleaned.forwardedNewsletterMessageInfo;
    if (hadNewsletterForward || Number(cleaned.forwardingScore) >= 999) {
        delete cleaned.forwardingScore;
        delete cleaned.isForwarded;
    }
    return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

function getOfficialChannelInfo() {
    return {
        newsletterJid: null,
        newsletterName: null,
        inviteCode: null,
        inviteUrl: null,
        resolved: false,
    };
}

function setResolvedOfficialChannel() {
    return null;
}

function getChannelForwardContextInfo(extraContextInfo = {}) {
    return sanitizeContextInfo(extraContextInfo) || {};
}

module.exports = {
    OFFICIAL_CHANNEL_INVITE_CODE: '',
    OFFICIAL_CHANNEL_URL: '',
    OFFICIAL_CHANNEL_NAME: '',
    sanitizeContextInfo,
    getOfficialChannelInfo,
    setResolvedOfficialChannel,
    getChannelForwardContextInfo,
    get channelInfo() {
        return {};
    },
};
