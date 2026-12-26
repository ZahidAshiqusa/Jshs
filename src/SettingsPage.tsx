import { ChangeEvent, FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  Camera,
  Check,
  Copy,
  Disc,
  Download,
  Eye,
  EyeOff,
  FileText,
  Film,
  Globe,
  Image as ImageIcon,
  Loader2,
  Lock,
  LogOut,
  Mic,
  MicOff,
  Monitor,
  Phone,
  PhoneCall,
  PhoneIncoming,
  PhoneOff,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  Sliders,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  User,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react';

import WebDeploySettings from './WebDeploySettings';
import CvStylesSettings from './CvStylesSettings';

type StudioTab = 'overview' | 'branding' | 'calls' | 'privacy' | 'templates' | 'cv';

interface BotSettingsState {
  prefix: string;
  alwaysOnline: boolean;
  autoRead: boolean;
  commandMode: 'public' | 'private';
  antiCall: 'decline' | 'block' | 'custom' | 'off';
  buttonMode: boolean;
  buttonStyle: '2';
  callAutoRecord: boolean;
  videoCallUseSavedAudio: boolean;
}

interface FlowInputStatus {
  configured: boolean;
  mode: string;
  metaFlowConfigured?: boolean;
  flowVersion: string;
  screenId: string;
  externalWebsiteRemoved?: boolean;
  promptTtlMinutes?: number;
  plainReplyFallback: boolean;
  allowedCommandsCount?: number;
}

interface AutoReactState {
  statusReact: boolean;
  clientsMsgReact: boolean;
  everyMsgReact: boolean;
  statusCustomEmoji: string;
  clientsCustomEmoji: string;
  everyCustomEmoji: string;
}

interface PrivacyState {
  last: 'all' | 'contacts' | 'contact_blacklist' | 'none';
  online: 'all' | 'match_last_seen';
  profile: 'all' | 'contacts' | 'contact_blacklist' | 'none';
  status: 'all' | 'contacts' | 'contact_blacklist' | 'none';
  groupadd: 'all' | 'contacts' | 'contact_blacklist';
  readreceipts: 'all' | 'none';
  calladd: 'all' | 'known';
  messages: 'all' | 'contacts';
}

interface ProfileState {
  connected: boolean;
  userJid: string | null;
  phone: string | null;
  name: string | null;
  avatarUrl: string | null;
  about?: string;
}

interface CronStatusState {
  cronEnabled: boolean;
  intervalMinutes: number;
  cronSecretConfigured: boolean;
  cronEndpointUrl: string;
  selfPingConfigured: boolean;
  totalRuns: number;
  lastRunAt: string | null;
  lastSource: string | null;
  lastSelfPingStatus: string | null;
  uptimeSeconds: number;
}

interface CustomCallMediaInfo {
  hasVoice: boolean;
  hasVideo: boolean;
  voiceName: string | null;
  voiceSize: number;
  videoName: string | null;
  videoSize: number;
  videoResolution: string | null;
  hasCustomVisual?: boolean;
  visualKind?: 'image' | 'video';
  visualName?: string | null;
  visualSize?: number;
  visualUpdatedAt?: number | null;
  visualHasAudio?: boolean;
  autoRecordEnabled?: boolean;
  videoCallUseSavedAudio?: boolean;
  updatedAt: number | null;
  syncedToSupabase?: boolean;
  supabaseConfigured?: boolean;
  supabaseError?: string | null;
  captureActive: boolean;
  captureExpiresAt: number | null;
  captureVoiceReceived: boolean;
  captureVideoReceived: boolean;
}

interface BrandingState {
  botName: string;
  ownerName: string;
  caption: string;
  menuCaption: string;
  autoStatusMsg: string;
  menuMediaMode: 'both' | 'video' | 'image';
  menuTypewriter: boolean;
}

interface MenuMediaInfo {
  hasCustomImage: boolean;
  imageName: string | null;
  imageMime: string;
  imageSize: number;
  hasDefaultImage: boolean;
  defaultImageName: string;
  defaultImageSize: number;
  hasCustomVideo: boolean;
  videoName: string | null;
  videoMime: string;
  videoSize: number;
  hasDefaultVideo: boolean;
  defaultVideoName: string;
  defaultVideoSize: number;
  mediaMode: 'both' | 'video' | 'image';
  updatedAt: number | null;
  syncedToSupabase?: boolean;
  supabaseConfigured?: boolean;
  supabaseError?: string | null;
}

interface SettingsApiResponse {
  success?: boolean;
  error?: string;
  message?: string;
  cleanNumber?: string;
  connected?: boolean;
  profile?: ProfileState;
  botSettings?: BotSettingsState;
  branding?: BrandingState;
  menuMedia?: MenuMediaInfo;
  customCallMedia?: CustomCallMediaInfo;
  autoReact?: AutoReactState;
  privacy?: PrivacyState;
  disappearingDuration?: number;
  disableLinkPreviews?: boolean;
  cron?: CronStatusState;
  flowInput?: FlowInputStatus;
  warnings?: string[];
}

interface ActiveCallSnapshot {
  callId: string;
  peerJid: string;
  peerDisplay: string;
  isVideo: boolean;
  callKind?: 'outgoing_custom' | 'anticall_custom';
  status: string;
  muted: boolean;
  screenSharing: boolean;
  handRaised: boolean;
  micTalkback: boolean;
  recording?: boolean;
  swappingMedia?: boolean;
  currentMediaLabel?: string;
  currentMediaKind?: 'video' | 'image' | 'audio';
  videoResolution: string | null;
  startedAt: number;
  connectedAt: number | null;
  durationMs: number;
}

interface PendingIncomingCall {
  callId: string;
  fromJid: string;
  peerDisplay: string;
  isVideo: boolean;
  receivedAt: number;
}

interface CallHistoryItem {
  callId: string;
  peerDisplay: string;
  isVideo: boolean;
  callKind?: string;
  reason: string;
  talkSeconds: number;
  recordingQueued?: boolean;
  recordingSent?: boolean;
  recordingMode?: 'video' | 'audio' | null;
  localDeleted?: boolean;
  endedAt: number;
}

interface CallStateSnapshot {
  activeCall: ActiveCallSnapshot | null;
  pendingIncoming: PendingIncomingCall[];
  incomingMode: 'menu' | 'auto' | 'outgoing';
  antiCall: 'decline' | 'block' | 'custom' | 'off';
  autoRecordEnabled?: boolean;
  videoCallUseSavedAudio?: boolean;
  customCallMedia?: CustomCallMediaInfo;
  history: CallHistoryItem[];
}

interface SettingsPageProps {
  token: string | null;
  cleanNumber: string | null;
  onAuthenticated: (nextToken: string, nextCleanNumber: string) => void;
  onLogout: () => void;
  onSessionWiped?: (cleanNum: string) => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatClock(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatUptime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

async function safeJson<T>(res: Response): Promise<T> {
  const raw = await res.text();
  try {
    return (raw ? JSON.parse(raw) : {}) as T;
  } catch {
    return {
      error: raw && !raw.trim().startsWith('<') ? raw.slice(0, 180) : `Request failed (${res.status})`,
    } as T;
  }
}

function Notice({ msg }: { msg: { type: 'ok' | 'err'; text: string } | null }) {
  if (!msg) return null;
  return (
    <div
      role={msg.type === 'err' ? 'alert' : 'status'}
      className={`px-3.5 py-2.5 rounded-xl border text-xs leading-relaxed ${
        msg.type === 'ok'
          ? 'bg-[#E8F3EE] dark:bg-emerald-950/35 border-[#0E6B47]/30 dark:border-emerald-700/50 text-[#095236] dark:text-[#86E0BB]'
          : 'bg-red-50 dark:bg-red-950/35 border-red-200 dark:border-red-800/60 text-red-800 dark:text-red-200'
      }`}
    >
      {msg.text}
    </div>
  );
}

function ToggleRow({
  id,
  checked,
  onChange,
  disabled = false,
  label,
  hint,
}: {
  id: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
  hint?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3 border-b border-[#E3E3DD] dark:border-[#272A2D] last:border-b-0">
      <div className="space-y-0.5 min-w-0">
        <label htmlFor={id} className="text-sm font-medium text-[#141413] dark:text-[#F2F2EE] block cursor-pointer">
          {label}
        </label>
        {hint && <p className="text-xs text-[#5C5C56] dark:text-[#9E9E98] leading-relaxed">{hint}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus:outline-none disabled:opacity-50 ${
          checked ? 'bg-emerald-600 border-emerald-500' : 'bg-[#EFEFEB] dark:bg-[#1D2022] border-[#D4D4CC] dark:border-[#31353A]'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform duration-150 ${
            checked ? 'translate-x-6' : 'translate-x-1'
          }`}
        />
      </button>
    </div>
  );
}

const DEFAULT_FLOW_STATUS: FlowInputStatus = {
  configured: true,
  flowVersion: '3',
  screenId: 'QUERY_SCREEN',
  mode: 'in_chat_boxed',
  metaFlowConfigured: false,
  externalWebsiteRemoved: true,
  promptTtlMinutes: 5,
  plainReplyFallback: true,
};

const PRIVACY_SELECT_FIELDS: Array<{
  key: keyof PrivacyState;
  label: string;
  options: Array<{ value: string; label: string }>;
}> = [
  {
    key: 'last',
    label: 'Last Seen',
    options: [
      { value: 'all', label: 'Everyone' },
      { value: 'contacts', label: 'My Contacts' },
      { value: 'contact_blacklist', label: 'Contacts Except...' },
      { value: 'none', label: 'Nobody' },
    ],
  },
  {
    key: 'online',
    label: 'Online Visibility',
    options: [
      { value: 'all', label: 'Everyone' },
      { value: 'match_last_seen', label: 'Same as Last Seen' },
    ],
  },
  {
    key: 'profile',
    label: 'Profile Picture',
    options: [
      { value: 'all', label: 'Everyone' },
      { value: 'contacts', label: 'My Contacts' },
      { value: 'contact_blacklist', label: 'Contacts Except...' },
      { value: 'none', label: 'Nobody' },
    ],
  },
  {
    key: 'status',
    label: 'Status Updates',
    options: [
      { value: 'all', label: 'Everyone' },
      { value: 'contacts', label: 'My Contacts' },
      { value: 'contact_blacklist', label: 'Contacts Except...' },
      { value: 'none', label: 'Nobody' },
    ],
  },
  {
    key: 'groupadd',
    label: 'Who Can Add to Groups',
    options: [
      { value: 'all', label: 'Everyone' },
      { value: 'contacts', label: 'My Contacts' },
      { value: 'contact_blacklist', label: 'Contacts Except...' },
    ],
  },
  {
    key: 'readreceipts',
    label: 'Read Receipts',
    options: [
      { value: 'all', label: 'Enabled' },
      { value: 'none', label: 'Disabled' },
    ],
  },
  {
    key: 'calladd',
    label: 'Incoming Call Privacy',
    options: [
      { value: 'all', label: 'Everyone' },
      { value: 'known', label: 'Known Contacts Only' },
    ],
  },
  {
    key: 'messages',
    label: 'Direct Messages',
    options: [
      { value: 'all', label: 'Everyone' },
      { value: 'contacts', label: 'My Contacts' },
    ],
  },
];

const NAV_ITEMS: Array<{ id: StudioTab; label: string; desc: string; icon: typeof Sliders }> = [
  { id: 'overview', label: 'Overview & Bot', desc: 'Prefix, styles & toggles', icon: Sliders },
  { id: 'branding', label: 'Branding & Media', desc: 'Name, image & video', icon: Sparkles },
  { id: 'calls', label: 'Live Call Studio', desc: 'Swap media & record', icon: PhoneCall },
  { id: 'privacy', label: 'Privacy & Account', desc: 'Profile, cron & session', icon: Shield },
  { id: 'templates', label: 'Templates & Deploy', desc: 'GitHub repos & Vercel', icon: Globe },
  { id: 'cv', label: 'CV Styles', desc: 'Album cards & ZIP packs', icon: FileText },
];

export default function SettingsPage({
  token,
  cleanNumber,
  onAuthenticated,
  onLogout,
  onSessionWiped,
}: SettingsPageProps) {
  const [activeTab, setActiveTab] = useState<StudioTab>('calls');

  // Login form state
  const [loginPhone, setLoginPhone] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Loaded state
  const [loadingState, setLoadingState] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [profile, setProfile] = useState<ProfileState>({
    connected: false,
    userJid: null,
    phone: cleanNumber,
    name: cleanNumber ? `+${cleanNumber}` : 'WhatsApp Owner',
    avatarUrl: null,
    about: '',
  });
  const [profileNameInput, setProfileNameInput] = useState('');
  const [profileAboutInput, setProfileAboutInput] = useState('');

  const [botSettings, setBotSettings] = useState<BotSettingsState>({
    prefix: '.',
    alwaysOnline: false,
    autoRead: false,
    commandMode: 'public',
    antiCall: 'custom',
    buttonMode: true,
    buttonStyle: '2',
    callAutoRecord: true,
    videoCallUseSavedAudio: false,
  });
  const [flowInput, setFlowInput] = useState<FlowInputStatus>(DEFAULT_FLOW_STATUS);
  const [flowSchemaBusy, setFlowSchemaBusy] = useState(false);
  const [flowSchemaNotice, setFlowSchemaNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [autoReact, setAutoReact] = useState<AutoReactState>({
    statusReact: true,
    clientsMsgReact: false,
    everyMsgReact: false,
    statusCustomEmoji: '❤️',
    clientsCustomEmoji: '❤️',
    everyCustomEmoji: '❤️',
  });

  const [branding, setBranding] = useState<BrandingState>({
    botName: 'ZAID MD',
    ownerName: 'ZAID LTD.',
    caption: 'Powered By ZAID LTD.',
    menuCaption: '',
    autoStatusMsg: 'Viewed By ZAID MD — Powered By ZAID LTD.',
    menuMediaMode: 'both',
    menuTypewriter: true,
  });

  const [menuMedia, setMenuMedia] = useState<MenuMediaInfo>({
    hasCustomImage: false,
    imageName: null,
    imageMime: 'image/jpeg',
    imageSize: 0,
    hasDefaultImage: true,
    defaultImageName: 'default-menu.jpg',
    defaultImageSize: 0,
    hasCustomVideo: false,
    videoName: null,
    videoMime: 'video/mp4',
    videoSize: 0,
    hasDefaultVideo: false,
    defaultVideoName: 'default-menu.mp4',
    defaultVideoSize: 0,
    mediaMode: 'both',
    updatedAt: null,
  });

  const [privacy, setPrivacy] = useState<PrivacyState>({
    last: 'contacts',
    online: 'all',
    profile: 'all',
    status: 'contacts',
    groupadd: 'all',
    readreceipts: 'all',
    calladd: 'all',
    messages: 'all',
  });
  const [disappearingDuration, setDisappearingDuration] = useState<number>(0);
  const [disableLinkPreviews, setDisableLinkPreviews] = useState<boolean>(false);

  // Feedback states
  const [savingBot, setSavingBot] = useState(false);
  const [botMessage, setBotMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [savingBranding, setSavingBranding] = useState(false);
  const [brandingMessage, setBrandingMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [savingPrivacy, setSavingPrivacy] = useState(false);
  const [privacyMessage, setPrivacyMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Menu Media Studio state
  const [menuMediaVersion, setMenuMediaVersion] = useState<number>(1);
  const [menuImageFile, setMenuImageFile] = useState<File | null>(null);
  const [menuImagePreviewUrl, setMenuImagePreviewUrl] = useState<string | null>(null);
  const [menuVideoFile, setMenuVideoFile] = useState<File | null>(null);
  const [menuVideoPreviewUrl, setMenuVideoPreviewUrl] = useState<string | null>(null);
  const [uploadingMenuMedia, setUploadingMenuMedia] = useState(false);
  const [menuMediaMessage, setMenuMediaMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Profile pic / info
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [savingProfilePic, setSavingProfilePic] = useState(false);
  const [savingProfileInfo, setSavingProfileInfo] = useState(false);
  const [profileMessage, setProfileMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Cron & session wipe
  const [cronStatus, setCronStatus] = useState<CronStatusState | null>(null);
  const [runningCron, setRunningCron] = useState(false);
  const [cronMessage, setCronMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedCronUrl, setCopiedCronUrl] = useState(false);
  const [confirmWipeSession, setConfirmWipeSession] = useState(false);
  const [wipingSession, setWipingSession] = useState(false);
  const [wipeMessage, setWipeMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Live Call Studio state
  const [callState, setCallState] = useState<CallStateSnapshot>({
    activeCall: null,
    pendingIncoming: [],
    incomingMode: 'menu',
    antiCall: 'custom',
    autoRecordEnabled: true,
    videoCallUseSavedAudio: false,
    history: [],
  });
  const [callPhoneInput, setCallPhoneInput] = useState('');
  const [callTypeInput, setCallTypeInput] = useState<'video' | 'audio'>('video');
  const [callOrientation, setCallOrientation] = useState<'portrait' | 'auto' | 'landscape'>('portrait');
  const [callDurationSec, setCallDurationSec] = useState<number>(120);
  const [callMediaUrl, setCallMediaUrl] = useState('');
  const [callMediaFile, setCallMediaFile] = useState<File | null>(null);
  const [startingCall, setStartingCall] = useState(false);
  const [callActionBusy, setCallActionBusy] = useState(false);
  const [callFeedback, setCallFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [callElapsedSec, setCallElapsedSec] = useState(0);

  // Mid-call Live Media Changer state
  const [swapDrawerOpen, setSwapDrawerOpen] = useState(false);
  const [swapFile, setSwapFile] = useState<File | null>(null);
  const [swapUrl, setSwapUrl] = useState('');
  const [swapOrientation, setSwapOrientation] = useState<'auto' | 'portrait' | 'landscape'>('auto');
  const [swappingBusy, setSwappingBusy] = useState(false);
  const [swapFeedback, setSwapFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Custom Anti-Call Audio & Full HD Visual state
  const [customVoiceFile, setCustomVoiceFile] = useState<File | null>(null);
  const [savingCustomCallMedia, setSavingCustomCallMedia] = useState(false);
  const [customMediaFeedback, setCustomMediaFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [anticallVisualFile, setAnticallVisualFile] = useState<File | null>(null);
  const [anticallVisualPreviewUrl, setAnticallVisualPreviewUrl] = useState<string | null>(null);
  const [anticallVisualVersion, setAnticallVisualVersion] = useState<number>(1);
  const [savingAnticallVisual, setSavingAnticallVisual] = useState(false);
  const [anticallVisualFeedback, setAnticallVisualFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Live Peer Audio Playback (16kHz PCM SSE -> Web Audio API) + Browser Mic Talkback
  const [listenEnabled, setListenEnabled] = useState(true);
  const [speakerVolume, setSpeakerVolume] = useState(0.95);
  const [peerAudioLevel, setPeerAudioLevel] = useState(0);
  const [audioUnlocked, setAudioUnlocked] = useState(true);
  const [micActive, setMicActive] = useState(false);

  const playCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const listenEnabledRef = useRef<boolean>(true);
  const speakerVolRef = useRef<number>(0.95);
  const levelDecayRef = useRef<number | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const micProcRef = useRef<ScriptProcessorNode | null>(null);
  const customVoiceInputRef = useRef<HTMLInputElement | null>(null);
  const anticallVisualInputRef = useRef<HTMLInputElement | null>(null);
  const menuImageInputRef = useRef<HTMLInputElement | null>(null);
  const menuVideoInputRef = useRef<HTMLInputElement | null>(null);
  const swapFileInputRef = useRef<HTMLInputElement | null>(null);
  const callMediaInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    listenEnabledRef.current = listenEnabled;
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = listenEnabled ? speakerVolume : 0;
    }
  }, [listenEnabled, speakerVolume]);

  useEffect(() => {
    speakerVolRef.current = speakerVolume;
    if (gainNodeRef.current && listenEnabledRef.current) {
      gainNodeRef.current.gain.value = speakerVolume;
    }
  }, [speakerVolume]);

  const stopMicCapture = useCallback(
    async (notifyServer = true) => {
      if (micProcRef.current) {
        try {
          micProcRef.current.disconnect();
        } catch {
          // ignore
        }
        micProcRef.current = null;
      }
      if (micCtxRef.current) {
        try {
          await micCtxRef.current.close();
        } catch {
          // ignore
        }
        micCtxRef.current = null;
      }
      if (micStreamRef.current) {
        for (const track of micStreamRef.current.getTracks()) {
          track.stop();
        }
        micStreamRef.current = null;
      }
      setMicActive(false);
      if (notifyServer && token) {
        try {
          await fetch('/api/settings/call/action', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ action: 'mic_off' }),
          });
        } catch {
          // ignore
        }
      }
    },
    [token]
  );

  const unlockSpeakerAudio = useCallback(async () => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      if (!playCtxRef.current) {
        const ctx = new AudioCtx({ sampleRate: 16000 });
        const gain = ctx.createGain();
        gain.gain.value = listenEnabledRef.current ? speakerVolRef.current : 0;
        gain.connect(ctx.destination);
        playCtxRef.current = ctx;
        gainNodeRef.current = gain;
        nextPlayTimeRef.current = ctx.currentTime + 0.04;
      }
      if (playCtxRef.current.state === 'suspended') {
        await playCtxRef.current.resume();
      }
      setAudioUnlocked(playCtxRef.current.state === 'running');
      return playCtxRef.current;
    } catch {
      setAudioUnlocked(false);
      return null;
    }
  }, []);

  const schedulePeerPcmChunk = useCallback((pcmBase64: string, sampleRate: number, level: number) => {
    setPeerAudioLevel(Math.round(Math.min(1, Math.max(0, level)) * 100));
    if (levelDecayRef.current) {
      window.clearTimeout(levelDecayRef.current);
    }
    levelDecayRef.current = window.setTimeout(() => setPeerAudioLevel(0), 260);

    if (!listenEnabledRef.current || !pcmBase64) return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!playCtxRef.current) {
      try {
        const ctx = new AudioCtx({ sampleRate: sampleRate || 16000 });
        const gain = ctx.createGain();
        gain.gain.value = listenEnabledRef.current ? speakerVolRef.current : 0;
        gain.connect(ctx.destination);
        playCtxRef.current = ctx;
        gainNodeRef.current = gain;
        nextPlayTimeRef.current = ctx.currentTime + 0.04;
      } catch {
        return;
      }
    }

    const ctx = playCtxRef.current;
    if (!ctx || !gainNodeRef.current) return;
    if (ctx.state === 'suspended') {
      setAudioUnlocked(false);
      return;
    }
    setAudioUnlocked(true);

    try {
      const bin = window.atob(pcmBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
      }
      const view = new DataView(bytes.buffer);
      const samplesCount = Math.floor(bytes.byteLength / 2);
      if (samplesCount <= 0) return;

      const float32 = new Float32Array(samplesCount);
      for (let i = 0; i < samplesCount; i++) {
        float32[i] = view.getInt16(i * 2, true) / 32768;
      }

      const audioBuf = ctx.createBuffer(1, samplesCount, sampleRate || 16000);
      audioBuf.getChannelData(0).set(float32);

      const src = ctx.createBufferSource();
      src.buffer = audioBuf;
      src.connect(gainNodeRef.current);

      const now = ctx.currentTime;
      if (nextPlayTimeRef.current < now || nextPlayTimeRef.current - now > 0.35) {
        nextPlayTimeRef.current = now + 0.04;
      }
      src.start(nextPlayTimeRef.current);
      nextPlayTimeRef.current += audioBuf.duration;
    } catch {
      // Ignore malformed frame
    }
  }, []);

  const fetchCallState = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetch('/api/settings/call/state', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const data = await safeJson<CallStateSnapshot & { success?: boolean }>(res);
      if (data.success) {
        setCallState({
          activeCall: data.activeCall || null,
          pendingIncoming: data.pendingIncoming || [],
          incomingMode: data.incomingMode || 'menu',
          antiCall: data.antiCall || 'custom',
          autoRecordEnabled: typeof data.autoRecordEnabled === 'boolean' ? data.autoRecordEnabled : true,
          videoCallUseSavedAudio: typeof data.videoCallUseSavedAudio === 'boolean' ? data.videoCallUseSavedAudio : false,
          customCallMedia: data.customCallMedia,
          history: data.history || [],
        });
        if (typeof data.autoRecordEnabled === 'boolean' || typeof data.videoCallUseSavedAudio === 'boolean') {
          setBotSettings((prev) => ({
            ...prev,
            ...(typeof data.autoRecordEnabled === 'boolean' ? { callAutoRecord: data.autoRecordEnabled } : {}),
            ...(typeof data.videoCallUseSavedAudio === 'boolean' ? { videoCallUseSavedAudio: data.videoCallUseSavedAudio } : {}),
          }));
        }
      }
    } catch {
      // ignore poll failure
    }
  }, [token]);

  const fetchSettingsState = useCallback(async () => {
    if (!token) return;
    setLoadingState(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/settings/state', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        onLogout();
        return;
      }
      const data = await safeJson<SettingsApiResponse>(res);
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Could not load settings.');
      }
      setConnected(Boolean(data.connected));
      if (data.profile) {
        setProfile(data.profile);
        setProfileNameInput(data.profile.name || '');
        setProfileAboutInput(data.profile.about || '');
      }
      if (data.botSettings) {
        setBotSettings({
          ...data.botSettings,
          buttonMode: true,
          buttonStyle: '2',
          callAutoRecord: data.botSettings.callAutoRecord !== false,
          videoCallUseSavedAudio: Boolean(data.botSettings.videoCallUseSavedAudio),
        });
      }
      if (data.flowInput) {
        setFlowInput(data.flowInput);
      }
      if (data.branding) {
        setBranding({
          ...data.branding,
          menuTypewriter: data.branding.menuTypewriter !== false,
        });
      }
      if (data.menuMedia) {
        setMenuMedia(data.menuMedia);
        setMenuMediaVersion((v) => v + 1);
      }
      if (data.customCallMedia) {
        setCallState((prev) => ({ ...prev, customCallMedia: data.customCallMedia }));
        setAnticallVisualVersion((v) => v + 1);
      }
      if (data.autoReact) setAutoReact(data.autoReact);
      if (data.privacy) setPrivacy(data.privacy);
      if (typeof data.disappearingDuration === 'number') setDisappearingDuration(data.disappearingDuration);
      if (typeof data.disableLinkPreviews === 'boolean') setDisableLinkPreviews(data.disableLinkPreviews);
      if (data.cron) setCronStatus(data.cron);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load settings.');
    } finally {
      setLoadingState(false);
    }
  }, [token, onLogout]);

  useEffect(() => {
    if (token) {
      fetchSettingsState();
      fetchCallState();
    }
  }, [token, fetchSettingsState, fetchCallState]);

  useEffect(() => {
    if (!token) return;
    const es = new EventSource(`/api/settings/call/audio-stream?token=${encodeURIComponent(token)}`);
    const handleStateEvent = (evt: MessageEvent) => {
      try {
        const snap = JSON.parse(evt.data) as CallStateSnapshot;
        setCallState(snap);
        if (typeof snap.autoRecordEnabled === 'boolean' || typeof snap.videoCallUseSavedAudio === 'boolean') {
          setBotSettings((prev) => ({
            ...prev,
            ...(typeof snap.autoRecordEnabled === 'boolean' ? { callAutoRecord: snap.autoRecordEnabled } : {}),
            ...(typeof snap.videoCallUseSavedAudio === 'boolean' ? { videoCallUseSavedAudio: snap.videoCallUseSavedAudio } : {}),
          }));
        }
        if (!snap.activeCall && micActive) {
          stopMicCapture(false);
        }
      } catch {
        // ignore
      }
    };
    const handleAudioEvent = (evt: MessageEvent) => {
      try {
        const chunk = JSON.parse(evt.data) as {
          pcmBase64?: string;
          sampleRate?: number;
          level?: number;
        };
        if (chunk.pcmBase64) {
          schedulePeerPcmChunk(chunk.pcmBase64, chunk.sampleRate || 16000, chunk.level || 0);
        }
      } catch {
        // ignore
      }
    };
    es.addEventListener('state', handleStateEvent as EventListener);
    es.addEventListener('audio', handleAudioEvent as EventListener);
    return () => {
      es.close();
    };
  }, [token, micActive, schedulePeerPcmChunk, stopMicCapture]);

  useEffect(() => {
    if (!callState.activeCall) {
      setCallElapsedSec(0);
      setSwapDrawerOpen(false);
      return;
    }
    const base = callState.activeCall.connectedAt || callState.activeCall.startedAt;
    const tick = () => setCallElapsedSec(Math.max(0, Math.floor((Date.now() - base) / 1000)));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [callState.activeCall?.callId, callState.activeCall?.connectedAt, callState.activeCall?.startedAt]);

  // ── AUTH ──
  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setLoginError(null);
    setLoginLoading(true);
    try {
      const res = await fetch('/api/settings/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phoneNumber: loginPhone.trim(),
          password: loginPassword,
        }),
      });
      const data = await safeJson<{ success?: boolean; token?: string; cleanNumber?: string; error?: string }>(res);
      if (!res.ok || !data.success || !data.token) {
        throw new Error(data.error || 'Invalid credentials.');
      }
      onAuthenticated(data.token, data.cleanNumber || loginPhone.replace(/\D/g, ''));
      setLoginPassword('');
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setLoginLoading(false);
    }
  }

  // ── BOT CONFIG & BRANDING ──
  async function handleSaveBotSettings(e?: FormEvent) {
    e?.preventDefault();
    if (!token) return;
    setSavingBot(true);
    setBotMessage(null);
    try {
      const res = await fetch('/api/settings/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          ...botSettings,
          branding: { menuTypewriter: branding.menuTypewriter },
          autoReact,
        }),
      });
      const data = await safeJson<SettingsApiResponse>(res);
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to save bot settings.');
      if (data.botSettings) {
        setBotSettings({
          ...data.botSettings,
          buttonMode: true,
          buttonStyle: '2',
        });
      }
      if (data.flowInput) setFlowInput(data.flowInput);
      if (data.branding) setBranding(data.branding);
      if (data.autoReact) setAutoReact(data.autoReact);
      if (data.customCallMedia) setCallState((prev) => ({ ...prev, customCallMedia: data.customCallMedia }));
      setBotMessage({ type: 'ok', text: data.message || 'Bot settings saved.' });
    } catch (err) {
      setBotMessage({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save settings.' });
    } finally {
      setSavingBot(false);
    }
  }

  async function handleFlowSchemaAction(mode: 'copy' | 'download') {
    if (!token) return;
    setFlowSchemaBusy(true);
    setFlowSchemaNotice(null);
    try {
      const res = await fetch('/api/settings/flow-schema', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await safeJson<{
        success?: boolean;
        status?: FlowInputStatus;
        schema?: Record<string, unknown>;
        error?: string;
      }>(res);
      if (!res.ok || !data.success || !data.schema) {
        throw new Error(data.error || 'Could not load WhatsApp Flow JSON schema.');
      }
      if (data.status) setFlowInput(data.status);
      const formatted = JSON.stringify(data.schema, null, 2);
      if (mode === 'copy') {
        await navigator.clipboard.writeText(formatted);
        setFlowSchemaNotice({ type: 'ok', text: 'WhatsApp Flow v6 JSON copied to clipboard.' });
      } else {
        const blob = new Blob([formatted], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = 'zaid-whatsapp-flow-input.json';
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
        setFlowSchemaNotice({ type: 'ok', text: 'Downloaded zaid-whatsapp-flow-input.json.' });
      }
    } catch (err) {
      setFlowSchemaNotice({ type: 'err', text: err instanceof Error ? err.message : 'Flow schema action failed.' });
    } finally {
      setFlowSchemaBusy(false);
    }
  }

  async function handleSaveBranding(e?: FormEvent) {
    e?.preventDefault();
    if (!token) return;
    setSavingBranding(true);
    setBrandingMessage(null);
    try {
      const res = await fetch('/api/settings/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ branding }),
      });
      const data = await safeJson<SettingsApiResponse>(res);
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to save branding.');
      if (data.branding) setBranding(data.branding);
      if (data.menuMedia) setMenuMedia(data.menuMedia);
      setBrandingMessage({ type: 'ok', text: 'Branding, captions & animation settings saved live.' });
    } catch (err) {
      setBrandingMessage({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save branding.' });
    } finally {
      setSavingBranding(false);
    }
  }

  async function handleUploadMenuMedia() {
    if (!token || (!menuImageFile && !menuVideoFile)) {
      setMenuMediaMessage({ type: 'err', text: 'Select a Menu Cover Image or Menu Header Video first.' });
      return;
    }
    setUploadingMenuMedia(true);
    setMenuMediaMessage(null);
    try {
      const fd = new FormData();
      if (menuImageFile) fd.append('image', menuImageFile);
      if (menuVideoFile) fd.append('video', menuVideoFile);
      const res = await fetch('/api/settings/menu-media', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const data = await safeJson<SettingsApiResponse>(res);
      if (!res.ok || !data.success) throw new Error(data.error || 'Menu media upload failed.');
      if (data.menuMedia) setMenuMedia(data.menuMedia);
      setMenuMediaVersion((v) => v + 1);
      setMenuImageFile(null);
      setMenuVideoFile(null);
      if (menuImagePreviewUrl) {
        URL.revokeObjectURL(menuImagePreviewUrl);
        setMenuImagePreviewUrl(null);
      }
      if (menuVideoPreviewUrl) {
        URL.revokeObjectURL(menuVideoPreviewUrl);
        setMenuVideoPreviewUrl(null);
      }
      if (menuImageInputRef.current) menuImageInputRef.current.value = '';
      if (menuVideoInputRef.current) menuVideoInputRef.current.value = '';
      setMenuMediaMessage({ type: 'ok', text: data.message || 'Menu media uploaded.' });
    } catch (err) {
      setMenuMediaMessage({ type: 'err', text: err instanceof Error ? err.message : 'Upload failed.' });
    } finally {
      setUploadingMenuMedia(false);
    }
  }

  async function handleResetMenuMedia(kind: 'image' | 'video' | 'all') {
    if (!token) return;
    setUploadingMenuMedia(true);
    setMenuMediaMessage(null);
    try {
      const res = await fetch(`/api/settings/menu-media?kind=${encodeURIComponent(kind)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await safeJson<SettingsApiResponse>(res);
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to reset menu media.');
      if (data.menuMedia) setMenuMedia(data.menuMedia);
      setMenuMediaVersion((v) => v + 1);
      setMenuMediaMessage({ type: 'ok', text: data.message || 'Reset to default asset.' });
    } catch (err) {
      setMenuMediaMessage({ type: 'err', text: err instanceof Error ? err.message : 'Reset failed.' });
    } finally {
      setUploadingMenuMedia(false);
    }
  }

  // ── LIVE CALL STUDIO ──
  async function handleStartCall(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setStartingCall(true);
    setCallFeedback(null);
    try {
      await unlockSpeakerAudio();
      const fd = new FormData();
      fd.append('phoneNumber', callPhoneInput.trim());
      fd.append('isVideo', String(callTypeInput === 'video'));
      fd.append('durationSeconds', String(callDurationSec));
      fd.append('orientation', callOrientation);
      if (callMediaUrl.trim()) fd.append('mediaUrl', callMediaUrl.trim());
      if (callMediaFile) fd.append('media', callMediaFile);

      const res = await fetch('/api/settings/call/start', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const data = await safeJson<CallStateSnapshot & { success?: boolean; error?: string; message?: string }>(res);
      if (!res.ok || !data.success) throw new Error(data.error || 'Could not start call.');
      setCallState({
        activeCall: data.activeCall || null,
        pendingIncoming: data.pendingIncoming || [],
        incomingMode: data.incomingMode || callState.incomingMode,
        antiCall: data.antiCall || callState.antiCall,
        autoRecordEnabled: typeof data.autoRecordEnabled === 'boolean' ? data.autoRecordEnabled : callState.autoRecordEnabled,
        videoCallUseSavedAudio: typeof data.videoCallUseSavedAudio === 'boolean' ? data.videoCallUseSavedAudio : callState.videoCallUseSavedAudio,
        customCallMedia: data.customCallMedia || callState.customCallMedia,
        history: data.history || callState.history,
      });
      setCallFeedback({ type: 'ok', text: data.message || 'Call initiated.' });
    } catch (err) {
      setCallFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Call failed.' });
    } finally {
      setStartingCall(false);
    }
  }

  async function handleCallAction(action: string, extraPayload: Record<string, unknown> = {}) {
    if (!token) return;
    setCallActionBusy(true);
    setCallFeedback(null);
    try {
      if (action === 'mic_on') {
        await startMicTalkback();
        return;
      }
      if (action === 'mic_off') {
        await stopMicCapture(true);
        return;
      }
      const res = await fetch('/api/settings/call/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action, ...extraPayload }),
      });
      const data = await safeJson<CallStateSnapshot & { success?: boolean; error?: string }>(res);
      if (!res.ok || !data.success) throw new Error(data.error || 'Call action failed.');
      setCallState({
        activeCall: data.activeCall || null,
        pendingIncoming: data.pendingIncoming || [],
        incomingMode: data.incomingMode || callState.incomingMode,
        antiCall: data.antiCall || callState.antiCall,
        autoRecordEnabled: typeof data.autoRecordEnabled === 'boolean' ? data.autoRecordEnabled : callState.autoRecordEnabled,
        videoCallUseSavedAudio: typeof data.videoCallUseSavedAudio === 'boolean' ? data.videoCallUseSavedAudio : callState.videoCallUseSavedAudio,
        customCallMedia: data.customCallMedia || callState.customCallMedia,
        history: data.history || callState.history,
      });
      if (action === 'set_auto_record' && typeof extraPayload.enabled === 'boolean') {
        setBotSettings((prev) => ({ ...prev, callAutoRecord: extraPayload.enabled as boolean }));
      }
      if (action === 'set_video_audio_source' && typeof extraPayload.useSavedAudio === 'boolean') {
        setBotSettings((prev) => ({ ...prev, videoCallUseSavedAudio: extraPayload.useSavedAudio as boolean }));
      }
    } catch (err) {
      setCallFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Action failed.' });
    } finally {
      setCallActionBusy(false);
    }
  }

  async function handleSwapMediaLive(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    if (!swapFile && !swapUrl.trim()) {
      setSwapFeedback({ type: 'err', text: 'Choose a video, image, or audio file — or paste a media URL.' });
      return;
    }
    setSwappingBusy(true);
    setSwapFeedback(null);
    try {
      const fd = new FormData();
      if (swapFile) fd.append('media', swapFile);
      if (swapUrl.trim()) fd.append('mediaUrl', swapUrl.trim());
      fd.append('orientation', swapOrientation);
      const res = await fetch('/api/settings/call/change-media', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const data = await safeJson<CallStateSnapshot & { success?: boolean; error?: string; message?: string }>(res);
      if (!res.ok || !data.success) throw new Error(data.error || 'Could not swap media.');
      setCallState((prev) => ({
        ...prev,
        activeCall: data.activeCall || prev.activeCall,
      }));
      setSwapFile(null);
      setSwapUrl('');
      if (swapFileInputRef.current) swapFileInputRef.current.value = '';
      setSwapFeedback({ type: 'ok', text: data.message || 'Media swapped live!' });
    } catch (err) {
      setSwapFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Media swap failed.' });
    } finally {
      setSwappingBusy(false);
    }
  }

  async function startMicTalkback() {
    if (!token) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      await fetch('/api/settings/call/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: 'mic_on' }),
      });
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx({ sampleRate: 16000 });
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (event) => {
        const input = event.inputBuffer.getChannelData(0);
        const pcm = new Int16Array(input.length);
        for (let i = 0; i < input.length; i++) {
          const s = Math.max(-1, Math.min(1, input[i]));
          pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
        }
        const bytes = new Uint8Array(pcm.buffer);
        let bin = '';
        for (let i = 0; i < bytes.byteLength; i++) bin += String.fromCharCode(bytes[i]);
        fetch('/api/settings/call/talk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ pcmBase64: window.btoa(bin) }),
        }).catch(() => {});
      };
      source.connect(processor);
      processor.connect(ctx.destination);
      micCtxRef.current = ctx;
      micProcRef.current = processor;
      setMicActive(true);
    } catch (err) {
      await stopMicCapture(false);
      setCallFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Microphone access denied.' });
    }
  }

  async function handleSaveCustomCallAudio() {
    if (!token || !customVoiceFile) {
      setCustomMediaFeedback({ type: 'err', text: 'Select an audio or video file first.' });
      return;
    }
    setSavingCustomCallMedia(true);
    setCustomMediaFeedback(null);
    try {
      const fd = new FormData();
      fd.append('voice', customVoiceFile);
      fd.append('enableCustomMode', 'true');
      const res = await fetch('/api/settings/call/custom-media', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const data = await safeJson<{
        success?: boolean;
        customCallMedia?: CustomCallMediaInfo;
        antiCall?: BotSettingsState['antiCall'];
        message?: string;
        error?: string;
      }>(res);
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to save custom audio.');
      if (data.customCallMedia) setCallState((prev) => ({ ...prev, customCallMedia: data.customCallMedia }));
      if (data.antiCall) setBotSettings((prev) => ({ ...prev, antiCall: data.antiCall as BotSettingsState['antiCall'] }));
      setCustomVoiceFile(null);
      if (customVoiceInputRef.current) customVoiceInputRef.current.value = '';
      setCustomMediaFeedback({ type: 'ok', text: data.message || 'Custom anti-call audio saved.' });
    } catch (err) {
      setCustomMediaFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Save failed.' });
    } finally {
      setSavingCustomCallMedia(false);
    }
  }

  async function handleClearCustomCallAudio() {
    if (!token) return;
    setSavingCustomCallMedia(true);
    setCustomMediaFeedback(null);
    try {
      const res = await fetch('/api/settings/call/custom-media?kind=voice', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await safeJson<{ success?: boolean; customCallMedia?: CustomCallMediaInfo; message?: string; error?: string }>(res);
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to clear custom audio.');
      if (data.customCallMedia) setCallState((prev) => ({ ...prev, customCallMedia: data.customCallMedia }));
      setCustomMediaFeedback({ type: 'ok', text: data.message || 'Cleared custom audio.' });
    } catch (err) {
      setCustomMediaFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Clear failed.' });
    } finally {
      setSavingCustomCallMedia(false);
    }
  }

  async function handleUploadAnticallVisual() {
    if (!token || !anticallVisualFile) {
      setAnticallVisualFeedback({ type: 'err', text: 'Select a portrait image or video file first.' });
      return;
    }
    setSavingAnticallVisual(true);
    setAnticallVisualFeedback(null);
    try {
      const fd = new FormData();
      fd.append('visual', anticallVisualFile);
      const res = await fetch('/api/settings/call/anticall-visual', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const data = await safeJson<{ success?: boolean; customCallMedia?: CustomCallMediaInfo; message?: string; error?: string }>(res);
      if (!res.ok || !data.success) throw new Error(data.error || 'Upload failed.');
      if (data.customCallMedia) setCallState((prev) => ({ ...prev, customCallMedia: data.customCallMedia }));
      setAnticallVisualVersion((v) => v + 1);
      setAnticallVisualFile(null);
      if (anticallVisualPreviewUrl) {
        URL.revokeObjectURL(anticallVisualPreviewUrl);
        setAnticallVisualPreviewUrl(null);
      }
      if (anticallVisualInputRef.current) anticallVisualInputRef.current.value = '';
      setAnticallVisualFeedback({ type: 'ok', text: data.message || 'Anti-call custom video loop updated.' });
    } catch (err) {
      setAnticallVisualFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Upload failed.' });
    } finally {
      setSavingAnticallVisual(false);
    }
  }

  async function handleResetAnticallVisual() {
    if (!token) return;
    setSavingAnticallVisual(true);
    setAnticallVisualFeedback(null);
    try {
      const res = await fetch('/api/settings/call/anticall-visual', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await safeJson<{ success?: boolean; customCallMedia?: CustomCallMediaInfo; message?: string; error?: string }>(res);
      if (!res.ok || !data.success) throw new Error(data.error || 'Reset failed.');
      if (data.customCallMedia) setCallState((prev) => ({ ...prev, customCallMedia: data.customCallMedia }));
      setAnticallVisualVersion((v) => v + 1);
      setAnticallVisualFeedback({ type: 'ok', text: data.message || 'Reset to default Full HD portrait image.' });
    } catch (err) {
      setAnticallVisualFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Reset failed.' });
    } finally {
      setSavingAnticallVisual(false);
    }
  }

  // ── PROFILE, PRIVACY, CRON & SESSION ──
  async function handleUploadProfilePic() {
    if (!token || !selectedFile) return;
    setSavingProfilePic(true);
    setProfileMessage(null);
    try {
      const fd = new FormData();
      fd.append('image', selectedFile);
      const res = await fetch('/api/settings/profile-pic', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const data = await safeJson<SettingsApiResponse>(res);
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to update profile picture.');
      if (data.profile) setProfile(data.profile);
      setSelectedFile(null);
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        setPreviewUrl(null);
      }
      setProfileMessage({ type: 'ok', text: data.message || 'Profile picture updated.' });
    } catch (err) {
      setProfileMessage({ type: 'err', text: err instanceof Error ? err.message : 'Upload failed.' });
    } finally {
      setSavingProfilePic(false);
    }
  }

  async function handleRemoveProfilePic() {
    if (!token) return;
    setSavingProfilePic(true);
    setProfileMessage(null);
    try {
      const res = await fetch('/api/settings/profile-pic', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await safeJson<SettingsApiResponse>(res);
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to remove picture.');
      if (data.profile) setProfile(data.profile);
      setProfileMessage({ type: 'ok', text: 'Profile picture removed.' });
    } catch (err) {
      setProfileMessage({ type: 'err', text: err instanceof Error ? err.message : 'Remove failed.' });
    } finally {
      setSavingProfilePic(false);
    }
  }

  async function handleSaveProfileInfo(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setSavingProfileInfo(true);
    setProfileMessage(null);
    try {
      const res = await fetch('/api/settings/profile-info', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: profileNameInput, about: profileAboutInput }),
      });
      const data = await safeJson<SettingsApiResponse>(res);
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to update profile info.');
      if (data.profile) setProfile(data.profile);
      setProfileMessage({ type: 'ok', text: 'WhatsApp profile info updated.' });
    } catch (err) {
      setProfileMessage({ type: 'err', text: err instanceof Error ? err.message : 'Update failed.' });
    } finally {
      setSavingProfileInfo(false);
    }
  }

  async function handleSavePrivacy(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setSavingPrivacy(true);
    setPrivacyMessage(null);
    try {
      const res = await fetch('/api/settings/privacy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ ...privacy, disappearingDuration, disableLinkPreviews }),
      });
      const data = await safeJson<SettingsApiResponse>(res);
      if (!res.ok || !data.success) throw new Error(data.error || 'Failed to update privacy.');
      if (data.privacy) setPrivacy(data.privacy);
      setPrivacyMessage({ type: 'ok', text: data.message || 'Privacy updated live.' });
    } catch (err) {
      setPrivacyMessage({ type: 'err', text: err instanceof Error ? err.message : 'Privacy update failed.' });
    } finally {
      setSavingPrivacy(false);
    }
  }

  async function handleRunCron() {
    if (!token) return;
    setRunningCron(true);
    setCronMessage(null);
    try {
      const res = await fetch('/api/settings/cron/run', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await safeJson<{ success?: boolean; cron?: CronStatusState; message?: string; error?: string }>(res);
      if (!res.ok || !data.success) throw new Error(data.error || 'Keep-alive run failed.');
      if (data.cron) setCronStatus(data.cron);
      setCronMessage({ type: 'ok', text: data.message || 'Keep-alive check completed.' });
    } catch (err) {
      setCronMessage({ type: 'err', text: err instanceof Error ? err.message : 'Keep-alive failed.' });
    } finally {
      setRunningCron(false);
    }
  }

  async function handleWipeSession() {
    if (!token) return;
    setWipingSession(true);
    setWipeMessage(null);
    try {
      const res = await fetch('/api/settings/wipe-session', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await safeJson<{ success?: boolean; cleanNumber?: string; message?: string; error?: string }>(res);
      if (!res.ok || !data.success) throw new Error(data.error || 'Session wipe failed.');
      if (data.cleanNumber && onSessionWiped) onSessionWiped(data.cleanNumber);
      onLogout();
    } catch (err) {
      setWipeMessage({ type: 'err', text: err instanceof Error ? err.message : 'Wipe failed.' });
    } finally {
      setWipingSession(false);
    }
  }

  // ── LOGIN SCREEN ──
  if (!token) {
    return (
      <div className="w-full max-w-4xl mx-auto py-8 sm:py-14">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
          className="studio-glass-card rounded-3xl overflow-hidden grid grid-cols-1 md:grid-cols-12"
        >
          {/* Architectural Obsidian Artwork Column */}
          <div className="hidden md:flex md:col-span-5 relative bg-[#EFEFEB] dark:bg-[#0E0F10] min-h-[460px] flex-col justify-end p-7 overflow-hidden">
            <img
              src="/src/assets/images/studio_login_backdrop_1797633227379.jpg"
              alt=""
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover opacity-80"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#060a0e] via-[#060a0e]/45 to-transparent" />
            <div className="relative space-y-2.5">
              <p className="text-xs font-medium tracking-[0.06em] text-[#0B593B] dark:text-[#5FD1A2]">
                Owner Console
              </p>
              <h2 className="font-display text-2xl font-semibold tracking-tight text-[#141413] dark:text-[#F2F2EE] leading-tight">
                Full control over calls, menus, and privacy.
              </h2>
              <p className="text-xs text-[#3F3F3B] dark:text-[#CFCFC8] leading-relaxed">
                Manage dual image &amp; video menus, live mid-call swaps, and private self-DM recordings.
              </p>
            </div>
          </div>

          {/* Frosted Sign-In Form */}
          <div className="md:col-span-7 p-6 sm:p-10 flex flex-col justify-center space-y-6">
            <div className="space-y-2 border-b border-[#E3E3DD] dark:border-[#272A2D] pb-5">
              <div className="w-10 h-10 rounded-xl bg-[#E8F3EE] dark:bg-emerald-500/15 border border-[#0E6B47]/30 dark:border-emerald-500/35 flex items-center justify-center text-[#0B593B] dark:text-[#5FD1A2]">
                <Lock className="w-4 h-4" aria-hidden="true" />
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-[#141413] dark:text-[#F2F2EE] pt-1">
                Owner Studio Sign In
              </h1>
              <p className="text-xs text-[#5C5C56] dark:text-[#9E9E98] leading-relaxed">
                Enter your linked WhatsApp number and Settings password to unlock your live dashboard.
              </p>
            </div>

            <form onSubmit={handleLogin} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="settings-phone" className="block text-xs font-medium text-[#42423E] dark:text-[#C8C8C1]">
                  WhatsApp Number
                </label>
                <div className="relative">
                  <Smartphone className="w-4 h-4 text-[#6E6E68] dark:text-[#8C8C86] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                  <input
                    id="settings-phone"
                    type="tel"
                    required
                    value={loginPhone}
                    onChange={(e) => setLoginPhone(e.target.value)}
                    placeholder="03299931199 or +923299931199"
                    className="w-full h-11 pl-10 pr-4 studio-well rounded-xl text-sm font-mono text-[#141413] dark:text-[#F2F2EE] placeholder:text-[#8E8E86] dark:placeholder:text-[#6B6E73] focus:outline-none focus:border-emerald-500/80 transition-colors"
                  />
                </div>
                <p className="text-xs text-[#6E6E68] dark:text-[#8C8C86]">
                  Restricted to authorized owner number <span className="font-mono tabular-nums">+923299931199</span>.
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="settings-pass" className="block text-xs font-medium text-[#42423E] dark:text-[#C8C8C1]">
                  Settings Password
                </label>
                <div className="relative">
                  <input
                    id="settings-pass"
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Enter password (from .settings in DM)"
                    className="w-full h-11 pl-3.5 pr-11 studio-well rounded-xl text-sm text-[#141413] dark:text-[#F2F2EE] placeholder:text-[#8E8E86] dark:placeholder:text-[#6B6E73] focus:outline-none focus:border-emerald-500/80 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((p) => !p)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5C5C56] dark:text-[#9E9E98] hover:text-[#141413] dark:hover:text-[#F2F2EE] transition-colors"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {loginError && <Notice msg={{ type: 'err', text: loginError }} />}

              <button
                type="submit"
                disabled={loginLoading}
                className="w-full h-11 studio-btn-primary disabled:opacity-60 text-white text-sm font-semibold rounded-xl inline-flex items-center justify-center gap-2 whitespace-nowrap"
              >
                {loginLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Verifying...</span>
                  </>
                ) : (
                  <span>Unlock Owner Studio</span>
                )}
              </button>
            </form>
          </div>
        </motion.div>
      </div>
    );
  }

  const activeCall = callState.activeCall;
  const customMedia = callState.customCallMedia;
  const menuImageSrc =
    menuImagePreviewUrl ||
    `/api/settings/menu-media/image?token=${encodeURIComponent(token)}&v=${menuMediaVersion}`;
  const menuVideoSrc =
    menuVideoPreviewUrl ||
    (menuMedia.hasCustomVideo || menuMedia.hasDefaultVideo
      ? `/api/settings/menu-media/video?token=${encodeURIComponent(token)}&v=${menuMediaVersion}`
      : null);
  const anticallVisualSrc =
    anticallVisualPreviewUrl ||
    `/api/settings/call/anticall-visual?token=${encodeURIComponent(token)}&v=${anticallVisualVersion}`;
  const showAnticallVideoPreview = anticallVisualFile
    ? anticallVisualFile.type.startsWith('video/')
    : customMedia?.visualKind === 'video';

  return (
    <div className="w-full space-y-6">
      {/* Sticky Studio Session Header */}
      <div className="studio-surface rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          {profile.avatarUrl ? (
            <img
              src={profile.avatarUrl}
              alt={profile.name || 'Owner'}
              referrerPolicy="no-referrer"
              className="w-11 h-11 rounded-xl object-cover border border-[#D4D4CC] dark:border-[#31353A] shrink-0"
            />
          ) : (
            <div className="w-11 h-11 rounded-xl studio-well flex items-center justify-center text-[#5C5C56] dark:text-[#9E9E98] shrink-0">
              <User className="w-5 h-5" aria-hidden="true" />
            </div>
          )}
          <div className="min-w-0 space-y-0.5">
            <h1 className="font-display text-lg sm:text-xl font-semibold text-[#141413] dark:text-[#F2F2EE] truncate tracking-tight">
              {profile.name || branding.botName}
            </h1>
            <p className="text-xs text-[#5C5C56] dark:text-[#9E9E98] font-mono truncate">
              +{cleanNumber || profile.phone || '—'} ·{' '}
              <span className={connected ? 'text-[#0B593B] dark:text-[#5FD1A2]' : 'text-amber-700 dark:text-amber-300'}>
                {connected ? 'Connected' : 'Offline'}
              </span>
              {activeCall ? ' · Call Live' : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              fetchSettingsState();
              fetchCallState();
            }}
            disabled={loadingState}
            className="h-9 px-3 studio-well hover:border-[#C9C9C0] dark:border-[#3E4349] text-xs font-medium text-[#262624] dark:text-[#E5E5DF] rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingState ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Sync</span>
          </button>
          <button
            type="button"
            onClick={() => {
              stopMicCapture(false);
              onLogout();
            }}
            className="h-9 px-3 bg-red-50 dark:bg-red-950/35 hover:bg-red-100 dark:bg-red-900/45 border border-red-200 dark:border-red-800/60 text-xs font-medium text-red-800 dark:text-red-200 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>

      {loadError && <Notice msg={{ type: 'err', text: loadError }} />}

      {/* Mobile Horizontal Tab Rail */}
      <div className="lg:hidden overflow-x-auto pb-1 -mx-1 px-1">
        <div className="flex items-center gap-2 min-w-max">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative isolate h-9 px-3.5 rounded-xl text-xs font-medium transition-colors inline-flex items-center gap-1.5 whitespace-nowrap border ${
                  active
                    ? 'border-emerald-500/50 text-[#095236] dark:text-[#86E0BB]'
                    : 'bg-white dark:bg-[#151718] border-[#E3E3DD] dark:border-[#272A2D] text-[#5C5C56] dark:text-[#9E9E98] hover:text-[#141413] dark:hover:text-[#F2F2EE]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="studio-mobile-tab"
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                    className="absolute inset-0 rounded-xl bg-[#E8F3EE] dark:bg-emerald-500/15 pointer-events-none"
                  />
                )}
                <Icon className="relative z-10 w-3.5 h-3.5" aria-hidden="true" />
                <span className="relative z-10">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Desktop Sidebar + Active Workspace Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <aside className="hidden lg:block lg:col-span-3 space-y-3 lg:sticky lg:top-24">
          <nav className="studio-surface rounded-2xl p-2 space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative isolate w-full text-left px-3.5 py-3 rounded-xl transition-colors flex items-start gap-3 ${
                    active ? 'text-[#141413] dark:text-[#F2F2EE]' : 'text-[#5C5C56] dark:text-[#9E9E98] hover:text-[#141413] dark:hover:text-[#F2F2EE]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="studio-desktop-tab"
                      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                      className="absolute inset-0 rounded-xl bg-[#E8F3EE] dark:bg-emerald-500/15 border border-[#0E6B47]/30 dark:border-emerald-500/35 pointer-events-none"
                    />
                  )}
                  <Icon
                    className={`relative z-10 w-4 h-4 mt-0.5 shrink-0 transition-colors ${active ? 'text-[#0B593B] dark:text-[#5FD1A2]' : 'text-[#6E6E68] dark:text-[#8C8C86]'}`}
                    aria-hidden="true"
                  />
                  <div className="relative z-10 min-w-0">
                    <p className="text-sm font-medium leading-tight">{item.label}</p>
                    <p className="text-[11px] text-[#6E6E68] dark:text-[#8C8C86] mt-0.5 truncate">{item.desc}</p>
                  </div>
                </button>
              );
            })}
          </nav>

          {/* Compact Recording & Animation Summary */}
          <div className="studio-surface rounded-2xl p-4 space-y-3 text-xs">
            <p className="text-[11px] font-medium text-[#5C5C56] dark:text-[#9E9E98] border-b border-[#E3E3DD] dark:border-[#272A2D] pb-2">
              Active Automation
            </p>
            <div className="flex items-center justify-between text-[#42423E] dark:text-[#C8C8C1]">
              <span>Menu Animation</span>
              <span className="font-mono text-[#141413] dark:text-[#F2F2EE]">
                {branding.menuTypewriter ? 'Typewriter' : 'Instant'}
              </span>
            </div>
            <div className="flex items-center justify-between text-[#42423E] dark:text-[#C8C8C1]">
              <span>Call Recording</span>
              <span className="font-mono text-[#141413] dark:text-[#F2F2EE]">
                {botSettings.callAutoRecord ? 'Self-DM + Purge' : 'Paused'}
              </span>
            </div>
            <div className="flex items-center justify-between text-[#42423E] dark:text-[#C8C8C1]">
              <span>Menu Theme</span>
              <span className="font-mono text-[#141413] dark:text-[#F2F2EE]">Selector Only</span>
            </div>
            <div className="flex items-center justify-between text-[#42423E] dark:text-[#C8C8C1]">
              <span>Input Prompts</span>
              <span className="font-mono text-emerald-600 dark:text-emerald-400">
                {flowInput.metaFlowConfigured ? 'Meta + Boxed' : 'In-Chat Boxed'}
              </span>
            </div>
          </div>
        </aside>

        {/* Workspace Content */}
        <div className="lg:col-span-9 space-y-6">
          <AnimatePresence mode="wait">
          {/* ══════════ WORKSPACE 1: OVERVIEW & BOT ══════════ */}
          {activeTab === 'overview' && (
            <motion.form
              key="tab-overview"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              onSubmit={handleSaveBotSettings}
              className="space-y-6"
            >
              <div className="studio-surface rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E3E3DD] dark:border-[#272A2D] pb-4">
                  <div className="space-y-0.5">
                    <h2 className="text-base font-semibold text-[#141413] dark:text-[#F2F2EE]">Core Bot Controls</h2>
                    <p className="text-xs text-[#5C5C56] dark:text-[#9E9E98]">
                      Changes apply live to your connected WhatsApp session without restarting.
                    </p>
                  </div>
                  <button
                    type="submit"
                    disabled={savingBot}
                    className="h-9 px-4 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {savingBot ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    <span>Save Controls</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <label htmlFor="bot-prefix" className="block text-xs font-medium text-[#42423E] dark:text-[#C8C8C1]">
                      Command Prefix
                    </label>
                    <input
                      id="bot-prefix"
                      type="text"
                      maxLength={5}
                      value={botSettings.prefix}
                      onChange={(e) => setBotSettings((p) => ({ ...p, prefix: e.target.value }))}
                      className="w-full h-10 px-3 studio-well rounded-lg text-sm font-mono text-[#141413] dark:text-[#F2F2EE] focus:outline-none focus:border-emerald-500/80"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="cmd-mode" className="block text-xs font-medium text-[#42423E] dark:text-[#C8C8C1]">
                      Command Access
                    </label>
                    <select
                      id="cmd-mode"
                      value={botSettings.commandMode}
                      onChange={(e) =>
                        setBotSettings((p) => ({
                          ...p,
                          commandMode: e.target.value === 'private' ? 'private' : 'public',
                        }))
                      }
                      className="w-full h-10 px-3 studio-well rounded-lg text-sm text-[#141413] dark:text-[#F2F2EE] focus:outline-none focus:border-emerald-500/80"
                    >
                      <option value="public">Public (Everyone)</option>
                      <option value="private">Private (Owner Only)</option>
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="anticall-mode" className="block text-xs font-medium text-[#42423E] dark:text-[#C8C8C1]">
                      Incoming Anti-Call Guard
                    </label>
                    <select
                      id="anticall-mode"
                      value={botSettings.antiCall}
                      onChange={(e) =>
                        setBotSettings((p) => ({
                          ...p,
                          antiCall: e.target.value as BotSettingsState['antiCall'],
                        }))
                      }
                      className="w-full h-10 px-3 studio-well rounded-lg text-sm text-[#141413] dark:text-[#F2F2EE] focus:outline-none focus:border-emerald-500/80"
                    >
                      <option value="custom">Custom Auto-Answer (Video/Audio)</option>
                      <option value="decline">Auto-Decline Silently</option>
                      <option value="block">Auto-Decline &amp; Block</option>
                      <option value="off">Off (Use Incoming Mode)</option>
                    </select>
                  </div>
                </div>

                {/* Unified Selector-Only Menu & Native Flow Popup Input */}
                <div className="space-y-3 pt-2">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="p-4 rounded-xl border border-emerald-500/40 bg-[#E8F3EE] dark:bg-emerald-500/10 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-[#141413] dark:text-[#F2F2EE]">Selector-Only Menu Theme</p>
                        <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300">Active</span>
                      </div>
                      <p className="text-[11px] text-[#42423E] dark:text-[#C8C8C1]">
                        All bot menus and category drawers use the native WhatsApp <span className="font-mono">single_select</span> selector. Media search results (.yts, .xnxx, .sim) keep swipeable albums.
                      </p>
                    </div>

                    <div className="p-4 rounded-xl studio-well space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-[#141413] dark:text-[#F2F2EE]">In-Chat Boxed Input Prompt</p>
                        <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                          {flowInput.metaFlowConfigured ? 'Meta Flow Active' : 'Ready · In-Chat'}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#5C5C56] dark:text-[#9E9E98]">
                        Empty media commands stay inside WhatsApp with a boxed prompt card, a Cancel button, and a 5-minute expiry. Group chats require quoting the boxed card.
                      </p>
                      <p className="text-[11px] text-[#5C5C56] dark:text-[#9E9E98] tabular-nums">
                        In-Chat Boxed Input · No External Website · Optional Meta Flow (Send Answer)
                      </p>
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={flowSchemaBusy}
                          onClick={() => handleFlowSchemaAction('copy')}
                          className="h-8 px-3 rounded-lg bg-[#141413] dark:bg-[#F2F2EE] text-white dark:text-[#141413] text-[11px] font-semibold inline-flex items-center gap-1.5 hover:opacity-90 disabled:opacity-60 transition-opacity whitespace-nowrap shrink-0"
                        >
                          {flowSchemaBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>Copy Meta Flow JSON</span>
                        </button>
                        <button
                          type="button"
                          disabled={flowSchemaBusy}
                          onClick={() => handleFlowSchemaAction('download')}
                          className="h-8 px-3 rounded-lg border border-[#D4D4CC] dark:border-[#34383D] text-[#141413] dark:text-[#F2F2EE] text-[11px] font-medium inline-flex items-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Download JSON</span>
                        </button>
                      </div>
                      <Notice msg={flowSchemaNotice} />
                    </div>
                  </div>
                </div>

                <div className="border-t border-[#E3E3DD] dark:border-[#272A2D] pt-2">
                  <ToggleRow
                    id="toggle-typewriter"
                    checked={branding.menuTypewriter}
                    onChange={(v) => setBranding((p) => ({ ...p, menuTypewriter: v }))}
                    label="Rich Sheet Typewriter Animation"
                    hint="Play a quick animated typing reveal before delivering .metamenu, .richsheet, and .codesheet messages."
                  />
                  <ToggleRow
                    id="toggle-autorecord"
                    checked={botSettings.callAutoRecord}
                    onChange={(v) => setBotSettings((p) => ({ ...p, callAutoRecord: v }))}
                    label="Auto-Record Other Person Only"
                    hint="Records strictly the caller's audio and video (never your voice or video), sends MP4 or MP3 to your self-DM, and deletes server copies."
                  />
                  <ToggleRow
                    id="toggle-video-saved-audio"
                    checked={botSettings.videoCallUseSavedAudio}
                    onChange={(v) => setBotSettings((p) => ({ ...p, videoCallUseSavedAudio: v }))}
                    label="Use Saved Audio on Video Calls"
                    hint="Off by default so video calls play the video's own built-in voice. Turn on to override video calls with your saved Anti-Call audio."
                  />
                  <ToggleRow
                    id="toggle-online"
                    checked={botSettings.alwaysOnline}
                    onChange={(v) => setBotSettings((p) => ({ ...p, alwaysOnline: v }))}
                    label="Always Online Presence"
                    hint="Keep WhatsApp showing your bot session as available."
                  />
                  <ToggleRow
                    id="toggle-autoread"
                    checked={botSettings.autoRead}
                    onChange={(v) => setBotSettings((p) => ({ ...p, autoRead: v }))}
                    label="Auto Read Messages"
                    hint="Automatically mark incoming chats with blue ticks."
                  />
                </div>

                <Notice msg={botMessage} />
              </div>

              {/* Auto React */}
              <div className="studio-surface rounded-2xl p-5 sm:p-6 space-y-4">
                <h2 className="text-base font-semibold text-[#141413] dark:text-[#F2F2EE]">Auto Reactions</h2>
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center border-b border-[#E3E3DD] dark:border-[#272A2D] pb-3">
                    <div className="sm:col-span-9">
                      <ToggleRow
                        id="ar-status"
                        checked={autoReact.statusReact}
                        onChange={(v) => setAutoReact((p) => ({ ...p, statusReact: v }))}
                        label="Status Updates Auto-React"
                        hint="React automatically when viewing WhatsApp statuses."
                      />
                    </div>
                    <input
                      type="text"
                      value={autoReact.statusCustomEmoji}
                      onChange={(e) => setAutoReact((p) => ({ ...p, statusCustomEmoji: e.target.value }))}
                      aria-label="Status reaction emoji"
                      className="sm:col-span-3 h-10 px-3 studio-well rounded-lg text-center text-sm text-[#141413] dark:text-[#F2F2EE]"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center border-b border-[#E3E3DD] dark:border-[#272A2D] pb-3">
                    <div className="sm:col-span-9">
                      <ToggleRow
                        id="ar-clients"
                        checked={autoReact.clientsMsgReact}
                        onChange={(v) => setAutoReact((p) => ({ ...p, clientsMsgReact: v }))}
                        label="Client Messages Auto-React"
                        hint="React to direct incoming messages from contacts."
                      />
                    </div>
                    <input
                      type="text"
                      value={autoReact.clientsCustomEmoji}
                      onChange={(e) => setAutoReact((p) => ({ ...p, clientsCustomEmoji: e.target.value }))}
                      aria-label="Client message reaction emoji"
                      className="sm:col-span-3 h-10 px-3 studio-well rounded-lg text-center text-sm text-[#141413] dark:text-[#F2F2EE]"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                    <div className="sm:col-span-9">
                      <ToggleRow
                        id="ar-every"
                        checked={autoReact.everyMsgReact}
                        onChange={(v) => setAutoReact((p) => ({ ...p, everyMsgReact: v }))}
                        label="Every Message Auto-React"
                        hint="React to all messages across chats and groups."
                      />
                    </div>
                    <input
                      type="text"
                      value={autoReact.everyCustomEmoji}
                      onChange={(e) => setAutoReact((p) => ({ ...p, everyCustomEmoji: e.target.value }))}
                      aria-label="Every message reaction emoji"
                      className="sm:col-span-3 h-10 px-3 studio-well rounded-lg text-center text-sm text-[#141413] dark:text-[#F2F2EE]"
                    />
                  </div>
                </div>
              </div>
            </motion.form>
          )}

          {/* ══════════ WORKSPACE 2: BRANDING & MENU MEDIA ══════════ */}
          {activeTab === 'branding' && (
            <motion.div
              key="tab-branding"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              className="space-y-6"
            >
              <form onSubmit={handleSaveBranding} className="studio-surface rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E3E3DD] dark:border-[#272A2D] pb-4">
                  <div className="space-y-0.5">
                    <h2 className="text-base font-semibold text-[#141413] dark:text-[#F2F2EE]">Bot Identity &amp; Captions</h2>
                    <p className="text-xs text-[#5C5C56] dark:text-[#9E9E98]">
                      Applied live across menus, rich sheets, carousels, and auto-media captions.
                    </p>
                  </div>
                  <button
                    type="submit"
                    disabled={savingBranding}
                    className="h-9 px-4 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {savingBranding ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    <span>Save Branding</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label htmlFor="brand-name" className="block text-xs font-medium text-[#42423E] dark:text-[#C8C8C1]">
                      Bot Name
                    </label>
                    <input
                      id="brand-name"
                      type="text"
                      value={branding.botName}
                      onChange={(e) => setBranding((p) => ({ ...p, botName: e.target.value }))}
                      className="w-full h-10 px-3 studio-well rounded-lg text-sm text-[#141413] dark:text-[#F2F2EE] focus:outline-none focus:border-emerald-500/80"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="brand-owner" className="block text-xs font-medium text-[#42423E] dark:text-[#C8C8C1]">
                      Owner / Brand Title
                    </label>
                    <input
                      id="brand-owner"
                      type="text"
                      value={branding.ownerName}
                      onChange={(e) => setBranding((p) => ({ ...p, ownerName: e.target.value }))}
                      className="w-full h-10 px-3 studio-well rounded-lg text-sm text-[#141413] dark:text-[#F2F2EE] focus:outline-none focus:border-emerald-500/80"
                    />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <label htmlFor="brand-caption" className="block text-xs font-medium text-[#42423E] dark:text-[#C8C8C1]">
                      Footer &amp; Auto-Media Caption
                    </label>
                    <input
                      id="brand-caption"
                      type="text"
                      value={branding.caption}
                      onChange={(e) => setBranding((p) => ({ ...p, caption: e.target.value }))}
                      className="w-full h-10 px-3 studio-well rounded-lg text-sm text-[#141413] dark:text-[#F2F2EE] focus:outline-none focus:border-emerald-500/80"
                    />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <label htmlFor="brand-menu-caption" className="block text-xs font-medium text-[#42423E] dark:text-[#C8C8C1]">
                      Menu Intro Prompt (Optional)
                    </label>
                    <textarea
                      id="brand-menu-caption"
                      rows={2}
                      value={branding.menuCaption}
                      onChange={(e) => setBranding((p) => ({ ...p, menuCaption: e.target.value }))}
                      placeholder="Short custom message shown on .menu and .metamenu headers..."
                      className="w-full p-3 studio-well rounded-lg text-sm text-[#141413] dark:text-[#F2F2EE] placeholder:text-[#8E8E86] dark:placeholder:text-[#6B6E73] focus:outline-none focus:border-emerald-500/80"
                    />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <label htmlFor="brand-status" className="block text-xs font-medium text-[#42423E] dark:text-[#C8C8C1]">
                      Auto-Status Reply Text
                    </label>
                    <input
                      id="brand-status"
                      type="text"
                      value={branding.autoStatusMsg}
                      onChange={(e) => setBranding((p) => ({ ...p, autoStatusMsg: e.target.value }))}
                      className="w-full h-10 px-3 studio-well rounded-lg text-sm text-[#141413] dark:text-[#F2F2EE] focus:outline-none focus:border-emerald-500/80"
                    />
                  </div>
                </div>

                {/* Display Mode + Typewriter */}
                <div className="space-y-3 border-t border-[#E3E3DD] dark:border-[#272A2D] pt-4">
                  <p className="text-xs font-medium text-[#42423E] dark:text-[#C8C8C1]">Menu Media Display Mode</p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {[
                      { id: 'both', title: 'Auto (Both)', desc: 'Video + Image in Carousel' },
                      { id: 'video', title: 'Prefer Video', desc: 'Lead with video banner' },
                      { id: 'image', title: 'Prefer Image', desc: 'Lead with cover image' },
                    ].map((mode) => (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() =>
                          setBranding((p) => ({
                            ...p,
                            menuMediaMode: mode.id as BrandingState['menuMediaMode'],
                          }))
                        }
                        className={`text-left p-3 rounded-xl border transition-colors ${
                          branding.menuMediaMode === mode.id
                            ? 'bg-[#E8F3EE] dark:bg-emerald-500/15 border-emerald-500/50 text-[#141413] dark:text-[#F2F2EE]'
                            : 'studio-well text-[#42423E] dark:text-[#C8C8C1] hover:border-[#C9C9C0] dark:border-[#3E4349]'
                        }`}
                      >
                        <p className="text-xs font-semibold">{mode.title}</p>
                        <p className="text-[11px] text-[#5C5C56] dark:text-[#9E9E98] mt-0.5">{mode.desc}</p>
                      </button>
                    ))}
                  </div>
                  <ToggleRow
                    id="brand-typewriter"
                    checked={branding.menuTypewriter}
                    onChange={(v) => setBranding((p) => ({ ...p, menuTypewriter: v }))}
                    label="Animated Typewriter Loading"
                    hint="Stream progress edits before .metamenu, .richsheet, and .codesheet messages render."
                  />
                </div>

                <Notice msg={brandingMessage} />
              </form>

              {/* Dual Menu Media Slots */}
              <div className="studio-surface rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E3E3DD] dark:border-[#272A2D] pb-4">
                  <div className="space-y-0.5">
                    <h2 className="text-base font-semibold text-[#141413] dark:text-[#F2F2EE]">Dual Menu Media (Image + Video)</h2>
                    <p className="text-xs text-[#5C5C56] dark:text-[#9E9E98]">
                      Upload both assets to showcase them together in Selector Menu headers &amp; .metamenu.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleUploadMenuMedia}
                    disabled={uploadingMenuMedia || (!menuImageFile && !menuVideoFile)}
                    className="h-9 px-4 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {uploadingMenuMedia ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                    <span>Upload Selected</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {/* Menu Cover Image */}
                  <div className="studio-well rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#262624] dark:text-[#E5E5DF] inline-flex items-center gap-1.5">
                        <ImageIcon className="w-3.5 h-3.5 text-[#0B593B] dark:text-[#5FD1A2]" aria-hidden="true" />
                        Menu Cover Image
                      </span>
                      <span className="text-[11px] font-mono text-[#5C5C56] dark:text-[#9E9E98]">
                        {menuMedia.hasCustomImage
                          ? formatBytes(menuMedia.imageSize)
                          : `Default · ${formatBytes(menuMedia.defaultImageSize)}`}
                      </span>
                    </div>
                    <div className="aspect-video rounded-lg overflow-hidden bg-[#EFEFEB] dark:bg-[#0E0F10] border border-[#E3E3DD] dark:border-[#272A2D]">
                      <img src={menuImageSrc} alt="Menu cover preview" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        ref={menuImageInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e: ChangeEvent<HTMLInputElement>) => {
                          const file = e.target.files?.[0] || null;
                          if (menuImagePreviewUrl) URL.revokeObjectURL(menuImagePreviewUrl);
                          setMenuImageFile(file);
                          setMenuImagePreviewUrl(file ? URL.createObjectURL(file) : null);
                        }}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => menuImageInputRef.current?.click()}
                        className="flex-1 h-9 px-3 bg-white dark:bg-[#1D2022] border border-[#D4D4CC] dark:border-[#31353A] hover:border-[#C9C9C0] dark:border-[#3E4349] text-xs font-medium text-[#262624] dark:text-[#E5E5DF] rounded-lg transition-colors whitespace-nowrap"
                      >
                        {menuImageFile ? menuImageFile.name.slice(0, 22) : 'Choose Image'}
                      </button>
                      {menuMedia.hasCustomImage && (
                        <button
                          type="button"
                          onClick={() => handleResetMenuMedia('image')}
                          disabled={uploadingMenuMedia}
                          className="h-9 px-3 bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-800/60 text-xs text-red-800 dark:text-red-200 rounded-lg hover:bg-red-100 dark:bg-red-900/45 transition-colors inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                          Reset
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Menu Header Video */}
                  <div className="studio-well rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#262624] dark:text-[#E5E5DF] inline-flex items-center gap-1.5">
                        <Film className="w-3.5 h-3.5 text-[#0B593B] dark:text-[#5FD1A2]" aria-hidden="true" />
                        Menu Header Video
                      </span>
                      <span className="text-[11px] font-mono text-[#5C5C56] dark:text-[#9E9E98]">
                        {menuMedia.hasCustomVideo
                          ? formatBytes(menuMedia.videoSize)
                          : menuMedia.hasDefaultVideo
                          ? `Default · ${formatBytes(menuMedia.defaultVideoSize)}`
                          : 'Not uploaded'}
                      </span>
                    </div>
                    <div className="aspect-video rounded-lg overflow-hidden bg-[#EFEFEB] dark:bg-[#0E0F10] border border-[#E3E3DD] dark:border-[#272A2D] flex items-center justify-center">
                      {menuVideoSrc ? (
                        <video
                          src={menuVideoSrc}
                          muted
                          loop
                          autoPlay
                          playsInline
                          controls
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <p className="text-xs text-[#6E6E68] dark:text-[#8C8C86]">Upload an MP4 video to preview here</p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        ref={menuVideoInputRef}
                        type="file"
                        accept="video/mp4,video/quicktime,video/webm"
                        onChange={(e: ChangeEvent<HTMLInputElement>) => {
                          const file = e.target.files?.[0] || null;
                          if (menuVideoPreviewUrl) URL.revokeObjectURL(menuVideoPreviewUrl);
                          setMenuVideoFile(file);
                          setMenuVideoPreviewUrl(file ? URL.createObjectURL(file) : null);
                        }}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => menuVideoInputRef.current?.click()}
                        className="flex-1 h-9 px-3 bg-white dark:bg-[#1D2022] border border-[#D4D4CC] dark:border-[#31353A] hover:border-[#C9C9C0] dark:border-[#3E4349] text-xs font-medium text-[#262624] dark:text-[#E5E5DF] rounded-lg transition-colors whitespace-nowrap"
                      >
                        {menuVideoFile ? menuVideoFile.name.slice(0, 22) : 'Choose Video'}
                      </button>
                      {menuMedia.hasCustomVideo && (
                        <button
                          type="button"
                          onClick={() => handleResetMenuMedia('video')}
                          disabled={uploadingMenuMedia}
                          className="h-9 px-3 bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-800/60 text-xs text-red-800 dark:text-red-200 rounded-lg hover:bg-red-100 dark:bg-red-900/45 transition-colors inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                          Reset
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <Notice msg={menuMediaMessage} />
              </div>
            </motion.div>
          )}

          {/* ══════════ WORKSPACE 3: LIVE CALL STUDIO ══════════ */}
          {activeTab === 'calls' && (
            <motion.div
              key="tab-calls"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              className="space-y-6"
            >
              {/* Active Call Deck + Live Media Changer */}
              {activeCall && (
                <div className="studio-glass-card rounded-2xl p-5 sm:p-6 space-y-5 border border-[#0E6B47]/30 dark:border-emerald-500/35">
                  <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E3E3DD] dark:border-[#272A2D] pb-4">
                    <div className="space-y-1">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-[#0B593B] dark:text-[#5FD1A2]">
                        {activeCall.callKind === 'anticall_custom'
                          ? 'Active Anti-Call Custom Stream'
                          : 'Active Custom Call'}
                      </p>
                      <h2 className="text-lg font-semibold text-[#141413] dark:text-[#F2F2EE] font-mono">
                        {activeCall.peerDisplay}
                      </h2>
                      <p className="text-xs text-[#5C5C56] dark:text-[#9E9E98]">
                        {activeCall.isVideo ? 'Video Call' : 'Audio Call'} ·{' '}
                        <span className="font-mono text-[#262624] dark:text-[#E5E5DF]">{formatClock(callElapsedSec)}</span>
                        {activeCall.videoResolution ? ` · ${activeCall.videoResolution}` : ''}
                        {activeCall.currentMediaLabel ? ` · Playing: ${activeCall.currentMediaLabel}` : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-3">
                      {activeCall.recording && (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300 font-mono">
                          <Disc className="w-4 h-4 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                          REC → Self-DM
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => handleCallAction('end')}
                        disabled={callActionBusy}
                        className="h-9 px-3.5 bg-red-600 hover:bg-red-500 text-white text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <PhoneOff className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>End Call</span>
                      </button>
                    </div>
                  </div>

                  {/* Call Controls + Prominent Change Media Button */}
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setSwapDrawerOpen((o) => !o)}
                      className={`h-9 px-3.5 text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap border ${
                        swapDrawerOpen
                          ? 'bg-emerald-600 border-emerald-500 text-white'
                          : 'bg-[#E8F3EE] dark:bg-emerald-500/15 border-emerald-500/45 text-[#0B593B] dark:text-[#5FD1A2] hover:bg-emerald-500/25'
                      }`}
                    >
                      <Film className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Change Media Live</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCallAction(activeCall.muted ? 'unmute' : 'mute')}
                      disabled={callActionBusy}
                      className="h-9 px-3 studio-well hover:bg-[#E7E7E1] dark:bg-[#25292C] text-xs font-medium text-[#262624] dark:text-[#E5E5DF] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      {activeCall.muted ? <MicOff className="w-3.5 h-3.5 text-amber-700 dark:text-amber-300" /> : <Mic className="w-3.5 h-3.5" />}
                      <span>{activeCall.muted ? 'Unmute' : 'Mute'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCallAction(micActive ? 'mic_off' : 'mic_on')}
                      disabled={callActionBusy}
                      className={`h-9 px-3 border text-xs font-medium rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                        micActive
                          ? 'bg-[#E8F3EE] dark:bg-emerald-500/20 border-emerald-500/50 text-[#0B593B] dark:text-[#5FD1A2]'
                          : 'studio-well text-[#262624] dark:text-[#E5E5DF] hover:bg-[#E7E7E1] dark:bg-[#25292C]'
                      }`}
                    >
                      <Radio className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{micActive ? 'Stop Mic Talk' : 'Talk via Mic'}</span>
                    </button>

                    {activeCall.isVideo && (
                      <button
                        type="button"
                        onClick={() =>
                          handleCallAction(activeCall.screenSharing ? 'screenshare_off' : 'screenshare_on')
                        }
                        disabled={callActionBusy}
                        className="h-9 px-3 studio-well hover:bg-[#E7E7E1] dark:bg-[#25292C] text-xs font-medium text-[#262624] dark:text-[#E5E5DF] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <Monitor className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{activeCall.screenSharing ? 'Stop Share' : 'Share Screen'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setListenEnabled((v) => !v)}
                      className="h-9 px-3 studio-well hover:bg-[#E7E7E1] dark:bg-[#25292C] text-xs font-medium text-[#262624] dark:text-[#E5E5DF] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      {listenEnabled ? <Volume2 className="w-3.5 h-3.5 text-[#0B593B] dark:text-[#5FD1A2]" /> : <VolumeX className="w-3.5 h-3.5 text-[#6E6E68] dark:text-[#8C8C86]" />}
                      <span>{listenEnabled ? 'Speaker On' : 'Muted Locally'}</span>
                    </button>
                  </div>

                  {/* Live Caller Voice Visualizer + Speaker Control */}
                  <div className="studio-well rounded-xl p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-3 text-[11px] text-[#5C5C56] dark:text-[#9E9E98]">
                      <span className="font-medium text-[#42423E] dark:text-[#C8C8C1]">Caller Voice Monitor</span>
                      <div className="flex items-center gap-3">
                        <span className="font-mono text-[#0B593B] dark:text-[#5FD1A2]">{peerAudioLevel}%</span>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={speakerVolume}
                          onChange={(e) => setSpeakerVolume(Number(e.target.value))}
                          className="w-24 studio-range"
                          aria-label="Speaker volume"
                        />
                      </div>
                    </div>
                    <div className="flex items-end gap-1 h-7" aria-hidden="true">
                      {[0.38, 0.72, 0.56, 0.94, 0.8, 1, 0.68, 0.88, 0.52, 0.96, 0.74, 0.48, 0.84, 0.62, 0.9, 0.44].map(
                        (weight, idx) => {
                          const scale = Math.max(0.14, (peerAudioLevel / 100) * weight);
                          return (
                            <span
                              key={idx}
                              className="flex-1 h-full rounded-sm bg-emerald-500/85 origin-bottom transition-transform duration-100"
                              style={{ transform: `scaleY(${scale.toFixed(2)})` }}
                            />
                          );
                        }
                      )}
                    </div>
                    {!audioUnlocked && (
                      <button
                        type="button"
                        onClick={unlockSpeakerAudio}
                        className="text-[11px] text-[#0B593B] dark:text-[#5FD1A2] hover:underline"
                      >
                        Click here to enable browser call audio playback
                      </button>
                    )}
                  </div>

                  {/* Mid-Call Live Media Changer Drawer */}
                  <AnimatePresence>
                  {swapDrawerOpen && (
                    <motion.form
                      initial={{ opacity: 0, y: -6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                      onSubmit={handleSwapMediaLive}
                      className="studio-well rounded-xl p-4 space-y-3 border border-[#0E6B47]/30 dark:border-emerald-500/35"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-[#141413] dark:text-[#F2F2EE]">
                          Swap Active Call Media (Zero Hangup)
                        </p>
                        <button
                          type="button"
                          onClick={() => setSwapDrawerOpen(false)}
                          className="text-[11px] text-[#5C5C56] dark:text-[#9E9E98] hover:text-[#141413] dark:hover:text-[#F2F2EE]"
                        >
                          Close
                        </button>
                      </div>
                      <p className="text-[11px] text-[#5C5C56] dark:text-[#9E9E98] leading-relaxed">
                        Upload a new Video (MP4/MOV), Image (JPG/PNG — looped as HD video), or Audio (MP3/OGG), or paste a direct media URL to switch live mid-call.
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                        <div className="sm:col-span-5">
                          <input
                            ref={swapFileInputRef}
                            type="file"
                            accept="video/*,image/*,audio/*"
                            onChange={(e) => setSwapFile(e.target.files?.[0] || null)}
                            className="hidden"
                          />
                          <button
                            type="button"
                            onClick={() => swapFileInputRef.current?.click()}
                            className="w-full h-10 px-3 bg-white dark:bg-[#1D2022] border border-[#D4D4CC] dark:border-[#31353A] hover:border-[#C9C9C0] dark:border-[#3E4349] rounded-lg text-xs text-[#262624] dark:text-[#E5E5DF] truncate text-left"
                          >
                            {swapFile ? swapFile.name : 'Choose Video, Image or Audio...'}
                          </button>
                        </div>
                        <div className="sm:col-span-4">
                          <input
                            type="url"
                            value={swapUrl}
                            onChange={(e) => setSwapUrl(e.target.value)}
                            placeholder="Or paste media URL"
                            className="w-full h-10 px-3 bg-white dark:bg-[#1D2022] border border-[#D4D4CC] dark:border-[#31353A] rounded-lg text-xs text-[#141413] dark:text-[#F2F2EE] placeholder:text-[#8E8E86] dark:placeholder:text-[#6B6E73] focus:outline-none focus:border-emerald-500/80"
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <button
                            type="submit"
                            disabled={swappingBusy || activeCall.swappingMedia}
                            className="w-full h-10 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                          >
                            {swappingBusy || activeCall.swappingMedia ? (
                              <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                <span>Swapping...</span>
                              </>
                            ) : (
                              <>
                                <Film className="w-3.5 h-3.5" />
                                <span>Apply Live</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                      {activeCall.isVideo && (
                        <div className="flex items-center gap-2 text-[11px] text-[#5C5C56] dark:text-[#9E9E98]">
                          <span>Orientation:</span>
                          {(['auto', 'portrait', 'landscape'] as const).map((ori) => (
                            <button
                              key={ori}
                              type="button"
                              onClick={() => setSwapOrientation(ori)}
                              className={`px-2 py-1 rounded border capitalize transition-colors ${
                                swapOrientation === ori
                                  ? 'border-emerald-500/60 bg-[#E8F3EE] dark:bg-emerald-500/15 text-[#0B593B] dark:text-[#5FD1A2]'
                                  : 'border-[#E3E3DD] dark:border-[#272A2D] text-[#5C5C56] dark:text-[#9E9E98]'
                              }`}
                            >
                              {ori}
                            </button>
                          ))}
                        </div>
                      )}
                      <Notice msg={swapFeedback} />
                    </motion.form>
                  )}
                  </AnimatePresence>
                </div>
              )}

              {/* Pending Incoming Calls */}
              {callState.pendingIncoming.length > 0 && (
                <div className="studio-surface rounded-2xl p-5 space-y-3 border border-amber-500/35">
                  <h3 className="text-sm font-semibold text-amber-700 dark:text-amber-300 inline-flex items-center gap-2">
                    <PhoneIncoming className="w-4 h-4" aria-hidden="true" />
                    Incoming Calls Waiting
                  </h3>
                  <div className="space-y-2.5">
                    {callState.pendingIncoming.map((inc) => (
                      <div
                        key={inc.callId}
                        className="studio-well rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div>
                          <p className="text-sm font-mono font-semibold text-[#141413] dark:text-[#F2F2EE]">{inc.peerDisplay}</p>
                          <p className="text-xs text-[#5C5C56] dark:text-[#9E9E98]">
                            {inc.isVideo ? 'Incoming Video Call' : 'Incoming Audio Call'}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleCallAction('accept_audio', { callId: inc.callId })}
                            className="h-8 px-3 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium rounded-lg"
                          >
                            Answer Audio
                          </button>
                          {inc.isVideo && (
                            <button
                              type="button"
                              onClick={() => handleCallAction('accept_video', { callId: inc.callId })}
                              className="h-8 px-3 bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-medium rounded-lg"
                            >
                              Answer Video
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleCallAction('reject', { callId: inc.callId })}
                            className="h-8 px-3 bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-800/60 text-red-800 dark:text-red-200 text-xs font-medium rounded-lg"
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Outgoing Custom Call Studio */}
              <form onSubmit={handleStartCall} className="studio-surface rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E3E3DD] dark:border-[#272A2D] pb-4">
                  <div className="space-y-0.5">
                    <h2 className="text-base font-semibold text-[#141413] dark:text-[#F2F2EE]">Place Custom Audio / Video Call</h2>
                    <p className="text-xs text-[#5C5C56] dark:text-[#9E9E98]">
                      Local numbers (03XX) normalize to 923XX. Swap media anytime after connecting.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {(['video', 'audio'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setCallTypeInput(t)}
                        className={`h-8 px-3 rounded-lg border text-xs font-medium capitalize inline-flex items-center gap-1.5 transition-colors ${
                          callTypeInput === t
                            ? 'bg-[#E8F3EE] dark:bg-emerald-500/15 border-emerald-500/50 text-[#0B593B] dark:text-[#5FD1A2]'
                            : 'studio-well text-[#5C5C56] dark:text-[#9E9E98]'
                        }`}
                      >
                        {t === 'video' ? <Video className="w-3.5 h-3.5" /> : <Phone className="w-3.5 h-3.5" />}
                        {t}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
                  <div className="sm:col-span-5 space-y-1.5">
                    <label htmlFor="call-phone" className="block text-xs font-medium text-[#42423E] dark:text-[#C8C8C1]">
                      Target Number
                    </label>
                    <input
                      id="call-phone"
                      type="tel"
                      required
                      value={callPhoneInput}
                      onChange={(e) => setCallPhoneInput(e.target.value)}
                      placeholder="03299931199 or +923299931199"
                      className="w-full h-10 px-3 studio-well rounded-lg text-sm font-mono text-[#141413] dark:text-[#F2F2EE] placeholder:text-[#8E8E86] dark:placeholder:text-[#6B6E73] focus:outline-none focus:border-emerald-500/80"
                    />
                  </div>
                  <div className="sm:col-span-3 space-y-1.5">
                    <label htmlFor="call-duration" className="block text-xs font-medium text-[#42423E] dark:text-[#C8C8C1]">
                      Max Duration (sec)
                    </label>
                    <input
                      id="call-duration"
                      type="number"
                      min={10}
                      max={3600}
                      value={callDurationSec}
                      onChange={(e) => setCallDurationSec(Number(e.target.value) || 120)}
                      className="w-full h-10 px-3 studio-well rounded-lg text-sm font-mono text-[#141413] dark:text-[#F2F2EE] focus:outline-none focus:border-emerald-500/80"
                    />
                  </div>
                  <div className="sm:col-span-4 space-y-1.5">
                    <label htmlFor="call-orientation" className="block text-xs font-medium text-[#42423E] dark:text-[#C8C8C1]">
                      Video Framing
                    </label>
                    <select
                      id="call-orientation"
                      value={callOrientation}
                      onChange={(e) => setCallOrientation(e.target.value as 'portrait' | 'auto' | 'landscape')}
                      className="w-full h-10 px-3 studio-well rounded-lg text-sm text-[#141413] dark:text-[#F2F2EE] focus:outline-none focus:border-emerald-500/80"
                    >
                      <option value="portrait">Portrait (9:16 Full)</option>
                      <option value="landscape">Landscape (16:9)</option>
                      <option value="auto">Auto Detect</option>
                    </select>
                  </div>
                  <div className="sm:col-span-6 space-y-1.5">
                    <span className="block text-xs font-medium text-[#42423E] dark:text-[#C8C8C1]">
                      Upload {callTypeInput === 'video' ? 'Video File' : 'Audio / Voice File'}
                    </span>
                    <input
                      ref={callMediaInputRef}
                      type="file"
                      accept={callTypeInput === 'video' ? 'video/*' : 'audio/*,video/*'}
                      onChange={(e) => setCallMediaFile(e.target.files?.[0] || null)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => callMediaInputRef.current?.click()}
                      className="w-full h-10 px-3 studio-well hover:border-[#C9C9C0] dark:border-[#3E4349] rounded-lg text-xs text-[#262624] dark:text-[#E5E5DF] truncate text-left"
                    >
                      {callMediaFile ? callMediaFile.name : `Choose ${callTypeInput} file...`}
                    </button>
                  </div>
                  <div className="sm:col-span-6 space-y-1.5">
                    <label htmlFor="call-url" className="block text-xs font-medium text-[#42423E] dark:text-[#C8C8C1]">
                      Or Media / Video URL
                    </label>
                    <input
                      id="call-url"
                      type="url"
                      value={callMediaUrl}
                      onChange={(e) => setCallMediaUrl(e.target.value)}
                      placeholder="https://example.com/clip.mp4"
                      className="w-full h-10 px-3 studio-well rounded-lg text-sm text-[#141413] dark:text-[#F2F2EE] placeholder:text-[#8E8E86] dark:placeholder:text-[#6B6E73] focus:outline-none focus:border-emerald-500/80"
                    />
                  </div>
                </div>

                <div className="space-y-2 border-t border-[#E3E3DD] dark:border-[#272A2D] pt-4">
                  <ToggleRow
                    id="call-autorec-inline"
                    checked={Boolean(callState.autoRecordEnabled ?? botSettings.callAutoRecord)}
                    onChange={(enabled) => handleCallAction('set_auto_record', { enabled })}
                    disabled={callActionBusy}
                    label="Record Other Person Only → Self-DM"
                    hint="Captures strictly the caller's audio & camera (MP4 if video received, MP3 otherwise) and immediately deletes server files."
                  />
                  <ToggleRow
                    id="call-video-audio-inline"
                    checked={Boolean(callState.videoCallUseSavedAudio ?? botSettings.videoCallUseSavedAudio)}
                    onChange={(useSavedAudio) => handleCallAction('set_video_audio_source', { useSavedAudio })}
                    disabled={callActionBusy}
                    label="Use Saved Audio on Video Calls"
                    hint="Off = play each video's own built-in voice. On = override video calls with your saved Anti-Call audio."
                  />
                  <div className="pt-2 flex justify-end">
                    <button
                      type="submit"
                      disabled={startingCall || !connected}
                      className="h-10 px-5 studio-btn-primary disabled:opacity-50 text-white text-sm font-semibold rounded-xl inline-flex items-center gap-2 whitespace-nowrap"
                    >
                      {startingCall ? <Loader2 className="w-4 h-4 animate-spin" /> : <PhoneCall className="w-4 h-4" />}
                      <span>{startingCall ? 'Dialing...' : `Start ${callTypeInput === 'video' ? 'Video' : 'Audio'} Call`}</span>
                    </button>
                  </div>
                </div>

                <Notice msg={callFeedback} />
              </form>

              {/* Anti-Call Custom Audio + Full HD Video/Image Loop Studio */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Anti-Call Custom Audio */}
                <div className="studio-surface rounded-2xl p-5 space-y-4">
                  <div className="space-y-0.5">
                    <h3 className="text-sm font-semibold text-[#141413] dark:text-[#F2F2EE]">Anti-Call Custom Answer Audio</h3>
                    <p className="text-xs text-[#5C5C56] dark:text-[#9E9E98]">
                      Looped for both incoming audio &amp; video calls when Anti-Call is Custom.
                    </p>
                  </div>
                  <div className="studio-well rounded-xl p-3 space-y-2">
                    <p className="text-xs text-[#262624] dark:text-[#E5E5DF] truncate">
                      {customMedia?.hasVoice ? customMedia.voiceName : 'No custom audio saved'}
                    </p>
                    {customMedia?.hasVoice && (
                      <audio
                        controls
                        src={`/api/settings/call/custom-media/audio?token=${encodeURIComponent(token)}&v=${customMedia.updatedAt || 1}`}
                        className="w-full h-9"
                      />
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={customVoiceInputRef}
                      type="file"
                      accept="audio/*,video/*"
                      onChange={(e) => setCustomVoiceFile(e.target.files?.[0] || null)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => customVoiceInputRef.current?.click()}
                      className="flex-1 h-9 px-3 studio-well hover:border-[#C9C9C0] dark:border-[#3E4349] rounded-lg text-xs text-[#262624] dark:text-[#E5E5DF] truncate"
                    >
                      {customVoiceFile ? customVoiceFile.name : 'Choose Audio/Video'}
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveCustomCallAudio}
                      disabled={savingCustomCallMedia || !customVoiceFile}
                      className="h-9 px-3.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg whitespace-nowrap"
                    >
                      {savingCustomCallMedia ? 'Saving...' : 'Save Audio'}
                    </button>
                    {customMedia?.hasVoice && (
                      <button
                        type="button"
                        onClick={handleClearCustomCallAudio}
                        disabled={savingCustomCallMedia}
                        aria-label="Clear custom audio"
                        className="h-9 w-9 bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-800/60 text-red-800 dark:text-red-200 rounded-lg inline-flex items-center justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <Notice msg={customMediaFeedback} />
                </div>

                {/* Anti-Call Custom Full HD Visual Loop */}
                <div className="studio-surface rounded-2xl p-5 space-y-4">
                  <div className="space-y-0.5">
                    <h3 className="text-sm font-semibold text-[#141413] dark:text-[#F2F2EE]">Anti-Call Full HD Video / Image Loop</h3>
                    <p className="text-xs text-[#5C5C56] dark:text-[#9E9E98]">
                      Edge-to-edge 1080×1920 loop for incoming video calls.{' '}
                      {customMedia?.visualKind === 'video'
                        ? (customMedia?.visualHasAudio
                          ? 'Built-in video voice extracted and active.'
                          : 'Silent video (enable saved audio toggle if needed).')
                        : 'Still image loop.'}
                    </p>
                  </div>
                  <div className="studio-well rounded-xl p-2 flex items-center justify-center bg-[#EFEFEB] dark:bg-[#0E0F10]">
                    <div className="w-36 aspect-[9/16] rounded-lg overflow-hidden border border-[#E3E3DD] dark:border-[#272A2D] bg-black">
                      {showAnticallVideoPreview ? (
                        <video
                          src={anticallVisualSrc}
                          autoPlay
                          muted
                          loop
                          playsInline
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <img
                          src={anticallVisualSrc}
                          alt="Anti-call full HD portrait preview"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={anticallVisualInputRef}
                      type="file"
                      accept="video/*,image/jpeg,image/png,image/webp"
                      onChange={(e) => {
                        const f = e.target.files?.[0] || null;
                        if (anticallVisualPreviewUrl) URL.revokeObjectURL(anticallVisualPreviewUrl);
                        setAnticallVisualFile(f);
                        setAnticallVisualPreviewUrl(f ? URL.createObjectURL(f) : null);
                      }}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => anticallVisualInputRef.current?.click()}
                      className="flex-1 h-9 px-3 studio-well hover:border-[#C9C9C0] dark:border-[#3E4349] rounded-lg text-xs text-[#262624] dark:text-[#E5E5DF] truncate"
                    >
                      {anticallVisualFile ? anticallVisualFile.name : 'Change Video / Image'}
                    </button>
                    <button
                      type="button"
                      onClick={handleUploadAnticallVisual}
                      disabled={savingAnticallVisual || !anticallVisualFile}
                      className="h-9 px-3.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg whitespace-nowrap"
                    >
                      {savingAnticallVisual ? 'Encoding...' : 'Apply'}
                    </button>
                    {customMedia?.hasCustomVisual && (
                      <button
                        type="button"
                        onClick={handleResetAnticallVisual}
                        disabled={savingAnticallVisual}
                        aria-label="Reset anti-call visual to default"
                        className="h-9 px-2.5 bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-800/60 text-red-800 dark:text-red-200 rounded-lg text-xs inline-flex items-center gap-1"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <Notice msg={anticallVisualFeedback} />
                </div>
              </div>

              {/* Call History with Self-DM Delivery & Deletion Status */}
              <div className="studio-surface rounded-2xl p-5 sm:p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[#141413] dark:text-[#F2F2EE]">Recent Calls &amp; Self-DM Recordings</h3>
                  <span className="text-xs font-mono text-[#6E6E68] dark:text-[#8C8C86]">
                    {callState.history.length} recent
                  </span>
                </div>
                {callState.history.length === 0 ? (
                  <p className="text-xs text-[#6E6E68] dark:text-[#8C8C86] py-4">No completed calls recorded in this session yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#E3E3DD] dark:border-[#272A2D] text-[#6E6E68] dark:text-[#8C8C86]">
                          <th className="py-2 pr-3 font-medium">Peer</th>
                          <th className="py-2 pr-3 font-medium">Type</th>
                          <th className="py-2 pr-3 font-medium">Duration</th>
                          <th className="py-2 pr-3 font-medium">Recording</th>
                          <th className="py-2 font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {callState.history.map((item) => (
                          <tr key={`${item.callId}-${item.endedAt}`} className="text-[#42423E] dark:text-[#C8C8C1]">
                            <td className="py-2.5 pr-3 font-mono text-[#141413] dark:text-[#F2F2EE] whitespace-nowrap">{item.peerDisplay}</td>
                            <td className="py-2.5 pr-3 whitespace-nowrap">
                              {item.callKind === 'anticall_custom' ? 'Anti-Call ' : ''}
                              {item.isVideo ? 'Video' : 'Audio'}
                            </td>
                            <td className="py-2.5 pr-3 font-mono whitespace-nowrap">
                              {formatClock(item.talkSeconds)}
                            </td>
                            <td className="py-2.5 pr-3 whitespace-nowrap">
                              {item.recordingSent
                                ? (item.recordingMode === 'video'
                                  ? 'Peer Video MP4 → Self-DM · Deleted'
                                  : item.recordingMode === 'audio'
                                  ? 'Peer Audio MP3 → Self-DM · Deleted'
                                  : 'Sent to Self-DM · Deleted')
                                : item.recordingQueued
                                ? 'Packaging...'
                                : 'No Peer Media'}
                            </td>
                            <td className="py-2.5 text-[#5C5C56] dark:text-[#9E9E98] capitalize whitespace-nowrap">{item.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {/* ══════════ WORKSPACE 4: PRIVACY & ACCOUNT ══════════ */}
          {activeTab === 'privacy' && (
            <motion.div
              key="tab-privacy"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              className="space-y-6"
            >
              {/* Profile Info & Avatar */}
              <div className="studio-surface rounded-2xl p-5 sm:p-6 space-y-5">
                <h2 className="text-base font-semibold text-[#141413] dark:text-[#F2F2EE] border-b border-[#E3E3DD] dark:border-[#272A2D] pb-4">
                  WhatsApp Profile &amp; Photo
                </h2>
                <div className="flex flex-wrap items-center gap-4">
                  <div className="w-16 h-16 rounded-2xl overflow-hidden studio-well shrink-0 flex items-center justify-center">
                    {previewUrl || profile.avatarUrl ? (
                      <img src={previewUrl || profile.avatarUrl || ''} alt="Profile" className="w-full h-full object-cover" />
                    ) : (
                      <Camera className="w-6 h-6 text-[#6E6E68] dark:text-[#8C8C86]" aria-hidden="true" />
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="h-9 px-3.5 studio-well hover:border-[#C9C9C0] dark:border-[#3E4349] text-xs font-medium text-[#262624] dark:text-[#E5E5DF] rounded-lg inline-flex items-center gap-1.5 cursor-pointer">
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Select Photo</span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0] || null;
                          if (previewUrl) URL.revokeObjectURL(previewUrl);
                          setSelectedFile(f);
                          setPreviewUrl(f ? URL.createObjectURL(f) : null);
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={handleUploadProfilePic}
                      disabled={savingProfilePic || !selectedFile}
                      className="h-9 px-3.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white rounded-lg"
                    >
                      {savingProfilePic ? 'Updating...' : 'Apply Full HD DP'}
                    </button>
                    <button
                      type="button"
                      onClick={handleRemoveProfilePic}
                      disabled={savingProfilePic}
                      className="h-9 px-3 bg-red-50 dark:bg-red-950/35 border border-red-200 dark:border-red-800/60 text-xs text-red-800 dark:text-red-200 rounded-lg"
                    >
                      Remove
                    </button>
                  </div>
                </div>

                <form onSubmit={handleSaveProfileInfo} className="grid grid-cols-1 sm:grid-cols-12 gap-4 pt-2">
                  <div className="sm:col-span-5 space-y-1.5">
                    <label htmlFor="prof-name" className="block text-xs font-medium text-[#42423E] dark:text-[#C8C8C1]">
                      Display Name
                    </label>
                    <input
                      id="prof-name"
                      type="text"
                      maxLength={25}
                      value={profileNameInput}
                      onChange={(e) => setProfileNameInput(e.target.value)}
                      className="w-full h-10 px-3 studio-well rounded-lg text-sm text-[#141413] dark:text-[#F2F2EE] focus:outline-none focus:border-emerald-500/80"
                    />
                  </div>
                  <div className="sm:col-span-5 space-y-1.5">
                    <label htmlFor="prof-about" className="block text-xs font-medium text-[#42423E] dark:text-[#C8C8C1]">
                      About Bio
                    </label>
                    <input
                      id="prof-about"
                      type="text"
                      maxLength={139}
                      value={profileAboutInput}
                      onChange={(e) => setProfileAboutInput(e.target.value)}
                      className="w-full h-10 px-3 studio-well rounded-lg text-sm text-[#141413] dark:text-[#F2F2EE] focus:outline-none focus:border-emerald-500/80"
                    />
                  </div>
                  <div className="sm:col-span-2 flex items-end">
                    <button
                      type="submit"
                      disabled={savingProfileInfo}
                      className="w-full h-10 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white rounded-lg"
                    >
                      {savingProfileInfo ? 'Saving...' : 'Save Info'}
                    </button>
                  </div>
                </form>

                <Notice msg={profileMessage} />
              </div>

              {/* Privacy Controls */}
              <form onSubmit={handleSavePrivacy} className="studio-surface rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E3E3DD] dark:border-[#272A2D] pb-4">
                  <h2 className="text-base font-semibold text-[#141413] dark:text-[#F2F2EE]">WhatsApp Privacy Controls</h2>
                  <button
                    type="submit"
                    disabled={savingPrivacy}
                    className="h-9 px-4 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white rounded-lg inline-flex items-center gap-1.5"
                  >
                    {savingPrivacy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    <span>Apply Live</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {PRIVACY_SELECT_FIELDS.map((field) => (
                    <div key={field.key} className="space-y-1.5">
                      <label htmlFor={`priv-${field.key}`} className="block text-xs font-medium text-[#42423E] dark:text-[#C8C8C1]">
                        {field.label}
                      </label>
                      <select
                        id={`priv-${field.key}`}
                        value={privacy[field.key]}
                        onChange={(e) => setPrivacy((p) => ({ ...p, [field.key]: e.target.value }))}
                        className="w-full h-10 px-3 studio-well rounded-lg text-sm text-[#141413] dark:text-[#F2F2EE] focus:outline-none focus:border-emerald-500/80"
                      >
                        {field.options.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                  <div className="space-y-1.5">
                    <label htmlFor="priv-disappear" className="block text-xs font-medium text-[#42423E] dark:text-[#C8C8C1]">
                      Default Disappearing Timer
                    </label>
                    <select
                      id="priv-disappear"
                      value={disappearingDuration}
                      onChange={(e) => setDisappearingDuration(Number(e.target.value))}
                      className="w-full h-10 px-3 studio-well rounded-lg text-sm text-[#141413] dark:text-[#F2F2EE] focus:outline-none focus:border-emerald-500/80"
                    >
                      <option value={0}>Off</option>
                      <option value={86400}>24 Hours</option>
                      <option value={604800}>7 Days</option>
                      <option value={7776000}>90 Days</option>
                    </select>
                  </div>
                </div>

                <ToggleRow
                  id="priv-links"
                  checked={disableLinkPreviews}
                  onChange={setDisableLinkPreviews}
                  label="Disable Link Previews"
                  hint="Prevent outgoing links from generating preview thumbnails."
                />

                <Notice msg={privacyMessage} />
              </form>

              {/* Keep-Alive & Session Wipe */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {cronStatus && (
                  <div className="studio-surface rounded-2xl p-5 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[#141413] dark:text-[#F2F2EE] inline-flex items-center gap-1.5">
                        <Activity className="w-4 h-4 text-[#0B593B] dark:text-[#5FD1A2]" aria-hidden="true" />
                        Keep-Alive Cron
                      </h3>
                      <span className="text-xs font-mono text-[#5C5C56] dark:text-[#9E9E98]">
                        Up {formatUptime(cronStatus.uptimeSeconds)}
                      </span>
                    </div>
                    <div className="space-y-2 text-xs text-[#5C5C56] dark:text-[#9E9E98]">
                      <div className="flex justify-between">
                        <span>Total Runs</span>
                        <span className="font-mono text-[#262624] dark:text-[#E5E5DF]">{cronStatus.totalRuns}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>Interval</span>
                        <span className="font-mono text-[#262624] dark:text-[#E5E5DF]">{cronStatus.intervalMinutes} min</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleRunCron}
                        disabled={runningCron}
                        className="flex-1 h-9 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg"
                      >
                        {runningCron ? 'Running...' : 'Run Check Now'}
                      </button>
                      {cronStatus.cronEndpointUrl && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(cronStatus.cronEndpointUrl);
                              setCopiedCronUrl(true);
                              setTimeout(() => setCopiedCronUrl(false), 1800);
                            } catch {
                              // ignore
                            }
                          }}
                          className="h-9 px-3 studio-well rounded-lg text-xs text-[#262624] dark:text-[#E5E5DF] inline-flex items-center gap-1"
                        >
                          {copiedCronUrl ? <Check className="w-3.5 h-3.5 text-[#0B593B] dark:text-[#5FD1A2]" /> : <Copy className="w-3.5 h-3.5" />}
                          URL
                        </button>
                      )}
                    </div>
                    <Notice msg={cronMessage} />
                  </div>
                )}

                <div className="studio-surface rounded-2xl p-5 space-y-4 border border-red-200 dark:border-red-800/60">
                  <div className="space-y-1">
                    <h3 className="text-sm font-semibold text-red-700 dark:text-red-300">Unlink &amp; Wipe Session</h3>
                    <p className="text-xs text-[#5C5C56] dark:text-[#9E9E98] leading-relaxed">
                      Disconnects this WhatsApp session and wipes credentials so you can relink freshly from the Pairing Portal.
                    </p>
                  </div>
                  {!confirmWipeSession ? (
                    <button
                      type="button"
                      onClick={() => setConfirmWipeSession(true)}
                      className="h-9 px-4 bg-red-50 dark:bg-red-950/35 hover:bg-red-100 dark:bg-red-900/45 border border-red-200 dark:border-red-800/60 text-xs font-semibold text-red-800 dark:text-red-200 rounded-lg"
                    >
                      Unlink &amp; Wipe Session
                    </button>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleWipeSession}
                        disabled={wipingSession}
                        className="h-9 px-4 bg-red-600 hover:bg-red-500 text-xs font-semibold text-white rounded-lg"
                      >
                        {wipingSession ? 'Wiping...' : 'Confirm Wipe'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmWipeSession(false)}
                        className="h-9 px-3 studio-well text-xs text-[#42423E] dark:text-[#C8C8C1] rounded-lg"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                  <Notice msg={wipeMessage} />
                </div>
              </div>
            </motion.div>
          )}

          {activeTab === 'templates' && (
            <motion.div
              key="tab-templates"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              className="space-y-6"
            >
              <WebDeploySettings token={token} />
            </motion.div>
          )}

          {activeTab === 'cv' && (
            <motion.div
              key="tab-cv"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              className="space-y-6"
            >
              <CvStylesSettings token={token} />
            </motion.div>
          )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
