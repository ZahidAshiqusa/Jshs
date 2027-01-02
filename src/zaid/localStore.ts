import { useEffect, useState } from 'react';
import { ZAID_THEMES, type ZaidChat, type ZaidMessage, type ZaidTemplate, type ZaidThemeId } from './types';

const THEME_KEY = 'zaid-md-theme';
const HOST_KEY = 'zaid-md-local-host';
const AUTO_RECONNECT_KEY = 'zaid-md-auto-reconnect';
const TEMPLATES_KEY = 'zaid-md-templates';
const DRAFTS_KEY = 'zaid-md-drafts';
const CHATS_KEY = 'zaid-md-chats-cache';
const OUTBOX_KEY = 'zaid-md-outbox';

export const DEFAULT_NATIVE_BACKEND_URL =
  ((import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_DEFAULT_BACKEND_URL ||
    'https://ais-pre-ug3z6gttrmppkr4dp46nnc-955644874863.asia-east1.run.app')
    .trim()
    .replace(/\/+$/, '');

export function isNativeApp(): boolean {
  try {
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    return Boolean(cap?.isNativePlatform?.());
  } catch (_) {
    return false;
  }
}

export function getSavedTheme(): ZaidThemeId {
  try {
    const raw = localStorage.getItem(THEME_KEY) as ZaidThemeId | null;
    if (raw && ZAID_THEMES.some((t) => t.id === raw)) return raw;
  } catch (_) {}
  return 'whatsapp-dark';
}

export function applyTheme(themeId: ZaidThemeId) {
  const meta = ZAID_THEMES.find((t) => t.id === themeId) || ZAID_THEMES[0];
  document.documentElement.setAttribute('data-theme', meta.id);
  if (meta.isDark) {
    document.documentElement.classList.add('dark');
  } else {
    document.documentElement.classList.remove('dark');
  }
  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  if (themeColorMeta) themeColorMeta.setAttribute('content', meta.surface);
  try {
    localStorage.setItem(THEME_KEY, meta.id);
    localStorage.setItem('zaid-theme', meta.isDark ? 'dark' : 'light');
  } catch (_) {}
}

export function getLocalHostBase(): string {
  try {
    const saved = (localStorage.getItem(HOST_KEY) || '').trim().replace(/\/+$/, '');
    if (saved) return saved;
  } catch (_) {}
  if (isNativeApp()) return DEFAULT_NATIVE_BACKEND_URL;
  return '';
}

export function setLocalHostBase(url: string) {
  try {
    const clean = url.trim().replace(/\/+$/, '');
    if (!clean) localStorage.removeItem(HOST_KEY);
    else localStorage.setItem(HOST_KEY, clean);
  } catch (_) {}
}

export function apiUrl(path: string): string {
  const base = getLocalHostBase();
  return base ? `${base}${path}` : path;
}

export function wsUrl(path: string): string {
  const base = getLocalHostBase();
  if (base) {
    const parsed = new URL(base);
    const proto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${parsed.host}${path}`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${path}`;
}

export function getAutoReconnect(): boolean {
  try {
    const raw = localStorage.getItem(AUTO_RECONNECT_KEY);
    return raw === null ? true : raw === 'true';
  } catch (_) {
    return true;
  }
}

export function setAutoReconnect(enabled: boolean) {
  try {
    localStorage.setItem(AUTO_RECONNECT_KEY, String(enabled));
  } catch (_) {}
}

export function getSavedTemplates(): ZaidTemplate[] {
  try {
    const raw = localStorage.getItem(TEMPLATES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

export function saveTemplates(list: ZaidTemplate[]) {
  try {
    localStorage.setItem(TEMPLATES_KEY, JSON.stringify(list.slice(0, 30)));
  } catch (_) {}
}

export function getDraft(jid: string): string {
  try {
    const raw = JSON.parse(localStorage.getItem(DRAFTS_KEY) || '{}');
    return typeof raw[jid] === 'string' ? raw[jid] : '';
  } catch (_) {
    return '';
  }
}

export function setDraft(jid: string, text: string) {
  try {
    const raw = JSON.parse(localStorage.getItem(DRAFTS_KEY) || '{}');
    if (!text) delete raw[jid];
    else raw[jid] = text;
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(raw));
  } catch (_) {}
}

export function cacheChatsLocal(chats: ZaidChat[]) {
  try {
    localStorage.setItem(CHATS_KEY, JSON.stringify(chats.slice(0, 120)));
  } catch (_) {}
}

export function loadCachedChatsLocal(): ZaidChat[] {
  try {
    const raw = JSON.parse(localStorage.getItem(CHATS_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch (_) {
    return [];
  }
}

export function cacheMessagesLocal(jid: string, messages: ZaidMessage[]) {
  try {
    localStorage.setItem(`zaid-md-msgs:${jid}`, JSON.stringify(messages.slice(-80)));
  } catch (_) {}
}

export function loadCachedMessagesLocal(jid: string): ZaidMessage[] {
  try {
    const raw = JSON.parse(localStorage.getItem(`zaid-md-msgs:${jid}`) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch (_) {
    return [];
  }
}

export interface QueuedMessage {
  id: string;
  jid: string;
  text: string;
  viewOnce?: boolean;
  createdAt: number;
}

export function getOutbox(): QueuedMessage[] {
  try {
    const raw = JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch (_) {
    return [];
  }
}

export function enqueueOutbox(item: QueuedMessage) {
  try {
    const list = getOutbox();
    if (!list.some((x) => x.id === item.id)) {
      list.push(item);
      localStorage.setItem(OUTBOX_KEY, JSON.stringify(list.slice(-50)));
    }
  } catch (_) {}
}

export function removeFromOutbox(id: string) {
  try {
    const list = getOutbox().filter((x) => x.id !== id);
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(list));
  } catch (_) {}
}

export function getLocalStorageUsageKb(): number {
  try {
    let bytes = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) || '';
      const v = localStorage.getItem(k) || '';
      bytes += (k.length + v.length) * 2;
    }
    return Math.round(bytes / 1024);
  } catch (_) {
    return 0;
  }
}

export function clearAllZaidLocalCache() {
  try {
    const removeKeys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) || '';
      if (k.startsWith('zaid-md-msgs:') || k === CHATS_KEY || k === DRAFTS_KEY || k === OUTBOX_KEY) {
        removeKeys.push(k);
      }
    }
    for (const k of removeKeys) localStorage.removeItem(k);
  } catch (_) {}
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);
    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return { isInstallable: Boolean(deferredPrompt), isInstalled, isIOS, install };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  useEffect(() => {
    const on = () => setIsOnline(true);
    const off = () => setIsOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return isOnline;
}
