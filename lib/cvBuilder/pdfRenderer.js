'use strict';

const PDFDocument = require('pdfkit');

const A4_W = 595.28;
const A4_H = 841.89;

function sanitizeText(val) {
    return String(val || '')
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
        .trim();
}

function splitListItems(raw) {
    const clean = sanitizeText(raw);
    if (!clean) return [];
    const byLine = clean.split('\n').map((s) => s.trim()).filter(Boolean);
    if (byLine.length > 1) return byLine;
    return clean.split(/[;|]+/).map((s) => s.trim()).filter(Boolean);
}

function splitSkillTags(raw) {
    const clean = sanitizeText(raw);
    if (!clean) return [];
    return clean
        .split(/[\n,;|]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 40);
}

function sanitizePdfFilename(fullName) {
    const base = String(fullName || 'Resume')
        .replace(/[^a-zA-Z0-9\s-]/g, '')
        .trim()
        .replace(/\s+/g, '-')
        .slice(0, 50) || 'Resume';
    return `${base}-CV.pdf`;
}

function getInitials(name) {
    const parts = sanitizeText(name).split(/\s+/).filter(Boolean);
    if (!parts.length) return 'CV';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function isSupportedPdfImage(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 16) return false;
    // JPEG: FF D8 FF
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
    // PNG: 89 50 4E 47
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
    return false;
}

async function normalizePhotoBuffer(rawBuf) {
    if (!Buffer.isBuffer(rawBuf) || rawBuf.length < 16) return null;
    if (isSupportedPdfImage(rawBuf)) return rawBuf;
    // Fallback: attempt WebP/other conversion via jimp if available
    try {
        const jimpMod = require('jimp');
        const JimpClass = jimpMod.Jimp || jimpMod;
        if (typeof JimpClass?.read === 'function') {
            const img = await JimpClass.read(rawBuf);
            if (typeof img.getBuffer === 'function') {
                const out = await img.getBuffer('image/png');
                if (isSupportedPdfImage(out)) return out;
            }
        }
    } catch (_) {}
    return null;
}

function drawPortrait(doc, photoBuf, name, x, y, size, { circle = true, ringColor = '#FFFFFF', bgColor = '#334155', textColor = '#FFFFFF', radius = 8 } = {}) {
    doc.save();
    if (circle) {
        const cx = x + size / 2;
        const cy = y + size / 2;
        const r = size / 2;
        doc.circle(cx, cy, r + 3).fill(ringColor);
        doc.circle(cx, cy, r).clip();
        if (photoBuf) {
            try {
                doc.image(photoBuf, x, y, { cover: [size, size], align: 'center', valign: 'center' });
                doc.restore();
                return;
            } catch (_) {}
        }
        doc.rect(x, y, size, size).fill(bgColor);
        doc.restore();
        doc.save();
        doc.fillColor(textColor).font('Helvetica-Bold').fontSize(size * 0.34);
        doc.text(getInitials(name), x, y + size * 0.33, { width: size, align: 'center' });
        doc.restore();
        return;
    }

    doc.roundedRect(x, y, size, size, radius).clip();
    if (photoBuf) {
        try {
            doc.image(photoBuf, x, y, { cover: [size, size], align: 'center', valign: 'center' });
            doc.restore();
            return;
        } catch (_) {}
    }
    doc.rect(x, y, size, size).fill(bgColor);
    doc.restore();
    doc.save();
    doc.fillColor(textColor).font('Helvetica-Bold').fontSize(size * 0.32);
    doc.text(getInitials(name), x, y + size * 0.34, { width: size, align: 'center' });
    doc.restore();
}

function drawSectionHeading(doc, label, x, y, width, { color = '#1E293B', ruleColor = '#38BDF8', font = 'Helvetica-Bold', size = 10.5, upper = true, ruleHeight = 1.4 } = {}) {
    const text = upper ? label.toUpperCase() : label;
    doc.fillColor(color).font(font).fontSize(size).text(text, x, y, { width, lineBreak: false });
    const afterY = y + size + 4;
    if (ruleColor && ruleHeight > 0) {
        doc.save();
        doc.rect(x, afterY, width, ruleHeight).fill(ruleColor);
        doc.restore();
        return afterY + 8;
    }
    return afterY + 5;
}

function drawBulletList(doc, items, x, y, width, { font = 'Helvetica', size = 9.5, color = '#334155', bulletColor = '#38BDF8', gap = 5, pageBreakFn } = {}) {
    let curY = y;
    for (const item of items) {
        doc.font(font).fontSize(size);
        const h = doc.heightOfString(item, { width: width - 12, lineGap: 2 });
        if (curY + h > A4_H - 42 && typeof pageBreakFn === 'function') {
            curY = pageBreakFn();
        }
        doc.save();
        doc.circle(x + 3.5, curY + 5.2, 2).fill(bulletColor);
        doc.restore();
        doc.fillColor(color).font(font).fontSize(size).text(item, x + 12, curY, { width: width - 12, lineGap: 2 });
        curY += h + gap;
    }
    return curY;
}

