'use strict';

const { isSupportedPdfImage } = require('./pdfRenderer');

function sanitizeText(val) {
    return String(val || '')
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
        .trim();
}

function escapeHtml(raw) {
    return String(raw || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
        .replace(/\//g, '&#x2F;');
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

function getInitials(name) {
    const parts = sanitizeText(name).split(/\s+/).filter(Boolean);
    if (!parts.length) return 'CV';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function buildBaseNameSlug(fullName) {
    const cleaned = String(fullName || '')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .replace(/-{2,}/g, '-')
        .slice(0, 38)
        .replace(/-+$/g, '');
    return cleaned || 'cv-profile';
}

function buildWebCvSlugCandidates(fullName) {
    const base = buildBaseNameSlug(fullName);
    const primary = `${base}199`;
    return [
        primary,
        `${primary}-2`,
        `${primary}-3`,
        `${primary}-4`,
        `${primary}-${Math.floor(10 + Math.random() * 89)}`,
    ];
}

function isSafeEmailHref(email) {
    const clean = sanitizeText(email);
    return /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]{2,}$/.test(clean) ? `mailto:${clean}` : null;
}

function isSafeTelHref(phone) {
    const clean = sanitizeText(phone).replace(/[^+\d]/g, '');
    return clean.length >= 7 && clean.length <= 16 ? `tel:${clean}` : null;
}

function detectPhotoAsset(photoBuffer) {
    if (!Buffer.isBuffer(photoBuffer) || !isSupportedPdfImage(photoBuffer)) {
        return null;
    }
    const isPng = photoBuffer[0] === 0x89 && photoBuffer[1] === 0x50;
    return {
        fileName: isPng ? 'avatar.png' : 'avatar.jpg',
        buffer: photoBuffer,
    };
}

function sanitizeHexColor(hex, fallback) {
    const val = String(hex || '').trim();
    return /^#[0-9a-fA-F]{6}$/.test(val) ? val.toUpperCase() : fallback;
}

function buildStylesCss(colors, layout) {
    const primary = sanitizeHexColor(colors?.primary, '#2B4257');
    const accent = sanitizeHexColor(colors?.accent, '#38BDF8');
    const ink = sanitizeHexColor(colors?.ink, '#1E293B');
    const muted = sanitizeHexColor(colors?.muted, '#64748B');
    const surface = sanitizeHexColor(colors?.surface, '#F1F5F9');
    const sidebarText = sanitizeHexColor(colors?.sidebarText, '#F8FAFC');

    return `:root {
  --primary: ${primary};
  --accent: ${accent};
  --ink: ${ink};
  --muted: ${muted};
  --surface: ${surface};
  --sidebar-text: ${sidebarText};
  --paper: #ffffff;
  --border: #e2e8f0;
  --font-sans: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  --font-serif: "Georgia", "Times New Roman", Times, serif;
}

* {
  box-sizing: border-box;
}

html, body {
  margin: 0;
  padding: 0;
  background: #eceef1;
  color: var(--ink);
  font-family: var(--font-sans);
  line-height: 1.55;
  -webkit-font-smoothing: antialiased;
}

.toolbar {
  max-width: 960px;
  margin: 18px auto 0;
  padding: 0 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.toolbar-brand {
  font-size: 13px;
  color: var(--muted);
  font-weight: 500;
}

.print-btn {
  appearance: none;
  border: 1px solid var(--primary);
  background: var(--primary);
  color: #ffffff;
  font-size: 13px;
  font-weight: 600;
  padding: 8px 16px;
  border-radius: 8px;
  cursor: pointer;
  transition: opacity 0.15s ease;
}

.print-btn:hover {
  opacity: 0.9;
}

.cv-sheet {
  max-width: 960px;
  margin: 16px auto 48px;
  background: var(--paper);
  box-shadow: 0 18px 50px rgba(15, 23, 42, 0.12);
  border-radius: 6px;
  overflow: hidden;
}

.avatar-wrap {
  width: 112px;
  height: 112px;
  border-radius: 999px;
  overflow: hidden;
  border: 3px solid #ffffff;
  background: var(--primary);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.avatar-wrap.square {
  border-radius: 12px;
  width: 100px;
  height: 100px;
}

.avatar-wrap img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.avatar-initials {
  font-size: 34px;
  font-weight: 700;
  color: #ffffff;
  letter-spacing: 0.04em;
}

.section {
  margin-bottom: 24px;
}

.section:last-child {
  margin-bottom: 0;
}

.section-title {
  margin: 0 0 10px;
  font-size: 12px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  font-weight: 700;
  color: var(--primary);
  padding-bottom: 6px;
  border-bottom: 2px solid var(--accent);
}

.item-list {
  margin: 0;
  padding-left: 18px;
}

.item-list li {
  margin-bottom: 7px;
  font-size: 14.5px;
}

.summary-text, .ref-text {
  margin: 0;
  font-size: 14.5px;
  white-space: pre-line;
}

.pill-list {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.pill {
  display: inline-block;
  padding: 4px 10px;
  border-radius: 6px;
  background: var(--surface);
  color: var(--primary);
  font-size: 12.5px;
  font-weight: 600;
}

.contact-link {
  color: inherit;
  text-decoration: none;
  word-break: break-word;
}

.contact-link:hover {
  text-decoration: underline;
}

/* Layout: Sidebar (Modern Executive) */
.layout-sidebar {
  display: grid;
  grid-template-columns: 300px 1fr;
  min-height: 980px;
}

.layout-sidebar .sidebar-col {
  background: var(--primary);
  color: var(--sidebar-text);
  padding: 36px 26px;
}

.layout-sidebar .sidebar-col .avatar-wrap {
  margin: 0 auto 24px;
  background: rgba(255, 255, 255, 0.14);
}

.layout-sidebar .sidebar-col .section-title {
  color: var(--sidebar-text);
}

.layout-sidebar .sidebar-col .contact-block {
  margin-bottom: 12px;
  font-size: 13.5px;
}

.layout-sidebar .sidebar-col .contact-label {
  display: block;
  font-size: 10.5px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--accent);
  font-weight: 700;
}

.layout-sidebar .main-col {
  padding: 42px 38px;
}

.layout-sidebar .hero-name {
  margin: 0;
  font-size: 34px;
  line-height: 1.12;
  color: var(--primary);
  letter-spacing: -0.02em;
}

.layout-sidebar .hero-title {
  margin: 6px 0 14px;
  font-size: 14px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--muted);
}

.hero-rule {
  width: 56px;
  height: 4px;
  background: var(--accent);
  margin-bottom: 26px;
  border-radius: 2px;
}

/* Layout: Classic Serif */
.layout-classic {
  background: var(--surface);
  font-family: var(--font-serif);
  padding: 48px 54px;
}

.layout-classic .classic-header {
  text-align: center;
  padding-bottom: 18px;
  border-bottom: 2px solid var(--accent);
  margin-bottom: 28px;
}

.layout-classic .classic-header .avatar-wrap {
  margin: 0 auto 14px;
  width: 88px;
  height: 88px;
  border-color: var(--accent);
}

.layout-classic .hero-name {
  margin: 0;
  font-size: 36px;
  color: var(--primary);
}

.layout-classic .hero-title {
  margin: 6px 0 10px;
  font-size: 14px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
}

.layout-classic .contact-inline {
  font-size: 13.5px;
  color: var(--ink);
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px 16px;
}

.layout-classic .section-title {
  font-family: var(--font-serif);
  text-transform: none;
  font-size: 16px;
  letter-spacing: 0.01em;
  border-bottom-width: 1px;
}

/* Layout: Creative Accent */
.layout-accent {
  border-left: 18px solid var(--accent);
  padding: 40px 38px;
}

.layout-accent .accent-top {
  display: flex;
  align-items: center;
  gap: 24px;
  margin-bottom: 30px;
  padding-bottom: 22px;
  border-bottom: 1px solid var(--border);
}

.layout-accent .hero-name {
  margin: 0;
  font-size: 34px;
  color: var(--primary);
}

.layout-accent .hero-title {
  margin: 4px 0 8px;
  font-size: 14px;
  font-weight: 700;
  text-transform: uppercase;
  color: var(--accent);
}

.layout-accent .contact-inline {
  font-size: 13.5px;
  color: var(--muted);
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
}

.layout-accent .two-col {
  display: grid;
  grid-template-columns: 240px 1fr;
  gap: 32px;
}

/* Layout: Minimalist Grid */
.layout-minimal {
  padding: 44px 42px;
}

.layout-minimal .minimal-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 24px;
  padding-bottom: 20px;
  border-bottom: 2px solid var(--primary);
  margin-bottom: 28px;
}

.layout-minimal .hero-name {
  margin: 0;
  font-size: 36px;
  color: var(--primary);
  letter-spacing: -0.02em;
}

.layout-minimal .hero-title {
  margin: 6px 0 0;
  font-size: 15px;
  color: var(--muted);
}

.layout-minimal .minimal-right {
  text-align: right;
  font-size: 13px;
  color: var(--muted);
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
}

.layout-minimal .minimal-right .avatar-wrap {
  width: 64px;
  height: 64px;
  margin-bottom: 6px;
}

.layout-minimal .swiss-grid {
  display: grid;
  grid-template-columns: 1.55fr 1fr;
  gap: 32px;
}

.layout-minimal .swiss-side {
  border-left: 1px solid var(--border);
  padding-left: 26px;
}

.layout-minimal .section-title {
  text-transform: none;
  font-size: 15px;
  border-bottom: 1px solid var(--border);
}

/* Layout: Corporate Sidebar (Navy Banner) */
.layout-corporate .corp-banner {
  background: var(--primary);
  color: #ffffff;
  padding: 32px 36px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 24px;
}

.layout-corporate .hero-name {
  margin: 0;
  font-size: 34px;
  color: #ffffff;
}

.layout-corporate .hero-title {
  margin: 4px 0 10px;
  font-size: 14px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: #dbeafe;
}

.layout-corporate .contact-inline {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 16px;
  font-size: 13.5px;
  color: #e2e8f0;
}

.layout-corporate .corp-body {
  display: grid;
  grid-template-columns: 265px 1fr;
}

.layout-corporate .corp-left {
  background: var(--surface);
  padding: 32px 26px;
}

.layout-corporate .corp-right {
  padding: 32px 36px;
}

/* Layout: Clean Tech */
.layout-tech {
  border-top: 12px solid var(--primary);
  padding: 36px 40px;
}

.layout-tech .tech-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 24px;
  margin-bottom: 16px;
}

.layout-tech .hero-name {
  margin: 0;
  font-size: 34px;
  color: var(--primary);
}

.layout-tech .hero-title {
  margin: 4px 0 0;
  font-size: 14px;
  font-weight: 700;
  text-transform: uppercase;
  color: var(--accent);
}

.layout-tech .tech-header .avatar-wrap {
  width: 86px;
  height: 86px;
  border-color: var(--accent);
}

.layout-tech .contact-bar {
  border-top: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
  padding: 10px 0;
  margin-bottom: 26px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px 20px;
  font-size: 13.5px;
  color: var(--ink);
}

.layout-tech .tech-grid {
  display: grid;
  grid-template-columns: 265px 1fr;
  gap: 32px;
}

.layout-hint-${sanitizeText(layout)} {
  font-size: inherit;
}

@media (max-width: 760px) {
  .cv-sheet {
    margin: 12px;
  }
  .layout-sidebar,
  .layout-accent .two-col,
  .layout-minimal .swiss-grid,
  .layout-corporate .corp-body,
  .layout-tech .tech-grid {
    grid-template-columns: 1fr;
  }
  .layout-minimal .swiss-side {
    border-left: none;
    padding-left: 0;
    border-top: 1px solid var(--border);
    padding-top: 24px;
  }
  .layout-accent .accent-top,
  .layout-minimal .minimal-header,
  .layout-corporate .corp-banner,
  .layout-tech .tech-header {
    flex-direction: column;
    align-items: flex-start;
  }
  .layout-minimal .minimal-right {
    align-items: flex-start;
    text-align: left;
  }
  .layout-classic,
  .layout-accent,
  .layout-minimal,
  .layout-tech,
  .layout-sidebar .main-col,
  .layout-corporate .corp-right {
    padding: 26px 20px;
  }
}

@media print {
  html, body {
    background: #ffffff;
  }
  .toolbar {
    display: none !important;
  }
  .cv-sheet {
    margin: 0;
    box-shadow: none;
    border-radius: 0;
    max-width: none;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
}
`;
}

function renderAvatarHtml(d, photoAsset, { square = false } = {}) {
    const cls = square ? 'avatar-wrap square' : 'avatar-wrap';
    if (photoAsset) {
        return `<div class="${cls}"><img src="./${escapeHtml(photoAsset.fileName)}" alt="${escapeHtml(d.name)} portrait" /></div>`;
    }
    return `<div class="${cls}"><span class="avatar-initials">${escapeHtml(getInitials(d.name))}</span></div>`;
}

function renderContactInlineHtml(d) {
    const items = [];
    if (d.phone) {
        const href = isSafeTelHref(d.phone);
        items.push(href ? `<a class="contact-link" href="${escapeHtml(href)}">${escapeHtml(d.phone)}</a>` : `<span>${escapeHtml(d.phone)}</span>`);
    }
    if (d.email) {
        const href = isSafeEmailHref(d.email);
        items.push(href ? `<a class="contact-link" href="${escapeHtml(href)}">${escapeHtml(d.email)}</a>` : `<span>${escapeHtml(d.email)}</span>`);
    }
    if (d.address) {
        items.push(`<span>${escapeHtml(d.address)}</span>`);
    }
    return items.join('\n');
}

function renderListSection(title, items) {
    if (!items || !items.length) return '';
    return `<section class="section">
  <h2 class="section-title">${escapeHtml(title)}</h2>
  <ul class="item-list">
    ${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('\n    ')}
  </ul>
</section>`;
}

function renderTextSection(title, text) {
    if (!text) return '';
    return `<section class="section">
  <h2 class="section-title">${escapeHtml(title)}</h2>
  <p class="summary-text">${escapeHtml(text)}</p>
</section>`;
}

function renderPillsSection(title, tags) {
    if (!tags || !tags.length) return '';
    return `<section class="section">
  <h2 class="section-title">${escapeHtml(title)}</h2>
  <div class="pill-list">
    ${tags.map((t) => `<span class="pill">${escapeHtml(t)}</span>`).join('\n    ')}
  </div>
</section>`;
}

function renderLayoutBody(layout, d, photoAsset) {
    switch (layout) {
        case 'classic':
            return `<main class="cv-sheet layout-classic">
  <header class="classic-header">
    ${photoAsset ? renderAvatarHtml(d, photoAsset) : ''}
    <h1 class="hero-name">${escapeHtml(d.name)}</h1>
    ${d.title ? `<p class="hero-title">${escapeHtml(d.title)}</p>` : ''}
    <div class="contact-inline">${renderContactInlineHtml(d)}</div>
  </header>
  ${renderTextSection('Professional Summary', d.summary)}
  ${renderListSection('Work Experience', d.experience)}
  ${renderListSection('Education', d.education)}
  ${d.skills.length ? `<section class="section"><h2 class="section-title">Core Skills</h2><p class="summary-text">${escapeHtml(d.skills.join('  •  '))}</p></section>` : ''}
  ${d.languages.length ? `<section class="section"><h2 class="section-title">Languages</h2><p class="summary-text">${escapeHtml(d.languages.join('  |  '))}</p></section>` : ''}
  ${renderListSection('Certifications', d.certifications)}
  ${renderTextSection('References', d.references)}
</main>`;

        case 'accent':
            return `<main class="cv-sheet layout-accent">
  <header class="accent-top">
    ${renderAvatarHtml(d, photoAsset, { square: true })}
    <div>
      <h1 class="hero-name">${escapeHtml(d.name.toUpperCase())}</h1>
      ${d.title ? `<p class="hero-title">${escapeHtml(d.title)}</p>` : ''}
      <div class="contact-inline">${renderContactInlineHtml(d)}</div>
    </div>
  </header>
  <div class="two-col">
    <aside>
      ${renderPillsSection('Skills & Tools', d.skills)}
      ${renderListSection('Certifications', d.certifications)}
      ${renderListSection('Languages', d.languages)}
      ${renderTextSection('References', d.references)}
    </aside>
    <div>
      ${renderTextSection('Profile', d.summary)}
      ${renderListSection('Work Experience', d.experience)}
      ${renderListSection('Education', d.education)}
    </div>
  </div>
</main>`;

        case 'minimal':
            return `<main class="cv-sheet layout-minimal">
  <header class="minimal-header">
    <div>
      <h1 class="hero-name">${escapeHtml(d.name.toUpperCase())}</h1>
      ${d.title ? `<p class="hero-title">${escapeHtml(d.title)}</p>` : ''}
    </div>
    <div class="minimal-right">
      ${photoAsset ? renderAvatarHtml(d, photoAsset) : ''}
      ${renderContactInlineHtml(d)}
    </div>
  </header>
  <div class="swiss-grid">
    <div>
      ${renderTextSection('Summary', d.summary)}
      ${renderListSection('Experience', d.experience)}
      ${renderListSection('Education', d.education)}
    </div>
    <aside class="swiss-side">
      ${renderListSection('Skills', d.skills)}
      ${renderListSection('Languages', d.languages)}
      ${renderListSection('Certifications', d.certifications)}
      ${renderTextSection('References', d.references)}
    </aside>
  </div>
</main>`;

        case 'corporate':
            return `<main class="cv-sheet layout-corporate">
  <header class="corp-banner">
    <div>
      <h1 class="hero-name">${escapeHtml(d.name.toUpperCase())}</h1>
      ${d.title ? `<p class="hero-title">${escapeHtml(d.title)}</p>` : ''}
      <div class="contact-inline">${renderContactInlineHtml(d)}</div>
    </div>
    ${renderAvatarHtml(d, photoAsset)}
  </header>
  <div class="corp-body">
    <aside class="corp-left">
      ${renderListSection('Skills', d.skills)}
      ${renderListSection('Languages', d.languages)}
      ${renderListSection('Certifications', d.certifications)}
    </aside>
    <div class="corp-right">
      ${renderTextSection('Executive Summary', d.summary)}
      ${renderListSection('Work Experience', d.experience)}
      ${renderListSection('Education', d.education)}
      ${renderTextSection('References', d.references)}
    </div>
  </div>
</main>`;

        case 'tech':
            return `<main class="cv-sheet layout-tech">
  <header class="tech-header">
    <div>
      <h1 class="hero-name">${escapeHtml(d.name.toUpperCase())}</h1>
      ${d.title ? `<p class="hero-title">${escapeHtml(d.title)}</p>` : ''}
    </div>
    ${renderAvatarHtml(d, photoAsset)}
  </header>
  <div class="contact-bar">${renderContactInlineHtml(d)}</div>
  <div class="tech-grid">
    <aside>
      ${renderTextSection('Profile', d.summary)}
      ${renderPillsSection('Technical Skills', d.skills)}
      ${renderListSection('Languages', d.languages)}
      ${renderTextSection('References', d.references)}
    </aside>
    <div>
      ${renderListSection('Work Experience', d.experience)}
      ${renderListSection('Education', d.education)}
      ${renderListSection('Certifications', d.certifications)}
    </div>
  </div>
</main>`;

        case 'sidebar':
        default: {
            const contactBlocks = [];
            if (d.phone) {
                const href = isSafeTelHref(d.phone);
                contactBlocks.push(`<div class="contact-block"><span class="contact-label">Phone</span>${href ? `<a class="contact-link" href="${escapeHtml(href)}">${escapeHtml(d.phone)}</a>` : escapeHtml(d.phone)}</div>`);
            }
            if (d.email) {
                const href = isSafeEmailHref(d.email);
                contactBlocks.push(`<div class="contact-block"><span class="contact-label">Email</span>${href ? `<a class="contact-link" href="${escapeHtml(href)}">${escapeHtml(d.email)}</a>` : escapeHtml(d.email)}</div>`);
            }
            if (d.address) {
                contactBlocks.push(`<div class="contact-block"><span class="contact-label">Location</span><span>${escapeHtml(d.address)}</span></div>`);
            }

            return `<main class="cv-sheet layout-sidebar">
  <aside class="sidebar-col">
    ${renderAvatarHtml(d, photoAsset)}
    ${contactBlocks.length ? `<section class="section"><h2 class="section-title">Contact</h2>${contactBlocks.join('\n')}</section>` : ''}
    ${renderListSection('Skills', d.skills)}
    ${renderListSection('Languages', d.languages)}
  </aside>
  <div class="main-col">
    <h1 class="hero-name">${escapeHtml(d.name.toUpperCase())}</h1>
    ${d.title ? `<p class="hero-title">${escapeHtml(d.title)}</p>` : ''}
    <div class="hero-rule"></div>
    ${renderTextSection('Professional Summary', d.summary)}
    ${renderListSection('Work Experience', d.experience)}
    ${renderListSection('Education', d.education)}
    ${renderListSection('Certifications', d.certifications)}
    ${renderTextSection('References', d.references)}
  </div>
</main>`;
        }
    }
}

function buildWebCvFiles({ style, formData, slug, repoFullName = '' }) {
    const d = {
        name: sanitizeText(formData?.name) || 'Curriculum Vitae',
        title: sanitizeText(formData?.title),
        phone: sanitizeText(formData?.phone),
        email: sanitizeText(formData?.email),
        address: sanitizeText(formData?.address),
        summary: sanitizeText(formData?.summary),
        education: splitListItems(formData?.education),
        experience: splitListItems(formData?.experience),
        skills: splitSkillTags(formData?.skills),
        languages: splitListItems(formData?.languages),
        certifications: splitListItems(formData?.certifications),
        references: sanitizeText(formData?.references),
    };

    const layout = String(style?.layout || 'sidebar').toLowerCase();
    const styleName = sanitizeText(style?.name || 'Modern Executive');
    const photoAsset = detectPhotoAsset(formData?.photoBuffer || null);

    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(d.name)}${d.title ? ` — ${escapeHtml(d.title)}` : ' — Curriculum Vitae'}</title>
  <meta name="description" content="Curriculum Vitae for ${escapeHtml(d.name)}${d.title ? `, ${escapeHtml(d.title)}` : ''}" />
  <link rel="stylesheet" href="./styles.css" />
</head>
<body>
  <div class="toolbar">
    <span class="toolbar-brand">${escapeHtml(d.name)} • ${escapeHtml(styleName)}</span>
    <button type="button" id="print-cv-btn" class="print-btn">Print / Save PDF</button>
  </div>
  ${renderLayoutBody(layout, d, photoAsset)}
  <script src="./app.js" defer></script>
</body>
</html>
`;

    const css = buildStylesCss(style?.colors, layout);
    const appJs = `'use strict';
document.addEventListener('DOMContentLoaded', function () {
  var btn = document.getElementById('print-cv-btn');
  if (btn) {
    btn.addEventListener('click', function () {
      window.print();
    });
  }
});
`;

    const vercelJson = JSON.stringify(
        {
            cleanUrls: true,
            headers: [
                {
                    source: '/(.*)',
                    headers: [
                        { key: 'X-Content-Type-Options', value: 'nosniff' },
                        { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
                        { key: 'Referrer-Policy', value: 'no-referrer' },
                        {
                            key: 'Content-Security-Policy',
                            value: "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; object-src 'none'; base-uri 'self';",
                        },
                    ],
                },
            ],
        },
        null,
        2
    ) + '\n';

    const readme = [
        `# ${d.name} — Web CV`,
        '',
        `- **Style:** ${styleName} (\`${layout}\`)`,
        `- **Live Domain:** https://${slug}.vercel.app`,
        repoFullName ? `- **Repository:** https://github.com/${repoFullName}` : '',
        '',
        'Generated automatically by ZAID MD CV Builder.',
    ].filter(Boolean).join('\n') + '\n';

    const files = [
        { path: 'index.html', content: Buffer.from(html, 'utf8') },
        { path: 'styles.css', content: Buffer.from(css, 'utf8') },
        { path: 'app.js', content: Buffer.from(appJs, 'utf8') },
        { path: 'vercel.json', content: Buffer.from(vercelJson, 'utf8') },
        { path: 'README.md', content: Buffer.from(readme, 'utf8') },
    ];

    if (photoAsset) {
        files.push({ path: photoAsset.fileName, content: photoAsset.buffer });
    }

    return files;
}

module.exports = {
    escapeHtml,
    buildBaseNameSlug,
    buildWebCvSlugCandidates,
    buildWebCvFiles,
};
