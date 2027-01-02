'use strict';

/**
 * WhatsApp number normalization and optional allowlist guard.
 *
 * Default posture: OPEN — any valid WhatsApp number can link and use Zaid MD.
 * Optional restriction: set ALLOWED_WHATSAPP_NUMBERS in server-side env
 * (comma-separated numbers) to restrict pairing to specific accounts.
 */

const DEFAULT_ALLOWED_WHATSAPP_NUMBER = '';
const UNAUTHORIZED_WHATSAPP_ERROR = 'This WhatsApp number is not in the server allowlist.';

function normalizeWhatsAppNumber(raw) {
    let digits = String(raw || '').trim().replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('00')) digits = digits.slice(2);
    if (/^03\d{9}$/.test(digits)) {
        digits = `92${digits.slice(1)}`;
    } else if (/^3\d{9}$/.test(digits)) {
        digits = `92${digits}`;
    } else if (/^9203\d{9}$/.test(digits)) {
        digits = `92${digits.slice(3)}`;
    } else if (digits.startsWith('0') && digits.length === 11) {
        digits = `92${digits.slice(1)}`;
    }
    return digits;
}

function getAllowedWhatsAppNumbers() {
    const raw = String(process.env.ALLOWED_WHATSAPP_NUMBERS || '').trim();
    if (!raw) return null; // null means open to any valid WhatsApp number
    const parsed = raw
        .split(',')
        .map((item) => normalizeWhatsAppNumber(item))
        .filter((d) => d.length >= 7);
    return parsed.length > 0 ? new Set(parsed) : null;
}

function isAllowedWhatsAppNumber(raw) {
    const normalized = normalizeWhatsAppNumber(raw);
    if (!normalized || normalized.length < 7 || normalized.length > 16) return false;
    const allowlist = getAllowedWhatsAppNumbers();
    if (!allowlist) return true;
    return allowlist.has(normalized);
}

function createUnauthorizedWhatsAppError(attemptedNumber) {
    const allowlist = getAllowedWhatsAppNumbers();
    const msg = allowlist
        ? `Only ${Array.from(allowlist).map((n) => `+${n}`).join(', ')} is authorized to link or log into WhatsApp on this server.`
        : 'Please enter a valid WhatsApp phone number with country code.';
    const err = new Error(msg);
    err.status = allowlist ? 403 : 400;
    err.code = allowlist ? 'WHATSAPP_NUMBER_NOT_ALLOWED' : 'INVALID_WHATSAPP_NUMBER';
    err.attemptedNumber = normalizeWhatsAppNumber(attemptedNumber) || null;
    return err;
}

function assertAllowedWhatsAppNumber(raw) {
    const normalized = normalizeWhatsAppNumber(raw);
    if (!isAllowedWhatsAppNumber(normalized)) {
        throw createUnauthorizedWhatsAppError(normalized);
    }
    return normalized;
}

module.exports = {
    DEFAULT_ALLOWED_WHATSAPP_NUMBER,
    UNAUTHORIZED_WHATSAPP_ERROR,
    normalizeWhatsAppNumber,
    getAllowedWhatsAppNumbers,
    isAllowedWhatsAppNumber,
    createUnauthorizedWhatsAppError,
    assertAllowedWhatsAppNumber,
};