function drawPills(doc, tags, x, y, width, { bg = '#E6F4F1', textColor = '#0F4C5C', font = 'Helvetica-Bold', size = 8.2, padX = 7, padY = 4, gapX = 5, gapY = 5, maxY = A4_H - 40 } = {}) {
    let cx = x;
    let cy = y;
    doc.font(font).fontSize(size);
    for (const tag of tags) {
        const label = tag.slice(0, 32);
        const tw = doc.widthOfString(label) + padX * 2;
        const th = size + padY * 2;
        if (cx + tw > x + width && cx > x) {
            cx = x;
            cy += th + gapY;
        }
        if (cy + th > maxY) break;
        doc.save();
        doc.roundedRect(cx, cy, Math.min(tw, width), th, 4).fill(bg);
        doc.restore();
        doc.fillColor(textColor).font(font).fontSize(size).text(label, cx + padX, cy + padY - 0.5, { lineBreak: false });
        cx += Math.min(tw, width) + gapX;
    }
    return cy + size + padY * 2 + 8;
}

function buildSectionData(data) {
    return {
        name: sanitizeText(data?.name) || 'Full Name',
        title: sanitizeText(data?.title),
        phone: sanitizeText(data?.phone),
        email: sanitizeText(data?.email),
        address: sanitizeText(data?.address),
        summary: sanitizeText(data?.summary),
        education: splitListItems(data?.education),
        experience: splitListItems(data?.experience),
        skills: splitSkillTags(data?.skills),
        languages: splitListItems(data?.languages),
        certifications: splitListItems(data?.certifications),
        references: sanitizeText(data?.references),
    };
}

function renderSidebarLayout(doc, d, photoBuf, colors) {
    const sideW = 192;
    const paintSidebar = () => {
        doc.save();
        doc.rect(0, 0, sideW, A4_H).fill(colors.primary);
        doc.restore();
    };
    paintSidebar();

    // Left Sidebar
    let sy = 36;
    drawPortrait(doc, photoBuf, d.name, (sideW - 102) / 2, sy, 102, {
        circle: true,
        ringColor: '#FFFFFF',
        bgColor: '#3B566E',
        textColor: '#FFFFFF',
    });
    sy += 126;

    const sideTextX = 22;
    const sideTextW = sideW - 44;

    const contactRows = [
        d.phone && { label: 'PHONE', val: d.phone },
        d.email && { label: 'EMAIL', val: d.email },
        d.address && { label: 'LOCATION', val: d.address },
    ].filter(Boolean);

    if (contactRows.length) {
        sy = drawSectionHeading(doc, 'Contact', sideTextX, sy, sideTextW, {
            color: colors.sidebarText, ruleColor: colors.accent, size: 9.8, ruleHeight: 1.2,
        });
        for (const r of contactRows) {
            doc.fillColor(colors.accent).font('Helvetica-Bold').fontSize(7.5).text(r.label, sideTextX, sy, { width: sideTextW });
            sy += 10;
            doc.fillColor(colors.sidebarText).font('Helvetica').fontSize(8.8);
            const h = doc.heightOfString(r.val, { width: sideTextW, lineGap: 1.5 });
            doc.text(r.val, sideTextX, sy, { width: sideTextW, lineGap: 1.5 });
            sy += h + 9;
        }
        sy += 6;
    }

    if (d.skills.length) {
        sy = drawSectionHeading(doc, 'Skills', sideTextX, sy, sideTextW, {
            color: colors.sidebarText, ruleColor: colors.accent, size: 9.8, ruleHeight: 1.2,
        });
        sy = drawBulletList(doc, d.skills.slice(0, 18), sideTextX, sy, sideTextW, {
            color: colors.sidebarText, bulletColor: colors.accent, size: 8.8, gap: 4,
        });
        sy += 10;
    }

    if (d.languages.length) {
        sy = drawSectionHeading(doc, 'Languages', sideTextX, sy, sideTextW, {
            color: colors.sidebarText, ruleColor: colors.accent, size: 9.8, ruleHeight: 1.2,
        });
        drawBulletList(doc, d.languages.slice(0, 10), sideTextX, sy, sideTextW, {
            color: colors.sidebarText, bulletColor: colors.accent, size: 8.8, gap: 4,
        });
    }

    // Right Main Column
    const mainX = sideW + 30;
    const mainW = A4_W - mainX - 30;
    let my = 44;

    const addNextPage = () => {
        doc.addPage({ size: 'A4', margin: 0 });
        paintSidebar();
        return 42;
    };

    doc.fillColor(colors.primary).font('Helvetica-Bold').fontSize(26)
        .text(d.name.toUpperCase(), mainX, my, { width: mainW });
    my += doc.heightOfString(d.name.toUpperCase(), { width: mainW }) + 3;

    if (d.title) {
        doc.fillColor(colors.muted).font('Helvetica-Bold').fontSize(10.5)
            .text(d.title.toUpperCase(), mainX, my, { width: mainW });
        my += doc.heightOfString(d.title.toUpperCase(), { width: mainW }) + 8;
    } else {
        my += 6;
    }
    doc.save();
    doc.rect(mainX, my, 46, 3.5).fill(colors.accent);
    doc.restore();
    my += 20;

    const ensureSpace = (minH = 60) => {
        if (my + minH > A4_H - 42) my = addNextPage();
    };

    if (d.summary) {
        ensureSpace(70);
        my = drawSectionHeading(doc, 'Professional Summary', mainX, my, mainW, { color: colors.ink, ruleColor: colors.accent });
        const sh = doc.font('Helvetica').fontSize(9.5).heightOfString(d.summary, { width: mainW, lineGap: 2.5 });
        doc.fillColor('#334155').font('Helvetica').fontSize(9.5).text(d.summary, mainX, my, { width: mainW, lineGap: 2.5 });
        my += sh + 16;
    }

    if (d.experience.length) {
        ensureSpace(70);
        my = drawSectionHeading(doc, 'Work Experience', mainX, my, mainW, { color: colors.ink, ruleColor: colors.accent });
        my = drawBulletList(doc, d.experience, mainX, my, mainW, { color: '#334155', bulletColor: colors.accent, size: 9.5, gap: 7, pageBreakFn: addNextPage });
        my += 14;
    }

    if (d.education.length) {
        ensureSpace(65);
        my = drawSectionHeading(doc, 'Education', mainX, my, mainW, { color: colors.ink, ruleColor: colors.accent });
        my = drawBulletList(doc, d.education, mainX, my, mainW, { color: '#334155', bulletColor: colors.accent, size: 9.5, gap: 6, pageBreakFn: addNextPage });
        my += 14;
    }

    if (d.certifications.length) {
        ensureSpace(60);
        my = drawSectionHeading(doc, 'Certifications', mainX, my, mainW, { color: colors.ink, ruleColor: colors.accent });
        my = drawBulletList(doc, d.certifications, mainX, my, mainW, { color: '#334155', bulletColor: colors.accent, size: 9.5, gap: 5, pageBreakFn: addNextPage });
        my += 14;
    }

    if (d.references) {
        ensureSpace(50);
        my = drawSectionHeading(doc, 'References', mainX, my, mainW, { color: colors.ink, ruleColor: colors.accent });
        doc.fillColor('#334155').font('Helvetica').fontSize(9.5).text(d.references, mainX, my, { width: mainW, lineGap: 2 });
    }
}

