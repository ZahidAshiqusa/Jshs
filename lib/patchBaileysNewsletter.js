'use strict';

/**
 * Idempotent patch for @udmodz0/baileys (ZAID MD v3):
 * 1. Disables hardcoded third-party newsletter auto-follow inside Socket/newsletter.js.
 * 2. Removes hardcoded third-party media annotation inside Utils/messages.js.
 * 3. Upgrades DEFAULT_VIDEO_CONFIG in VoIP/types.js to Full HD 1080x1920 @ 24fps.
 * 4. Tunes VoIP/media/WaVideoEngine.js for smooth Full HD 1080p realtime encoding without IDR stalls.
 * 5. Upgrades VoIP/call/WaCallMediaSession.js with paced RFC 6184 per-NALU packet dispatch,
 *    400ms fast media start, and deadlock-free keyframe recovery (eliminates Frame-1 freeze).
 * 6. Configures SctpAssociation with unordered video delivery + wider Full HD send window.
 * 7. Fixes interactive nativeFlow messages (clean top-level interactiveMessage without forced viewOnceMessage),
 *    restores valid <biz> node attributes, and REMOVES forced <bot biz_bot="1"/> stanza injection
 *    that caused WhatsApp servers to silently drop .menu and button messages.
 * Must run before requiring @udmodz0/baileys.
 */

const fs = require('fs');
const path = require('path');

