'use strict';

const Module = require('module');

/**
 * Legacy compatibility shim (ZAID MD v4):
 * The codebase runs on clean upstream `baileys`, `kango-wa`, and `baileys-voip`.
 * Several obfuscated legacy modules (`lib/status.js` and 6 plugins) still request
 * `@whiskeysockets/baileys` or `@udmodz0/baileys`. Alias those cleanly to `baileys`
 * so linking / loading `main.js` never crashes with MODULE_NOT_FOUND.
 */
if (!global.__zaidBaileysAliasInstalled) {
    global.__zaidBaileysAliasInstalled = true;
    const origLoad = Module._load;
    Module._load = function zaidPatchedLoad(request, parent, isMain) {
        if (request === '@whiskeysockets/baileys' || request === '@udmodz0/baileys') {
            return origLoad.call(this, 'baileys', parent, isMain);
        }
        if (typeof request === 'string') {
            for (const legacyPrefix of ['@whiskeysockets/baileys/', '@udmodz0/baileys/']) {
                if (request.startsWith(legacyPrefix)) {
                    const mappedSubpath = 'baileys/' + request.slice(legacyPrefix.length);
                    try {
                        return origLoad.call(this, mappedSubpath, parent, isMain);
                    } catch (_) {
                        return origLoad.call(this, 'baileys', parent, isMain);
                    }
                }
            }
        }
        return origLoad.call(this, request, parent, isMain);
    };
}

function patchAll() {
    return {
        newsletter: false,
        annotation: false,
        voipVideoConfig: false,
        voipVideoEngine: false,
        voipMediaSession: false,
        voipSctp: false,
        interactiveBizButtons: false,
        genericUtilsBiz: false,
        messagesSendBiz: false,
    };
}

module.exports = {
    patchAll,
    patchNewsletterAutoFollow: () => false,
    patchDefaultMediaAnnotation: () => false,
    patchVoipDefaultVideoConfig: () => false,
    patchVoipVideoEngine: () => false,
    patchVoipMediaSession: () => false,
    patchVoipSctpAssociation: () => false,
    patchInteractiveBizButtons: () => false,
    patchGenericUtilsBiz: () => false,
    patchMessagesSendBiz: () => false,
};