function renderClassicLayout(doc, d, photoBuf, colors) {
    const paintBg = () => {
        doc.save();
        doc.rect(0, 0, A4_W, A4_H).fill(colors.surface || '#FAF8F5');
        doc.restore();
    };
    paintBg();

    const marginX = 48;
    const contentW = A4_W - marginX * 2;
    let y = 40;

    const addNextPage = () => {
        doc.addPage({ size: 'A4', margin: 0 });
        paintBg();
        return 42;
    };

    if (photoBuf) {
        drawPortrait(doc, photoBuf, d.name, (A4_W - 68) / 2, y, 68, {
            circle: true, ringColor: colors.accent, bgColor: colors.primary,
        });
        y += 80;
    }

    doc.fillColor(colors.primary).font('Times-Bold').fontSize(28)
        .text(d.name, marginX, y, { width: contentW, align: 'center' });
    y += 32;

    if (d.title) {
        doc.fillColor(colors.muted).font('Times-Roman').fontSize(11.5)
            .text(d.title.toUpperCase(), marginX, y, { width: contentW, align: 'center' });
        y += 18;
    }

    const contactLine = [d.email, d.phone, d.address].filter(Boolean).join('   |   ');
    if (contactLine) {
        doc.fillColor('#374151').font('Times-Roman').fontSize(9.5)
            .text(contactLine, marginX, y, { width: contentW, align: 'center' });
        y += 18;
    }

    doc.save();
    doc.rect(marginX, y, contentW, 1.5).fill(colors.accent);
    doc.restore();
    y += 22;

    const ensureSpace = (minH = 60) => {
        if (y + minH > A4_H - 44) y = addNextPage();
    };

    const drawClassicSection = (title, fn) => {
        ensureSpace(64);
        y = drawSectionHeading(doc, title, marginX, y, contentW, {
            color: colors.primary, ruleColor: colors.accent, font: 'Times-Bold', size: 12, upper: false, ruleHeight: 0.7,
        });
        fn();
        y += 14;
    };

    if (d.summary) {
        drawClassicSection('Professional Summary', () => {
            const h = doc.font('Times-Roman').fontSize(10.2).heightOfString(d.summary, { width: contentW, lineGap: 2.5 });
            doc.fillColor('#1F2937').font('Times-Roman').fontSize(10.2).text(d.summary, marginX, y, { width: contentW, lineGap: 2.5 });
            y += h;
        });
    }
    if (d.experience.length) {
        drawClassicSection('Work Experience', () => {
            y = drawBulletList(doc, d.experience, marginX, y, contentW, { font: 'Times-Roman', size: 10, color: '#1F2937', bulletColor: colors.accent, gap: 6, pageBreakFn: addNextPage });
        });
    }
    if (d.education.length) {
        drawClassicSection('Education', () => {
            y = drawBulletList(doc, d.education, marginX, y, contentW, { font: 'Times-Roman', size: 10, color: '#1F2937', bulletColor: colors.accent, gap: 5, pageBreakFn: addNextPage });
        });
    }
    if (d.skills.length) {
        drawClassicSection('Core Skills', () => {
            const line = d.skills.join('  •  ');
            const h = doc.font('Times-Roman').fontSize(10).heightOfString(line, { width: contentW, lineGap: 2.5 });
            doc.fillColor('#1F2937').font('Times-Roman').fontSize(10).text(line, marginX, y, { width: contentW, lineGap: 2.5 });
            y += h;
        });
    }
    if (d.languages.length) {
        drawClassicSection('Languages', () => {
            const line = d.languages.join('  |  ');
            const h = doc.font('Times-Roman').fontSize(10).heightOfString(line, { width: contentW, lineGap: 2 });
            doc.fillColor('#1F2937').font('Times-Roman').fontSize(10).text(line, marginX, y, { width: contentW, lineGap: 2 });
            y += h;
        });
    }
    if (d.certifications.length) {
        drawClassicSection('Certifications', () => {
            y = drawBulletList(doc, d.certifications, marginX, y, contentW, { font: 'Times-Roman', size: 10, color: '#1F2937', bulletColor: colors.accent, gap: 4, pageBreakFn: addNextPage });
        });
    }
    if (d.references) {
        drawClassicSection('References', () => {
            doc.fillColor('#1F2937').font('Times-Roman').fontSize(10).text(d.references, marginX, y, { width: contentW, lineGap: 2 });
        });
    }
}