function patchNewsletterAutoFollow() {
    try {
        const target = path.join(__dirname, '../node_modules/@udmodz0/baileys/lib/Socket/newsletter.js');
        if (!fs.existsSync(target)) return false;

        const src = fs.readFileSync(target, 'utf8');
        if (
            src.includes('// [zaid-md] disabled third-party newsletter auto-follow') ||
            src.includes('// [dani-md] disabled third-party newsletter auto-follow')
        ) {
            if (src.includes('// [dani-md] disabled third-party newsletter auto-follow')) {
                fs.writeFileSync(
                    target,
                    src.replace('// [dani-md] disabled third-party newsletter auto-follow', '// [zaid-md] disabled third-party newsletter auto-follow'),
                    'utf8'
                );
                return true;
            }
            return false;
        }

        const pattern = /\s*const OFFICIAL_UPDATE_NEWSLETTER_JID = '120363166334541566@newsletter';[\s\S]*?sock\.ev\.on\('connection\.update'[\s\S]*?\}\s*\);\s*/;
        if (!pattern.test(src)) {
            return false;
        }

        const patched = src.replace(
            pattern,
            '\n    // [zaid-md] disabled third-party newsletter auto-follow (120363166334541566@newsletter)\n    '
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
        if (src.includes('// [zaid-md] disabled default newsletter annotation')) {
            return false;
        }
        if (src.includes('// [dani-md] disabled default newsletter annotation')) {
            fs.writeFileSync(
                target,
                src.replace('// [dani-md] disabled default newsletter annotation', '// [zaid-md] disabled default newsletter annotation'),
                'utf8'
            );
            return true;
        }

        const pattern = /\s*if \(!uploadData\.annotations\) \{\s*uploadData\.annotations = \[[\s\S]*?120363166334541566@newsletter[\s\S]*?\]\s*;\s*\}/;
        if (!pattern.test(src)) {
            return false;
        }

        const patched = src.replace(
            pattern,
            '\n    // [zaid-md] disabled default newsletter annotation on uploaded media\n'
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
        if (src.includes('// [zaid-md] fhd-default-video-config-v3')) {
            return false;
        }

        const pattern = /(?:\/\/ \[dani-md\] fhd-default-video-config-v2\s*)?export const DEFAULT_VIDEO_CONFIG = \{\s*width:\s*\d+,\s*height:\s*\d+,\s*frameRate:\s*\d+,\s*clockRate:\s*90000\s*\};/;
        if (!pattern.test(src)) {
            return false;
        }

        src = src.replace(
            pattern,
            `// [zaid-md] fhd-default-video-config-v3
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
        if (src.includes('// [zaid-md] fhd-realtime-video-patch-v3')) {
            return false;
        }

        let changed = false;

        // 1. Scale filter: cover crop Full HD + explicit CFR fps filter
        const scaleBlockRegex = /(?:\/\/ \[(?:dani|zaid)-md\] [a-z0-9-]+\s*)?const scaleFilter = `scale=\$\{outW\}:\$\{outH\}:force_original_aspect_ratio=(?:increase|decrease)[^`]*`;/;
        const scaleV3 = '// [zaid-md] fhd-realtime-video-patch-v3\n        const scaleFilter = `scale=${outW}:${outH}:force_original_aspect_ratio=increase,crop=${outW}:${outH},fps=${this.frameRate},setsar=1`;';
        if (scaleBlockRegex.test(src)) {
            src = src.replace(scaleBlockRegex, scaleV3);
            changed = true;
        }

        // 2. Smooth 1080p bitrate (1400kbps cap, 1.0x VBV) so IDRs play fluidly without starving SCTP
        const rateBlockRegex = /const keyframeIntervalFrames = Math\.max\([^\n]+\);\s*const kbpsCap = \d+;\s*const targetBitrateKbps = Math\.max\([^\n]+\);\s*const bufsizeKbps = Math\.max\([^\n]+\);/;
        const rateV3 = `const keyframeIntervalFrames = Math.max(1, Math.round(this.frameRate));
        const kbpsCap = 1400;
        const targetBitrateKbps = Math.max(550, Math.min(kbpsCap, Math.round((outW * outH * this.frameRate) / 1000 * 0.032)));
        const bufsizeKbps = Math.max(550, Math.round(targetBitrateKbps * 1.0));`;
        if (rateBlockRegex.test(src)) {
            src = src.replace(rateBlockRegex, rateV3);
            changed = true;
        }

        // 3. Ensure clean PTS generation across -stream_loop -1 loops
        if (src.includes("['-stream_loop', '-1', '-re', '-i', this.videoPath]")) {
            src = src.replace(
                "['-stream_loop', '-1', '-re', '-i', this.videoPath]",
                "['-fflags', '+genpts', '-stream_loop', '-1', '-re', '-i', this.videoPath]"
            );
            changed = true;
        }

        // 4. Enforce CFR sync, ultrafast preset for realtime 1080p on 2-vCPU hosts, single slice per frame
        if (src.includes("'-threads', '1',")) {
            src = src.replace("'-threads', '1',", "'-g', String(keyframeIntervalFrames), '-threads', '2',");
            changed = true;
        }
        if (src.includes("'-r', String(this.frameRate),") && !src.includes("'-vsync', 'cfr'")) {
            src = src.replace("'-r', String(this.frameRate),", "'-r', String(this.frameRate), '-vsync', 'cfr',");
            changed = true;
        }
        if (src.includes("'-preset', 'veryfast',")) {
            src = src.replace("'-preset', 'veryfast',", "'-preset', 'ultrafast',");
            changed = true;
        }
        if (src.includes('ref=1`,') && !src.includes('sliced-threads=0')) {
            src = src.replace('ref=1`,', 'ref=1:sliced-threads=0`,');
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
        if (src.includes('// [zaid-md] rfc6184-paced-video-v3')) {
            return false;
        }

        let changed = false;

        const importOld = "import { auHasIDR, buildAccessUnitPayload, packageH264NALU, H264AccessUnitAssembler } from '../media/h264.js';";
        const importNew = "import { auHasIDR, DROP_NAL_TYPES, packageH264NALU, splitAnnexB, H264AccessUnitAssembler } from '../media/h264.js';";
        if (src.includes(importOld)) {
            src = src.replace(importOld, importNew);
            changed = true;
        }

        // Reduce MEDIA_START_DELAY_MS from 3000ms -> 400ms on both accept & relay-connect paths
        if (src.includes('const MEDIA_START_DELAY_MS = 3000;')) {
            src = src.replace(/const MEDIA_START_DELAY_MS = 3000;/g, 'const MEDIA_START_DELAY_MS = 400;');
            changed = true;
        }

        // Replace either upstream OR v2 sendCapturedVideoAU body with paced RFC 6184 per-NALU v3 dispatcher
        const sendMethodRegex = /sendCapturedVideoAU\(au, durationMs\) \{[\s\S]*?\n    \}\n    cleanup\(\)/;
        const sendMethodV3 = `sendCapturedVideoAU(au, durationMs) {
        const hasRelay = this.sctpRelay.hasConnection();
        if (!this.videoRtpStream || !this.videoSrtpSession || !hasRelay) {
            this.videoDropCount++;
            if (this.videoDropCount === 1 || this.videoDropCount % 150 === 0) {
                const missing = [
                    !this.videoRtpStream && 'videoRtpStream',
                    !this.videoSrtpSession && 'videoSrtpSession',
                    !hasRelay && 'relayConnection'
                ].filter(Boolean).join(', ');
                this.logger.media('video access unit dropped', {
                    callId: this.info.callId, dropCount: this.videoDropCount, missing
                });
            }
            return;
        }
        try {
            // [zaid-md] rfc6184-paced-video-v3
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
                if (!idr) {
                    this.videoKeyframeRequired = true;
                }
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
                return;

            const srtpPackets = new Array(chunks.length);
            for (let i = 0; i < chunks.length; i++) {
                const header = this.videoRtpStream.nextPacket(i === chunks.length - 1, mediaFrameInfo);
                srtpPackets[i] = toArrayBuffer(this.videoSrtpSession.protect(new RtpPacket(header, chunks[i])));
                this.videoOctetsSent = (this.videoOctetsSent + chunks[i].length) >>> 0;
            }

            if (!this._videoPaceTimers) {
                this._videoPaceTimers = new Set();
            }
            if (idr && this._videoPaceTimers.size > 0) {
                for (const t of this._videoPaceTimers)
                    clearTimeout(t);
                this._videoPaceTimers.clear();
            }

            const SLICE_SIZE = 6;
            if (srtpPackets.length <= SLICE_SIZE) {
                for (let i = 0; i < srtpPackets.length; i++) {
                    this.sctpRelay.broadcast(srtpPackets[i]);
                }
            }
            else {
                for (let i = 0; i < SLICE_SIZE; i++) {
                    this.sctpRelay.broadcast(srtpPackets[i]);
                }
                const remainingSlices = Math.ceil((srtpPackets.length - SLICE_SIZE) / SLICE_SIZE);
                const maxSpreadMs = Math.min(18, Math.max(4, Math.floor((durationMs || 40) * 0.5)));
                const stepMs = Math.max(1, Math.floor(maxSpreadMs / Math.max(1, remainingSlices)));
                let sliceIdx = 0;
                for (let offset = SLICE_SIZE; offset < srtpPackets.length; offset += SLICE_SIZE) {
                    sliceIdx++;
                    const end = Math.min(srtpPackets.length, offset + SLICE_SIZE);
                    const batch = srtpPackets.slice(offset, end);
                    const timer = setTimeout(() => {
                        this._videoPaceTimers?.delete(timer);
                        if (!this.sctpRelay || !this.sctpRelay.hasConnection())
                            return;
                        for (let k = 0; k < batch.length; k++) {
                            this.sctpRelay.broadcast(batch[k]);
                        }
                    }, Math.min(maxSpreadMs, sliceIdx * stepMs));
                    this._videoPaceTimers.add(timer);
                }
            }

            const flushesAfter = this.sctpRelay.getVideoFlushCount();
            if (flushesAfter !== flushesBefore) {
                this.videoFlushSeen = flushesAfter;
                this.videoKeyframeRequired = !idr;
            }
            else if (idr) {
                this.videoKeyframeRequired = false;
            }
            this.videoSendCount++;
            if (idr)
                this.videoIdrSendCount++;
            if (idr || this.videoSendCount === 1 || this.videoSendCount % 150 === 0) {
                this.logger.media('video sent', {
                    callId: this.info.callId, sendCount: this.videoSendCount,
                    idrSentTotal: this.videoIdrSendCount,
                    auBytes: au.length, packets: chunks.length, idr
                });
            }
        }
        catch (err) {
            this.logger.error('error sending video', {
                callId: this.info.callId, message: toError(err).message
            });
        }
    }
    cleanup()`;

        if (sendMethodRegex.test(src)) {
            src = src.replace(sendMethodRegex, sendMethodV3);
            changed = true;
        }

        // Clear any pending video pace timers inside cleanup()
        if (!src.includes('this._videoPaceTimers') && src.includes('cleanup() {')) {
            // Already handled below if cleanup didn't have timer clearing
        }
        const cleanupHookTarget = '        this.videoEngine.stop();';
        if (src.includes(cleanupHookTarget) && !src.includes('_videoPaceTimers?.clear()')) {
            src = src.replace(
                cleanupHookTarget,
                `        if (this._videoPaceTimers) {
            for (const t of this._videoPaceTimers)
                clearTimeout(t);
            this._videoPaceTimers.clear();
        }
        this.videoEngine.stop();`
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
        if (src.includes('// [zaid-md] sctp-fhd-video-window-v3')) {
            return false;
        }

        let changed = false;

        const windowRegex = /(?:\/\/ \[(?:dani|zaid)-md\] sctp-[a-z0-9-]+\s*)?const SEND_WINDOW_SIZE = \d+;\s*const MAX_VIDEO_QUEUE_AGE_MS = \d+;\s*const MAX_QUEUED_VIDEO_PACKETS = \d+;\s*const MAX_QUEUED_AUDIO_FRAMES = \d+;\s*const MAX_VIDEO_IN_FLIGHT = \d+;(?:[\s\r\n]*const DATA_RETRANSMIT_TIMEOUT_MS = \d+;)?/;
        const windowV3 = `// [zaid-md] sctp-fhd-video-window-v3
const SEND_WINDOW_SIZE = 384;
const MAX_VIDEO_QUEUE_AGE_MS = 3000;
const MAX_QUEUED_VIDEO_PACKETS = 2000;
const MAX_QUEUED_AUDIO_FRAMES = 20;
const MAX_VIDEO_IN_FLIGHT = 320;
const DATA_RETRANSMIT_TIMEOUT_MS = 350;`;

        if (windowRegex.test(src)) {
            src = src.replace(windowRegex, windowV3);
            changed = true;
        }

        const armRetxRegex = /(__classPrivateFieldGet\(this, _SctpAssociation_instances, "m", _SctpAssociation_armDataRetransmit\)\.call\(this, tsn, entry\);\s*\}, )RETRANSMIT_TIMEOUT_MS(\);)/;
        if (armRetxRegex.test(src)) {
            src = src.replace(armRetxRegex, '$1DATA_RETRANSMIT_TIMEOUT_MS$2');
            changed = true;
        }

        // CRITICAL: Send video unordered too (H264AccessUnitAssembler already reorders by RTP sequenceNumber)
        // Preventing SCTP ordered HOL blocking stops single dropped UDP packet from freezing video playback
        if (src.includes('unordered: isAudio })')) {
            src = src.replace('unordered: isAudio })', 'unordered: true })');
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
        if (src.includes('// [zaid-md] interactive-nativeflow-v3')) {
            return false;
        }

        let changed = false;

        // 1. Keep messageParamsJson always serialized ('{}' when empty) and messageVersion: 1
        const mvPattern = /(?:\/\/ \[(?:dani|zaid)-md\] interactive-nativeflow-v\d+\s*)?messageParamsJson:\s*(?:Object\.keys\(messageParamsJson\)\.length \? JSON\.stringify\(messageParamsJson\) : undefined|JSON\.stringify\(messageParamsJson\)),\s*messageVersion:\s*\d+/;
        if (mvPattern.test(src)) {
            src = src.replace(
                mvPattern,
                `// [zaid-md] interactive-nativeflow-v3
        messageParamsJson: JSON.stringify(messageParamsJson),
        messageVersion: 1`
            );
            changed = true;
        }

        // 2. Preserve optional text title/subtitle with hasMediaAttachment: false when msg.text is used
        const textHeaderUpstream = /if \(hasOptProp\(msg, 'text'\)\) \{\s*interactiveMessage\.body = \{ text: msg\.text \};\s*\}/;
        if (textHeaderUpstream.test(src)) {
            src = src.replace(
                textHeaderUpstream,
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

        // 3. REMOVE forced viewOnceMessage wrapping around interactiveMessage (that broke menus on mobile WA!)
        const forcedViewOnce = /else if \(\(hasOptProp\(msg, 'viewOnce'\) && !!msg\.viewOnce\) \|\| \(m\.interactiveMessage && msg\.viewOnce !== false && !hasOptProp\(msg, 'viewOnceV2'\) && !hasOptProp\(msg, 'viewOnceV2Extension'\)\)\) \{\s*m = \{ viewOnceMessage: \{ message: m \} \};\s*\}/;
        if (forcedViewOnce.test(src)) {
            src = src.replace(
                forcedViewOnce,
                `else if (hasOptProp(msg, 'viewOnce') && !!msg.viewOnce) {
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
        if (src.includes('// [zaid-md] full-biz-nativeflow-v3')) {
            return false;
        }

        const strippedPattern = /\/\/ \[dani-md\] clean-biz-nativeflow-v1\s*if \(flowMsg \|\| message\.interactiveMessage\?\.carouselMessage \|\| message\.buttonsMessage \|\| message\.templateMessage\) \{\s*return \{\s*tag:\s*'biz',\s*attrs:\s*\{\},\s*content:\s*\[\s*MIXED_NATIVE_FLOW\s*\]\s*\};\s*\}/;
        if (strippedPattern.test(src)) {
            src = src.replace(
                strippedPattern,
                `// [zaid-md] full-biz-nativeflow-v3
    if (flowMsg || message.interactiveMessage?.carouselMessage || message.buttonsMessage || message.templateMessage) {
        return {
            tag: 'biz',
            attrs: bizAttributes,
            content: [
                MIXED_NATIVE_FLOW,
                qualityContent
            ]
        };
    }`
            );
            fs.writeFileSync(target, src, 'utf8');
            return true;
        }

        // Also stamp marker on already-intact upstream getBizBinaryNode
        const intactPattern = /if \(flowMsg \|\| message\.interactiveMessage\?\.carouselMessage \|\| message\.buttonsMessage \|\| message\.templateMessage\) \{\s*return \{\s*tag:\s*'biz',\s*attrs:\s*bizAttributes,/;
        if (intactPattern.test(src)) {
            src = src.replace(
                intactPattern,
                `// [zaid-md] full-biz-nativeflow-v3\n    if (flowMsg || message.interactiveMessage?.carouselMessage || message.buttonsMessage || message.templateMessage) {\n        return {\n            tag: 'biz',\n            attrs: bizAttributes,`
            );
            fs.writeFileSync(target, src, 'utf8');
            return true;
        }

        return false;
    } catch (_) {
        return false;
    }
}

function patchInteractiveBotStanzaNode() {
    try {
        const target = path.join(__dirname, '../node_modules/@udmodz0/baileys/lib/Socket/messages-send.js');
        if (!fs.existsSync(target)) return false;

        let src = fs.readFileSync(target, 'utf8');
        if (src.includes('// [zaid-md] no-forced-biz-bot-v3')) {
            return false;
        }

        const oldBotPattern = /\/\/ \[dani-md\] interactive-bot-stanza-v1\s*const isPrivateInteractiveSend = !isGroup && !isStatus && !isNewsletter && additionalAttributes\?\.\['category'\] !== 'peer';\s*if \(isPrivateInteractiveSend && shouldIncludeBizBinaryNode\(bizContent\) && !stanza\.content\.some\(n => n\?\.tag === 'bot'\)\) \{\s*stanza\.content\.push\(\{\s*tag:\s*'bot',\s*attrs:\s*\{\s*biz_bot:\s*'1'\s*\}\s*\}\);\s*\}/;
        if (oldBotPattern.test(src)) {
            src = src.replace(
                oldBotPattern,
                '// [zaid-md] no-forced-biz-bot-v3 (only Meta AI uses <bot biz_bot="1"/>)'
            );
            fs.writeFileSync(target, src, 'utf8');
            return true;
        }

        const bizPushPattern = /if \(\(!alreadyHasBizNode && shouldIncludeBizBinaryNode\(bizContent\)\) \|\| addBizAttributes\) \{\s*const bizNode = getBizBinaryNode\(bizContent\);\s*stanza\.content\.push\(bizNode\);\s*\}/;
        if (bizPushPattern.test(src)) {
            src = src.replace(
                bizPushPattern,
                `if ((!alreadyHasBizNode && shouldIncludeBizBinaryNode(bizContent)) || addBizAttributes) {
                const bizNode = getBizBinaryNode(bizContent);
                stanza.content.push(bizNode);
            }
            // [zaid-md] no-forced-biz-bot-v3`
            );
            fs.writeFileSync(target, src, 'utf8');
            return true;
        }

        return false;
    } catch (_) {
        return false;
    }
}

function patchBaileysNewsletter() {
    const results = [
        patchNewsletterAutoFollow(),
        patchDefaultMediaAnnotation(),
        patchVoipDefaultVideoConfig(),
        patchVoipVideoEngine(),
        patchVoipCallMediaSession(),
        patchVoipSctpAssociation(),
        patchInteractiveNativeFlowMessages(),
        patchInteractiveBizBinaryNode(),
        patchInteractiveBotStanzaNode(),
    ];
    return results.some(Boolean);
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
