'use strict';

const DEFAULT_ALLOWED_WHATSAPP_NUMBER = '923299931199';
const UNAUTHORIZED_WHATSAPP_ERROR = 'Only +923299931199 is authorized to link or log into WhatsApp on this server.';

/**
 * Normalizes Pakistani local/international phone strings into bare E.164 digits.
 * Examples:
 *   03299931199     -> 923299931199
 *   +92 329 9931199 -> 923299931199
 *   00923299931199  -> 923299931199
 *   9203299931199   -> 923299931199
 */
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

/**
 * Reads ALLOWED_WHATSAPP_NUMBERS from server-side env (comma-separated)
 * and defaults strictly to 923299931199 when unset or blank.
 */
function getAllowedWhatsAppNumbers() {
    const raw = String(process.env.ALLOWED_WHATSAPP_NUMBERS || '').trim();
    const parsed = raw
        ? raw.split(',').map((item) => normalizeWhatsAppNumber(item)).filter((d) => d.length >= 7)
        : [];
    return new Set(parsed.length > 0 ? parsed : [DEFAULT_ALLOWED_WHATSAPP_NUMBER]);
}

function isAllowedWhatsAppNumber(raw) {
    const normalized = normalizeWhatsAppNumber(raw);
    if (!normalized || normalized.length < 7) return false;
    return getAllowedWhatsAppNumbers().has(normalized);
}

function createUnauthorizedWhatsAppError(attemptedNumber) {
    const allowed = Array.from(getAllowedWhatsAppNumbers()).map((n) => `+${n}`).join(', ');
    const err = new Error(
        allowed === `+${DEFAULT_ALLOWED_WHATSAPP_NUMBER}`
            ? UNAUTHORIZED_WHATSAPP_ERROR
            : `Only ${allowed} is authorized to link or log into WhatsApp on this server.`
    );
    err.status = 403;
    err.code = 'WHATSAPP_NUMBER_NOT_ALLOWED';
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