function renderAccentLayout(doc, d, photoBuf, colors) {
    const paintBar = () => {
        doc.save();
        doc.rect(0, 0, 16, A4_H).fill(colors.accent);
        doc.restore();
    };
    paintBar();

    const startX = 40;
    const totalW = A4_W - startX - 30;
    let headerY = 34;

    drawPortrait(doc, photoBuf, d.name, startX, headerY, 82, {
        circle: false, radius: 10, bgColor: colors.primary, textColor: '#FFFFFF',
    });

    const titleX = startX + 100;
    const titleW = totalW - 100;
    doc.fillColor(colors.primary).font('Helvetica-Bold').fontSize(25)
        .text(d.name.toUpperCase(), titleX, headerY + 4, { width: titleW });
    let ty = headerY + 4 + doc.heightOfString(d.name.toUpperCase(), { width: titleW }) + 3;
    if (d.title) {
        doc.fillColor(colors.accent).font('Helvetica-Bold').fontSize(10.5)
            .text(d.title.toUpperCase(), titleX, ty, { width: titleW });
        ty += 16;
    }
    const meta = [d.phone, d.email, d.address].filter(Boolean).join('   •   ');
    if (meta) {
        doc.fillColor(colors.muted).font('Helvetica').fontSize(8.8)
            .text(meta, titleX, ty, { width: titleW, lineGap: 2 });
    }

    const bodyTop = Math.max(headerY + 102, ty + 34);
    const leftW = 166;
    const rightX = startX + leftW + 24;
    const rightW = totalW - leftW - 24;

    // Left Column (Skills, Certifications, Languages, References)
    let ly = bodyTop;
    if (d.skills.length) {
        ly = drawSectionHeading(doc, 'Skills & Tools', startX, ly, leftW, { color: colors.primary, ruleColor: colors.accent, size: 9.8 });
        ly = drawPills(doc, d.skills.slice(0, 18), startX, ly, leftW, { bg: colors.surface, textColor: colors.primary, size: 8 });
    }
    if (d.certifications.length) {
        ly = drawSectionHeading(doc, 'Certifications', startX, ly, leftW, { color: colors.primary, ruleColor: colors.accent, size: 9.8 });
        ly = drawBulletList(doc, d.certifications, startX, ly, leftW, { color: colors.ink, bulletColor: colors.accent, size: 8.6, gap: 4 });
        ly += 10;
    }
    if (d.languages.length) {
        ly = drawSectionHeading(doc, 'Languages', startX, ly, leftW, { color: colors.primary, ruleColor: colors.accent, size: 9.8 });
        ly = drawBulletList(doc, d.languages, startX, ly, leftW, { color: colors.ink, bulletColor: colors.accent, size: 8.6, gap: 4 });
        ly += 10;
    }
    if (d.references) {
        ly = drawSectionHeading(doc, 'References', startX, ly, leftW, { color: colors.primary, ruleColor: colors.accent, size: 9.8 });
        doc.fillColor(colors.ink).font('Helvetica').fontSize(8.6).text(d.references, startX, ly, { width: leftW, lineGap: 2 });
    }

    // Right Column (Summary, Experience, Education)
    let ry = bodyTop;
    const addNextPage = () => {
        doc.addPage({ size: 'A4', margin: 0 });
        paintBar();
        return 42;
    };

    if (d.summary) {
        ry = drawSectionHeading(doc, 'Profile', rightX, ry, rightW, { color: colors.primary, ruleColor: colors.accent, size: 10.2 });
        const sh = doc.font('Helvetica').fontSize(9.5).heightOfString(d.summary, { width: rightW, lineGap: 2.5 });
        doc.fillColor(colors.ink).font('Helvetica').fontSize(9.5).text(d.summary, rightX, ry, { width: rightW, lineGap: 2.5 });
        ry += sh + 16;
    }
    if (d.experience.length) {
        ry = drawSectionHeading(doc, 'Work Experience', rightX, ry, rightW, { color: colors.primary, ruleColor: colors.accent, size: 10.2 });
        ry = drawBulletList(doc, d.experience, rightX, ry, rightW, { color: colors.ink, bulletColor: colors.accent, size: 9.4, gap: 7, pageBreakFn: addNextPage });
        ry += 14;
    }
    if (d.education.length) {
        if (ry + 65 > A4_H - 42) ry = addNextPage();
        ry = drawSectionHeading(doc, 'Education', rightX, ry, rightW, { color: colors.primary, ruleColor: colors.accent, size: 10.2 });
        drawBulletList(doc, d.education, rightX, ry, rightW, { color: colors.ink, bulletColor: colors.accent, size: 9.4, gap: 6, pageBreakFn: addNextPage });
    }
}

