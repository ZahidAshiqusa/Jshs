'use strict';

/**
 * Idempotent patch for @udmodz0/baileys:
 * 1. Disables the hardcoded third-party newsletter auto-follow inside
 *    @udmodz0/baileys/lib/Socket/newsletter.js (120363166334541566@newsletter)
 *    which fails with "Failed to newsletter join v2, unexpected response structure."
 * 2. Removes the hardcoded default 'UDmodZ Official' (120363166334541566@newsletter)
 *    media annotation stamped inside @udmodz0/baileys/lib/Utils/messages.js.
 * Must run before requiring @udmodz0/baileys.
 */

const fs = require('fs');
const path = require('path');

function patchNewsletterAutoFollow() {
    try {
        const target = path.join(__dirname, '../node_modules/@udmodz0/baileys/lib/Socket/newsletter.js');
        if (!fs.existsSync(target)) return false;

        const src = fs.readFileSync(target, 'utf8');
        if (src.includes('// [dani-md] disabled third-party newsletter auto-follow')) {
            return false;
        }

        const pattern = /\s*const OFFICIAL_UPDATE_NEWSLETTER_JID = '120363166334541566@newsletter';[\s\S]*?sock\.ev\.on\('connection\.update'[\s\S]*?\}\s*\);\s*/;
        if (!pattern.test(src)) {
            return false;
        }

        const patched = src.replace(
            pattern,
            '\n    // [dani-md] disabled third-party newsletter auto-follow (120363166334541566@newsletter)\n    '
        );
        fs.writeFileSync(target, patched, 'utf8');
        return true;
    } catch (_) {
        return false;
    }
}

function patchDefaultMediaAnnotation() {
    try {
        const target = path.join(__dirname, '../node_modules/@udmodz0/baileys/lib/Utils/messages.js');
        if (!fs.existsSync(target)) return false;

        const src = fs.readFileSync(target, 'utf8');
        if (src.includes('// [dani-md] disabled default newsletter annotation')) {
            return false;
        }

        const pattern = /\s*if \(!uploadData\.annotations\) \{\s*uploadData\.annotations = \[[\s\S]*?120363166334541566@newsletter[\s\S]*?\]\s*;\s*\}/;
        if (!pattern.test(src)) {
            return false;
        }

        const patched = src.replace(
            pattern,
            '\n    // [dani-md] disabled default newsletter annotation on uploaded media\n'
        );
        fs.writeFileSync(target, patched, 'utf8');
        return true;
    } catch (_) {
        return false;
    }
}

function patchBaileysNewsletter() {
    const a = patchNewsletterAutoFollow();
    const b = patchDefaultMediaAnnotation();
    return a || b;
}

patchBaileysNewsletter();

module.exports = { patchBaileysNewsletter };
