'use strict';

/**
 * Idempotent patch for @udmodz0/baileys:
 * 1. Disables the hardcoded third-party newsletter auto-follow inside
 *    @udmodz0/baileys/lib/Socket/newsletter.js (120363166334541566@newsletter).
 * 2. Removes the hardcoded default 'UDmodZ Official' media annotation stamped inside
 *    @udmodz0/baileys/lib/Utils/messages.js.
 * 3. Upgrades DEFAULT_VIDEO_CONFIG in VoIP/types.js to Full HD 1080x1920 @ 24fps.
 * 4. Upgrades VoIP/media/WaVideoEngine.js to Full HD full-screen cover scaling, CFR pacing,
 *    2200kbps Full HD bitrate with 1s IDR recovery, sliced-threads=0, and ultrafast real-time encoding.
 * 5. Fixes RFC 6184 per-NALU H.264 RTP packetization inside WaCallMediaSession.sendCapturedVideoAU
 *    so IDR frames (SPS + PPS + IDR) and P-frames are never corrupted inside a single fake SPS FU-A.
 * 6. Widens SctpAssociation Full HD send window & fast data retransmit so IDR keyframes never freeze playback.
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

function patchVoipDefaultVideoConfig() {
    try {
        const target = path.join(__dirname, '../node_modules/@udmodz0/baileys/lib/VoIP/types.js');
        if (!fs.existsSync(target)) return false;

        let src = fs.readFileSync(target, 'utf8');
        if (src.includes('// [dani-md] fhd-default-video-config-v2')) {
            return false;
        }

        const pattern = /export const DEFAULT_VIDEO_CONFIG = \{\s*width:\s*640,\s*height:\s*360,\s*frameRate:\s*20,\s*clockRate:\s*90000\s*\};/;
        if (!pattern.test(src)) {
            return false;
        }

        src = src.replace(
            pattern,
            `// [dani-md] fhd-default-video-config-v2
export const DEFAULT_VIDEO_CONFIG = {
    width: 1080,
    height: 1920,
    frameRate: 24,
    clockRate: 90000
};`
        );
        fs.writeFileSync(target, src, 'utf8');
        return true;
    } catch (_) {
        return false;
    }
}

function patchVoipVideoEngine() {
    try {
        const target = path.join(__dirname, '../node_modules/@udmodz0/baileys/lib/VoIP/media/WaVideoEngine.js');
        if (!fs.existsSync(target)) return false;

        let src = fs.readFileSync(target, 'utf8');
        if (src.includes('// [dani-md] fhd-realtime-video-patch-v2')) {
            return false;
        }

        let changed = false;

        // Upgrade scale filter to Full HD full-screen cover crop + explicit CFR fps filter
        const scaleV1 = '// [dani-md] hd-fullscreen-video-patch-v1\n        const scaleFilter = `scale=${outW}:${outH}:force_original_aspect_ratio=increase,crop=${outW}:${outH},setsar=1`;';
        const scaleUpstream = 'const scaleFilter = `scale=${outW}:${outH}:force_original_aspect_ratio=decrease,pad=${outW}:${outH}:(ow-iw)/2:(oh-ih)/2,setsar=1`;';
        const scaleV2 = '// [dani-md] fhd-realtime-video-patch-v2\n        const scaleFilter = `scale=${outW}:${outH}:force_original_aspect_ratio=increase,crop=${outW}:${outH},fps=${this.frameRate},setsar=1`;';

        if (src.includes(scaleV1)) {
            src = src.replace(scaleV1, scaleV2);
            changed = true;
        } else if (src.includes(scaleUpstream)) {
            src = src.replace(scaleUpstream, scaleV2);
            changed = true;
        }

        // Upgrade keyframe interval (1s), bitrate cap (2200kbps Full HD), and VBV buffer (1.0x)
        const rateV1Regex = /const keyframeIntervalFrames = Math\.max\(1, Math\.round\(this\.frameRate \* 2\)\);\s*const kbpsCap = 1200;\s*const targetBitrateKbps = Math\.max\(350, Math\.min\(kbpsCap, Math\.round\(\(outW \* outH \* this\.frameRate\) \/ 1000 \* 0\.075\)\)\);\s*const bufsizeKbps = Math\.max\(240, Math\.round\(targetBitrateKbps \* 0\.6\)\);/;
        const rateUpstreamRegex = /const keyframeIntervalFrames = Math\.max\(1, Math\.round\(this\.frameRate\)\);\s*const kbpsCap = 600;\s*const targetBitrateKbps = Math\.max\(200, Math\.min\(kbpsCap, Math\.round\(\(outW \* outH \* this\.frameRate\) \/ 1000 \* 0\.08\)\)\);\s*const bufsizeKbps = Math\.max\(60, Math\.round\(targetBitrateKbps \* 0\.25\)\);/;
        const rateV2 = `const keyframeIntervalFrames = Math.max(1, Math.round(this.frameRate));
        const kbpsCap = 2200;
        const targetBitrateKbps = Math.max(600, Math.min(kbpsCap, Math.round((outW * outH * this.frameRate) / 1000 * 0.045)));
        const bufsizeKbps = Math.max(600, Math.round(targetBitrateKbps * 1.0));`;

        if (rateV1Regex.test(src)) {
            src = src.replace(rateV1Regex, rateV2);
            changed = true;
        } else if (rateUpstreamRegex.test(src)) {
            src = src.replace(rateUpstreamRegex, rateV2);
            changed = true;
        }

        // Ensure clean PTS generation across -stream_loop -1 loops
        if (src.includes("['-stream_loop', '-1', '-re', '-i', this.videoPath]")) {
            src = src.replace(
                "['-stream_loop', '-1', '-re', '-i', this.videoPath]",
                "['-fflags', '+genpts', '-stream_loop', '-1', '-re', '-i', this.videoPath]"
            );
            changed = true;
        }

        // Enforce CFR sync, ultrafast preset for real-time 1080p on 1-2 vCPU hosts, and single slice per frame
        if (src.includes("'-threads', '1',")) {
            src = src.replace("'-threads', '1',", "'-g', String(keyframeIntervalFrames), '-threads', '2',");
            changed = true;
        }
        if (src.includes("'-r', String(this.frameRate),")) {
            src = src.replace("'-r', String(this.frameRate),", "'-r', String(this.frameRate), '-vsync', 'cfr',");
            changed = true;
        }
        if (src.includes("'-preset', 'veryfast',")) {
            src = src.replace("'-preset', 'veryfast',", "'-preset', 'ultrafast',");
            changed = true;
        }
        if (src.includes("ref=1`,") && !src.includes('sliced-threads=0')) {
            src = src.replace("ref=1`,", "ref=1:sliced-threads=0`,");
            changed = true;
        }

        if (changed) {
            fs.writeFileSync(target, src, 'utf8');
            return true;
        }
        return false;
    } catch (_) {
        return false;
    }
}

function patchVoipCallMediaSession() {
    try {
        const target = path.join(__dirname, '../node_modules/@udmodz0/baileys/lib/VoIP/call/WaCallMediaSession.js');
        if (!fs.existsSync(target)) return false;

        let src = fs.readFileSync(target, 'utf8');
        if (src.includes('// [dani-md] rfc6184-per-nalu-video-v2')) {
            return false;
        }

        let changed = false;

        const importOld = "import { auHasIDR, buildAccessUnitPayload, packageH264NALU, H264AccessUnitAssembler } from '../media/h264.js';";
        const importNew = "import { auHasIDR, DROP_NAL_TYPES, packageH264NALU, splitAnnexB, H264AccessUnitAssembler } from '../media/h264.js';";
        if (src.includes(importOld)) {
            src = src.replace(importOld, importNew);
            changed = true;
        }

        const sendBlockRegex = /const payload = buildAccessUnitPayload\(au\);\s*if \(!payload\)\s*return;\s*const idr = auHasIDR\(au\);\s*const flushesBefore = this\.sctpRelay\.getVideoFlushCount\(\);\s*if \(flushesBefore !== this\.videoFlushSeen\) \{\s*this\.videoFlushSeen = flushesBefore;\s*this\.videoKeyframeRequired = true;\s*\}\s*if \(this\.videoKeyframeRequired && !idr\)\s*return;\s*const mediaFrameInfo = idr \? VideoMediaFrameInfo\.IDR : VideoMediaFrameInfo\.Delta;\s*this\.videoRtpStream\.setTimestampStride\(videoRtpDurationSamples\(durationMs\)\);\s*const chunks = packageH264NALU\(payload\);/;
        if (sendBlockRegex.test(src)) {
            src = src.replace(
                sendBlockRegex,
                `// [dani-md] rfc6184-per-nalu-video-v2
            const rawNalus = splitAnnexB(au);
            const nalus = [];
            for (const n of rawNalus) {
                if (n.length > 0 && !DROP_NAL_TYPES.has(n[0] & 0x1f)) {
                    nalus.push(n);
                }
            }
            if (nalus.length === 0)
                return;
            const idr = nalus.some((n) => (n[0] & 0x1f) === 5);
            const flushesBefore = this.sctpRelay.getVideoFlushCount();
            if (flushesBefore !== this.videoFlushSeen) {
                this.videoFlushSeen = flushesBefore;
                this.videoKeyframeRequired = true;
            }
            if (this.videoKeyframeRequired && !idr)
                return;
            const mediaFrameInfo = idr ? VideoMediaFrameInfo.IDR : VideoMediaFrameInfo.Delta;
            this.videoRtpStream.setTimestampStride(videoRtpDurationSamples(durationMs));
            const chunks = [];
            for (const nalu of nalus) {
                const pkts = packageH264NALU(nalu);
                for (const pkt of pkts) {
                    chunks.push(pkt);
                }
            }
            if (chunks.length === 0)
                return;`
            );
            changed = true;
        }

        if (changed) {
            fs.writeFileSync(target, src, 'utf8');
            return true;
        }
        return false;
    } catch (_) {
        return false;
    }
}

function patchVoipSctpAssociation() {
    try {
        const target = path.join(__dirname, '../node_modules/@udmodz0/baileys/lib/VoIP/relay/sctp/association.js');
        if (!fs.existsSync(target)) return false;

        let src = fs.readFileSync(target, 'utf8');
        if (src.includes('// [dani-md] sctp-fhd-video-window-v2')) {
            return false;
        }

        let changed = false;

        const windowV1Regex = /\/\/ \[dani-md\] sctp-hd-video-window-v1\s*const SEND_WINDOW_SIZE = 64;\s*const MAX_VIDEO_QUEUE_AGE_MS = 1200;\s*const MAX_QUEUED_VIDEO_PACKETS = 400;\s*const MAX_QUEUED_AUDIO_FRAMES = 20;\s*const MAX_VIDEO_IN_FLIGHT = 48;/;
        const windowUpstreamRegex = /const SEND_WINDOW_SIZE = 32;\s*const MAX_VIDEO_QUEUE_AGE_MS = 400;\s*const MAX_QUEUED_VIDEO_PACKETS = 200;\s*const MAX_QUEUED_AUDIO_FRAMES = 20;\s*const MAX_VIDEO_IN_FLIGHT = 24;/;
        const windowV2 = `// [dani-md] sctp-fhd-video-window-v2
const SEND_WINDOW_SIZE = 256;
const MAX_VIDEO_QUEUE_AGE_MS = 2500;
const MAX_QUEUED_VIDEO_PACKETS = 1500;
const MAX_QUEUED_AUDIO_FRAMES = 20;
const MAX_VIDEO_IN_FLIGHT = 200;
const DATA_RETRANSMIT_TIMEOUT_MS = 400;`;

        if (windowV1Regex.test(src)) {
            src = src.replace(windowV1Regex, windowV2);
            changed = true;
        } else if (windowUpstreamRegex.test(src)) {
            src = src.replace(windowUpstreamRegex, windowV2);
            changed = true;
        }

        const armRetxRegex = /(__classPrivateFieldGet\(this, _SctpAssociation_instances, "m", _SctpAssociation_armDataRetransmit\)\.call\(this, tsn, entry\);\s*\}, )RETRANSMIT_TIMEOUT_MS(\);)/;
        if (armRetxRegex.test(src)) {
            src = src.replace(armRetxRegex, '$1DATA_RETRANSMIT_TIMEOUT_MS$2');
            changed = true;
        }

        if (changed) {
            fs.writeFileSync(target, src, 'utf8');
            return true;
        }
        return false;
    } catch (_) {
        return false;
    }
}

function patchInteractiveNativeFlowMessages() {
    try {
        const target = path.join(__dirname, '../node_modules/@udmodz0/baileys/lib/Utils/messages.js');
        if (!fs.existsSync(target)) return false;

        let src = fs.readFileSync(target, 'utf8');
        if (src.includes('// [dani-md] interactive-nativeflow-v1')) {
            return false;
        }

        let changed = false;

        // 1. Ensure nativeFlowMessage uses messageVersion: 1 (instead of 3) so WhatsApp Android/iOS renders buttons
        const mvPattern = /messageParamsJson:\s*JSON\.stringify\(messageParamsJson\),\s*messageVersion:\s*3/;
        if (mvPattern.test(src)) {
            src = src.replace(
                mvPattern,
                `// [dani-md] interactive-nativeflow-v1
        messageParamsJson: Object.keys(messageParamsJson).length ? JSON.stringify(messageParamsJson) : undefined,
        messageVersion: 1`
            );
            changed = true;
        }

        // 2. Preserve interactiveMessage.header even when msg.text is used (title/subtitle/hasMediaAttachment: false)
        const textHeaderPattern = /if \(hasOptProp\(msg, 'text'\)\) \{\s*interactiveMessage\.body = \{ text: msg\.text \};\s*\}/;
        if (textHeaderPattern.test(src)) {
            src = src.replace(
                textHeaderPattern,
                `if (hasOptProp(msg, 'text')) {
            interactiveMessage.header = {
                ...(hasOptProp(msg, 'title') && msg.title ? { title: String(msg.title) } : {}),
                ...(hasOptProp(msg, 'subtitle') && msg.subtitle ? { subtitle: String(msg.subtitle) } : {}),
                hasMediaAttachment: false
            };
            interactiveMessage.body = { text: msg.text };
        }`
            );
            changed = true;
        }

        // 3. Wrap interactiveMessage in viewOnceMessage by default (unless interactiveAsTemplate / viewOnce===false / viewOnceV2*)
        const viewOncePattern = /else if \(hasOptProp\(msg, 'viewOnce'\) && !!msg\.viewOnce\) \{\s*m = \{ viewOnceMessage: \{ message: m \} \};\s*\}/;
        if (viewOncePattern.test(src)) {
            src = src.replace(
                viewOncePattern,
                `else if ((hasOptProp(msg, 'viewOnce') && !!msg.viewOnce) || (m.interactiveMessage && msg.viewOnce !== false && !hasOptProp(msg, 'viewOnceV2') && !hasOptProp(msg, 'viewOnceV2Extension'))) {
        m = { viewOnceMessage: { message: m } };
    }`
            );
            changed = true;
        }

        if (changed) {
            fs.writeFileSync(target, src, 'utf8');
            return true;
        }
        return false;
    } catch (_) {
        return false;
    }
}

function patchInteractiveBizBinaryNode() {
    try {
        const target = path.join(__dirname, '../node_modules/@udmodz0/baileys/lib/WABinary/generic-utils.js');
        if (!fs.existsSync(target)) return false;

        let src = fs.readFileSync(target, 'utf8');
        if (src.includes('// [dani-md] clean-biz-nativeflow-v1')) {
            return false;
        }

        const mixedPattern = /if \(flowMsg \|\| message\.interactiveMessage\?\.carouselMessage \|\| message\.buttonsMessage \|\| message\.templateMessage\) \{\s*return \{\s*tag:\s*'biz',\s*attrs:\s*bizAttributes,\s*content:\s*\[\s*MIXED_NATIVE_FLOW,\s*qualityContent\s*\]\s*\};\s*\}/;
        if (!mixedPattern.test(src)) {
            return false;
        }

        src = src.replace(
            mixedPattern,
            `// [dani-md] clean-biz-nativeflow-v1
    if (flowMsg || message.interactiveMessage?.carouselMessage || message.buttonsMessage || message.templateMessage) {
        return {
            tag: 'biz',
            attrs: {},
            content: [
                MIXED_NATIVE_FLOW
            ]
        };
    }`
        );

        fs.writeFileSync(target, src, 'utf8');
        return true;
    } catch (_) {
        return false;
    }
}

function patchInteractiveBotStanzaNode() {
    try {
        const target = path.join(__dirname, '../node_modules/@udmodz0/baileys/lib/Socket/messages-send.js');
        if (!fs.existsSync(target)) return false;

        let src = fs.readFileSync(target, 'utf8');
        if (src.includes('// [dani-md] interactive-bot-stanza-v1')) {
            return false;
        }

        const bizPushPattern = /if \(\(!alreadyHasBizNode && shouldIncludeBizBinaryNode\(bizContent\)\) \|\| addBizAttributes\) \{\s*const bizNode = getBizBinaryNode\(bizContent\);\s*stanza\.content\.push\(bizNode\);\s*\}/;
        if (!bizPushPattern.test(src)) {
            return false;
        }

        src = src.replace(
            bizPushPattern,
            `if ((!alreadyHasBizNode && shouldIncludeBizBinaryNode(bizContent)) || addBizAttributes) {
                const bizNode = getBizBinaryNode(bizContent);
                stanza.content.push(bizNode);
            }
            // [dani-md] interactive-bot-stanza-v1
            const isPrivateInteractiveSend = !isGroup && !isStatus && !isNewsletter && additionalAttributes?.['category'] !== 'peer';
            if (isPrivateInteractiveSend && shouldIncludeBizBinaryNode(bizContent) && !stanza.content.some(n => n?.tag === 'bot')) {
                stanza.content.push({
                    tag: 'bot',
                    attrs: { biz_bot: '1' }
                });
            }`
        );

        fs.writeFileSync(target, src, 'utf8');
        return true;
    } catch (_) {
        return false;
    }
}

function patchBaileysNewsletter() {
    const a = patchNewsletterAutoFollow();
    const b = patchDefaultMediaAnnotation();
    const c = patchVoipDefaultVideoConfig();
    const d = patchVoipVideoEngine();
    const e = patchVoipCallMediaSession();
    const f = patchVoipSctpAssociation();
    const g = patchInteractiveNativeFlowMessages();
    const h = patchInteractiveBizBinaryNode();
    const i = patchInteractiveBotStanzaNode();
    return a || b || c || d || e || f || g || h || i;
}

patchBaileysNewsletter();

module.exports = {
    patchBaileysNewsletter,
    patchVoipDefaultVideoConfig,
    patchVoipVideoEngine,
    patchVoipCallMediaSession,
    patchVoipSctpAssociation,
    patchInteractiveNativeFlowMessages,
    patchInteractiveBizBinaryNode,
    patchInteractiveBotStanzaNode,
};