function renderMinimalLayout(doc, d, photoBuf, colors) {
    const marginX = 40;
    const totalW = A4_W - marginX * 2;
    let y = 38;

    const headLeftW = totalW - 180;
    doc.fillColor(colors.primary).font('Helvetica-Bold').fontSize(27)
        .text(d.name.toUpperCase(), marginX, y, { width: headLeftW });
    let hy = y + doc.heightOfString(d.name.toUpperCase(), { width: headLeftW }) + 2;
    if (d.title) {
        doc.fillColor(colors.muted).font('Helvetica').fontSize(11)
            .text(d.title, marginX, hy, { width: headLeftW });
        hy += 18;
    }

    const contactX = marginX + headLeftW + 16;
    const contactW = 164;
    let cy = y + 2;
    if (photoBuf) {
        drawPortrait(doc, photoBuf, d.name, contactX + contactW - 44, cy, 44, {
            circle: true, ringColor: '#E5E5E5', bgColor: '#111111',
        });
        cy += 50;
    }
    const lines = [d.email, d.phone, d.address].filter(Boolean);
    doc.fillColor(colors.muted).font('Helvetica').fontSize(8.2);
    for (const l of lines) {
        doc.text(l, contactX, cy, { width: contactW, align: 'right' });
        cy += 11.5;
    }

    const dividerY = Math.max(hy, cy) + 12;
    doc.save();
    doc.rect(marginX, dividerY, totalW, 1.2).fill(colors.primary);
    doc.restore();

    const leftW = Math.floor(totalW * 0.62);
    const colGap = 24;
    const rightX = marginX + leftW + colGap;
    const rightW = totalW - leftW - colGap;

    doc.save();
    doc.rect(marginX + leftW + colGap / 2, dividerY + 12, 0.6, A4_H - dividerY - 50).fill('#D4D4D4');
    doc.restore();

    const addNextPage = () => {
        doc.addPage({ size: 'A4', margin: 0 });
        return 42;
    };

    let ly = dividerY + 20;
    if (d.summary) {
        ly = drawSectionHeading(doc, 'Summary', marginX, ly, leftW, { color: colors.primary, ruleColor: '#D4D4D4', upper: false, size: 11.5, ruleHeight: 0.7 });
        const sh = doc.font('Helvetica').fontSize(9.4).heightOfString(d.summary, { width: leftW, lineGap: 2.5 });
        doc.fillColor(colors.ink).font('Helvetica').fontSize(9.4).text(d.summary, marginX, ly, { width: leftW, lineGap: 2.5 });
        ly += sh + 18;
    }
    if (d.experience.length) {
        ly = drawSectionHeading(doc, 'Experience', marginX, ly, leftW, { color: colors.primary, ruleColor: '#D4D4D4', upper: false, size: 11.5, ruleHeight: 0.7 });
        ly = drawBulletList(doc, d.experience, marginX, ly, leftW, { color: colors.ink, bulletColor: colors.primary, size: 9.4, gap: 7, pageBreakFn: addNextPage });
        ly += 16;
    }
    if (d.education.length) {
        if (ly + 65 > A4_H - 42) ly = addNextPage();
        ly = drawSectionHeading(doc, 'Education', marginX, ly, leftW, { color: colors.primary, ruleColor: '#D4D4D4', upper: false, size: 11.5, ruleHeight: 0.7 });
        drawBulletList(doc, d.education, marginX, ly, leftW, { color: colors.ink, bulletColor: colors.primary, size: 9.4, gap: 6, pageBreakFn: addNextPage });
    }

    let ry = dividerY + 20;
    if (d.skills.length) {
        ry = drawSectionHeading(doc, 'Skills', rightX, ry, rightW, { color: colors.primary, ruleColor: '#D4D4D4', upper: false, size: 11.5, ruleHeight: 0.7 });
        ry = drawBulletList(doc, d.skills.slice(0, 16), rightX, ry, rightW, { color: colors.ink, bulletColor: colors.muted, size: 8.8, gap: 4 });
        ry += 12;
    }
    if (d.languages.length) {
        ry = drawSectionHeading(doc, 'Languages', rightX, ry, rightW, { color: colors.primary, ruleColor: '#D4D4D4', upper: false, size: 11.5, ruleHeight: 0.7 });
        ry = drawBulletList(doc, d.languages, rightX, ry, rightW, { color: colors.ink, bulletColor: colors.muted, size: 8.8, gap: 4 });
        ry += 12;
    }
    if (d.certifications.length) {
        ry = drawSectionHeading(doc, 'Certifications', rightX, ry, rightW, { color: colors.primary, ruleColor: '#D4D4D4', upper: false, size: 11.5, ruleHeight: 0.7 });
        ry = drawBulletList(doc, d.certifications, rightX, ry, rightW, { color: colors.ink, bulletColor: colors.muted, size: 8.8, gap: 4 });
        ry += 12;
    }
    if (d.references) {
        ry = drawSectionHeading(doc, 'References', rightX, ry, rightW, { color: colors.primary, ruleColor: '#D4D4D4', upper: false, size: 11.5, ruleHeight: 0.7 });
        doc.fillColor(colors.ink).font('Helvetica').fontSize(8.8).text(d.references, rightX, ry, { width: rightW, lineGap: 2 });
    }
}

