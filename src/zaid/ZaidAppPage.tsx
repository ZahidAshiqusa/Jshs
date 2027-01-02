import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  Check,
  CheckCheck,
  Copy,
  Download,
  EyeOff,
  Info,
  Loader2,
  Lock,
  LogOut,
  MessageCircle,
  Mic,
  Palette,
  Phone,
  Pin,
  Plus,
  Radio,
  RefreshCw,
  Reply,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Smartphone,
  Star,
  Trash2,
  Users,
  Video,
  WifiOff,
} from 'lucide-react';
import {
  apiUrl,
  applyTheme,
  cacheChatsLocal,
  cacheMessagesLocal,
  clearAllZaidLocalCache,
  enqueueOutbox,
  getAutoReconnect,
  getDraft,
  getLocalHostBase,
  getLocalStorageUsageKb,
  getOutbox,
  getSavedTheme,
  loadCachedChatsLocal,
  loadCachedMessagesLocal,
  removeFromOutbox,
  setAutoReconnect,
  setDraft,
  setLocalHostBase,
  useOnlineStatus,
  usePWAInstall,
  wsUrl,
} from './localStore';
import {
  ZAID_THEMES,
  type ChatFilter,
  type MainTab,
  type ZaidCallDefaultMedia,
  type ZaidChat,
  type ZaidConnection,
  type ZaidMessage,
  type ZaidSnapshot,
  type ZaidThemeId,
} from './types';
import { ZaidCallHostModal, ZaidPlusSheet } from './ZaidModals';

const REACTION_EMOJIS = ['❤️', '👍', '😂', '😮', '😢', '🙏'];

