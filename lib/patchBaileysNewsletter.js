'use strict';

/**
 * Legacy compatibility shim (ZAID MD v4):
 * The codebase now runs directly on clean upstream `baileys`, `kango-wa`, and `baileys-voip`.
 * No @udmodz0/baileys runtime file patching is needed; functions remain safe no-ops.
 */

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