function renderCorporateLayout(doc, d, photoBuf, colors) {
    const bannerH = 122;
    const leftW = 186;

    const paintLeftTint = (startY = bannerH) => {
        doc.save();
        doc.rect(0, startY, leftW, A4_H - startY).fill(colors.surface || '#EDF2F7');
        doc.restore();
    };

    // Top Navy Banner
    doc.save();
    doc.rect(0, 0, A4_W, bannerH).fill(colors.primary);
    doc.restore();
    paintLeftTint(bannerH);

    drawPortrait(doc, photoBuf, d.name, A4_W - 122, 18, 86, {
        circle: true, ringColor: '#FFFFFF', bgColor: '#1E3A5F', textColor: '#FFFFFF',
    });

    const headW = A4_W - 165;
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(26)
        .text(d.name.toUpperCase(), 30, 26, { width: headW });
    let hy = 26 + doc.heightOfString(d.name.toUpperCase(), { width: headW }) + 2;
    if (d.title) {
        doc.fillColor('#DBEAFE').font('Helvetica-Bold').fontSize(10.5)
            .text(d.title.toUpperCase(), 30, hy, { width: headW });
        hy += 18;
    }
    const contacts = [d.phone, d.email, d.address].filter(Boolean).join('   |   ');
    if (contacts) {
        doc.fillColor('#E2E8F0').font('Helvetica').fontSize(8.8)
            .text(contacts, 30, Math.min(hy, bannerH - 28), { width: headW });
    }

    // Left Column inside Tint
    let ly = bannerH + 26;
    const lx = 24;
    const lw = leftW - 44;
    if (d.skills.length) {
        ly = drawSectionHeading(doc, 'Skills', lx, ly, lw, { color: colors.primary, ruleColor: colors.accent, size: 9.8 });
        ly = drawBulletList(doc, d.skills.slice(0, 18), lx, ly, lw, { color: colors.ink, bulletColor: colors.primary, size: 8.8, gap: 4.5 });
        ly += 12;
    }
    if (d.languages.length) {
        ly = drawSectionHeading(doc, 'Languages', lx, ly, lw, { color: colors.primary, ruleColor: colors.accent, size: 9.8 });
        ly = drawBulletList(doc, d.languages, lx, ly, lw, { color: colors.ink, bulletColor: colors.primary, size: 8.8, gap: 4.5 });
        ly += 12;
    }
    if (d.certifications.length) {
        ly = drawSectionHeading(doc, 'Certifications', lx, ly, lw, { color: colors.primary, ruleColor: colors.accent, size: 9.8 });
        drawBulletList(doc, d.certifications, lx, ly, lw, { color: colors.ink, bulletColor: colors.primary, size: 8.8, gap: 4.5 });
    }

    // Right Column
    const rx = leftW + 26;
    const rw = A4_W - rx - 30;
    let ry = bannerH + 26;
    const addNextPage = () => {
        doc.addPage({ size: 'A4', margin: 0 });
        paintLeftTint(0);
        return 42;
    };

    if (d.summary) {
        ry = drawSectionHeading(doc, 'Executive Summary', rx, ry, rw, { color: colors.primary, ruleColor: '#CBD5E1', size: 10.5 });
        const sh = doc.font('Helvetica').fontSize(9.5).heightOfString(d.summary, { width: rw, lineGap: 2.5 });
        doc.fillColor(colors.ink).font('Helvetica').fontSize(9.5).text(d.summary, rx, ry, { width: rw, lineGap: 2.5 });
        ry += sh + 16;
    }
    if (d.experience.length) {
        ry = drawSectionHeading(doc, 'Work Experience', rx, ry, rw, { color: colors.primary, ruleColor: '#CBD5E1', size: 10.5 });
        ry = drawBulletList(doc, d.experience, rx, ry, rw, { color: colors.ink, bulletColor: colors.accent, size: 9.4, gap: 7, pageBreakFn: addNextPage });
        ry += 14;
    }
    if (d.education.length) {
        if (ry + 65 > A4_H - 42) ry = addNextPage();
        ry = drawSectionHeading(doc, 'Education', rx, ry, rw, { color: colors.primary, ruleColor: '#CBD5E1', size: 10.5 });
        ry = drawBulletList(doc, d.education, rx, ry, rw, { color: colors.ink, bulletColor: colors.accent, size: 9.4, gap: 6, pageBreakFn: addNextPage });
        ry += 14;
    }
    if (d.references) {
        if (ry + 50 > A4_H - 42) ry = addNextPage();
        ry = drawSectionHeading(doc, 'References', rx, ry, rw, { color: colors.primary, ruleColor: '#CBD5E1', size: 10.5 });
        doc.fillColor(colors.ink).font('Helvetica').fontSize(9.4).text(d.references, rx, ry, { width: rw, lineGap: 2 });
    }
}