function formatTime(ts?: number) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export default function ZaidAppPage() {
  const isOnline = useOnlineStatus();
  const pwa = usePWAInstall();

  const [theme, setTheme] = useState<ZaidThemeId>(() => getSavedTheme());
  const [tab, setTab] = useState<MainTab>('chats');
  const [filter, setFilter] = useState<ChatFilter>('all');
  const [search, setSearch] = useState('');
  const [autoReconnectEnabled, setAutoReconnectEnabled] = useState(() => getAutoReconnect());
  const [localHostInput, setLocalHostInput] = useState(() => getLocalHostBase());

  const [connection, setConnection] = useState<ZaidConnection>({
    state: 'disconnected',
    sessionNumber: null,
    pushName: '',
    reconnectAttempts: 0,
    lastConnectedAt: null,
    lastDisconnectReason: null,
  });
  const [chats, setChats] = useState<ZaidChat[]>(() => loadCachedChatsLocal());
  const [activeJid, setActiveJid] = useState<string>('');
  const [messages, setMessages] = useState<ZaidMessage[]>([]);
  const [statuses, setStatuses] = useState<ZaidMessage[]>([]);
  const [calls, setCalls] = useState<ZaidSnapshot['calls']>([]);
  const [newsletters, setNewsletters] = useState<ZaidSnapshot['newsletters']>([]);
  const [capabilities, setCapabilities] = useState<ZaidSnapshot['capabilities'] | null>(null);
  const [callDefaults, setCallDefaults] = useState<{ audio: ZaidCallDefaultMedia | null; video: ZaidCallDefaultMedia | null }>({
    audio: null,
    video: null,
  });

  // Composer & Actions
  const [composerText, setComposerText] = useState('');
  const [viewOnceTextMode, setViewOnceTextMode] = useState(false);
  const [quotedMsg, setQuotedMsg] = useState<ZaidMessage | null>(null);
  const [selectedMsg, setSelectedMsg] = useState<ZaidMessage | null>(null);
  const [plusOpen, setPlusOpen] = useState(false);
  const [callModal, setCallModal] = useState<{ open: boolean; mode: 'audio' | 'video' }>({ open: false, mode: 'audio' });
  const [newChatNumber, setNewChatNumber] = useState('');

  // Pairing / Login
  const [pairPhone, setPairPhone] = useState('');
  const [pairCode, setPairCode] = useState('');
  const [pairingBusy, setPairingBusy] = useState(false);

  // Updates / Channels / Groups inputs
  const [statusDraft, setStatusDraft] = useState('');
  const [channelInvite, setChannelInvite] = useState('');
  const [groupName, setGroupName] = useState('');
  const [groupMembers, setGroupMembers] = useState('');
  const [groupInviteInput, setGroupInviteInput] = useState('');
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [storageKb, setStorageKb] = useState(() => getLocalStorageUsageKb());

  const videoDefaultRef = useRef<HTMLInputElement>(null);
  const audioDefaultRef = useRef<HTMLInputElement>(null);
  const threadEndRef = useRef<HTMLDivElement>(null);

  const showToast = useCallback((text: string, type: 'ok' | 'err' = 'ok') => {
    setToast({ text, type });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 3400);
  }, []);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const applySnapshot = useCallback((snap: Partial<ZaidSnapshot>) => {
    if (snap.connection) setConnection(snap.connection);
    if (Array.isArray(snap.chats)) {
      setChats(snap.chats);
      cacheChatsLocal(snap.chats);
    }
    if (Array.isArray(snap.statuses)) setStatuses(snap.statuses);
    if (Array.isArray(snap.calls)) setCalls(snap.calls);
    if (Array.isArray(snap.newsletters)) setNewsletters(snap.newsletters);
    if (snap.capabilities) setCapabilities(snap.capabilities);
    if (snap.callDefaults) setCallDefaults(snap.callDefaults);
  }, []);

  const fetchSnapshot = useCallback(async () => {
    try {
      const r = await fetch(apiUrl('/api/zaid/snapshot'));
      if (!r.ok) return;
      const d = await r.json();
      if (d.ok) applySnapshot(d);
    } catch (_) {}
  }, [applySnapshot]);

  const flushOutbox = useCallback(async () => {
    const queue = getOutbox();
    for (const item of queue) {
      try {
        const r = await fetch(apiUrl('/api/zaid/send'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jid: item.jid, kind: 'text', text: item.text, viewOnce: item.viewOnce }),
        });
        if (r.ok) removeFromOutbox(item.id);
      } catch (_) {
        break;
      }
    }
  }, []);

  // Initial load & WebSocket with exponential-backoff reconnection
  useEffect(() => {
    fetchSnapshot();
    let ws: WebSocket | null = null;
    let closedByUser = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      try {
        ws = new WebSocket(wsUrl('/ws/zaid'));
      } catch (_) {
        scheduleReconnect();
        return;
      }
      ws.onopen = () => {
        attempt = 0;
        setWsConnected(true);
        fetchSnapshot();
        flushOutbox();
      };
      ws.onclose = () => {
        setWsConnected(false);
        if (!closedByUser && getAutoReconnect()) scheduleReconnect();
      };
      ws.onerror = () => {
        try { ws?.close(); } catch (_) {}
      };
      ws.onmessage = (ev) => {
        try {
          const evt = JSON.parse(ev.data);
          if (evt.type === 'init') {
            applySnapshot(evt.data);
          } else if (evt.type === 'connection:state') {
            setConnection(evt.data);
          } else if (evt.type === 'chats:upsert') {
            setChats((prev) => {
              const idx = prev.findIndex((c) => c.jid === evt.data.jid);
              const next = idx >= 0 ? [...prev] : [evt.data, ...prev];
              if (idx >= 0) next[idx] = { ...next[idx], ...evt.data };
              cacheChatsLocal(next);
              return next;
            });
          } else if (evt.type === 'messages:upsert') {
            const msg: ZaidMessage = evt.data;
            setMessages((prev) => {
              if (!activeJidRef.current || msg.jid !== activeJidRef.current) return prev;
              if (prev.some((m) => m.id === msg.id)) return prev;
              const next = [...prev, msg];
              cacheMessagesLocal(msg.jid, next);
              return next;
            });
          } else if (evt.type === 'messages:reaction') {
            setMessages((prev) => prev.map((m) => (m.id === evt.data.id ? { ...m, reactions: evt.data.reactions } : m)));
          } else if (evt.type === 'messages:update') {
            setMessages((prev) => prev.map((m) => (m.id === evt.data.id ? { ...m, ...evt.data.patch } : m)));
          } else if (evt.type === 'call:event') {
            setCalls((prev) => [evt.data, ...prev.filter((c) => c.id !== evt.data.id)].slice(0, 40));
          } else if (evt.type === 'status:upsert') {
            setStatuses((prev) => [evt.data, ...prev.filter((s) => s.id !== evt.data.id)].slice(0, 30));
          } else if (evt.type === 'state:synced') {
            fetchSnapshot();
          }
        } catch (_) {}
      };
    };

    const scheduleReconnect = () => {
      if (closedByUser) return;
      const delay = Math.min(15000, 1200 * Math.pow(1.6, attempt++));
      timer = setTimeout(connect, delay);
    };

    connect();
    return () => {
      closedByUser = true;
      if (timer) clearTimeout(timer);
      try { ws?.close(); } catch (_) {}
    };
  }, [applySnapshot, fetchSnapshot, flushOutbox]);

  const activeJidRef = useRef(activeJid);
  useEffect(() => {
    activeJidRef.current = activeJid;
  }, [activeJid]);

  // Load messages + draft when switching chat
  useEffect(() => {
    if (!activeJid) return;
    setMessages(loadCachedMessagesLocal(activeJid));
    setComposerText(getDraft(activeJid));
    setViewOnceTextMode(false);
    setQuotedMsg(null);
    setSelectedMsg(null);
    fetch(apiUrl(`/api/zaid/messages/${encodeURIComponent(activeJid)}`))
      .then((r) => r.json())
      .then((d) => {
        if (d.ok && Array.isArray(d.messages)) {
          setMessages(d.messages);
          cacheMessagesLocal(activeJid, d.messages);
        }
      })
      .catch(() => {});
  }, [activeJid]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const activeChat = useMemo(() => {
    if (!activeJid) return null;
    const found = chats.find((c) => c.jid === activeJid);
    if (found) return found;
    return {
      jid: activeJid,
      name: activeJid.split('@')[0],
      isGroup: activeJid.endsWith('@g.us'),
      isNewsletter: activeJid.endsWith('@newsletter'),
      isDm: activeJid.endsWith('@s.whatsapp.net') || activeJid.endsWith('@lid'),
      unreadCount: 0,
      pinned: false,
      archived: false,
      muted: false,
      favorite: false,
      lastMessage: '',
      lastMessageKind: 'text',
      lastTimestamp: 0,
    };
  }, [activeJid, chats]);

  const filteredChats = useMemo(() => {
    const q = search.trim().toLowerCase();
    return chats
      .filter((c) => {
        if (q && !c.name.toLowerCase().includes(q) && !c.jid.toLowerCase().includes(q) && !c.lastMessage.toLowerCase().includes(q)) return false;
        if (filter === 'unread') return c.unreadCount > 0 && !c.archived;
        if (filter === 'groups') return c.isGroup && !c.archived;
        if (filter === 'channels') return c.isNewsletter && !c.archived;
        if (filter === 'favorites') return c.favorite && !c.archived;
        if (filter === 'archived') return c.archived;
        return !c.archived;
      })
      .sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return (b.lastTimestamp || 0) - (a.lastTimestamp || 0);
      });
  }, [chats, filter, search]);

  const handlePair = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pairPhone.trim()) return;
    setPairingBusy(true);
    setPairCode('');
    try {
      const r = await fetch(apiUrl('/api/pair'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phoneNumber: pairPhone.trim() }),
      });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || 'Could not generate pairing code.');
      if (d.alreadyConnected) {
        showToast('WhatsApp is already connected.');
        fetchSnapshot();
      } else {
        setPairCode(d.code || d.rawCode || '');
        showToast('Enter this code in WhatsApp > Linked Devices.');
      }
    } catch (err: any) {
      showToast(err?.message || 'Pairing failed.', 'err');
    } finally {
      setPairingBusy(false);
    }
  };

  const handleLogout = async () => {
    if (!connection.sessionNumber) return;
    try {
      const r = await fetch(apiUrl('/api/logout-session'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phoneNumber: connection.sessionNumber }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Logout failed.');
      showToast('Logged out cleanly.');
      fetchSnapshot();
    } catch (err: any) {
      showToast(err?.message || 'Logout failed.', 'err');
    }
  };

  const handleSendText = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeJid || !composerText.trim()) return;
    const text = composerText.trim();
    const sendVo = Boolean(activeChat?.isDm && viewOnceTextMode);
    setComposerText('');
    setDraft(activeJid, '');
    setViewOnceTextMode(false);
    const qId = quotedMsg?.id;
    setQuotedMsg(null);

    try {
      const r = await fetch(apiUrl('/api/zaid/send'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jid: activeJid, kind: 'text', text, viewOnce: sendVo, quotedId: qId }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'Failed to send message.');
    } catch (err: any) {
      if (!navigator.onLine) {
        enqueueOutbox({ id: `q_${Date.now()}`, jid: activeJid, text, viewOnce: sendVo, createdAt: Date.now() });
        showToast('Saved offline — will auto-send when reconnected.');
      } else {
        showToast(err?.message || 'Send failed.', 'err');
      }
    }
  };

  const handleMsgAction = async (action: string, msg: ZaidMessage, extra: Record<string, any> = {}) => {
    try {
      const r = await fetch(apiUrl('/api/zaid/message-action'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, jid: msg.jid, id: msg.id, fromMe: msg.fromMe, participant: msg.participant, ...extra }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'Action failed.');
      setSelectedMsg(null);
      showToast(`Message ${action} done.`);
    } catch (err: any) {
      showToast(err?.message || 'Action failed.', 'err');
    }
  };

  const handleChatAction = async (action: string, jid: string, value?: any) => {
    try {
      const r = await fetch(apiUrl('/api/zaid/chat-action'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, jid, value }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'Chat action failed.');
      fetchSnapshot();
    } catch (err: any) {
      showToast(err?.message || 'Chat action failed.', 'err');
    }
  };

  const handleUploadCallDefault = async (slot: 'video' | 'audio', file: File | null) => {
    if (!file) return;
    try {
      const fd = new FormData();
      fd.append('slot', slot);
      fd.append('file', file);
      const r = await fetch(apiUrl('/api/zaid/call/defaults'), { method: 'POST', body: fd });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || 'Upload failed.');
      setCallDefaults(d.defaults);
      showToast(`Saved default ${slot} call media locally.`);
    } catch (err: any) {
      showToast(err?.message || 'Upload failed.', 'err');
    }
  };

  const handleOpenDirectChat = (e: React.FormEvent) => {
    e.preventDefault();
    const digits = newChatNumber.replace(/\D/g, '');
    if (digits.length < 7) {
      showToast('Enter a valid phone number with country code.', 'err');
      return;
    }
    const normalized = /^03\d{9}$/.test(digits) ? `92${digits.slice(1)}` : digits;
    setActiveJid(`${normalized}@s.whatsapp.net`);
    setNewChatNumber('');
    setTab('chats');
  };

  const navItems: Array<{ id: MainTab; label: string; icon: React.ReactNode }> = [
    { id: 'chats', label: 'Chats', icon: <MessageCircle className="w-5 h-5" /> },
    { id: 'updates', label: 'Updates', icon: <Radio className="w-5 h-5" /> },
    { id: 'groups', label: 'Groups', icon: <Users className="w-5 h-5" /> },
    { id: 'calls', label: 'Calls', icon: <Phone className="w-5 h-5" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="w-5 h-5" /> },
  ];

  const isConnected = connection.state === 'open';

  return (
    <div className="h-[100dvh] w-full flex flex-col lg:flex-row overflow-hidden" style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--ink-primary)' }}>
      {/* Desktop Left Rail */}
      <aside className="hidden lg:flex flex-col items-center justify-between w-16 py-4 border-r shrink-0" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}>
        <div className="flex flex-col items-center gap-3">
          <img
            src="/pwa-192x192.png"
            alt="Zaid MD"
            referrerPolicy="no-referrer"
            className="w-10 h-10 rounded-xl object-cover"
          />
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              title={item.label}
              aria-label={item.label}
              className="w-11 h-11 rounded-xl flex items-center justify-center transition-colors"
              style={tab === item.id
                ? { backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }
                : { color: 'var(--ink-muted)' }}
            >
              {item.icon}
            </button>
          ))}
        </div>
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => setTheme((prev) => (prev === 'light' ? 'whatsapp-dark' : 'light'))}
            title="Switch theme"
            aria-label="Switch theme"
            className="w-10 h-10 rounded-xl flex items-center justify-center"
            style={{ color: 'var(--ink-muted)' }}
          >
            <Palette className="w-5 h-5" />
          </button>
        </div>
      </aside>

      {/* Main Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left List Column */}
        <section
          className={`${activeJid && tab === 'chats' ? 'hidden lg:flex' : 'flex'} flex-col w-full lg:w-[360px] xl:w-[400px] border-r min-h-0 shrink-0`}
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}
        >
          {/* Compact Top Bar */}
          <header className="h-14 px-4 flex items-center justify-between border-b shrink-0" style={{ borderColor: 'var(--border-hairline)' }}>
            <div className="flex items-center gap-2.5 min-w-0">
              <img src="/pwa-192x192.png" alt="Zaid MD" referrerPolicy="no-referrer" className="w-8 h-8 rounded-lg lg:hidden object-cover shrink-0" />
              <h1 className="text-lg font-bold font-display whitespace-nowrap shrink-0">Zaid MD</h1>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {!isOnline && (
                <span className="text-xs flex items-center gap-1" style={{ color: '#f59e0b' }}>
                  <WifiOff className="w-3.5 h-3.5" /> Offline
                </span>
              )}
              {pwa.isInstallable && !pwa.isInstalled && (
                <button
                  type="button"
                  onClick={pwa.install}
                  className="px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 swiss-btn-primary"
                >
                  Install App
                </button>
              )}
              <button
                type="button"
                onClick={fetchSnapshot}
                title="Refresh"
                aria-label="Refresh"
                className="min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center"
                style={{ color: 'var(--ink-secondary)' }}
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            </div>
          </header>

          {/* Connection Banner (when not paired) */}
          {!isConnected && tab !== 'settings' && (
            <div className="p-3.5 border-b space-y-2.5" style={{ backgroundColor: 'var(--accent-soft)', borderColor: 'var(--border-hairline)' }}>
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>Link any WhatsApp number</span>
                <span style={{ color: 'var(--ink-muted)' }}>{wsConnected ? 'Live' : 'Reconnecting'}</span>
              </div>
              <form onSubmit={handlePair} className="flex gap-2">
                <input
                  type="tel"
                  value={pairPhone}
                  onChange={(e) => setPairPhone(e.target.value)}
                  placeholder="923001234567"
                  className="flex-1 min-w-0 px-3 py-2 rounded-lg text-xs swiss-input"
                />
                <button
                  type="submit"
                  disabled={pairingBusy}
                  className="px-3.5 py-2 rounded-lg text-xs whitespace-nowrap shrink-0 swiss-btn-primary disabled:opacity-60"
                >
                  {pairingBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Get Code'}
                </button>
              </form>
              {pairCode && (
                <div className="flex items-center justify-between px-3 py-2 rounded-lg text-sm font-mono font-bold tracking-widest" style={{ backgroundColor: 'var(--bg-surface)' }}>
                  <span>{pairCode}</span>
                  <button
                    type="button"
                    onClick={() => { navigator.clipboard?.writeText(pairCode); showToast('Pairing code copied.'); }}
                    className="p-1"
                    aria-label="Copy code"
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          )}

          {/* TAB: CHATS */}
          {tab === 'chats' && (
            <>
              <div className="p-3 space-y-2 border-b" style={{ borderColor: 'var(--border-hairline)' }}>
                <div className="flex items-center gap-2 px-3 py-2 rounded-xl" style={{ backgroundColor: 'var(--bg-well)' }}>
                  <Search className="w-4 h-4 shrink-0" style={{ color: 'var(--ink-muted)' }} />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search chats or messages"
                    className="flex-1 bg-transparent outline-none text-sm"
                    style={{ color: 'var(--ink-primary)' }}
                  />
                </div>
                <form onSubmit={handleOpenDirectChat} className="flex gap-2">
                  <input
                    type="tel"
                    value={newChatNumber}
                    onChange={(e) => setNewChatNumber(e.target.value)}
                    placeholder="Start chat with number (03... or +92...)"
                    className="flex-1 min-w-0 px-3 py-1.5 rounded-lg text-xs swiss-input"
                  />
                  <button type="submit" className="px-3 py-1.5 rounded-lg text-xs whitespace-nowrap shrink-0 swiss-btn-secondary">
                    Open
                  </button>
                </form>
                <div className="flex gap-1.5 overflow-x-auto pb-0.5">
                  {(['all', 'unread', 'favorites', 'groups', 'channels', 'archived'] as ChatFilter[]).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setFilter(f)}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium capitalize whitespace-nowrap shrink-0"
                      style={filter === f
                        ? { backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }
                        : { backgroundColor: 'var(--bg-well)', color: 'var(--ink-secondary)' }}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y" style={{ borderColor: 'var(--border-hairline)' }}>
                {filteredChats.length === 0 ? (
                  <div className="p-8 text-center text-sm space-y-1.5" style={{ color: 'var(--ink-muted)' }}>
                    <MessageCircle className="w-8 h-8 mx-auto opacity-50" />
                    <p>No chats yet.</p>
                    <p className="text-xs">Pair any WhatsApp number above or start a direct chat by number.</p>
                  </div>
                ) : (
                  filteredChats.map((chat) => {
                    const selected = activeJid === chat.jid;
                    return (
                      <button
                        key={chat.jid}
                        type="button"
                        onClick={() => setActiveJid(chat.jid)}
                        className="w-full px-4 py-3 flex items-center gap-3 text-left transition-colors min-h-[66px]"
                        style={{ backgroundColor: selected ? 'var(--bg-well-hover)' : 'transparent' }}
                      >
                        <div
                          className="w-11 h-11 rounded-full flex items-center justify-center font-semibold text-sm shrink-0"
                          style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}
                        >
                          {(chat.name || '?').slice(0, 1).toUpperCase()}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-sm truncate">{chat.name}</span>
                            <span className="text-[11px] tabular-nums shrink-0" style={{ color: 'var(--ink-muted)' }}>
                              {formatTime(chat.lastTimestamp)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 mt-0.5">
                            <span className="text-xs truncate" style={{ color: 'var(--ink-secondary)' }}>
                              {chat.lastMessage || 'No messages yet'}
                            </span>
                            <span className="flex items-center gap-1 shrink-0 text-[11px] tabular-nums" style={{ color: 'var(--accent-text)' }}>
                              {chat.pinned && <Pin className="w-3 h-3" />}
                              {chat.unreadCount > 0 && <span>{chat.unreadCount}</span>}
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </>
          )}

          {/* TAB: UPDATES (Status + Channels) */}
          {tab === 'updates' && (
            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              <div className="space-y-2.5">
                <h2 className="text-sm font-semibold font-display">Post Status</h2>
                <textarea
                  rows={2}
                  value={statusDraft}
                  onChange={(e) => setStatusDraft(e.target.value)}
                  placeholder="Share a WhatsApp status update..."
                  className="w-full px-3 py-2 rounded-lg text-sm swiss-input"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!statusDraft.trim()) return;
                    const r = await fetch(apiUrl('/api/zaid/status'), {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ text: statusDraft.trim() }),
                    });
                    const d = await r.json();
                    if (d.ok) {
                      setStatusDraft('');
                      showToast('Status posted.');
                    } else showToast(d.error || 'Status failed.', 'err');
                  }}
                  className="px-4 py-2 rounded-lg text-xs swiss-btn-primary"
                >
                  Post Status
                </button>
              </div>

              <div className="space-y-2">
                <h2 className="text-sm font-semibold font-display">Recent Status Updates</h2>
                {statuses.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>No status updates cached yet.</p>
                ) : statuses.map((s) => (
                  <div key={s.id} className="p-3 rounded-xl text-xs space-y-1" style={{ backgroundColor: 'var(--bg-well)' }}>
                    <div className="font-semibold">{s.pushName || s.participant?.split('@')[0] || 'Contact'} · {formatTime(s.timestamp)}</div>
                    <div style={{ color: 'var(--ink-secondary)' }}>{s.text || `[${s.kind}]`}</div>
                  </div>
                ))}
              </div>

              <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: 'var(--border-hairline)' }}>
                <h2 className="text-sm font-semibold font-display">Channels / Newsletters</h2>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={channelInvite}
                    onChange={(e) => setChannelInvite(e.target.value)}
                    placeholder="Channel invite code or JID"
                    className="flex-1 px-3 py-2 rounded-lg text-xs swiss-input"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!channelInvite.trim()) return;
                      const isJid = channelInvite.includes('@newsletter');
                      const r = await fetch(apiUrl('/api/zaid/newsletter-action'), {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ action: 'metadata', ...(isJid ? { jid: channelInvite.trim() } : { invite: channelInvite.trim() }) }),
                      });
                      const d = await r.json();
                      if (d.ok) {
                        setChannelInvite('');
                        fetchSnapshot();
                        showToast('Channel loaded.');
                      } else showToast(d.error || 'Channel lookup failed.', 'err');
                    }}
                    className="px-3 py-2 rounded-lg text-xs swiss-btn-secondary shrink-0"
                  >
                    Lookup
                  </button>
                </div>
                {newsletters.map((n) => (
                  <div key={n.jid} className="p-3 rounded-xl flex items-center justify-between text-xs" style={{ backgroundColor: 'var(--bg-well)' }}>
                    <div>
                      <div className="font-semibold">{n.name}</div>
                      <div style={{ color: 'var(--ink-muted)' }}>{n.subscribers ? `${n.subscribers} followers` : n.jid}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => fetch(apiUrl('/api/zaid/newsletter-action'), {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ action: 'follow', jid: n.jid }),
                      }).then(() => showToast('Followed channel.'))}
                      className="px-3 py-1.5 rounded-lg swiss-btn-primary"
                    >
                      Follow
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB: GROUPS & COMMUNITIES */}
          {tab === 'groups' && (
            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              <div className="space-y-2">
                <h2 className="text-sm font-semibold font-display">Create Group</h2>
                <input type="text" value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="Group subject" className="w-full px-3 py-2 rounded-lg text-xs swiss-input" />
                <input type="text" value={groupMembers} onChange={(e) => setGroupMembers(e.target.value)} placeholder="Member numbers (comma-separated)" className="w-full px-3 py-2 rounded-lg text-xs swiss-input" />
                <button
                  type="button"
                  onClick={async () => {
                    if (!groupName.trim()) return;
                    const participants = groupMembers.split(',').map((s) => s.trim()).filter(Boolean);
                    const r = await fetch(apiUrl('/api/zaid/group-action'), {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ action: 'create', subject: groupName.trim(), participants }),
                    });
                    const d = await r.json();
                    if (d.ok) {
                      setGroupName('');
                      setGroupMembers('');
                      fetchSnapshot();
                      showToast('Group created.');
                    } else showToast(d.error || 'Failed to create group.', 'err');
                  }}
                  className="px-4 py-2 rounded-lg text-xs swiss-btn-primary"
                >
                  Create Group
                </button>
              </div>

              <div className="space-y-2">
                <h2 className="text-sm font-semibold font-display">Join by Invite Code</h2>
                <div className="flex gap-2">
                  <input type="text" value={groupInviteInput} onChange={(e) => setGroupInviteInput(e.target.value)} placeholder="Invite code" className="flex-1 px-3 py-2 rounded-lg text-xs swiss-input" />
                  <button
                    type="button"
                    onClick={async () => {
                      const code = groupInviteInput.trim().split('/').pop() || '';
                      const r = await fetch(apiUrl('/api/zaid/group-action'), {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ action: 'accept_invite', code }),
                      });
                      const d = await r.json();
                      if (d.ok) {
                        setGroupInviteInput('');
                        fetchSnapshot();
                        showToast('Joined group.');
                      } else showToast(d.error || 'Could not join group.', 'err');
                    }}
                    className="px-3 py-2 rounded-lg text-xs swiss-btn-secondary shrink-0"
                  >
                    Join
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <h2 className="text-sm font-semibold font-display">Your Groups</h2>
                {chats.filter((c) => c.isGroup).map((g) => (
                  <button
                    key={g.jid}
                    type="button"
                    onClick={() => { setActiveJid(g.jid); setTab('chats'); }}
                    className="w-full p-3 rounded-xl flex items-center justify-between text-left text-xs"
                    style={{ backgroundColor: 'var(--bg-well)' }}
                  >
                    <span className="font-semibold truncate">{g.name}</span>
                    <span style={{ color: 'var(--ink-muted)' }}>{g.participantsCount ? `${g.participantsCount} members` : 'Open'}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* TAB: CALLS */}
          {tab === 'calls' && (
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (!activeJid) { showToast('Open a personal chat first or pick a number.', 'err'); return; }
                    setCallModal({ open: true, mode: 'audio' });
                  }}
                  className="flex-1 py-2.5 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 swiss-btn-secondary"
                >
                  <Phone className="w-4 h-4" /> Host Voice
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!activeJid) { showToast('Open a personal chat first or pick a number.', 'err'); return; }
                    setCallModal({ open: true, mode: 'video' });
                  }}
                  className="flex-1 py-2.5 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 swiss-btn-primary"
                >
                  <Video className="w-4 h-4" /> Host Video
                </button>
              </div>
              <div className="space-y-2">
                <h2 className="text-sm font-semibold font-display">Call Log</h2>
                {calls.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>No calls recorded yet.</p>
                ) : calls.map((c) => (
                  <div key={c.id} className="p-3 rounded-xl flex items-center justify-between text-xs" style={{ backgroundColor: 'var(--bg-well)' }}>
                    <div>
                      <div className="font-semibold">{c.from?.split('@')[0] || 'Unknown'}</div>
                      <div style={{ color: 'var(--ink-muted)' }}>{c.isVideo ? 'Video' : 'Voice'} · {c.status} · {formatTime(c.timestamp)}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => { setActiveJid(c.from); setCallModal({ open: true, mode: c.isVideo ? 'video' : 'audio' }); }}
                      className="p-2 rounded-full"
                      style={{ color: 'var(--accent-text)' }}
                    >
                      {c.isVideo ? <Video className="w-4 h-4" /> : <Phone className="w-4 h-4" />}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB: SETTINGS */}
          {tab === 'settings' && (
            <div className="flex-1 overflow-y-auto p-4 space-y-5 text-sm">
              {/* 5 Themes */}
              <div className="space-y-2">
                <h2 className="text-sm font-semibold font-display flex items-center gap-2">
                  <Palette className="w-4 h-4" style={{ color: 'var(--accent-text)' }} /> Themes
                </h2>
                <div className="grid grid-cols-2 gap-2">
                  {ZAID_THEMES.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTheme(t.id)}
                      className="p-2.5 rounded-xl flex items-center gap-2.5 text-xs font-medium border text-left min-h-[44px]"
                      style={{
                        backgroundColor: t.surface,
                        color: t.isDark ? '#f8fafc' : '#111b21',
                        borderColor: theme === t.id ? t.accent : 'var(--border-hairline)',
                        boxShadow: theme === t.id ? `0 0 0 1px ${t.accent}` : 'none',
                      }}
                    >
                      <span className="w-4 h-4 rounded-full shrink-0" style={{ backgroundColor: t.accent }} />
                      <span className="truncate">{t.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Call Hosting Media Defaults */}
              <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: 'var(--border-hairline)' }}>
                <h2 className="text-sm font-semibold font-display">Call Hosting Media</h2>
                <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
                  Saved locally on your device/server. Used when you tap the Voice or Video call icon inside a chat.
                </p>
                <input ref={videoDefaultRef} type="file" accept="video/*" className="hidden" onChange={(e) => handleUploadCallDefault('video', e.target.files?.[0] || null)} />
                <input ref={audioDefaultRef} type="file" accept="audio/*" className="hidden" onChange={(e) => handleUploadCallDefault('audio', e.target.files?.[0] || null)} />
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => videoDefaultRef.current?.click()} className="p-3 rounded-xl text-xs space-y-1 text-left swiss-btn-secondary">
                    <div className="flex items-center gap-1.5 font-semibold"><Video className="w-3.5 h-3.5" /> Call Video</div>
                    <div className="truncate" style={{ color: 'var(--ink-muted)' }}>{callDefaults.video?.fileName || 'Select video'}</div>
                  </button>
                  <button type="button" onClick={() => audioDefaultRef.current?.click()} className="p-3 rounded-xl text-xs space-y-1 text-left swiss-btn-secondary">
                    <div className="flex items-center gap-1.5 font-semibold"><Mic className="w-3.5 h-3.5" /> Call Audio</div>
                    <div className="truncate" style={{ color: 'var(--ink-muted)' }}>{callDefaults.audio?.fileName || 'Select audio'}</div>
                  </button>
                </div>
              </div>

              {/* Local Storage & Reconnection */}
              <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: 'var(--border-hairline)' }}>
                <h2 className="text-sm font-semibold font-display">Local Storage &amp; Reconnection</h2>
                <div className="text-xs" style={{ color: 'var(--ink-muted)' }}>
                  No cloud save active · Local cache: <span className="tabular-nums">{storageKb} KB</span>
                </div>
                <label className="flex items-center gap-2 text-xs min-h-[36px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoReconnectEnabled}
                    onChange={(e) => {
                      setAutoReconnectEnabled(e.target.checked);
                      setAutoReconnect(e.target.checked);
                    }}
                  />
                  <span>Auto-reconnect socket &amp; sync messages</span>
                </label>
                <div className="space-y-1">
                  <label className="text-xs" style={{ color: 'var(--ink-muted)' }}>Optional local host URL (Android APK / LAN)</label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={localHostInput}
                      onChange={(e) => setLocalHostInput(e.target.value)}
                      placeholder="Leave empty for this device"
                      className="flex-1 px-3 py-2 rounded-lg text-xs swiss-input"
                    />
                    <button
                      type="button"
                      onClick={() => { setLocalHostBase(localHostInput); showToast('Local host saved.'); }}
                      className="px-3 py-2 rounded-lg text-xs swiss-btn-secondary"
                    >
                      Save
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <a href={apiUrl('/api/zaid/backup')} className="px-3 py-2 rounded-lg text-xs flex items-center gap-1.5 swiss-btn-secondary">
                    <Download className="w-3.5 h-3.5" /> Export Backup
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      clearAllZaidLocalCache();
                      setStorageKb(getLocalStorageUsageKb());
                      showToast('Local cache cleared.');
                    }}
                    className="px-3 py-2 rounded-lg text-xs swiss-btn-secondary"
                  >
                    Clear Cache
                  </button>
                  {isConnected && (
                    <button type="button" onClick={handleLogout} className="px-3 py-2 rounded-lg text-xs flex items-center gap-1.5" style={{ backgroundColor: 'var(--danger-bg)', color: 'var(--danger-text)' }}>
                      <LogOut className="w-3.5 h-3.5" /> Logout
                    </button>
                  )}
                </div>
              </div>

              {/* Install App & APK */}
              <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--border-hairline)' }}>
                <h2 className="text-sm font-semibold font-display flex items-center gap-2">
                  <Smartphone className="w-4 h-4" style={{ color: 'var(--accent-text)' }} /> Install Zaid MD
                </h2>
                {pwa.isInstallable && !pwa.isInstalled && (
                  <button type="button" onClick={pwa.install} className="w-full py-2.5 rounded-xl text-xs swiss-btn-primary">
                    Install App on Device
                  </button>
                )}
                {pwa.isIOS && !pwa.isInstalled && (
                  <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
                    On iPhone/iPad: tap Share in Safari, then choose Add to Home Screen.
                  </p>
                )}
                <a
                  href={apiUrl('/download/apk')}
                  download="zaid-md.apk"
                  className="w-full py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 border"
                  style={{ borderColor: 'var(--border-hairline)', color: 'var(--ink-primary)', backgroundColor: 'var(--bg-elevated)' }}
                >
                  Download Android APK (zaid-md.apk)
                </a>
                <p className="text-xs" style={{ color: 'var(--ink-muted)' }}>
                  Pre-linked for zero-setup launch: install the APK, link your WhatsApp number, and start using all features immediately.
                </p>
              </div>

              {/* Baileys Capabilities Catalog */}
              {capabilities && (
                <div className="space-y-2 pt-2 border-t" style={{ borderColor: 'var(--border-hairline)' }}>
                  <h2 className="text-sm font-semibold font-display">Baileys v{capabilities.baileysVersion} Features</h2>
                  <ul className="space-y-1 text-xs" style={{ color: 'var(--ink-secondary)' }}>
                    {[...capabilities.messaging, ...capabilities.interactive, ...capabilities.actions].map((item) => (
                      <li key={item}>· {item}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="pt-2 flex flex-wrap gap-3 text-xs" style={{ color: 'var(--accent-text)' }}>
                <a href="/settings" className="underline">Bot Settings Studio</a>
                <a href="/signals" className="underline">Live Signals</a>
              </div>
            </div>
          )}
        </section>

        {/* Right Active Conversation Thread */}
        <main className={`${activeJid ? 'flex' : 'hidden lg:flex'} flex-1 flex-col min-w-0 min-h-0`} style={{ backgroundColor: 'var(--bg-canvas)' }}>
          {!activeChat ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
              <img src="/pwa-192x192.png" alt="Zaid MD" referrerPolicy="no-referrer" className="w-16 h-16 rounded-2xl object-cover" />
              <h2 className="text-xl font-bold font-display">Zaid MD</h2>
              <p className="text-sm max-w-sm" style={{ color: 'var(--ink-secondary)' }}>
                Local-first WhatsApp workspace with Baileys v7.4.0 features, DM-only View Once text and media, smart link downloader, custom buttons, and gallery-hosted calls.
              </p>
            </div>
          ) : (
            <>
              {/* Thread Header */}
              <header className="h-14 px-3 sm:px-4 flex items-center justify-between border-b shrink-0" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}>
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setActiveJid('')}
                    className="lg:hidden min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full"
                    aria-label="Back"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                  <div className="w-9 h-9 rounded-full flex items-center justify-center font-semibold text-sm shrink-0" style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent-text)' }}>
                    {(activeChat.name || '?').slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold truncate">{activeChat.name}</div>
                    <div className="text-[11px] truncate" style={{ color: 'var(--ink-muted)' }}>
                      {activeChat.isGroup ? 'Group' : activeChat.isNewsletter ? 'Channel' : 'Personal DM · View Once ready'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {activeChat.isDm && (
                    <>
                      <button
                        type="button"
                        onClick={() => setCallModal({ open: true, mode: 'audio' })}
                        title="Host Voice Call"
                        aria-label="Host Voice Call"
                        className="min-w-[42px] min-h-[42px] rounded-full flex items-center justify-center hover:opacity-80"
                        style={{ color: 'var(--ink-secondary)' }}
                      >
                        <Phone className="w-5 h-5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setCallModal({ open: true, mode: 'video' })}
                        title="Host Video Call"
                        aria-label="Host Video Call"
                        className="min-w-[42px] min-h-[42px] rounded-full flex items-center justify-center hover:opacity-80"
                        style={{ color: 'var(--ink-secondary)' }}
                      >
                        <Video className="w-5 h-5" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => handleChatAction('pin', activeChat.jid, !activeChat.pinned)}
                    title="Pin chat"
                    aria-label="Pin chat"
                    className="min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center"
                    style={{ color: activeChat.pinned ? 'var(--accent-text)' : 'var(--ink-secondary)' }}
                  >
                    <Pin className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleChatAction('archive', activeChat.jid, !activeChat.archived)}
                    title="Archive chat"
                    aria-label="Archive chat"
                    className="min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center"
                    style={{ color: 'var(--ink-secondary)' }}
                  >
                    <Archive className="w-4 h-4" />
                  </button>
                </div>
              </header>

              {/* Message Stream */}
              <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-4 space-y-2.5">
                {messages.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs" style={{ color: 'var(--ink-muted)' }}>
                    No messages cached for this chat yet. Send a message or tap + to use Baileys features.
                  </div>
                ) : messages.map((m) => {
                  if (m.kind === 'service') {
                    const isAmber = m.meta?.tone !== 'neutral';
                    const IconComp = m.meta?.icon === 'shield' ? ShieldCheck : m.meta?.icon === 'info' ? Info : Lock;
                    const safeLink = typeof m.meta?.learnMoreUrl === 'string' && /^https?:\/\//i.test(m.meta.learnMoreUrl)
                      ? m.meta.learnMoreUrl
                      : '';
                    return (
                      <div key={m.id} className="flex justify-center py-1.5 px-2">
                        <div
                          onClick={() => setSelectedMsg((prev) => (prev?.id === m.id ? null : m))}
                          className="max-w-[90%] sm:max-w-[72%] rounded-xl px-4 py-2.5 text-center text-[13px] leading-relaxed cursor-pointer shadow-sm"
                          style={{
                            backgroundColor: isAmber ? '#111b21' : 'var(--bg-surface)',
                            color: isAmber ? '#e9c27b' : 'var(--ink-secondary)',
                            border: isAmber ? '1px solid rgba(233,194,123,0.16)' : '1px solid var(--border-hairline)',
                          }}
                        >
                          <IconComp className="w-3.5 h-3.5 inline-block mr-1.5 -mt-0.5 shrink-0" />
                          <span>{m.text}</span>
                          {safeLink && (
                            <>
                              {' '}
                              <a
                                href={safeLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="font-semibold underline underline-offset-2 hover:opacity-85"
                                style={{ color: isAmber ? '#f1cf90' : 'var(--accent-text)' }}
                              >
                                {m.meta?.learnMoreLabel || 'Learn more'}
                              </a>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  }
                  return (
                  <div key={m.id} className={`flex ${m.fromMe ? 'justify-end' : 'justify-start'}`}>
                    <div
                      onClick={() => setSelectedMsg((prev) => (prev?.id === m.id ? null : m))}
                      className="max-w-[82%] sm:max-w-[68%] rounded-2xl px-3.5 py-2 text-sm cursor-pointer space-y-1"
                      style={{
                        backgroundColor: m.fromMe ? 'var(--bubble-out)' : 'var(--bubble-in)',
                        color: m.fromMe ? 'var(--bubble-out-text)' : 'var(--ink-primary)',
                      }}
                    >
                      {!m.fromMe && activeChat.isGroup && m.pushName && (
                        <div className="text-[11px] font-semibold" style={{ color: 'var(--accent-text)' }}>{m.pushName}</div>
                      )}
                      {m.viewOnce && (
                        <div className="flex items-center gap-1 text-[11px] font-medium opacity-80">
                          <EyeOff className="w-3 h-3" /> View once
                        </div>
                      )}
                      {m.meta?.title && <div className="font-semibold text-xs">{m.meta.title}</div>}
                      <div className="whitespace-pre-wrap break-words">{m.text || `[${m.kind}]`}</div>
                      {m.kind === 'poll' && Array.isArray(m.meta?.options) && (
                        <ul className="space-y-1 pt-1 text-xs opacity-90">
                          {m.meta.options.map((o: any, idx: number) => (
                            <li key={idx}>· {o.name}</li>
                          ))}
                        </ul>
                      )}
                      {Array.isArray(m.meta?.buttons) && m.meta.buttons.length > 0 && (
                        <div className="pt-1.5 border-t border-white/15 flex flex-wrap gap-1.5">
                          {m.meta.buttons.map((b: any, idx: number) => (
                            <span key={idx} className="text-xs font-medium underline underline-offset-2">{b.text}</span>
                          ))}
                        </div>
                      )}
                      {m.meta?.footer && <div className="text-[11px] opacity-70">{m.meta.footer}</div>}
                      <div className="flex items-center justify-end gap-1 text-[10px] opacity-75 tabular-nums">
                        {m.edited && <span>edited</span>}
                        {m.starred && <Star className="w-2.5 h-2.5" />}
                        <span>{formatTime(m.timestamp)}</span>
                        {m.fromMe && (m.status && m.status >= 3 ? <CheckCheck className="w-3 h-3" style={{ color: m.status >= 4 ? '#38bdf8' : 'inherit' }} /> : <Check className="w-3 h-3" />)}
                      </div>
                      {Array.isArray(m.reactions) && m.reactions.length > 0 && (
                        <div className="flex gap-1 text-xs pt-0.5">
                          {m.reactions.map((r, i) => <span key={i}>{r.emoji}</span>)}
                        </div>
                      )}
                    </div>
                  </div>
                  );
                })}
                <div ref={threadEndRef} />
              </div>

              {/* Selected Message Quick Actions */}
              {selectedMsg && (
                <div className="px-3 py-2 border-t flex items-center gap-1.5 overflow-x-auto" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}>
                  {REACTION_EMOJIS.map((emoji) => (
                    <button key={emoji} type="button" onClick={() => handleMsgAction('react', selectedMsg, { emoji })} className="px-2 py-1 rounded-lg text-base hover:opacity-80">
                      {emoji}
                    </button>
                  ))}
                  <button type="button" onClick={() => { setQuotedMsg(selectedMsg); setSelectedMsg(null); }} className="px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-1 swiss-btn-secondary shrink-0">
                    <Reply className="w-3.5 h-3.5" /> Reply
                  </button>
                  <button type="button" onClick={() => handleMsgAction(selectedMsg.starred ? 'unstar' : 'star', selectedMsg)} className="px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-1 swiss-btn-secondary shrink-0">
                    <Star className="w-3.5 h-3.5" /> {selectedMsg.starred ? 'Unstar' : 'Star'}
                  </button>
                  <button type="button" onClick={() => handleMsgAction('pin', selectedMsg)} className="px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-1 swiss-btn-secondary shrink-0">
                    <Pin className="w-3.5 h-3.5" /> Pin
                  </button>
                  <button type="button" onClick={() => { navigator.clipboard?.writeText(selectedMsg.text || ''); setSelectedMsg(null); showToast('Copied.'); }} className="px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-1 swiss-btn-secondary shrink-0">
                    <Copy className="w-3.5 h-3.5" /> Copy
                  </button>
                  <button type="button" onClick={() => handleMsgAction('delete', selectedMsg)} className="px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-1 shrink-0" style={{ backgroundColor: 'var(--danger-bg)', color: 'var(--danger-text)' }}>
                    <Trash2 className="w-3.5 h-3.5" /> Delete
                  </button>
                </div>
              )}

              {/* Quoted reply strip */}
              {quotedMsg && (
                <div className="px-4 py-2 border-t flex items-center justify-between text-xs" style={{ backgroundColor: 'var(--bg-well)', borderColor: 'var(--border-hairline)' }}>
                  <span className="truncate">Replying to: {quotedMsg.text || `[${quotedMsg.kind}]`}</span>
                  <button type="button" onClick={() => setQuotedMsg(null)} className="ml-2 font-medium">Cancel</button>
                </div>
              )}

              {/* Composer */}
              <form onSubmit={handleSendText} className="p-2.5 sm:p-3 border-t flex items-center gap-2 shrink-0" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}>
                <button
                  type="button"
                  onClick={() => setPlusOpen(true)}
                  title="Send media, link downloader, buttons, or selector"
                  aria-label="Open attachment and tools menu"
                  className="min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center shrink-0"
                  style={{ backgroundColor: 'var(--bg-well)', color: 'var(--accent-text)' }}
                >
                  <Plus className="w-5 h-5" />
                </button>
                {activeChat.isDm && (
                  <button
                    type="button"
                    onClick={() => setViewOnceTextMode((v) => !v)}
                    title="Toggle View Once text (DM only)"
                    aria-label="Toggle View Once text"
                    className="min-w-[40px] min-h-[40px] rounded-full flex items-center justify-center shrink-0"
                    style={viewOnceTextMode
                      ? { backgroundColor: 'var(--accent-primary)', color: '#fff' }
                      : { backgroundColor: 'var(--bg-well)', color: 'var(--ink-muted)' }}
                  >
                    <EyeOff className="w-4 h-4" />
                  </button>
                )}
                <input
                  type="text"
                  value={composerText}
                  onChange={(e) => {
                    setComposerText(e.target.value);
                    setDraft(activeChat.jid, e.target.value);
                  }}
                  placeholder={viewOnceTextMode && activeChat.isDm ? 'View once message (DM only)...' : 'Type a message'}
                  className="flex-1 min-w-0 px-4 py-2.5 rounded-full text-sm outline-none"
                  style={{ backgroundColor: 'var(--bg-well)', color: 'var(--ink-primary)' }}
                />
                <button
                  type="submit"
                  className="min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center shrink-0 swiss-btn-primary"
                  aria-label="Send message"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </>
          )}
        </main>
      </div>

      {/* Mobile Bottom Tab Bar */}
      {!activeJid && (
        <nav className="lg:hidden grid grid-cols-5 h-16 border-t shrink-0" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}>
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className="flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium min-h-[44px]"
              style={{ color: tab === item.id ? 'var(--accent-text)' : 'var(--ink-muted)' }}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
      )}

      {/* Modals */}
      {activeChat && (
        <>
          <ZaidPlusSheet
            open={plusOpen}
            onClose={() => setPlusOpen(false)}
            jid={activeChat.jid}
            isDm={activeChat.isDm}
            onSent={(msg) => { showToast(msg || 'Sent.'); fetchSnapshot(); }}
            onError={(err) => showToast(err, 'err')}
          />
          <ZaidCallHostModal
            open={callModal.open}
            onClose={() => setCallModal((s) => ({ ...s, open: false }))}
            jid={activeChat.jid}
            name={activeChat.name}
            mode={callModal.mode}
            defaults={callDefaults}
            onStarted={(msg) => showToast(msg)}
            onError={(err) => showToast(err, 'err')}
          />
        </>
      )}

      {/* Toast */}
      {toast && (
        <div
          className="fixed bottom-20 lg:bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl text-xs font-medium shadow-lg whitespace-nowrap"
          style={toast.type === 'err'
            ? { backgroundColor: '#991b1b', color: '#fff' }
            : { backgroundColor: 'var(--accent-primary)', color: '#fff' }}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
