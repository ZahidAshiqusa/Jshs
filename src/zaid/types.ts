export type ZaidThemeId = 'whatsapp-dark' | 'light' | 'emerald' | 'midnight' | 'sunset';

export interface ZaidThemeMeta {
  id: ZaidThemeId;
  label: string;
  isDark: boolean;
  canvas: string;
  surface: string;
  accent: string;
  bubbleOut: string;
}

export const ZAID_THEMES: ZaidThemeMeta[] = [
  { id: 'whatsapp-dark', label: 'WhatsApp Dark', isDark: true, canvas: '#0b141a', surface: '#111b21', accent: '#00a884', bubbleOut: '#005c4b' },
  { id: 'light', label: 'Light', isDark: false, canvas: '#efeae2', surface: '#ffffff', accent: '#008069', bubbleOut: '#d9fdd3' },
  { id: 'emerald', label: 'Emerald', isDark: true, canvas: '#061410', surface: '#0c221b', accent: '#10b981', bubbleOut: '#0b6b50' },
  { id: 'midnight', label: 'Midnight', isDark: true, canvas: '#070b14', surface: '#0f172a', accent: '#3b82f6', bubbleOut: '#1d4ed8' },
  { id: 'sunset', label: 'Sunset', isDark: true, canvas: '#170f12', surface: '#23161b', accent: '#f97316', bubbleOut: '#9a3412' },
];

export type ChatFilter = 'all' | 'unread' | 'favorites' | 'groups' | 'channels' | 'archived';
export type MainTab = 'chats' | 'updates' | 'groups' | 'calls' | 'settings';

export interface ZaidChat {
  jid: string;
  name: string;
  isGroup: boolean;
  isNewsletter: boolean;
  isDm: boolean;
  unreadCount: number;
  pinned: boolean;
  archived: boolean;
  muted: boolean;
  favorite: boolean;
  lastMessage: string;
  lastMessageKind: string;
  lastTimestamp: number;
  participantsCount?: number;
}

export interface ZaidMessage {
  id: string;
  jid: string;
  fromMe: boolean;
  participant?: string | null;
  pushName?: string;
  kind: string;
  text: string;
  viewOnce?: boolean;
  ephemeral?: boolean;
  edited?: boolean;
  starred?: boolean;
  pinned?: boolean;
  kept?: boolean;
  status?: number;
  timestamp: number;
  meta?: Record<string, any>;
  reactions?: Array<{ sender: string; emoji: string }>;
}

export interface ZaidCallRecord {
  id: string;
  from: string;
  isVideo: boolean;
  isGroup: boolean;
  status: string;
  timestamp: number;
}

export interface ZaidCallDefaultMedia {
  fileName: string;
  savedName: string;
  mimeType: string;
  size: number;
  updatedAt: number;
}

export interface ZaidConnection {
  state: 'open' | 'connecting' | 'disconnected';
  sessionNumber: string | null;
  pushName: string;
  reconnectAttempts: number;
  lastConnectedAt: number | null;
  lastDisconnectReason: string | null;
}

export interface ZaidTemplate {
  id: string;
  kind: 'buttons' | 'list';
  label: string;
  title: string;
  body: string;
  footer: string;
  buttonText?: string;
  buttons?: Array<{ type: 'reply' | 'url' | 'copy' | 'call'; text: string; value: string }>;
  sections?: Array<{ title: string; rows: Array<{ title: string; description: string; id: string }> }>;
}

export interface ZaidSnapshot {
  connection: ZaidConnection;
  chats: ZaidChat[];
  contactsCount: number;
  statuses: ZaidMessage[];
  calls: ZaidCallRecord[];
  labels: Array<{ id: string; name?: string }>;
  newsletters: Array<{ jid: string; name: string; subscribers?: number }>;
  scheduled: Array<{ id: string; jid: string; text: string; sendAt: number; status: string }>;
  callDefaults: { audio: ZaidCallDefaultMedia | null; video: ZaidCallDefaultMedia | null };
  capabilities: {
    baileysVersion: string;
    messaging: string[];
    interactive: string[];
    actions: string[];
    management: string[];
  };
}