function renderTechLayout(doc, d, photoBuf, colors) {
    const paintTop = () => {
        doc.save();
        doc.rect(0, 0, A4_W, 10).fill(colors.primary);
        doc.restore();
    };
    paintTop();

    const marginX = 34;
    const totalW = A4_W - marginX * 2;
    let y = 28;

    drawPortrait(doc, photoBuf, d.name, A4_W - marginX - 66, y, 66, {
        circle: true, ringColor: colors.accent, bgColor: colors.primary, textColor: '#FFFFFF',
    });

    doc.fillColor(colors.primary).font('Helvetica-Bold').fontSize(26)
        .text(d.name.toUpperCase(), marginX, y + 6, { width: totalW - 88 });
    let hy = y + 6 + doc.heightOfString(d.name.toUpperCase(), { width: totalW - 88 }) + 2;
    if (d.title) {
        doc.fillColor(colors.accent).font('Helvetica-Bold').fontSize(10.5)
            .text(d.title.toUpperCase(), marginX, hy, { width: totalW - 88 });
        hy += 18;
    }

    const barY = Math.max(y + 78, hy + 10);
    const contactLine = [d.phone, d.email, d.address].filter(Boolean).join('   |   ');
    doc.save();
    doc.rect(marginX, barY, totalW, 0.8).fill('#CBD5E1');
    doc.restore();
    if (contactLine) {
        doc.fillColor(colors.ink).font('Helvetica').fontSize(8.6)
            .text(contactLine, marginX, barY + 6, { width: totalW });
    }
    doc.save();
    doc.rect(marginX, barY + 22, totalW, 0.8).fill('#CBD5E1');
    doc.restore();

    const startY = barY + 38;
    const leftW = 180;
    const rightX = marginX + leftW + 24;
    const rightW = totalW - leftW - 24;

    // Left Column
    let ly = startY;
    if (d.summary) {
        ly = drawSectionHeading(doc, 'Profile', marginX, ly, leftW, { color: colors.primary, ruleColor: colors.accent, size: 9.8 });
        const sh = doc.font('Helvetica').fontSize(8.9).heightOfString(d.summary, { width: leftW, lineGap: 2.2 });
        doc.fillColor(colors.ink).font('Helvetica').fontSize(8.9).text(d.summary, marginX, ly, { width: leftW, lineGap: 2.2 });
        ly += sh + 14;
    }
    if (d.skills.length) {
        ly = drawSectionHeading(doc, 'Technical Skills', marginX, ly, leftW, { color: colors.primary, ruleColor: colors.accent, size: 9.8 });
        ly = drawPills(doc, d.skills.slice(0, 24), marginX, ly, leftW, { bg: colors.surface, textColor: colors.primary, size: 8 });
    }
    if (d.languages.length) {
        ly = drawSectionHeading(doc, 'Languages', marginX, ly, leftW, { color: colors.primary, ruleColor: colors.accent, size: 9.8 });
        ly = drawBulletList(doc, d.languages, marginX, ly, leftW, { color: colors.ink, bulletColor: colors.accent, size: 8.6, gap: 4 });
        ly += 10;
    }
    if (d.references) {
        ly = drawSectionHeading(doc, 'References', marginX, ly, leftW, { color: colors.primary, ruleColor: colors.accent, size: 9.8 });
        doc.fillColor(colors.ink).font('Helvetica').fontSize(8.6).text(d.references, marginX, ly, { width: leftW, lineGap: 2 });
    }

    // Right Column
    let ry = startY;
    const addNextPage = () => {
        doc.addPage({ size: 'A4', margin: 0 });
        paintTop();
        return 36;
    };

    if (d.experience.length) {
        ry = drawSectionHeading(doc, 'Work Experience', rightX, ry, rightW, { color: colors.primary, ruleColor: colors.accent, size: 10.2 });
        ry = drawBulletList(doc, d.experience, rightX, ry, rightW, { color: colors.ink, bulletColor: colors.accent, size: 9.3, gap: 7, pageBreakFn: addNextPage });
        ry += 14;
    }
    if (d.education.length) {
        if (ry + 65 > A4_H - 42) ry = addNextPage();
        ry = drawSectionHeading(doc, 'Education', rightX, ry, rightW, { color: colors.primary, ruleColor: colors.accent, size: 10.2 });
        ry = drawBulletList(doc, d.education, rightX, ry, rightW, { color: colors.ink, bulletColor: colors.accent, size: 9.3, gap: 6, pageBreakFn: addNextPage });
        ry += 14;
    }
    if (d.certifications.length) {
        if (ry + 55 > A4_H - 42) ry = addNextPage();
        ry = drawSectionHeading(doc, 'Certifications', rightX, ry, rightW, { color: colors.primary, ruleColor: colors.accent, size: 10.2 });
        drawBulletList(doc, d.certifications, rightX, ry, rightW, { color: colors.ink, bulletColor: colors.accent, size: 9.3, gap: 5, pageBreakFn: addNextPage });
    }
}

