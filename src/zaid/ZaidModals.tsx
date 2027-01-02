import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowLeft,
  BarChart3,
  Calendar,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  EyeOff,
  FileText,
  Image as ImageIcon,
  Info,
  LayoutGrid,
  Link2,
  List,
  Loader2,
  Lock,
  MapPin,
  Mic,
  Phone,
  Plus,
  Receipt,
  Reply,
  Send,
  ShieldCheck,
  SquareStack,
  Trash2,
  UserSquare2,
  Video,
  X,
} from 'lucide-react';
import { apiUrl, getSavedTemplates, saveTemplates } from './localStore';
import type { ZaidCallDefaultMedia, ZaidTemplate } from './types';

interface PlusSheetProps {
  open: boolean;
  onClose: () => void;
  jid: string;
  isDm: boolean;
  onSent: (msg?: string) => void;
  onError: (err: string) => void;
}

type SheetView = 'grid' | 'buttons' | 'service' | 'gallery' | 'link' | 'more';
type ButtonStyleKind = 'native' | 'legacy_buttons' | 'legacy_template' | 'list';
type ServiceMode = 'local' | 'card' | 'limit_sharing' | 'disappearing' | 'chat_theme' | 'request_phone' | 'share_phone' | 'request_location';
type MoreKind =
  | 'poll'
  | 'event'
  | 'form'
  | 'invoice'
  | 'pix_payment'
  | 'group_invite'
  | 'newsletter_invite'
  | 'location'
  | 'contact'
  | 'schedule'
  | 'viewonce-text';

interface ServicePreset {
  id: string;
  label: string;
  mode: ServiceMode;
  tone: 'amber' | 'neutral';
  icon: 'lock' | 'shield' | 'info';
  text: string;
  learnMoreUrl?: string;
  learnMoreLabel?: string;
}

const SERVICE_PRESETS: ServicePreset[] = [
  {
    id: 'e2e',
    label: 'Amber Lock',
    mode: 'local',
    tone: 'amber',
    icon: 'lock',
    text: 'Messages and calls are end-to-end encrypted. Only people in this chat can read, listen to, or share them.',
    learnMoreUrl: 'https://www.whatsapp.com/security',
    learnMoreLabel: 'Learn more',
  },
  {
    id: 'business',
    label: 'Business',
    mode: 'card',
    tone: 'amber',
    icon: 'shield',
    text: 'This business uses a secure service to manage this chat. Replies are handled officially.',
    learnMoreLabel: 'Learn more',
  },
  {
    id: 'announcement',
    label: 'Announcement',
    mode: 'card',
    tone: 'amber',
    icon: 'info',
    text: 'Important service update: Please review the latest details using the link below.',
    learnMoreLabel: 'Learn more',
  },
  {
    id: 'limit_sharing',
    label: 'Limit Sharing',
    mode: 'limit_sharing',
    tone: 'amber',
    icon: 'shield',
    text: 'Advanced chat privacy (limit sharing) is now turned on.',
  },
  {
    id: 'disappearing',
    label: 'Disappearing',
    mode: 'disappearing',
    tone: 'neutral',
    icon: 'info',
    text: 'Disappearing messages updated to 7 day(s).',
  },
  {
    id: 'chat_theme',
    label: 'Chat Theme',
    mode: 'chat_theme',
    tone: 'neutral',
    icon: 'info',
    text: 'Chat theme changed to WhatsApp-Green (Android sync).',
  },
];

function isSafeHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function ZaidPlusSheet({ open, onClose, jid, isDm, onSent, onError }: PlusSheetProps) {
  const [view, setView] = useState<SheetView>('grid');
  const [busy, setBusy] = useState(false);

  // Always land on the Quick-Picker grid when opening the + sheet
  useEffect(() => {
    if (open) setView('grid');
  }, [open]);

  // Unified Button Style state (Native, Legacy 3-Pill, Hydrated Template, Selector List)
  const [btnStyle, setBtnStyle] = useState<ButtonStyleKind>('native');
  const [btnTitle, setBtnTitle] = useState('');
  const [btnBody, setBtnBody] = useState('Choose an option below to continue.');
  const [btnFooter, setBtnFooter] = useState('Zaid MD');
  const [buttons, setButtons] = useState<Array<{ type: 'reply' | 'url' | 'copy' | 'call'; text: string; value: string }>>([
    { type: 'reply', text: 'Accept', value: '' },
    { type: 'reply', text: 'Details', value: '' },
  ]);
  const [listButtonText, setListButtonText] = useState('Open Options');
  const [listPreviewOpen, setListPreviewOpen] = useState(false);
  const [rows, setRows] = useState<Array<{ section: string; title: string; description: string }>>([
    { section: 'Services', title: 'Standard Plan', description: 'Quick setup & support' },
    { section: 'Services', title: 'Custom Request', description: 'Talk directly with team' },
  ]);
  const [templates, setTemplates] = useState<ZaidTemplate[]>(() => getSavedTemplates());

  // Service Style state (pre-filled editable Amber Lock notice + 1-tap presets)
  const [activePreset, setActivePreset] = useState<string>('e2e');
  const [svcMode, setSvcMode] = useState<ServiceMode>('card');
  const [svcText, setSvcText] = useState(SERVICE_PRESETS[0].text);
  const [svcLearnUrl, setSvcLearnUrl] = useState('');
  const [svcLearnLabel, setSvcLearnLabel] = useState('Learn more');
  const [svcTone, setSvcTone] = useState<'amber' | 'neutral'>('amber');
  const [svcIcon, setSvcIcon] = useState<'lock' | 'shield' | 'info'>('lock');
  const [svcLimitEnabled, setSvcLimitEnabled] = useState(true);
  const [svcDisappearDays, setSvcDisappearDays] = useState(7);
  const [svcThemeScheme, setSvcThemeScheme] = useState('WhatsApp-Green');

  // Gallery state
  const [file, setFile] = useState<File | null>(null);
  const [mediaKind, setMediaKind] = useState<'auto' | 'image' | 'video' | 'ptv' | 'audio' | 'sticker' | 'document'>('auto');
  const [caption, setCaption] = useState('');
  const [ptt, setPtt] = useState(false);
  const [viewOnce, setViewOnce] = useState(false);
  const [groupStatus, setGroupStatus] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Smart Link & Downloader state
  const [linkUrl, setLinkUrl] = useState('');
  const [linkFormat, setLinkFormat] = useState<'auto' | 'audio'>('auto');
  const [detectedLabel, setDetectedLabel] = useState('');
  const [previewInfo, setPreviewInfo] = useState<{
    platformLabel: string;
    title: string;
    mediaType: string;
    size: number;
    fileName: string;
  } | null>(null);

  // More Baileys 7.4.0 & Legacy Tools state
  const [moreKind, setMoreKind] = useState<MoreKind>('poll');
  const [voText, setVoText] = useState('');
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptionsText, setPollOptionsText] = useState('Option A\nOption B');
  const [pollMulti, setPollMulti] = useState(false);
  const [eventName, setEventName] = useState('');
  const [eventDesc, setEventDesc] = useState('');
  const [eventWhen, setEventWhen] = useState('');
  const [locLat, setLocLat] = useState('31.5204');
  const [locLng, setLocLng] = useState('74.3587');
  const [locName, setLocName] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [schedText, setSchedText] = useState('');
  const [schedWhen, setSchedWhen] = useState('');
  const [invTitle, setInvTitle] = useState('Service Invoice');
  const [invOrderId, setInvOrderId] = useState('');
  const [invAmount, setInvAmount] = useState('140000');
  const [invNotes, setInvNotes] = useState('');
  const [invPayUrl, setInvPayUrl] = useState('');
  const [formTitle, setFormTitle] = useState('Quick Inquiry');
  const [formBody, setFormBody] = useState('Fill out the fields below and tap Submit.');
  const [formFieldsText, setFormFieldsText] = useState('Full Name\nPhone Number\nCity');
  const [grpInvJid, setGrpInvJid] = useState('');
  const [grpInvCode, setGrpInvCode] = useState('');
  const [grpInvName, setGrpInvName] = useState('');
  const [nlInvJid, setNlInvJid] = useState('');
  const [nlInvName, setNlInvName] = useState('');
  const [pixKey, setPixKey] = useState('');
  const [pixMerchant, setPixMerchant] = useState('ZAID LTD');
  const [pixCents, setPixCents] = useState('4990');

  if (!open) return null;

  const viewTitleMap: Record<SheetView, string> = {
    grid: 'Send Message Style',
    buttons: 'Button Style',
    service: 'Service Style',
    gallery: 'Gallery & Media',
    link: 'Link Downloader',
    more: 'More Baileys Tools',
  };

  const applyServicePreset = (preset: ServicePreset) => {
    setActivePreset(preset.id);
    setSvcMode(preset.mode);
    setSvcTone(preset.tone);
    setSvcIcon(preset.icon);
    setSvcText(preset.text);
    if (preset.learnMoreUrl) setSvcLearnUrl(preset.learnMoreUrl);
    if (preset.learnMoreLabel) setSvcLearnLabel(preset.learnMoreLabel);
  };

  const handleLinkChange = async (val: string) => {
    setLinkUrl(val);
    setPreviewInfo(null);
    if (!val.trim().startsWith('http')) {
      setDetectedLabel('');
      return;
    }
    try {
      const r = await fetch(apiUrl('/api/zaid/downloader/detect'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: val.trim() }),
      });
      const d = await r.json();
      setDetectedLabel(d.label || '');
    } catch {
      setDetectedLabel('');
    }
  };

  const handlePreviewLink = async () => {
    if (!linkUrl.trim()) return;
    setBusy(true);
    try {
      const r = await fetch(apiUrl('/api/zaid/downloader/preview'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: linkUrl.trim(), format: linkFormat }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'Could not fetch media preview.');
      setPreviewInfo(d);
    } catch (err: any) {
      onError(err?.message || 'Preview failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSendLink = async () => {
    if (!linkUrl.trim()) return;
    setBusy(true);
    try {
      const r = await fetch(apiUrl('/api/zaid/downloader/send'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jid,
          url: linkUrl.trim(),
          format: linkFormat,
          caption: caption.trim(),
          viewOnce: isDm && viewOnce,
        }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'Failed to download and send media.');
      setLinkUrl('');
      setCaption('');
      setPreviewInfo(null);
      onSent(`Sent ${d.platformLabel || 'media'} to chat.`);
      onClose();
    } catch (err: any) {
      onError(err?.message || 'Download failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSendGallery = async () => {
    if (!file) {
      onError('Select a file from your gallery first.');
      return;
    }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('jid', jid);
      fd.append('kind', mediaKind);
      fd.append('caption', caption);
      fd.append('ptt', String(ptt));
      fd.append('viewOnce', String(isDm && viewOnce));
      fd.append('groupStatus', String(!isDm && groupStatus));
      const r = await fetch(apiUrl('/api/zaid/send-media'), { method: 'POST', body: fd });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'Failed to send media.');
      setFile(null);
      setCaption('');
      setViewOnce(false);
      onSent('Media sent.');
      onClose();
    } catch (err: any) {
      onError(err?.message || 'Upload failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSendButtonStyle = async () => {
    const cleanBody = btnBody.trim();
    if (!cleanBody) {
      onError('Enter body text for your message.');
      return;
    }

    let payload: Record<string, any> = {
      jid,
      title: btnTitle.trim(),
      body: cleanBody,
      footer: btnFooter.trim() || 'Zaid MD',
    };

    if (btnStyle === 'list') {
      const validRows = rows.filter((r) => r.title.trim());
      if (!validRows.length) {
        onError('Add at least 1 row option for the selector list.');
        return;
      }
      const grouped: Record<string, Array<{ title: string; description: string; id: string }>> = {};
      validRows.forEach((r, idx) => {
        const sec = r.section.trim() || 'Options';
        if (!grouped[sec]) grouped[sec] = [];
        grouped[sec].push({ title: r.title.trim(), description: r.description.trim(), id: `row_${idx + 1}` });
      });
      payload = {
        ...payload,
        kind: 'list',
        title: btnTitle.trim() || 'Menu',
        buttonText: listButtonText.trim() || 'Open Options',
        sections: Object.entries(grouped).map(([title, secRows]) => ({ title, rows: secRows })),
      };
    } else {
      const validButtons = buttons.filter((b) => b.text.trim());
      if (!validButtons.length) {
        onError('Add at least 1 button before sending.');
        return;
      }
      const kindMap: Record<Exclude<ButtonStyleKind, 'list'>, string> = {
        native: 'buttons',
        legacy_buttons: 'legacy_buttons',
        legacy_template: 'legacy_template',
      };
      const maxCount = btnStyle === 'native' ? 10 : 3;
      const trimmedButtons = validButtons.slice(0, maxCount).map((b) => {
        if (btnStyle === 'legacy_buttons') return { type: 'reply', text: b.text.trim(), value: '' };
        if (btnStyle === 'legacy_template' && b.type === 'copy') return { type: 'reply', text: b.text.trim(), value: '' };
        return { ...b, text: b.text.trim(), value: b.value.trim() };
      });
      if (btnStyle === 'legacy_template') {
        const badUrl = trimmedButtons.find((b) => b.type === 'url' && !isSafeHttpUrl(b.value));
        if (badUrl) {
          onError('URL buttons require a valid http:// or https:// address.');
          return;
        }
      }
      payload = {
        ...payload,
        kind: kindMap[btnStyle],
        buttons: trimmedButtons,
      };
    }

    setBusy(true);
    try {
      const r = await fetch(apiUrl('/api/zaid/send'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'Failed to send button message.');
      const styleLabel =
        btnStyle === 'native' ? 'Native button'
          : btnStyle === 'legacy_buttons' ? '3-Pill button'
            : btnStyle === 'legacy_template' ? 'Template button'
              : 'Selector list';
      onSent(`${styleLabel} message sent.`);
      onClose();
    } catch (err: any) {
      onError(err?.message || 'Send failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveTemplate = () => {
    if (!btnBody.trim()) {
      onError('Enter message body before saving a template.');
      return;
    }
    if (btnStyle === 'list') {
      const validRows = rows.filter((r) => r.title.trim());
      if (!validRows.length) return;
      const grouped: Record<string, Array<{ title: string; description: string; id: string }>> = {};
      validRows.forEach((r, idx) => {
        const sec = r.section.trim() || 'Options';
        if (!grouped[sec]) grouped[sec] = [];
        grouped[sec].push({ title: r.title.trim(), description: r.description.trim(), id: `row_${idx + 1}` });
      });
      const tpl: ZaidTemplate = {
        id: `tpl_${Date.now()}`,
        kind: 'list',
        label: btnTitle.trim() || btnBody.trim().slice(0, 24),
        title: btnTitle.trim(),
        body: btnBody.trim(),
        footer: btnFooter.trim() || 'Zaid MD',
        buttonText: listButtonText.trim() || 'Open Options',
        sections: Object.entries(grouped).map(([title, secRows]) => ({ title, rows: secRows })),
      };
      const next = [tpl, ...templates];
      setTemplates(next);
      saveTemplates(next);
      onSent('List template saved locally.');
      return;
    }
    const tpl: ZaidTemplate = {
      id: `tpl_${Date.now()}`,
      kind: 'buttons',
      label: btnTitle.trim() || btnBody.trim().slice(0, 24),
      title: btnTitle.trim(),
      body: btnBody.trim(),
      footer: btnFooter.trim() || 'Zaid MD',
      buttons: buttons.filter((b) => b.text.trim()),
    };
    const next = [tpl, ...templates];
    setTemplates(next);
    saveTemplates(next);
    onSent('Button template saved locally.');
  };

  const handleSendService = async () => {
    if ((svcMode === 'card' || svcMode === 'local') && !svcText.trim()) {
      onError('Enter notice text before sending.');
      return;
    }
    if ((svcMode === 'card' || svcMode === 'local') && svcLearnUrl.trim() && !isSafeHttpUrl(svcLearnUrl)) {
      onError('Learn more link must start with http:// or https://');
      return;
    }
    setBusy(true);
    try {
      const r = await fetch(apiUrl('/api/zaid/send'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jid,
          kind: 'service',
          mode: svcMode,
          text: svcText.trim(),
          learnMoreUrl: svcLearnUrl.trim() || undefined,
          learnMoreLabel: svcLearnLabel.trim() || 'Learn more',
          tone: svcTone,
          icon: svcIcon,
          enabled: svcLimitEnabled,
          durationSeconds: svcDisappearDays * 86400,
          colorScheme: svcThemeScheme,
        }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'Failed to send service notice.');
      onSent(svcMode === 'local' ? 'Service banner added to chat view.' : `Service notice sent (${svcMode}).`);
      onClose();
    } catch (err: any) {
      onError(err?.message || 'Service notice failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSendMore = async () => {
    setBusy(true);
    try {
      let body: Record<string, any> = { jid };
      if (moreKind === 'viewonce-text') {
        if (!isDm) throw new Error('View Once text is allowed in personal DMs only.');
        body = { jid, kind: 'text', text: voText.trim(), viewOnce: true };
      } else if (moreKind === 'poll') {
        const opts = pollOptionsText.split('\n').map((s) => s.trim()).filter(Boolean);
        body = { jid, kind: 'poll', question: pollQuestion.trim(), options: opts, selectableCount: pollMulti ? opts.length : 1 };
      } else if (moreKind === 'event') {
        const startTime = eventWhen ? Math.floor(new Date(eventWhen).getTime() / 1000) : Math.floor(Date.now() / 1000) + 3600;
        body = { jid, kind: 'event', name: eventName.trim(), description: eventDesc.trim(), startTime };
      } else if (moreKind === 'location') {
        body = { jid, kind: 'location', lat: Number(locLat), lng: Number(locLng), name: locName.trim() };
      } else if (moreKind === 'contact') {
        body = { jid, kind: 'contact', name: contactName.trim(), phone: contactPhone.trim() };
      } else if (moreKind === 'schedule') {
        const sendAt = schedWhen ? new Date(schedWhen).getTime() : Date.now() + 60000;
        body = { jid, kind: 'scheduled', text: schedText.trim(), sendAt };
      } else if (moreKind === 'invoice') {
        body = {
          jid,
          kind: 'invoice',
          title: invTitle.trim(),
          orderId: invOrderId.trim() || undefined,
          amount: invAmount.trim(),
          notes: invNotes.trim(),
          paymentUrl: invPayUrl.trim() || undefined,
        };
      } else if (moreKind === 'form') {
        const fields = formFieldsText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean)
          .map((label) => ({ label, type: /phone|number/i.test(label) ? 'phone' : /mail/i.test(label) ? 'email' : 'text', required: true }));
        body = { jid, kind: 'form', title: formTitle.trim(), body: formBody.trim(), fields };
      } else if (moreKind === 'group_invite') {
        body = { jid, kind: 'group_invite', groupJid: grpInvJid.trim(), inviteCode: grpInvCode.trim(), groupName: grpInvName.trim() };
      } else if (moreKind === 'newsletter_invite') {
        body = { jid, kind: 'newsletter_invite', newsletterJid: nlInvJid.trim(), newsletterName: nlInvName.trim() };
      } else if (moreKind === 'pix_payment') {
        body = { jid, kind: 'pix_payment', merchantName: pixMerchant.trim(), pixKey: pixKey.trim(), amountCents: Number(pixCents) || 0 };
      }
      const r = await fetch(apiUrl('/api/zaid/send'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'Failed to send.');
      onSent(moreKind === 'schedule' ? 'Message scheduled locally.' : 'Sent.');
      onClose();
    } catch (err: any) {
      onError(err?.message || 'Send failed.');
    } finally {
      setBusy(false);
    }
  };

  // Compute preview items for the live Button-Style WhatsApp bubble
  const validBtns = buttons.filter((b) => b.text.trim());
  const previewButtons = btnStyle === 'native'
    ? validBtns.slice(0, 10)
    : btnStyle === 'legacy_buttons'
      ? validBtns.slice(0, 3).map((b) => ({ ...b, type: 'reply' as const }))
      : btnStyle === 'legacy_template'
        ? validBtns.slice(0, 3).map((b) => (b.type === 'copy' ? { ...b, type: 'reply' as const } : b))
        : [];
  const validRows = rows.filter((r) => r.title.trim());

  const ServiceIconComp = svcIcon === 'shield' ? ShieldCheck : svcIcon === 'info' ? Info : Lock;
  const servicePreviewText =
    svcMode === 'limit_sharing'
      ? (svcLimitEnabled ? 'Advanced chat privacy (limit sharing) is now turned on.' : 'Advanced chat privacy (limit sharing) is now turned off.')
      : svcMode === 'disappearing'
        ? `Disappearing messages updated to ${svcDisappearDays === 0 ? 'off' : `${svcDisappearDays} day(s)`}.`
        : svcMode === 'chat_theme'
          ? (svcThemeScheme === 'off' ? 'Chat theme reset to default.' : `Chat theme changed to ${svcThemeScheme} (Android sync).`)
          : svcMode === 'request_phone'
            ? 'Requested contact phone number.'
            : svcMode === 'share_phone'
              ? 'Shared your phone number with this chat.'
              : svcMode === 'request_location'
                ? 'Requested current location.'
                : svcText || 'Your service notice preview...';

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <div
        className="w-full sm:max-w-xl max-h-[90vh] overflow-hidden rounded-t-3xl sm:rounded-2xl flex flex-col border"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-hairline)', color: 'var(--ink-primary)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile grab handle */}
        <div className="w-10 h-1 rounded-full mx-auto mt-2.5 sm:hidden shrink-0" style={{ backgroundColor: 'var(--border-strong)' }} />

        {/* Sheet Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3 border-b shrink-0" style={{ borderColor: 'var(--border-hairline)' }}>
          <div className="flex items-center gap-2 min-w-0">
            {view !== 'grid' && (
              <button
                type="button"
                onClick={() => setView('grid')}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full hover:opacity-80 shrink-0"
                style={{ backgroundColor: 'var(--bg-well)' }}
                aria-label="Back to picker"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <h3 className="text-base font-semibold font-display truncate">{viewTitleMap[view]}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full hover:opacity-80 shrink-0"
            style={{ backgroundColor: 'var(--bg-well)' }}
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sheet Body */}
        <motion.div
          key={view}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1"
        >
          {/* QUICK-PICKER GRID */}
          {view === 'grid' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setView('buttons')}
                  className="p-4 rounded-2xl border text-left flex flex-col gap-2.5 min-h-[104px] transition-transform active:scale-[0.98]"
                  style={{ backgroundColor: 'var(--accent-soft)', borderColor: 'var(--accent-primary)' }}
                >
                  <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ backgroundColor: 'var(--accent-primary)', color: '#fff' }}>
                    <SquareStack className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold">Button Style</div>
                    <div className="text-xs mt-0.5" style={{ color: 'var(--ink-secondary)' }}>
                      Native · 3-Pill · Template · List
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setView('service')}
                  className="p-4 rounded-2xl border text-left flex flex-col gap-2.5 min-h-[104px] transition-transform active:scale-[0.98]"
                  style={{ backgroundColor: '#111b21', borderColor: 'rgba(233,194,123,0.35)', color: '#f8fafc' }}
                >
                  <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ backgroundColor: 'rgba(233,194,123,0.16)', color: '#e9c27b' }}>
                    <Lock className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold" style={{ color: '#e9c27b' }}>Service Style</div>
                    <div className="text-xs mt-0.5" style={{ color: 'rgba(233,194,123,0.78)' }}>
                      Amber banner · System notice
                    </div>
                  </div>
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                {[
                  { id: 'gallery' as SheetView, title: 'Gallery', sub: 'Photo · Video', icon: <ImageIcon className="w-5 h-5" /> },
                  { id: 'link' as SheetView, title: 'Link / DL', sub: 'YT · TikTok', icon: <Download className="w-5 h-5" /> },
                  { id: 'more' as SheetView, title: 'More Tools', sub: 'Poll · Invoice', icon: <LayoutGrid className="w-5 h-5" /> },
                ].map((tile) => (
                  <button
                    key={tile.id}
                    type="button"
                    onClick={() => setView(tile.id)}
                    className="p-3.5 rounded-2xl flex flex-col items-center justify-center text-center gap-1.5 min-h-[88px] transition-colors"
                    style={{ backgroundColor: 'var(--bg-well)', color: 'var(--ink-primary)' }}
                  >
                    <span style={{ color: 'var(--accent-text)' }}>{tile.icon}</span>
                    <span className="text-xs font-semibold">{tile.title}</span>
                    <span className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>{tile.sub}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* UNIFIED BUTTON-STYLE COMPOSER + LIVE PREVIEW */}
          {view === 'buttons' && (
            <>
              {/* Segmented Style Selector */}
              <div className="grid grid-cols-4 gap-1 p-1 rounded-xl" style={{ backgroundColor: 'var(--bg-well)' }}>
                {([
                  { id: 'native', label: 'Native' },
                  { id: 'legacy_buttons', label: '3-Pill' },
                  { id: 'legacy_template', label: 'Template' },
                  { id: 'list', label: 'List' },
                ] as Array<{ id: ButtonStyleKind; label: string }>).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => { setBtnStyle(opt.id); setListPreviewOpen(false); }}
                    className="py-2 rounded-lg text-xs font-medium whitespace-nowrap min-h-[40px] transition-colors"
                    style={btnStyle === opt.id
                      ? { backgroundColor: 'var(--accent-primary)', color: '#fff' }
                      : { color: 'var(--ink-secondary)' }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Live WhatsApp Bubble Preview */}
              <div className="p-3.5 rounded-2xl flex flex-col items-end gap-1" style={{ backgroundColor: 'var(--bg-canvas)' }}>
                <div className="w-full flex items-center justify-between text-[11px] mb-1 px-0.5" style={{ color: 'var(--ink-muted)' }}>
                  <span>Live preview</span>
                  <span>
                    {btnStyle === 'native' && 'Native Flow · up to 10'}
                    {btnStyle === 'legacy_buttons' && 'Legacy 3-Pill · Reply only'}
                    {btnStyle === 'legacy_template' && 'Hydrated Template · up to 3'}
                    {btnStyle === 'list' && 'Selector List Drawer'}
                  </span>
                </div>
                <div
                  className="w-full max-w-[320px] rounded-2xl overflow-hidden shadow-sm"
                  style={{ backgroundColor: 'var(--bubble-out)', color: 'var(--bubble-out-text)' }}
                >
                  <div className="px-3.5 py-2.5 space-y-1">
                    {btnTitle.trim() && (
                      <div className="text-xs font-bold leading-snug">{btnTitle.trim()}</div>
                    )}
                    <div className="text-[13px] whitespace-pre-wrap break-words leading-snug">
                      {btnBody.trim() || 'Your message body appears here...'}
                    </div>
                    {btnFooter.trim() && (
                      <div className="text-[11px] opacity-70 pt-0.5">{btnFooter.trim()}</div>
                    )}
                  </div>

                  {btnStyle === 'list' ? (
                    <div className="border-t border-white/15">
                      <button
                        type="button"
                        onClick={() => setListPreviewOpen((o) => !o)}
                        className="w-full py-2.5 px-3 text-xs font-semibold flex items-center justify-center gap-1.5 hover:opacity-85"
                        style={{ color: '#86efac' }}
                      >
                        <List className="w-3.5 h-3.5" />
                        <span>{listButtonText.trim() || 'Open Options'}</span>
                        <ChevronRight className={`w-3.5 h-3.5 transition-transform ${listPreviewOpen ? 'rotate-90' : ''}`} />
                      </button>
                      {listPreviewOpen && validRows.length > 0 && (
                        <div className="px-3 pb-2.5 space-y-1 text-left border-t border-white/10 pt-2">
                          {validRows.slice(0, 5).map((r, i) => (
                            <div key={i} className="text-[11px] leading-tight">
                              <div className="font-medium">{r.title}</div>
                              {r.description && <div className="opacity-70">{r.description}</div>}
                            </div>
                          ))}
                          {validRows.length > 5 && (
                            <div className="text-[10px] opacity-65">+{validRows.length - 5} more rows</div>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="border-t border-white/15 divide-y divide-white/10">
                      {previewButtons.length === 0 ? (
                        <div className="py-2 text-center text-[11px] opacity-65">Add at least 1 button</div>
                      ) : previewButtons.map((b, i) => {
                        const BtnIcon = b.type === 'url' ? ExternalLink : b.type === 'copy' ? Copy : b.type === 'call' ? Phone : Reply;
                        return (
                          <div key={i} className="py-2 px-3 text-xs font-semibold flex items-center justify-center gap-1.5" style={{ color: '#86efac' }}>
                            <BtnIcon className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{b.text}</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Shared Header / Body / Footer Inputs */}
              <div className="grid sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={btnTitle}
                  onChange={(e) => setBtnTitle(e.target.value)}
                  placeholder="Header title (optional)"
                  className="px-3.5 py-2 rounded-lg text-sm swiss-input"
                />
                <input
                  type="text"
                  value={btnFooter}
                  onChange={(e) => setBtnFooter(e.target.value)}
                  placeholder="Footer (e.g. Zaid MD)"
                  className="px-3.5 py-2 rounded-lg text-sm swiss-input"
                />
              </div>
              <textarea
                rows={2}
                value={btnBody}
                onChange={(e) => setBtnBody(e.target.value)}
                placeholder="Message body text..."
                className="w-full px-3.5 py-2 rounded-lg text-sm swiss-input"
              />

              {/* Adaptive Buttons vs Selector List Editor */}
              {btnStyle !== 'list' ? (
                <div className="space-y-2">
                  {btnStyle !== 'native' && validBtns.length > 3 && (
                    <p className="text-[11px]" style={{ color: '#f59e0b' }}>
                      {btnStyle === 'legacy_buttons' ? 'Legacy 3-Pill' : 'Hydrated Template'} sends the first 3 buttons only.
                    </p>
                  )}
                  {buttons.map((b, i) => (
                    <div key={i} className="flex gap-2 items-center">
                      {btnStyle !== 'legacy_buttons' && (
                        <select
                          value={btnStyle === 'legacy_template' && b.type === 'copy' ? 'reply' : b.type}
                          onChange={(e) => {
                            const next = [...buttons];
                            next[i] = { ...b, type: e.target.value as any };
                            setButtons(next);
                          }}
                          className="px-2 py-2 rounded-lg text-xs swiss-input min-h-[40px]"
                        >
                          <option value="reply">Reply</option>
                          <option value="url">URL</option>
                          {btnStyle === 'native' && <option value="copy">Copy</option>}
                          <option value="call">Call</option>
                        </select>
                      )}
                      <input
                        type="text"
                        value={b.text}
                        onChange={(e) => {
                          const next = [...buttons];
                          next[i] = { ...b, text: e.target.value };
                          setButtons(next);
                        }}
                        placeholder="Button label"
                        className="flex-1 min-w-0 px-2.5 py-2 rounded-lg text-xs swiss-input min-h-[40px]"
                      />
                      {btnStyle !== 'legacy_buttons' && b.type !== 'reply' && !(btnStyle === 'legacy_template' && b.type === 'copy') && (
                        <input
                          type="text"
                          value={b.value}
                          onChange={(e) => {
                            const next = [...buttons];
                            next[i] = { ...b, value: e.target.value };
                            setButtons(next);
                          }}
                          placeholder={b.type === 'url' ? 'https://...' : 'Value'}
                          className="flex-1 min-w-0 px-2.5 py-2 rounded-lg text-xs swiss-input min-h-[40px]"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => setButtons(buttons.filter((_, idx) => idx !== i))}
                        className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg shrink-0"
                        style={{ color: 'var(--danger-text)' }}
                        aria-label="Remove button"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                  {buttons.length < (btnStyle === 'native' ? 10 : 3) && (
                    <button
                      type="button"
                      onClick={() => setButtons([...buttons, { type: 'reply', text: '', value: '' }])}
                      className="text-xs font-medium px-3 py-2 rounded-lg swiss-btn-secondary min-h-[40px]"
                    >
                      + Add button
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  <input
                    type="text"
                    value={listButtonText}
                    onChange={(e) => setListButtonText(e.target.value)}
                    placeholder="Drawer button label (e.g. Open Options)"
                    className="w-full px-3.5 py-2 rounded-lg text-xs swiss-input"
                  />
                  {rows.map((r, i) => (
                    <div key={i} className="grid grid-cols-12 gap-1.5 items-center">
                      <input
                        type="text"
                        value={r.section}
                        onChange={(e) => {
                          const next = [...rows];
                          next[i] = { ...r, section: e.target.value };
                          setRows(next);
                        }}
                        placeholder="Section"
                        className="col-span-3 px-2 py-2 rounded-lg text-xs swiss-input min-h-[40px]"
                      />
                      <input
                        type="text"
                        value={r.title}
                        onChange={(e) => {
                          const next = [...rows];
                          next[i] = { ...r, title: e.target.value };
                          setRows(next);
                        }}
                        placeholder="Row title"
                        className="col-span-4 px-2 py-2 rounded-lg text-xs swiss-input min-h-[40px]"
                      />
                      <input
                        type="text"
                        value={r.description}
                        onChange={(e) => {
                          const next = [...rows];
                          next[i] = { ...r, description: e.target.value };
                          setRows(next);
                        }}
                        placeholder="Description"
                        className="col-span-4 px-2 py-2 rounded-lg text-xs swiss-input min-h-[40px]"
                      />
                      <button
                        type="button"
                        onClick={() => setRows(rows.filter((_, idx) => idx !== i))}
                        className="col-span-1 flex justify-center min-h-[40px] items-center"
                        style={{ color: 'var(--danger-text)' }}
                        aria-label="Remove row"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => setRows([...rows, { section: 'Options', title: '', description: '' }])}
                    className="text-xs font-medium px-3 py-2 rounded-lg swiss-btn-secondary min-h-[40px]"
                  >
                    + Add row
                  </button>
                </div>
              )}

              {/* Saved Local Templates */}
              {templates.filter((t) => (btnStyle === 'list' ? t.kind === 'list' : t.kind === 'buttons')).length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>Saved local templates</div>
                  <div className="flex flex-wrap gap-1.5">
                    {templates
                      .filter((t) => (btnStyle === 'list' ? t.kind === 'list' : t.kind === 'buttons'))
                      .map((tpl) => (
                        <button
                          key={tpl.id}
                          type="button"
                          onClick={() => {
                            setBtnTitle(tpl.title);
                            setBtnBody(tpl.body);
                            setBtnFooter(tpl.footer);
                            if (tpl.kind === 'list' && tpl.sections) {
                              setListButtonText(tpl.buttonText || 'Open Options');
                              setRows(
                                tpl.sections.flatMap((s) =>
                                  s.rows.map((row) => ({ section: s.title, title: row.title, description: row.description }))
                                )
                              );
                            } else if (tpl.buttons?.length) {
                              setButtons(tpl.buttons);
                            }
                          }}
                          className="px-2.5 py-1.5 rounded-lg text-xs swiss-btn-secondary"
                        >
                          {tpl.label}
                        </button>
                      ))}
                  </div>
                </div>
              )}

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleSaveTemplate}
                  className="px-4 py-3 rounded-xl text-xs font-medium swiss-btn-secondary min-h-[46px]"
                >
                  Save
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSendButtonStyle}
                  className="flex-1 py-3 rounded-xl text-sm flex items-center justify-center gap-2 swiss-btn-primary min-h-[46px] disabled:opacity-50"
                >
                  {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  Send {btnStyle === 'native' ? 'Buttons' : btnStyle === 'legacy_buttons' ? '3-Pill' : btnStyle === 'legacy_template' ? 'Template' : 'List'}
                </button>
              </div>
            </>
          )}

          {/* SERVICE-STYLE COMPOSER + 1-TAP PRESETS + LIVE BANNER PREVIEW */}
          {view === 'service' && (
            <>
              {/* Live Centered Notice Preview */}
              <div className="p-4 rounded-2xl flex flex-col items-center gap-2" style={{ backgroundColor: 'var(--bg-canvas)' }}>
                <div className="text-[11px] w-full text-left" style={{ color: 'var(--ink-muted)' }}>
                  Live preview · {svcMode === 'local' ? 'Web Hub banner' : 'WhatsApp notice'}
                </div>
                <div
                  className="max-w-full rounded-xl px-4 py-2.5 text-center text-[13px] leading-relaxed shadow-sm"
                  style={{
                    backgroundColor: svcTone === 'amber' ? '#111b21' : 'var(--bg-surface)',
                    color: svcTone === 'amber' ? '#e9c27b' : 'var(--ink-secondary)',
                    border: svcTone === 'amber' ? '1px solid rgba(233,194,123,0.18)' : '1px solid var(--border-hairline)',
                  }}
                >
                  <ServiceIconComp className="w-3.5 h-3.5 inline-block mr-1.5 -mt-0.5 shrink-0" />
                  <span>{servicePreviewText}</span>
                  {(svcMode === 'card' || svcMode === 'local') && svcLearnUrl.trim() && isSafeHttpUrl(svcLearnUrl) && (
                    <>
                      {' '}
                      <span className="font-semibold underline underline-offset-2">{svcLearnLabel.trim() || 'Learn more'}</span>
                    </>
                  )}
                </div>
              </div>

              {/* 1-Tap Editable Presets */}
              <div className="space-y-1.5">
                <div className="text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>Quick presets</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {SERVICE_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyServicePreset(preset)}
                      className="px-2 py-2 rounded-lg text-xs font-medium min-h-[40px] truncate transition-colors"
                      style={activePreset === preset.id
                        ? { backgroundColor: 'var(--accent-primary)', color: '#fff' }
                        : { backgroundColor: 'var(--bg-well)', color: 'var(--ink-secondary)' }}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>Delivery mode</label>
                <select
                  value={svcMode}
                  onChange={(e) => setSvcMode(e.target.value as ServiceMode)}
                  className="w-full px-3.5 py-2.5 rounded-lg text-sm swiss-input"
                >
                  <option value="card">Send real service announcement card (WhatsApp)</option>
                  <option value="local">Local hub amber banner only (matches screenshot)</option>
                  <option value="limit_sharing">Real protocol: Limit Sharing / Advanced Privacy</option>
                  <option value="disappearing">Real protocol: Disappearing Messages notice</option>
                  <option value="chat_theme">Real protocol: Sync Android Chat Theme</option>
                  <option value="request_phone">Real protocol: Request Phone Number</option>
                  <option value="share_phone">Real protocol: Share Phone Number</option>
                  <option value="request_location">Real protocol: Request Location</option>
                </select>
                <p className="text-[11px]" style={{ color: 'var(--ink-muted)' }}>
                  WhatsApp blocks spoofing fake E2EE encryption stubs to other phones; protocol modes send real server-accepted notices.
                </p>
              </div>

              {(svcMode === 'card' || svcMode === 'local') && (
                <>
                  <textarea
                    rows={3}
                    value={svcText}
                    onChange={(e) => setSvcText(e.target.value)}
                    placeholder="Service notice message..."
                    className="w-full px-3.5 py-2.5 rounded-lg text-sm swiss-input"
                  />
                  <div className="grid sm:grid-cols-2 gap-2.5">
                    <input
                      type="url"
                      value={svcLearnUrl}
                      onChange={(e) => setSvcLearnUrl(e.target.value)}
                      placeholder="Learn more URL (optional https://...)"
                      className="px-3.5 py-2 rounded-lg text-xs swiss-input"
                    />
                    <input
                      type="text"
                      value={svcLearnLabel}
                      onChange={(e) => setSvcLearnLabel(e.target.value)}
                      placeholder="Link label (e.g. Learn more)"
                      className="px-3.5 py-2 rounded-lg text-xs swiss-input"
                    />
                  </div>
                  <div className="flex flex-wrap gap-3 text-xs">
                    <select value={svcTone} onChange={(e) => setSvcTone(e.target.value as 'amber' | 'neutral')} className="px-2.5 py-2 rounded-lg swiss-input min-h-[40px]">
                      <option value="amber">Amber lock style</option>
                      <option value="neutral">Neutral notice</option>
                    </select>
                    <select value={svcIcon} onChange={(e) => setSvcIcon(e.target.value as 'lock' | 'shield' | 'info')} className="px-2.5 py-2 rounded-lg swiss-input min-h-[40px]">
                      <option value="lock">Lock icon</option>
                      <option value="shield">Shield icon</option>
                      <option value="info">Info icon</option>
                    </select>
                  </div>
                </>
              )}

              {svcMode === 'limit_sharing' && (
                <label className="flex items-center gap-2 text-xs min-h-[40px] cursor-pointer">
                  <input type="checkbox" checked={svcLimitEnabled} onChange={(e) => setSvcLimitEnabled(e.target.checked)} />
                  <span>Enable Advanced Chat Privacy (limit sharing)</span>
                </label>
              )}

              {svcMode === 'disappearing' && (
                <select value={svcDisappearDays} onChange={(e) => setSvcDisappearDays(Number(e.target.value))} className="w-full px-3.5 py-2.5 rounded-lg text-sm swiss-input">
                  <option value={0}>Turn off disappearing messages</option>
                  <option value={1}>24 hours</option>
                  <option value={7}>7 days</option>
                  <option value={90}>90 days</option>
                </select>
              )}

              {svcMode === 'chat_theme' && (
                <select value={svcThemeScheme} onChange={(e) => setSvcThemeScheme(e.target.value)} className="w-full px-3.5 py-2.5 rounded-lg text-sm swiss-input">
                  <option value="WhatsApp-Green">WhatsApp Green</option>
                  <option value="Emerald">Emerald</option>
                  <option value="Royal-Blue">Royal Blue</option>
                  <option value="Sunset-Orange">Sunset Orange</option>
                  <option value="Charcoal-Green">Charcoal Green</option>
                  <option value="Dune-Mono">Dune Mono</option>
                  <option value="off">Reset to Default</option>
                </select>
              )}

              <button
                type="button"
                disabled={busy}
                onClick={handleSendService}
                className="w-full py-3 rounded-xl text-sm flex items-center justify-center gap-2 swiss-btn-primary min-h-[46px] disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
                {svcMode === 'local' ? 'Add Service Banner to View' : 'Send Service Notice'}
              </button>
            </>
          )}

          {/* GALLERY & MEDIA */}
          {view === 'gallery' && (
            <>
              <input
                ref={fileRef}
                type="file"
                accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.zip,.webp"
                className="hidden"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="w-full py-6 px-4 rounded-xl border border-dashed flex flex-col items-center gap-2 text-sm"
                style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-well)' }}
              >
                <ImageIcon className="w-6 h-6" style={{ color: 'var(--accent-text)' }} />
                <span className="font-medium">{file ? file.name : 'Select photo, video, audio, or document from gallery'}</span>
                {file && <span className="text-xs tabular-nums" style={{ color: 'var(--ink-muted)' }}>{(file.size / (1024 * 1024)).toFixed(2)} MB</span>}
              </button>

              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                {(['auto', 'image', 'video', 'ptv', 'audio', 'sticker', 'document'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setMediaKind(k)}
                    className="px-2.5 py-2 rounded-lg text-xs font-medium capitalize min-h-[40px]"
                    style={mediaKind === k
                      ? { backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)', border: '1px solid var(--accent-primary)' }
                      : { backgroundColor: 'var(--bg-well)', color: 'var(--ink-secondary)' }}
                  >
                    {k === 'ptv' ? 'Round Video' : k}
                  </button>
                ))}
              </div>

              <input
                type="text"
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="Caption (optional)"
                className="w-full px-3.5 py-2.5 rounded-lg text-sm swiss-input"
              />

              <div className="flex flex-wrap items-center gap-4 text-xs">
                <label className="flex items-center gap-2 cursor-pointer min-h-[38px]">
                  <input type="checkbox" checked={ptt} onChange={(e) => setPtt(e.target.checked)} />
                  <span>Send audio as voice note (PTT)</span>
                </label>
                {isDm ? (
                  <label className="flex items-center gap-2 cursor-pointer min-h-[38px]" style={{ color: 'var(--accent-text)' }}>
                    <input type="checkbox" checked={viewOnce} onChange={(e) => setViewOnce(e.target.checked)} />
                    <EyeOff className="w-3.5 h-3.5" />
                    <span>View Once (DM only)</span>
                  </label>
                ) : (
                  <label className="flex items-center gap-2 cursor-pointer min-h-[38px]" style={{ color: 'var(--accent-text)' }}>
                    <input type="checkbox" checked={groupStatus} onChange={(e) => setGroupStatus(e.target.checked)} />
                    <span>Post as Group Status</span>
                  </label>
                )}
              </div>

              <button
                type="button"
                disabled={busy || !file}
                onClick={handleSendGallery}
                className="w-full py-3 rounded-xl text-sm flex items-center justify-center gap-2 swiss-btn-primary min-h-[46px] disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                Send Media
              </button>
            </>
          )}

          {/* SMART LINK DOWNLOADER */}
          {view === 'link' && (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-medium" style={{ color: 'var(--ink-secondary)' }}>
                  Paste any direct media link or YouTube, TikTok, Instagram, Facebook, X, Pinterest, or Snapchat link
                </label>
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={linkUrl}
                    onChange={(e) => handleLinkChange(e.target.value)}
                    placeholder="https://..."
                    className="flex-1 min-w-0 px-3.5 py-2.5 rounded-lg text-sm swiss-input"
                  />
                  <button
                    type="button"
                    disabled={busy || !linkUrl.trim()}
                    onClick={handlePreviewLink}
                    className="px-4 py-2.5 rounded-lg text-xs font-medium swiss-btn-secondary shrink-0 min-h-[42px] disabled:opacity-50"
                  >
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Fetch'}
                  </button>
                </div>
                {detectedLabel && (
                  <p className="text-xs" style={{ color: 'var(--accent-text)' }}>
                    Detected platform: {detectedLabel}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setLinkFormat('auto')}
                  className="px-3 py-2 rounded-lg font-medium min-h-[40px]"
                  style={linkFormat === 'auto'
                    ? { backgroundColor: 'var(--accent-primary)', color: '#fff' }
                    : { backgroundColor: 'var(--bg-well)', color: 'var(--ink-secondary)' }}
                >
                  Original / Video
                </button>
                <button
                  type="button"
                  onClick={() => setLinkFormat('audio')}
                  className="px-3 py-2 rounded-lg font-medium min-h-[40px]"
                  style={linkFormat === 'audio'
                    ? { backgroundColor: 'var(--accent-primary)', color: '#fff' }
                    : { backgroundColor: 'var(--bg-well)', color: 'var(--ink-secondary)' }}
                >
                  Audio MP3
                </button>
                {isDm && (
                  <label className="ml-auto flex items-center gap-1.5 cursor-pointer" style={{ color: 'var(--accent-text)' }}>
                    <input type="checkbox" checked={viewOnce} onChange={(e) => setViewOnce(e.target.checked)} />
                    <span>View Once</span>
                  </label>
                )}
              </div>

              {previewInfo && (
                <div className="p-3.5 rounded-xl border text-xs space-y-1" style={{ backgroundColor: 'var(--bg-well)', borderColor: 'var(--border-hairline)' }}>
                  <div className="font-semibold text-sm">{previewInfo.title}</div>
                  <div style={{ color: 'var(--ink-muted)' }}>
                    {previewInfo.platformLabel} · {previewInfo.mediaType.toUpperCase()} · {(previewInfo.size / (1024 * 1024)).toFixed(2)} MB
                  </div>
                </div>
              )}

              <input
                type="text"
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="Caption (optional)"
                className="w-full px-3.5 py-2.5 rounded-lg text-sm swiss-input"
              />

              <button
                type="button"
                disabled={busy || !linkUrl.trim()}
                onClick={handleSendLink}
                className="w-full py-3 rounded-xl text-sm flex items-center justify-center gap-2 swiss-btn-primary min-h-[46px] disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />}
                Download &amp; Send to Chat
              </button>
            </>
          )}

          {/* MORE BAILEYS TOOLS */}
          {view === 'more' && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                {[
                  { id: 'poll', label: 'Poll V6', icon: <BarChart3 className="w-3.5 h-3.5" /> },
                  { id: 'event', label: 'Event', icon: <Calendar className="w-3.5 h-3.5" /> },
                  { id: 'form', label: 'Form (7.4)', icon: <FileText className="w-3.5 h-3.5" /> },
                  { id: 'invoice', label: 'Invoice PKR', icon: <Receipt className="w-3.5 h-3.5" /> },
                  { id: 'pix_payment', label: 'Pix Pay', icon: <Receipt className="w-3.5 h-3.5" /> },
                  { id: 'group_invite', label: 'Group Invite', icon: <Link2 className="w-3.5 h-3.5" /> },
                  { id: 'newsletter_invite', label: 'Channel Invite', icon: <Link2 className="w-3.5 h-3.5" /> },
                  { id: 'location', label: 'Location', icon: <MapPin className="w-3.5 h-3.5" /> },
                  { id: 'contact', label: 'Contact', icon: <UserSquare2 className="w-3.5 h-3.5" /> },
                  { id: 'schedule', label: 'Schedule', icon: <FileText className="w-3.5 h-3.5" /> },
                  ...(isDm ? [{ id: 'viewonce-text', label: 'View Once Text', icon: <EyeOff className="w-3.5 h-3.5" /> }] : []),
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setMoreKind(item.id as MoreKind)}
                    className="flex items-center justify-center gap-1.5 px-2.5 py-2.5 rounded-lg font-medium min-h-[42px]"
                    style={moreKind === item.id
                      ? { backgroundColor: 'var(--accent-primary)', color: '#fff' }
                      : { backgroundColor: 'var(--bg-well)', color: 'var(--ink-secondary)' }}
                  >
                    {item.icon}
                    {item.label}
                  </button>
                ))}
              </div>

              {moreKind === 'viewonce-text' && isDm && (
                <textarea
                  rows={3}
                  value={voText}
                  onChange={(e) => setVoText(e.target.value)}
                  placeholder="Private View Once message text (personal DM only)..."
                  className="w-full px-3.5 py-2.5 rounded-lg text-sm swiss-input"
                />
              )}

              {moreKind === 'poll' && (
                <div className="space-y-2.5">
                  <input
                    type="text"
                    value={pollQuestion}
                    onChange={(e) => setPollQuestion(e.target.value)}
                    placeholder="Poll question..."
                    className="w-full px-3.5 py-2.5 rounded-lg text-sm swiss-input"
                  />
                  <textarea
                    rows={4}
                    value={pollOptionsText}
                    onChange={(e) => setPollOptionsText(e.target.value)}
                    placeholder="One option per line..."
                    className="w-full px-3.5 py-2.5 rounded-lg text-sm swiss-input"
                  />
                  <label className="flex items-center gap-2 text-xs">
                    <input type="checkbox" checked={pollMulti} onChange={(e) => setPollMulti(e.target.checked)} />
                    <span>Allow multiple answers</span>
                  </label>
                </div>
              )}

              {moreKind === 'event' && (
                <div className="space-y-2.5">
                  <input type="text" value={eventName} onChange={(e) => setEventName(e.target.value)} placeholder="Event title..." className="w-full px-3.5 py-2.5 rounded-lg text-sm swiss-input" />
                  <textarea rows={2} value={eventDesc} onChange={(e) => setEventDesc(e.target.value)} placeholder="Description (optional)" className="w-full px-3.5 py-2.5 rounded-lg text-sm swiss-input" />
                  <input type="datetime-local" value={eventWhen} onChange={(e) => setEventWhen(e.target.value)} className="w-full px-3.5 py-2.5 rounded-lg text-sm swiss-input" />
                </div>
              )}

              {moreKind === 'location' && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <input type="text" value={locLat} onChange={(e) => setLocLat(e.target.value)} placeholder="Latitude" className="px-3.5 py-2.5 rounded-lg text-sm swiss-input" />
                    <input type="text" value={locLng} onChange={(e) => setLocLng(e.target.value)} placeholder="Longitude" className="px-3.5 py-2.5 rounded-lg text-sm swiss-input" />
                  </div>
                  <input type="text" value={locName} onChange={(e) => setLocName(e.target.value)} placeholder="Place name (optional)" className="w-full px-3.5 py-2.5 rounded-lg text-sm swiss-input" />
                </div>
              )}

              {moreKind === 'contact' && (
                <div className="space-y-2.5">
                  <input type="text" value={contactName} onChange={(e) => setContactName(e.target.value)} placeholder="Contact full name" className="w-full px-3.5 py-2.5 rounded-lg text-sm swiss-input" />
                  <input type="tel" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} placeholder="Phone number with country code" className="w-full px-3.5 py-2.5 rounded-lg text-sm swiss-input" />
                </div>
              )}

              {moreKind === 'schedule' && (
                <div className="space-y-2.5">
                  <textarea rows={3} value={schedText} onChange={(e) => setSchedText(e.target.value)} placeholder="Message to send automatically later..." className="w-full px-3.5 py-2.5 rounded-lg text-sm swiss-input" />
                  <input type="datetime-local" value={schedWhen} onChange={(e) => setSchedWhen(e.target.value)} className="w-full px-3.5 py-2.5 rounded-lg text-sm swiss-input" />
                </div>
              )}

              {moreKind === 'invoice' && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <input type="text" value={invTitle} onChange={(e) => setInvTitle(e.target.value)} placeholder="Invoice title" className="px-3.5 py-2 rounded-lg text-sm swiss-input" />
                    <input type="text" value={invOrderId} onChange={(e) => setInvOrderId(e.target.value)} placeholder="Order ID (optional)" className="px-3.5 py-2 rounded-lg text-sm swiss-input" />
                  </div>
                  <input type="number" value={invAmount} onChange={(e) => setInvAmount(e.target.value)} placeholder="Amount in PKR (e.g. 140000)" className="w-full px-3.5 py-2 rounded-lg text-sm swiss-input tabular-nums" />
                  <input type="url" value={invPayUrl} onChange={(e) => setInvPayUrl(e.target.value)} placeholder="Payment link (optional https://...)" className="w-full px-3.5 py-2 rounded-lg text-xs swiss-input" />
                  <textarea rows={2} value={invNotes} onChange={(e) => setInvNotes(e.target.value)} placeholder="Order notes (optional)" className="w-full px-3.5 py-2 rounded-lg text-xs swiss-input" />
                </div>
              )}

              {moreKind === 'form' && (
                <div className="space-y-2.5">
                  <input type="text" value={formTitle} onChange={(e) => setFormTitle(e.target.value)} placeholder="Form title" className="w-full px-3.5 py-2 rounded-lg text-sm swiss-input" />
                  <textarea rows={2} value={formBody} onChange={(e) => setFormBody(e.target.value)} placeholder="Intro text..." className="w-full px-3.5 py-2 rounded-lg text-xs swiss-input" />
                  <textarea rows={3} value={formFieldsText} onChange={(e) => setFormFieldsText(e.target.value)} placeholder="One field label per line (max 5)..." className="w-full px-3.5 py-2 rounded-lg text-xs swiss-input" />
                </div>
              )}

              {moreKind === 'group_invite' && (
                <div className="space-y-2.5">
                  <input type="text" value={grpInvJid} onChange={(e) => setGrpInvJid(e.target.value)} placeholder="Group JID (12345@g.us)" className="w-full px-3.5 py-2 rounded-lg text-xs swiss-input" />
                  <input type="text" value={grpInvCode} onChange={(e) => setGrpInvCode(e.target.value)} placeholder="Invite code or link" className="w-full px-3.5 py-2 rounded-lg text-xs swiss-input" />
                  <input type="text" value={grpInvName} onChange={(e) => setGrpInvName(e.target.value)} placeholder="Group name" className="w-full px-3.5 py-2 rounded-lg text-xs swiss-input" />
                </div>
              )}

              {moreKind === 'newsletter_invite' && (
                <div className="space-y-2.5">
                  <input type="text" value={nlInvJid} onChange={(e) => setNlInvJid(e.target.value)} placeholder="Channel JID (12345@newsletter)" className="w-full px-3.5 py-2 rounded-lg text-xs swiss-input" />
                  <input type="text" value={nlInvName} onChange={(e) => setNlInvName(e.target.value)} placeholder="Channel name" className="w-full px-3.5 py-2 rounded-lg text-xs swiss-input" />
                </div>
              )}

              {moreKind === 'pix_payment' && (
                <div className="space-y-2.5">
                  <input type="text" value={pixMerchant} onChange={(e) => setPixMerchant(e.target.value)} placeholder="Merchant name" className="w-full px-3.5 py-2 rounded-lg text-xs swiss-input" />
                  <input type="text" value={pixKey} onChange={(e) => setPixKey(e.target.value)} placeholder="Pix key (phone, email, or random EVP)" className="w-full px-3.5 py-2 rounded-lg text-xs swiss-input" />
                  <input type="number" value={pixCents} onChange={(e) => setPixCents(e.target.value)} placeholder="Amount in cents (e.g. 4990)" className="w-full px-3.5 py-2 rounded-lg text-xs swiss-input tabular-nums" />
                </div>
              )}

              <button
                type="button"
                disabled={busy}
                onClick={handleSendMore}
                className="w-full py-3 rounded-xl text-sm flex items-center justify-center gap-2 swiss-btn-primary min-h-[46px] disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                {moreKind === 'schedule' ? 'Schedule Message' : 'Send'}
              </button>
            </>
          )}
        </motion.div>
      </div>
    </div>
  );
}

interface CallHostModalProps {
  open: boolean;
  onClose: () => void;
  jid: string;
  name: string;
  mode: 'audio' | 'video';
  defaults: { audio: ZaidCallDefaultMedia | null; video: ZaidCallDefaultMedia | null };
  onStarted: (msg: string) => void;
  onError: (err: string) => void;
}

export function ZaidCallHostModal({ open, onClose, jid, name, mode, defaults, onStarted, onError }: CallHostModalProps) {
  const [file, setFile] = useState<File | null>(null);
  const [duration, setDuration] = useState(120);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const savedDefault = mode === 'video' ? defaults.video : defaults.audio;

  const handleStart = async () => {
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('phoneNumber', jid.split('@')[0]);
      fd.append('isVideo', String(mode === 'video'));
      fd.append('durationSeconds', String(duration));
      if (file) fd.append('file', file);
      const r = await fetch(apiUrl('/api/zaid/call/host'), { method: 'POST', body: fd });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'Could not start call.');
      onStarted(`Started ${mode} call with ${name}.`);
      setFile(null);
      onClose();
    } catch (err: any) {
      onError(err?.message || 'Call failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <div
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl border p-5 space-y-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-hairline)', color: 'var(--ink-primary)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            {mode === 'video' ? <Video className="w-5 h-5" style={{ color: 'var(--accent-text)' }} /> : <Phone className="w-5 h-5" style={{ color: 'var(--accent-text)' }} />}
            <div>
              <h3 className="text-base font-semibold font-display">{mode === 'video' ? 'Host Video Call' : 'Host Voice Call'}</h3>
              <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>{name}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="min-h-[40px] min-w-[40px] rounded-full flex items-center justify-center" style={{ backgroundColor: 'var(--bg-well)' }}>
            <X className="w-4 h-4" />
          </button>
        </div>

        <input
          ref={fileRef}
          type="file"
          accept={mode === 'video' ? 'video/*' : 'audio/*'}
          className="hidden"
          onChange={(e) => setFile(e.target.files?.[0] || null)}
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="w-full py-5 px-4 rounded-xl border border-dashed flex flex-col items-center gap-2 text-sm"
          style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-well)' }}
        >
          {mode === 'video' ? <Video className="w-6 h-6" style={{ color: 'var(--accent-text)' }} /> : <Mic className="w-6 h-6" style={{ color: 'var(--accent-text)' }} />}
          <span className="font-medium text-center">
            {file
              ? file.name
              : mode === 'video'
                ? 'Select video from gallery to host on call'
                : 'Select audio from gallery to play on call'}
          </span>
          {!file && savedDefault && (
            <span className="text-xs" style={{ color: 'var(--accent-text)' }}>
              Or leave empty to use saved default: {savedDefault.fileName}
            </span>
          )}
        </button>

        <div className="flex items-center justify-between text-xs">
          <span style={{ color: 'var(--ink-secondary)' }}>Duration (seconds)</span>
          <input
            type="number"
            min={15}
            max={1800}
            value={duration}
            onChange={(e) => setDuration(Number(e.target.value) || 120)}
            className="w-24 px-2.5 py-1.5 rounded-lg text-sm tabular-nums swiss-input"
          />
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={handleStart}
          className="w-full py-3 rounded-xl text-sm flex items-center justify-center gap-2 swiss-btn-primary disabled:opacity-50"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : (mode === 'video' ? <Video className="w-4 h-4" /> : <Phone className="w-4 h-4" />)}
          Start {mode === 'video' ? 'Video' : 'Voice'} Call
        </button>
      </div>
    </div>
  );
}