async function generateCvPdfBuffer(style, formData) {
    const d = buildSectionData(formData);
    const photoBuf = await normalizePhotoBuffer(formData?.photoBuffer || null);
    const colors = {
        primary: style?.colors?.primary || '#2B4257',
        accent: style?.colors?.accent || '#38BDF8',
        ink: style?.colors?.ink || '#1E293B',
        muted: style?.colors?.muted || '#64748B',
        surface: style?.colors?.surface || '#F1F5F9',
        sidebarText: style?.colors?.sidebarText || '#FFFFFF',
    };
    const layout = String(style?.layout || 'sidebar').toLowerCase();

    return await new Promise((resolve, reject) => {
        try {
            const doc = new PDFDocument({
                size: 'A4',
                margin: 0,
                info: {
                    Title: `${d.name} - CV`,
                    Author: d.name,
                    Subject: 'Curriculum Vitae',
                    Creator: 'ZAID MD CV Builder',
                },
            });
            const chunks = [];
            doc.on('data', (chunk) => chunks.push(chunk));
            doc.on('end', () => resolve(Buffer.concat(chunks)));
            doc.on('error', reject);

            switch (layout) {
                case 'classic':
                    renderClassicLayout(doc, d, photoBuf, colors);
                    break;
                case 'accent':
                    renderAccentLayout(doc, d, photoBuf, colors);
                    break;
                case 'minimal':
                    renderMinimalLayout(doc, d, photoBuf, colors);
                    break;
                case 'corporate':
                    renderCorporateLayout(doc, d, photoBuf, colors);
                    break;
                case 'tech':
                    renderTechLayout(doc, d, photoBuf, colors);
                    break;
                case 'sidebar':
                default:
                    renderSidebarLayout(doc, d, photoBuf, colors);
                    break;
            }

            doc.end();
        } catch (err) {
            reject(err);
        }
    });
}

module.exports = {
    generateCvPdfBuffer,
    sanitizePdfFilename,
    isSupportedPdfImage,
};
