import { ChangeEvent, FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Camera,
  Check,
  Copy,
  Eye,
  EyeOff,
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

interface BotSettingsState {
  prefix: string;
  alwaysOnline: boolean;
  autoRead: boolean;
  commandMode: 'public' | 'private';
  antiCall: 'decline' | 'block' | 'custom' | 'off';
  buttonMode: boolean;
  buttonStyle: '1' | '2' | '3' | '4' | '5' | '6';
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
  warnings?: string[];
}

interface ActiveCallSnapshot {
  callId: string;
  peerJid: string;
  peerDisplay: string;
  isVideo: boolean;
  status: string;
  muted: boolean;
  screenSharing: boolean;
  handRaised: boolean;
  micTalkback: boolean;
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
  reason: string;
  talkSeconds: number;
  endedAt: number;
}

interface CallStateSnapshot {
  activeCall: ActiveCallSnapshot | null;
  pendingIncoming: PendingIncomingCall[];
  incomingMode: 'menu' | 'auto' | 'outgoing';
  antiCall: 'decline' | 'block' | 'custom' | 'off';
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

function ToggleSwitch({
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
    <div className="flex items-center justify-between gap-4 py-2">
      <div className="space-y-0.5">
        <label htmlFor={id} className="text-sm font-medium text-slate-200 block cursor-pointer">
          {label}
        </label>
        {hint && <p className="text-xs text-slate-500">{hint}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus:outline-none disabled:opacity-50 ${
          checked
            ? 'bg-emerald-600 border-emerald-500'
            : 'bg-[#0b1118] border-slate-700'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
            checked ? 'translate-x-6' : 'translate-x-1'
          }`}
        />
      </button>
    </div>
  );
}

export default function SettingsPage({
  token,
  cleanNumber,
  onAuthenticated,
  onLogout,
  onSessionWiped,
}: SettingsPageProps) {
  // Login form state
  const [loginPhone, setLoginPhone] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Loaded settings state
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
    buttonStyle: '1',
  });

  const [autoReact, setAutoReact] = useState<AutoReactState>({
    statusReact: true,
    clientsMsgReact: false,
    everyMsgReact: false,
    statusCustomEmoji: '❤️',
    clientsCustomEmoji: '❤️',
    everyCustomEmoji: '❤️',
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

  // Action feedback states
  const [savingBot, setSavingBot] = useState(false);
  const [botMessage, setBotMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [savingPrivacy, setSavingPrivacy] = useState(false);
  const [privacyMessage, setPrivacyMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [savingProfilePic, setSavingProfilePic] = useState(false);
  const [savingProfileInfo, setSavingProfileInfo] = useState(false);
  const [profileMessage, setProfileMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [cronStatus, setCronStatus] = useState<CronStatusState | null>(null);
  const [runningCron, setRunningCron] = useState(false);
  const [cronMessage, setCronMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedCronUrl, setCopiedCronUrl] = useState(false);
  const [confirmWipeSession, setConfirmWipeSession] = useState(false);
  const [wipingSession, setWipingSession] = useState(false);
  const [wipeMessage, setWipeMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Live Call Studio state & refs
  const [callState, setCallState] = useState<CallStateSnapshot>({
    activeCall: null,
    pendingIncoming: [],
    incomingMode: 'menu',
    antiCall: 'decline',
    history: [],
  });
  const [customVoiceFile, setCustomVoiceFile] = useState<File | null>(null);
  const [savingCustomCallMedia, setSavingCustomCallMedia] = useState(false);
  const [customMediaFeedback, setCustomMediaFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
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

  // Live Peer Audio Playback (16kHz PCM SSE -> Web Audio API) + Browser Mic Talkback
  const [listenEnabled, setListenEnabled] = useState(true);
  const [speakerVolume, setSpeakerVolume] = useState(0.95);
  const [peerAudioLevel, setPeerAudioLevel] = useState(0);
  const [audioUnlocked, setAudioUnlocked] = useState(true);
  const [micActive, setMicActive] = useState(false);

  // Branding & Menu Media Studio state
  const [branding, setBranding] = useState<BrandingState>({
    botName: 'ZAID MD',
    ownerName: 'ZAID LTD.',
    caption: 'Powered By ZAID LTD.',
    menuCaption: '',
    autoStatusMsg: 'Viewed By ZAID MD — Powered By ZAID LTD.',
    menuMediaMode: 'both',
  });
  const [savingBranding, setSavingBranding] = useState(false);
  const [brandingMessage, setBrandingMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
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
    hasDefaultVideo: true,
    defaultVideoName: 'default-menu.mp4',
    defaultVideoSize: 0,
    mediaMode: 'both',
    updatedAt: null,
  });
  const [menuMediaVersion, setMenuMediaVersion] = useState<number>(1);
  const [menuImageFile, setMenuImageFile] = useState<File | null>(null);
  const [menuImagePreviewUrl, setMenuImagePreviewUrl] = useState<string | null>(null);
  const [menuVideoFile, setMenuVideoFile] = useState<File | null>(null);
  const [menuVideoPreviewUrl, setMenuVideoPreviewUrl] = useState<string | null>(null);
  const [uploadingMenuMedia, setUploadingMenuMedia] = useState(false);
  const [menuMediaMessage, setMenuMediaMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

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
  const menuImageInputRef = useRef<HTMLInputElement | null>(null);
  const menuVideoInputRef = useRef<HTMLInputElement | null>(null);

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

  const stopMicCapture = useCallback(async (notifyServer = true) => {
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
  }, [token]);

  const unlockSpeakerAudio = useCallback(async () => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
      const data = (await res.json()) as CallStateSnapshot & { success?: boolean };
      if (data.success) {
        setCallState({
          activeCall: data.activeCall || null,
          pendingIncoming: data.pendingIncoming || [],
          incomingMode: data.incomingMode || 'menu',
          antiCall: data.antiCall || 'decline',
          customCallMedia: data.customCallMedia,
          history: data.history || [],
        });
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
      const data = (await res.json()) as SettingsApiResponse;
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Could not load settings.');
      }

      setConnected(Boolean(data.connected));
      if (data.profile) {
        setProfile(data.profile);
        setProfileNameInput(data.profile.name || '');
        setProfileAboutInput(data.profile.about || '');
      }
      if (data.botSettings) setBotSettings(data.botSettings);
      if (data.branding) setBranding(data.branding);
      if (data.menuMedia) {
        setMenuMedia(data.menuMedia);
        setMenuMediaVersion((v) => v + 1);
      }
      if (data.customCallMedia) {
        setCallState((prev) => ({ ...prev, customCallMedia: data.customCallMedia }));
      }
      if (data.autoReact) setAutoReact(data.autoReact);
      if (data.privacy) setPrivacy(data.privacy);
      if (typeof data.disappearingDuration === 'number') {
        setDisappearingDuration(data.disappearingDuration);
      }
      if (typeof data.disableLinkPreviews === 'boolean') {
        setDisableLinkPreviews(data.disableLinkPreviews);
      }
      if (data.cron) {
        setCronStatus(data.cron);
      }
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
        const parsed = JSON.parse(evt.data) as CallStateSnapshot;
        setCallState((prev) => ({
          activeCall: parsed.activeCall ?? null,
          pendingIncoming: parsed.pendingIncoming ?? [],
          incomingMode: parsed.incomingMode || prev.incomingMode,
          antiCall: parsed.antiCall || prev.antiCall,
          customCallMedia: parsed.customCallMedia ?? prev.customCallMedia,
          history: parsed.history ?? prev.history,
        }));
      } catch {
        // ignore bad JSON
      }
    };
    const handleAudioEvent = (evt: MessageEvent) => {
      try {
        const parsed = JSON.parse(evt.data) as {
          pcmBase64?: string;
          sampleRate?: number;
          level?: number;
        };
        if (parsed.pcmBase64) {
          schedulePeerPcmChunk(parsed.pcmBase64, parsed.sampleRate || 16000, parsed.level || 0);
        }
      } catch {
        // ignore bad audio chunk
      }
    };
    es.addEventListener('state', handleStateEvent as EventListener);
    es.addEventListener('audio', handleAudioEvent as EventListener);
    return () => {
      es.close();
    };
  }, [token, schedulePeerPcmChunk]);

  useEffect(() => {
    if (!callState.activeCall) {
      setCallElapsedSec(0);
      if (micActive) {
        stopMicCapture(false);
      }
      return;
    }
    const baseTime = callState.activeCall.connectedAt || callState.activeCall.startedAt;
    const updateElapsed = () => {
      setCallElapsedSec(Math.max(0, Math.floor((Date.now() - baseTime) / 1000)));
    };
    updateElapsed();
    const timer = window.setInterval(updateElapsed, 1000);
    return () => window.clearInterval(timer);
  }, [callState.activeCall, micActive, stopMicCapture]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      if (menuImagePreviewUrl) URL.revokeObjectURL(menuImagePreviewUrl);
      if (menuVideoPreviewUrl) URL.revokeObjectURL(menuVideoPreviewUrl);
      if (levelDecayRef.current) window.clearTimeout(levelDecayRef.current);
      if (playCtxRef.current) {
        playCtxRef.current.close().catch(() => {});
      }
      stopMicCapture(false);
    };
  }, [previewUrl, menuImagePreviewUrl, menuVideoPreviewUrl, stopMicCapture]);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setLoginError(null);
    const digits = loginPhone.replace(/\D/g, '');
    if (!digits || digits.length < 7) {
      setLoginError('Enter your valid WhatsApp number with country code.');
      return;
    }
    if (!loginPassword.trim()) {
      setLoginError('Enter the random password sent to your WhatsApp via .password or .settings.');
      return;
    }

    setLoginLoading(true);
    try {
      const res = await fetch('/api/settings/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phoneNumber: loginPhone.trim(),
          password: loginPassword.trim(),
        }),
      });
      const data = (await res.json()) as {
        success?: boolean;
        token?: string;
        cleanNumber?: string;
        error?: string;
      };
      if (!res.ok || !data.success || !data.token) {
        throw new Error(data.error || 'Invalid WhatsApp number or password.');
      }
      setLoginPassword('');
      onAuthenticated(data.token, data.cleanNumber || digits);
    } catch (err) {
      setLoginError(err instanceof Error ? err.message : 'Login failed.');
    } finally {
      setLoginLoading(false);
    }
  }

  async function handleSaveBotSettings(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setSavingBot(true);
    setBotMessage(null);
    try {
      const res = await fetch('/api/settings/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ...botSettings,
          autoReact,
        }),
      });
      if (res.status === 401) {
        onLogout();
        return;
      }
      const data = (await res.json()) as SettingsApiResponse;
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to save bot settings.');
      }
      if (data.botSettings) setBotSettings(data.botSettings);
      if (data.autoReact) setAutoReact(data.autoReact);
      setBotMessage({ type: 'ok', text: data.message || 'Bot settings saved.' });
    } catch (err) {
      setBotMessage({ type: 'err', text: err instanceof Error ? err.message : 'Save failed.' });
    } finally {
      setSavingBot(false);
    }
  }

  function formatMediaBytes(bytes: number) {
    if (!bytes || bytes <= 0) return 'Default';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  async function handleSaveBranding(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setSavingBranding(true);
    setBrandingMessage(null);
    try {
      const res = await fetch('/api/settings/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ branding }),
      });
      if (res.status === 401) {
        onLogout();
        return;
      }
      const data = (await res.json()) as SettingsApiResponse;
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to save branding & captions.');
      }
      if (data.branding) setBranding(data.branding);
      if (data.menuMedia) setMenuMedia(data.menuMedia);
      setBrandingMessage({ type: 'ok', text: 'Branding, menu captions, and media display mode saved.' });
    } catch (err) {
      setBrandingMessage({ type: 'err', text: err instanceof Error ? err.message : 'Save failed.' });
    } finally {
      setSavingBranding(false);
    }
  }

  function handleMenuImageFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] || null;
    if (menuImagePreviewUrl) URL.revokeObjectURL(menuImagePreviewUrl);
    setMenuImageFile(file);
    setMenuImagePreviewUrl(file ? URL.createObjectURL(file) : null);
    setMenuMediaMessage(null);
  }

  function handleMenuVideoFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] || null;
    if (menuVideoPreviewUrl) URL.revokeObjectURL(menuVideoPreviewUrl);
    setMenuVideoFile(file);
    setMenuVideoPreviewUrl(file ? URL.createObjectURL(file) : null);
    setMenuMediaMessage(null);
  }

  async function handleUploadMenuMedia(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    if (!menuImageFile && !menuVideoFile) {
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
      if (res.status === 401) {
        onLogout();
        return;
      }
      const data = (await res.json()) as SettingsApiResponse;
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to upload menu media.');
      }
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
      setMenuMediaMessage({ type: 'ok', text: data.message || 'Menu media saved.' });
    } catch (err) {
      setMenuMediaMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Menu media upload failed.',
      });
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
      if (res.status === 401) {
        onLogout();
        return;
      }
      const data = (await res.json()) as SettingsApiResponse;
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to reset menu media.');
      }
      if (data.menuMedia) setMenuMedia(data.menuMedia);
      setMenuMediaVersion((v) => v + 1);
      if (kind === 'image' || kind === 'all') {
        setMenuImageFile(null);
        if (menuImagePreviewUrl) {
          URL.revokeObjectURL(menuImagePreviewUrl);
          setMenuImagePreviewUrl(null);
        }
        if (menuImageInputRef.current) menuImageInputRef.current.value = '';
      }
      if (kind === 'video' || kind === 'all') {
        setMenuVideoFile(null);
        if (menuVideoPreviewUrl) {
          URL.revokeObjectURL(menuVideoPreviewUrl);
          setMenuVideoPreviewUrl(null);
        }
        if (menuVideoInputRef.current) menuVideoInputRef.current.value = '';
      }
      setMenuMediaMessage({ type: 'ok', text: data.message || 'Reset to default menu media.' });
    } catch (err) {
      setMenuMediaMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Reset failed.',
      });
    } finally {
      setUploadingMenuMedia(false);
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
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ...privacy,
          disappearingDuration,
          disableLinkPreviews,
        }),
      });
      if (res.status === 401) {
        onLogout();
        return;
      }
      const data = (await res.json()) as SettingsApiResponse;
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to update WhatsApp privacy settings.');
      }
      if (data.privacy) setPrivacy(data.privacy);
      if (typeof data.disappearingDuration === 'number') setDisappearingDuration(data.disappearingDuration);
      if (typeof data.disableLinkPreviews === 'boolean') setDisableLinkPreviews(data.disableLinkPreviews);
      setPrivacyMessage({
        type: 'ok',
        text: data.message || 'WhatsApp privacy settings updated live.',
      });
    } catch (err) {
      setPrivacyMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Privacy update failed.',
      });
    } finally {
      setSavingPrivacy(false);
    }
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] || null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(file);
    setPreviewUrl(file ? URL.createObjectURL(file) : null);
    setProfileMessage(null);
  }

  async function handleUploadProfilePic() {
    if (!token || !selectedFile) return;
    setSavingProfilePic(true);
    setProfileMessage(null);
    try {
      const formData = new FormData();
      formData.append('image', selectedFile);
      const res = await fetch('/api/settings/profile-pic', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      if (res.status === 401) {
        onLogout();
        return;
      }
      const data = (await res.json()) as SettingsApiResponse;
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to upload profile picture.');
      }
      if (data.profile) setProfile((prev) => ({ ...prev, ...data.profile }));
      setSelectedFile(null);
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        setPreviewUrl(null);
      }
      setProfileMessage({ type: 'ok', text: data.message || 'Profile picture updated.' });
    } catch (err) {
      setProfileMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to update profile picture.',
      });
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
      if (res.status === 401) {
        onLogout();
        return;
      }
      const data = (await res.json()) as SettingsApiResponse;
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to remove profile picture.');
      }
      if (data.profile) {
        setProfile((prev) => ({ ...prev, ...data.profile, avatarUrl: null }));
      } else {
        setProfile((prev) => ({ ...prev, avatarUrl: null }));
      }
      setProfileMessage({ type: 'ok', text: data.message || 'Profile picture removed.' });
    } catch (err) {
      setProfileMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to remove profile picture.',
      });
    } finally {
      setSavingProfilePic(false);
    }
  }

  async function handleUpdateProfileInfo(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setSavingProfileInfo(true);
    setProfileMessage(null);
    try {
      const res = await fetch('/api/settings/profile-info', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: profileNameInput,
          about: profileAboutInput,
        }),
      });
      if (res.status === 401) {
        onLogout();
        return;
      }
      const data = (await res.json()) as SettingsApiResponse;
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to update profile info.');
      }
      if (data.profile) setProfile((prev) => ({ ...prev, ...data.profile }));
      setProfileMessage({ type: 'ok', text: data.message || 'Profile info updated.' });
    } catch (err) {
      setProfileMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Profile info update failed.',
      });
    } finally {
      setSavingProfileInfo(false);
    }
  }

  async function handleRunCronCheck() {
    if (!token) return;
    setRunningCron(true);
    setCronMessage(null);
    try {
      const res = await fetch('/api/settings/cron/run', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        onLogout();
        return;
      }
      const data = (await res.json()) as SettingsApiResponse;
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to run cron keep-alive check.');
      }
      if (data.cron) setCronStatus(data.cron);
      setCronMessage({ type: 'ok', text: data.message || 'Keep-alive check completed.' });
    } catch (err) {
      setCronMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Cron check failed.',
      });
    } finally {
      setRunningCron(false);
    }
  }

  async function copyCronEndpoint(urlText: string) {
    try {
      await navigator.clipboard.writeText(urlText);
      setCopiedCronUrl(true);
      window.setTimeout(() => setCopiedCronUrl(false), 1800);
    } catch {
      // Clipboard blocked
    }
  }

  async function handleWipeBotSession() {
    if (!token) return;
    setWipingSession(true);
    setWipeMessage(null);
    try {
      const res = await fetch('/api/settings/wipe-session', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        onLogout();
        return;
      }
      const data = (await res.json()) as SettingsApiResponse;
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to log out and wipe WhatsApp session.');
      }
      setConnected(false);
      setProfile((prev) => ({ ...prev, connected: false }));
      setConfirmWipeSession(false);
      const wipedNum = data.cleanNumber || cleanNumber || '';
      setWipeMessage({
        type: 'ok',
        text: data.message || `WhatsApp session wiped for +${wipedNum}. You can relink from Pair Bot.`,
      });
      if (wipedNum && onSessionWiped) {
        onSessionWiped(wipedNum);
      }
    } catch (err) {
      setWipeMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to wipe WhatsApp session.',
      });
    } finally {
      setWipingSession(false);
    }
  }

  async function handleStartCustomCall(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setCallFeedback(null);
    if (!callPhoneInput.trim()) {
      setCallFeedback({ type: 'err', text: 'Enter the target phone number first (e.g. 03001234567).' });
      return;
    }
    if (callTypeInput === 'video' && !callMediaFile && !callMediaUrl.trim()) {
      setCallFeedback({ type: 'err', text: 'Video calls require uploading a video file or pasting a Video/YouTube URL.' });
      return;
    }

    await unlockSpeakerAudio();
    setStartingCall(true);
    try {
      const fd = new FormData();
      fd.append('phoneNumber', callPhoneInput.trim());
      fd.append('isVideo', String(callTypeInput === 'video'));
      fd.append('orientation', callOrientation);
      fd.append('durationSeconds', String(Math.max(10, Math.min(3600, Number(callDurationSec) || 120))));
      if (callMediaUrl.trim()) {
        fd.append('mediaUrl', callMediaUrl.trim());
      }
      if (callMediaFile) {
        fd.append('media', callMediaFile);
      }

      const res = await fetch('/api/settings/call/start', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      if (res.status === 401) {
        onLogout();
        return;
      }
      const data = (await res.json()) as CallStateSnapshot & {
        success?: boolean;
        error?: string;
        message?: string;
      };
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to place WhatsApp call.');
      }
      setCallState({
        activeCall: data.activeCall || null,
        pendingIncoming: data.pendingIncoming || [],
        incomingMode: data.incomingMode || 'menu',
        antiCall: data.antiCall || 'decline',
        customCallMedia: data.customCallMedia,
        history: data.history || [],
      });
      setCallFeedback({ type: 'ok', text: data.message || 'Call initiated.' });
    } catch (err) {
      setCallFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to start call.',
      });
    } finally {
      setStartingCall(false);
    }
  }

  async function handleSaveCustomCallMedia(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    if (!customVoiceFile) {
      setCustomMediaFeedback({ type: 'err', text: 'Select an audio/voice file (or video to extract audio) first.' });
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
      if (res.status === 401) {
        onLogout();
        return;
      }
      const data = (await res.json()) as SettingsApiResponse & { antiCall?: BotSettingsState['antiCall'] };
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to save custom call audio.');
      }
      setCustomVoiceFile(null);
      if (customVoiceInputRef.current) {
        customVoiceInputRef.current.value = '';
      }
      if (data.customCallMedia) {
        setCallState((prev) => ({
          ...prev,
          antiCall: data.antiCall || 'custom',
          customCallMedia: data.customCallMedia,
        }));
      }
      setBotSettings((prev) => ({ ...prev, antiCall: 'custom' }));
      setCustomMediaFeedback({
        type: 'ok',
        text: data.message || 'Custom answer audio saved for BOTH audio and video calls.',
      });
    } catch (err) {
      setCustomMediaFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save custom call audio.',
      });
    } finally {
      setSavingCustomCallMedia(false);
    }
  }

  async function handleClearCustomCallMedia(kind: 'voice' | 'video' | 'all') {
    if (!token) return;
    setSavingCustomCallMedia(true);
    setCustomMediaFeedback(null);
    try {
      const res = await fetch(`/api/settings/call/custom-media?kind=${encodeURIComponent(kind)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        onLogout();
        return;
      }
      const data = (await res.json()) as SettingsApiResponse;
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to clear custom call media.');
      }
      setCustomVoiceFile(null);
      if (customVoiceInputRef.current) {
        customVoiceInputRef.current.value = '';
      }
      if (data.customCallMedia) {
        setCallState((prev) => ({ ...prev, customCallMedia: data.customCallMedia }));
      }
      setCustomMediaFeedback({ type: 'ok', text: data.message || 'Cleared custom call media.' });
    } catch (err) {
      setCustomMediaFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Clear failed.',
      });
    } finally {
      setSavingCustomCallMedia(false);
    }
  }

  async function handleCallAction(action: string, extra: Record<string, unknown> = {}) {
    if (!token) return;
    await unlockSpeakerAudio();
    setCallActionBusy(true);
    setCallFeedback(null);
    try {
      const res = await fetch('/api/settings/call/action', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action, ...extra }),
      });
      if (res.status === 401) {
        onLogout();
        return;
      }
      const data = (await res.json()) as CallStateSnapshot & { success?: boolean; error?: string };
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Call action failed.');
      }
      setCallState({
        activeCall: data.activeCall || null,
        pendingIncoming: data.pendingIncoming || [],
        incomingMode: data.incomingMode || 'menu',
        antiCall: data.antiCall || 'decline',
        customCallMedia: data.customCallMedia,
        history: data.history || [],
      });
    } catch (err) {
      setCallFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Call action failed.',
      });
    } finally {
      setCallActionBusy(false);
    }
  }

  async function handleToggleMicTalkback() {
    if (micActive) {
      await stopMicCapture(true);
      return;
    }
    if (!token || !callState.activeCall) return;
    setCallFeedback(null);

    try {
      await unlockSpeakerAudio();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const src = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(2048, 1, 1);

      let pendingSamples: number[] = [];
      const inRate = ctx.sampleRate || 48000;
      const outRate = 16000;

      proc.onaudioprocess = (ev) => {
        const input = ev.inputBuffer.getChannelData(0);
        const ratio = inRate / outRate;
        const outLen = Math.max(1, Math.floor(input.length / ratio));
        for (let i = 0; i < outLen; i++) {
          const sample = Math.max(-1, Math.min(1, input[Math.floor(i * ratio)] || 0));
          pendingSamples.push(sample < 0 ? Math.round(sample * 32768) : Math.round(sample * 32767));
        }

        if (pendingSamples.length >= 1600) {
          const chunk = new Int16Array(pendingSamples.splice(0, 1600));
          const u8 = new Uint8Array(chunk.buffer);
          let bin = '';
          for (let j = 0; j < u8.length; j++) {
            bin += String.fromCharCode(u8[j]);
          }
          const pcmBase64 = window.btoa(bin);
          fetch('/api/settings/call/talk', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ pcmBase64 }),
          }).catch(() => {});
        }
      };

      src.connect(proc);
      proc.connect(ctx.destination);
      micStreamRef.current = stream;
      micCtxRef.current = ctx;
      micProcRef.current = proc;

      await fetch('/api/settings/call/action', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: 'mic_on' }),
      });

      setMicActive(true);
    } catch (err) {
      await stopMicCapture(false);
      setCallFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Microphone permission denied or unavailable.',
      });
    }
  }

  // ── UNAUTHENTICATED LOGIN VIEW ───────────────────────────────────────────
  if (!token) {
    return (
      <div className="w-full max-w-md mx-auto">
        <div className="bg-[#121a24] border border-slate-800 rounded-xl p-6 sm:p-8 space-y-6">
          <div className="space-y-2">
            <p className="text-xs font-medium text-emerald-400 tracking-wide">
              Owner Settings Access
            </p>
            <h1 className="text-2xl font-semibold tracking-tight text-white">
              Sign in to Bot Settings
            </h1>
            <p className="text-xs leading-relaxed text-slate-400">
              Type <span className="font-mono text-slate-200">.password</span> or{' '}
              <span className="font-mono text-slate-200">.settings</span> in WhatsApp to get your
              random password with a Copy button.
            </p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="settings-phone" className="block text-sm font-medium text-slate-200">
                WhatsApp Number
              </label>
              <div className="relative">
                <Smartphone
                  className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="settings-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="username"
                  placeholder="+923299931199"
                  value={loginPhone}
                  onChange={(e) => setLoginPhone(e.target.value)}
                  disabled={loginLoading}
                  className="w-full h-11 pl-10 pr-4 bg-[#0b1118] border border-slate-700 rounded-lg text-sm font-mono text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 transition-colors"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="settings-password" className="block text-sm font-medium text-slate-200">
                Password
              </label>
              <div className="relative">
                <Lock
                  className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="settings-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="Enter WhatsApp password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  disabled={loginLoading}
                  className="w-full h-11 pl-10 pr-10 bg-[#0b1118] border border-slate-700 rounded-lg text-sm font-mono text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {loginError && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-red-950/50 border border-red-800/70 text-xs text-red-200 leading-relaxed"
              >
                {loginError}
              </div>
            )}

            <button
              type="submit"
              disabled={loginLoading}
              className="w-full h-11 px-5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-2"
            >
              {loginLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Verifying...</span>
                </>
              ) : (
                <span>Login</span>
              )}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // ── AUTHENTICATED SETTINGS WORKSPACE ─────────────────────────────────────
  const activeAvatar = previewUrl || profile.avatarUrl;

  return (
    <div className="w-full max-w-5xl mx-auto space-y-6">
      {/* Top Identity & Actions Bar */}
      <div className="bg-[#121a24] border border-slate-800 rounded-xl p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-full bg-[#0b1118] border border-slate-700 overflow-hidden flex items-center justify-center shrink-0">
            {activeAvatar ? (
              <img
                src={activeAvatar}
                alt="WhatsApp Profile"
                className="w-full h-full object-cover"
              />
            ) : (
              <User className="w-5 h-5 text-slate-400" aria-hidden="true" />
            )}
          </div>
          <div>
            <h1 className="text-lg font-semibold text-white">
              {profile.name || `+${cleanNumber}`}
            </h1>
            <p className="text-xs text-slate-400 font-mono">
              +{cleanNumber} ·{' '}
              <span className={connected ? 'text-emerald-400' : 'text-amber-400'}>
                {connected ? 'WhatsApp Connected' : 'WhatsApp Offline'}
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={fetchSettingsState}
            disabled={loadingState || wipingSession}
            className="px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#0b1118] border border-slate-700 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingState ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          {confirmWipeSession ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={wipingSession}
                onClick={handleWipeBotSession}
                className="px-3 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-500 disabled:opacity-60 rounded-lg inline-flex items-center gap-1.5 transition-colors"
              >
                {wipingSession ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>Confirm Wipe &amp; Relink</span>
              </button>
              <button
                type="button"
                disabled={wipingSession}
                onClick={() => setConfirmWipeSession(false)}
                className="px-3 py-2 text-xs font-medium text-slate-300 bg-[#0b1118] border border-slate-700 hover:bg-slate-800 rounded-lg transition-colors"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmWipeSession(true)}
              className="px-3.5 py-2 text-xs font-medium text-red-200 bg-red-950/40 border border-red-800/60 hover:bg-red-900/50 rounded-lg inline-flex items-center gap-1.5 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Logout &amp; Wipe Session</span>
            </button>
          )}
          <button
            type="button"
            onClick={onLogout}
            disabled={wipingSession}
            className="px-3.5 py-2 text-xs font-medium text-slate-300 bg-[#0b1118] border border-slate-700 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>

      {wipeMessage && (
        <div
          className={`p-3.5 rounded-lg text-xs border ${
            wipeMessage.type === 'ok'
              ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-200'
              : 'bg-red-950/40 border-red-800/70 text-red-200'
          }`}
        >
          {wipeMessage.text}
        </div>
      )}

      {loadError && (
        <div className="p-3.5 rounded-lg bg-red-950/50 border border-red-800/70 text-xs text-red-200">
          {loadError}
        </div>
      )}

      {!connected && (
        <div className="p-3.5 rounded-lg bg-amber-950/40 border border-amber-700/60 text-xs text-amber-200">
          This WhatsApp number is not actively connected right now. Bot config saves locally, while
          Profile Picture and Live WhatsApp Privacy updates require the device to be linked and online.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Bot Controls + Profile Picture & Bio */}
        <div className="lg:col-span-6 space-y-6">
          {/* Bot Behavior & Auto React */}
          <form
            onSubmit={handleSaveBotSettings}
            className="bg-[#121a24] border border-slate-800 rounded-xl p-5 sm:p-6 space-y-5"
          >
            <div className="flex items-center gap-2.5 border-b border-slate-800 pb-3">
              <Sliders className="w-4 h-4 text-emerald-400" aria-hidden="true" />
              <h2 className="text-base font-semibold text-white">Bot Controls & Auto React</h2>
            </div>

            <div className="divide-y divide-slate-800/70">
              <ToggleSwitch
                id="always-online"
                label="Always Online"
                hint="Keep your WhatsApp presence marked online while the bot runs"
                checked={botSettings.alwaysOnline}
                onChange={(val) => setBotSettings((prev) => ({ ...prev, alwaysOnline: val }))}
              />

              <ToggleSwitch
                id="auto-read"
                label="Auto Read Messages"
                hint="Automatically mark incoming chats as read"
                checked={botSettings.autoRead}
                onChange={(val) => setBotSettings((prev) => ({ ...prev, autoRead: val }))}
              />

              <ToggleSwitch
                id="button-mode"
                label="Interactive Buttons"
                hint="Send quick tap buttons with bot responses"
                checked={botSettings.buttonMode}
                onChange={(val) =>
                  setBotSettings((prev) => ({
                    ...prev,
                    buttonMode: val,
                    buttonStyle: val ? (prev.buttonStyle === '4' ? '1' : prev.buttonStyle) : '4',
                  }))
                }
              />
            </div>

            {/* Prefix, Mode, Menu Style & Anti-Call */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div className="space-y-1.5">
                <label htmlFor="bot-prefix" className="block text-xs font-medium text-slate-300">
                  Prefix
                </label>
                <input
                  id="bot-prefix"
                  type="text"
                  maxLength={5}
                  value={botSettings.prefix}
                  onChange={(e) => setBotSettings((prev) => ({ ...prev, prefix: e.target.value }))}
                  placeholder="."
                  className="w-full h-10 px-3 bg-[#0b1118] border border-slate-700 rounded-lg text-sm font-mono text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="command-mode" className="block text-xs font-medium text-slate-300">
                  Bot Mode
                </label>
                <select
                  id="command-mode"
                  value={botSettings.commandMode}
                  onChange={(e) =>
                    setBotSettings((prev) => ({
                      ...prev,
                      commandMode: e.target.value === 'private' ? 'private' : 'public',
                    }))
                  }
                  className="w-full h-10 px-3 bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
                >
                  <option value="public">Public</option>
                  <option value="private">Private (Owner Only)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="button-style" className="block text-xs font-medium text-slate-300">
                  Menu / Button Style
                </label>
                <select
                  id="button-style"
                  value={botSettings.buttonStyle}
                  onChange={(e) => {
                    const nextStyle = e.target.value as BotSettingsState['buttonStyle'];
                    setBotSettings((prev) => ({
                      ...prev,
                      buttonStyle: nextStyle,
                      buttonMode: nextStyle !== '4',
                    }));
                  }}
                  className="w-full h-10 px-3 bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
                >
                  <option value="1">Native Flow Interactive Cards (.bset 1) — Default</option>
                  <option value="2">Sectioned List Drawer (.bset 2)</option>
                  <option value="3">Classic Legacy Reply Buttons (.bset 3)</option>
                  <option value="5">Rich Swipeable Carousel (.bset 5)</option>
                  <option value="6">Rich Message Buttons (.bset 6)</option>
                  <option value="4">Plain Text Only (.bset 4)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="anti-call" className="block text-xs font-medium text-slate-300">
                  Anti-Call
                </label>
                <select
                  id="anti-call"
                  value={botSettings.antiCall}
                  onChange={(e) =>
                    setBotSettings((prev) => ({
                      ...prev,
                      antiCall: e.target.value as BotSettingsState['antiCall'],
                    }))
                  }
                  className="w-full h-10 px-3 bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
                >
                  <option value="decline">Reject / Decline Calls</option>
                  <option value="custom">Answer with Custom Media</option>
                  <option value="block">Block Callers</option>
                  <option value="off">Off</option>
                </select>
              </div>
            </div>

            {/* Auto-React Controls */}
            <div className="border-t border-slate-800 pt-4 space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Auto React Messages & Status
              </p>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <ToggleSwitch
                    id="ar-clients"
                    label="Auto React on Clients Messages"
                    checked={autoReact.clientsMsgReact}
                    onChange={(val) => setAutoReact((prev) => ({ ...prev, clientsMsgReact: val }))}
                  />
                  <input
                    type="text"
                    aria-label="Clients reaction emoji"
                    value={autoReact.clientsCustomEmoji}
                    onChange={(e) =>
                      setAutoReact((prev) => ({ ...prev, clientsCustomEmoji: e.target.value }))
                    }
                    className="w-20 h-9 px-2 text-center bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500 shrink-0"
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <ToggleSwitch
                    id="ar-every"
                    label="Auto React on Every Message"
                    checked={autoReact.everyMsgReact}
                    onChange={(val) => setAutoReact((prev) => ({ ...prev, everyMsgReact: val }))}
                  />
                  <input
                    type="text"
                    aria-label="Every message reaction emoji"
                    value={autoReact.everyCustomEmoji}
                    onChange={(e) =>
                      setAutoReact((prev) => ({ ...prev, everyCustomEmoji: e.target.value }))
                    }
                    className="w-20 h-9 px-2 text-center bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500 shrink-0"
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <ToggleSwitch
                    id="ar-status"
                    label="Auto React on WhatsApp Status"
                    checked={autoReact.statusReact}
                    onChange={(val) => setAutoReact((prev) => ({ ...prev, statusReact: val }))}
                  />
                  <input
                    type="text"
                    aria-label="Status reaction emoji"
                    value={autoReact.statusCustomEmoji}
                    onChange={(e) =>
                      setAutoReact((prev) => ({ ...prev, statusCustomEmoji: e.target.value }))
                    }
                    className="w-20 h-9 px-2 text-center bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500 shrink-0"
                  />
                </div>
              </div>
            </div>

            {botMessage && (
              <div
                className={`p-3 rounded-lg text-xs border ${
                  botMessage.type === 'ok'
                    ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-200'
                    : 'bg-red-950/40 border-red-800/70 text-red-200'
                }`}
              >
                {botMessage.text}
              </div>
            )}

            <button
              type="submit"
              disabled={savingBot}
              className="w-full h-10 px-4 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-2"
            >
              {savingBot ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>Save Bot Settings</span>
            </button>
          </form>

          {/* Profile Picture & WhatsApp Info Card */}
          <div className="bg-[#121a24] border border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
            <div className="flex items-center gap-2.5 border-b border-slate-800 pb-3">
              <Camera className="w-4 h-4 text-emerald-400" aria-hidden="true" />
              <h2 className="text-base font-semibold text-white">Profile Picture & Profile Info</h2>
            </div>

            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
              <div className="w-20 h-20 rounded-xl bg-[#0b1118] border border-slate-700 overflow-hidden flex items-center justify-center shrink-0">
                {activeAvatar ? (
                  <img src={activeAvatar} alt="Profile Preview" className="w-full h-full object-cover" />
                ) : (
                  <User className="w-7 h-7 text-slate-500" />
                )}
              </div>

              <div className="flex-1 space-y-2.5 w-full">
                <input
                  id="dp-file-input"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleFileChange}
                  className="block w-full text-xs text-slate-300 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border file:border-slate-700 file:text-xs file:font-medium file:bg-[#0b1118] file:text-slate-200 hover:file:bg-slate-800"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!connected || !selectedFile || savingProfilePic}
                    onClick={handleUploadProfilePic}
                    className="px-3.5 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-lg inline-flex items-center gap-1.5 transition-colors"
                  >
                    {savingProfilePic ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Camera className="w-3.5 h-3.5" />
                    )}
                    <span>Update Profile Picture</span>
                  </button>
                  <button
                    type="button"
                    disabled={!connected || savingProfilePic}
                    onClick={handleRemoveProfilePic}
                    className="px-3.5 py-2 text-xs font-medium bg-[#0b1118] hover:bg-slate-800 border border-slate-700 disabled:opacity-50 text-slate-300 rounded-lg inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove Photo</span>
                  </button>
                </div>
              </div>
            </div>

            <form onSubmit={handleUpdateProfileInfo} className="border-t border-slate-800 pt-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="profile-name" className="block text-xs font-medium text-slate-300">
                    WhatsApp Display Name
                  </label>
                  <input
                    id="profile-name"
                    type="text"
                    maxLength={25}
                    value={profileNameInput}
                    onChange={(e) => setProfileNameInput(e.target.value)}
                    placeholder="ZAID LTD."
                    className="w-full h-10 px-3 bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="profile-about" className="block text-xs font-medium text-slate-300">
                    About / Bio
                  </label>
                  <input
                    id="profile-about"
                    type="text"
                    maxLength={139}
                    value={profileAboutInput}
                    onChange={(e) => setProfileAboutInput(e.target.value)}
                    placeholder="Available"
                    className="w-full h-10 px-3 bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {profileMessage && (
                <div
                  className={`p-3 rounded-lg text-xs border ${
                    profileMessage.type === 'ok'
                      ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-200'
                      : 'bg-red-950/40 border-red-800/70 text-red-200'
                  }`}
                >
                  {profileMessage.text}
                </div>
              )}

              <button
                type="submit"
                disabled={!connected || savingProfileInfo}
                className="px-4 h-9 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-2"
              >
                {savingProfileInfo && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Update Name & About</span>
              </button>
            </form>
          </div>
        </div>

        {/* Right Column: Complete WhatsApp Account Privacy Settings */}
        <form
          onSubmit={handleSavePrivacy}
          className="lg:col-span-6 bg-[#121a24] border border-slate-800 rounded-xl p-5 sm:p-6 space-y-5"
        >
          <div className="flex items-center gap-2.5 border-b border-slate-800 pb-3">
            <Shield className="w-4 h-4 text-emerald-400" aria-hidden="true" />
            <div>
              <h2 className="text-base font-semibold text-white">WhatsApp Privacy Controls</h2>
              <p className="text-xs text-slate-400">
                Modify live WhatsApp privacy settings directly from your linked bot.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="priv-last" className="block text-xs font-medium text-slate-300">
                Last Seen
              </label>
              <select
                id="priv-last"
                value={privacy.last}
                onChange={(e) =>
                  setPrivacy((p) => ({ ...p, last: e.target.value as PrivacyState['last'] }))
                }
                className="w-full h-10 px-3 bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="all">Everyone</option>
                <option value="contacts">My Contacts</option>
                <option value="contact_blacklist">My Contacts Except...</option>
                <option value="none">Nobody</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="priv-online" className="block text-xs font-medium text-slate-300">
                Who Can See When I&apos;m Online
              </label>
              <select
                id="priv-online"
                value={privacy.online}
                onChange={(e) =>
                  setPrivacy((p) => ({ ...p, online: e.target.value as PrivacyState['online'] }))
                }
                className="w-full h-10 px-3 bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="all">Everyone</option>
                <option value="match_last_seen">Same as Last Seen</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="priv-profile" className="block text-xs font-medium text-slate-300">
                Profile Photo
              </label>
              <select
                id="priv-profile"
                value={privacy.profile}
                onChange={(e) =>
                  setPrivacy((p) => ({ ...p, profile: e.target.value as PrivacyState['profile'] }))
                }
                className="w-full h-10 px-3 bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="all">Everyone</option>
                <option value="contacts">My Contacts</option>
                <option value="contact_blacklist">My Contacts Except...</option>
                <option value="none">Nobody</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="priv-status" className="block text-xs font-medium text-slate-300">
                About
              </label>
              <select
                id="priv-status"
                value={privacy.status}
                onChange={(e) =>
                  setPrivacy((p) => ({ ...p, status: e.target.value as PrivacyState['status'] }))
                }
                className="w-full h-10 px-3 bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="all">Everyone</option>
                <option value="contacts">My Contacts</option>
                <option value="contact_blacklist">My Contacts Except...</option>
                <option value="none">Nobody</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="priv-groupadd" className="block text-xs font-medium text-slate-300">
                Groups (Who Can Add Me)
              </label>
              <select
                id="priv-groupadd"
                value={privacy.groupadd}
                onChange={(e) =>
                  setPrivacy((p) => ({
                    ...p,
                    groupadd: e.target.value as PrivacyState['groupadd'],
                  }))
                }
                className="w-full h-10 px-3 bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="all">Everyone</option>
                <option value="contacts">My Contacts</option>
                <option value="contact_blacklist">My Contacts Except...</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="priv-receipts" className="block text-xs font-medium text-slate-300">
                Read Receipts (Blue Ticks)
              </label>
              <select
                id="priv-receipts"
                value={privacy.readreceipts}
                onChange={(e) =>
                  setPrivacy((p) => ({
                    ...p,
                    readreceipts: e.target.value as PrivacyState['readreceipts'],
                  }))
                }
                className="w-full h-10 px-3 bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="all">Enabled (Blue Ticks On)</option>
                <option value="none">Disabled (Blue Ticks Off)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="priv-calls" className="block text-xs font-medium text-slate-300">
                Incoming Calls Privacy
              </label>
              <select
                id="priv-calls"
                value={privacy.calladd}
                onChange={(e) =>
                  setPrivacy((p) => ({ ...p, calladd: e.target.value as PrivacyState['calladd'] }))
                }
                className="w-full h-10 px-3 bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="all">Allow All Callers</option>
                <option value="known">Silence Unknown Callers</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="priv-messages" className="block text-xs font-medium text-slate-300">
                Messages Privacy
              </label>
              <select
                id="priv-messages"
                value={privacy.messages}
                onChange={(e) =>
                  setPrivacy((p) => ({
                    ...p,
                    messages: e.target.value as PrivacyState['messages'],
                  }))
                }
                className="w-full h-10 px-3 bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="all">Everyone</option>
                <option value="contacts">My Contacts Only</option>
              </select>
            </div>

            <div className="sm:col-span-2 space-y-1.5">
              <label htmlFor="priv-disappearing" className="block text-xs font-medium text-slate-300">
                Default Disappearing Message Timer (New Chats)
              </label>
              <select
                id="priv-disappearing"
                value={disappearingDuration}
                onChange={(e) => setDisappearingDuration(Number(e.target.value))}
                className="w-full h-10 px-3 bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
              >
                <option value={0}>Off</option>
                <option value={86400}>24 Hours</option>
                <option value={604800}>7 Days</option>
                <option value={7776000}>90 Days</option>
              </select>
            </div>
          </div>

          <div className="border-t border-slate-800 pt-2">
            <ToggleSwitch
              id="priv-link-previews"
              label="Disable Link Previews"
              hint="Prevent WhatsApp from generating IP/metadata previews when you send URLs"
              checked={disableLinkPreviews}
              onChange={setDisableLinkPreviews}
            />
          </div>

          {privacyMessage && (
            <div
              className={`p-3 rounded-lg text-xs border ${
                privacyMessage.type === 'ok'
                  ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-200'
                  : 'bg-red-950/40 border-red-800/70 text-red-200'
              }`}
            >
              {privacyMessage.text}
            </div>
          )}

          <button
            type="submit"
            disabled={!connected || savingPrivacy}
            className="w-full h-10 px-4 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-2"
          >
            {savingPrivacy ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Shield className="w-4 h-4" />
            )}
            <span>Apply Privacy to WhatsApp</span>
          </button>
        </form>
      </div>

      {/* Full Bot Branding, Captions & Dual Menu Media Studio (Image + Video) */}
      <div className="bg-[#121a24] border border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <Sparkles className="w-4 h-4 text-emerald-400" aria-hidden="true" />
            <div>
              <h2 className="text-base font-semibold text-white">Bot Branding &amp; Menu Media Studio</h2>
              <p className="text-xs text-slate-400">
                Customize bot identity, menu captions, auto-status reply, and upload both a Menu Image and Menu Video for Rich Carousel (.bset 5) and Meta Sheets (.metamenu).
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Identity & Captions Form */}
          <form onSubmit={handleSaveBranding} className="lg:col-span-5 space-y-3.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="brand-bot-name" className="block text-xs font-medium text-slate-300">
                  Bot Name
                </label>
                <input
                  id="brand-bot-name"
                  type="text"
                  maxLength={48}
                  value={branding.botName}
                  onChange={(e) => setBranding((prev) => ({ ...prev, botName: e.target.value }))}
                  placeholder="ZAID MD"
                  className="w-full h-10 px-3 bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="brand-owner-name" className="block text-xs font-medium text-slate-300">
                  Owner / Brand Title
                </label>
                <input
                  id="brand-owner-name"
                  type="text"
                  maxLength={48}
                  value={branding.ownerName}
                  onChange={(e) => setBranding((prev) => ({ ...prev, ownerName: e.target.value }))}
                  placeholder="ZAID LTD."
                  className="w-full h-10 px-3 bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="brand-footer-caption" className="block text-xs font-medium text-slate-300">
                Footer &amp; Auto-Media Caption
              </label>
              <input
                id="brand-footer-caption"
                type="text"
                maxLength={140}
                value={branding.caption}
                onChange={(e) => setBranding((prev) => ({ ...prev, caption: e.target.value }))}
                placeholder="Powered By ZAID LTD."
                className="w-full h-10 px-3 bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="brand-menu-caption" className="block text-xs font-medium text-slate-300">
                Menu Intro Caption (Optional)
              </label>
              <textarea
                id="brand-menu-caption"
                rows={2}
                maxLength={280}
                value={branding.menuCaption}
                onChange={(e) => setBranding((prev) => ({ ...prev, menuCaption: e.target.value }))}
                placeholder="Select a category below to browse commands."
                className="w-full p-2.5 bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500 resize-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="brand-status-msg" className="block text-xs font-medium text-slate-300">
                Auto-Status Reply Text
              </label>
              <input
                id="brand-status-msg"
                type="text"
                maxLength={200}
                value={branding.autoStatusMsg}
                onChange={(e) => setBranding((prev) => ({ ...prev, autoStatusMsg: e.target.value }))}
                placeholder="Viewed By ZAID MD — Powered By ZAID LTD."
                className="w-full h-10 px-3 bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="brand-media-mode" className="block text-xs font-medium text-slate-300">
                Menu Media Display Mode
              </label>
              <select
                id="brand-media-mode"
                value={branding.menuMediaMode}
                onChange={(e) =>
                  setBranding((prev) => ({
                    ...prev,
                    menuMediaMode: e.target.value as BrandingState['menuMediaMode'],
                  }))
                }
                className="w-full h-10 px-3 bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="both">Auto (Show Both Video &amp; Image in Carousel)</option>
                <option value="video">Prefer Menu Header Video in Single Menus</option>
                <option value="image">Prefer Menu Cover Image Only</option>
              </select>
            </div>

            {brandingMessage && (
              <div
                className={`p-3 rounded-lg text-xs border ${
                  brandingMessage.type === 'ok'
                    ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-200'
                    : 'bg-red-950/40 border-red-800/70 text-red-200'
                }`}
              >
                {brandingMessage.text}
              </div>
            )}

            <button
              type="submit"
              disabled={savingBranding}
              className="w-full h-10 px-4 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap"
            >
              {savingBranding ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>Save Branding &amp; Captions</span>
            </button>
          </form>

          {/* Right: Dual Menu Cover Image + Menu Header Video Studio */}
          <form onSubmit={handleUploadMenuMedia} className="lg:col-span-7 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Slot 1: Menu Cover Image */}
              <div className="bg-[#0b1118] border border-slate-800 rounded-xl p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <ImageIcon className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                    <span className="text-xs font-semibold text-white truncate">Menu Cover Image</span>
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                    {menuMedia.hasCustomImage ? formatMediaBytes(menuMedia.imageSize) : 'Default'}
                  </span>
                </div>

                <div className="aspect-[16/10] w-full rounded-lg bg-[#121a24] border border-slate-800 overflow-hidden flex items-center justify-center">
                  {menuImagePreviewUrl ? (
                    <img
                      src={menuImagePreviewUrl}
                      alt="Selected Menu Cover Preview"
                      className="w-full h-full object-cover"
                    />
                  ) : token ? (
                    <img
                      key={`menu-img-${menuMediaVersion}`}
                      src={`/api/settings/menu-media/image?token=${encodeURIComponent(token)}&v=${menuMediaVersion}`}
                      alt="Active Menu Cover"
                      className="w-full h-full object-cover"
                    />
                  ) : null}
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span className="truncate font-mono">
                    {menuMedia.hasCustomImage ? menuMedia.imageName : menuMedia.defaultImageName}
                  </span>
                  {menuMedia.hasCustomImage && (
                    <button
                      type="button"
                      disabled={uploadingMenuMedia}
                      onClick={() => handleResetMenuMedia('image')}
                      className="text-slate-300 hover:text-white underline inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3 h-3" aria-hidden="true" />
                      <span>Reset</span>
                    </button>
                  )}
                </div>

                <input
                  ref={menuImageInputRef}
                  id="menu-cover-image-input"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleMenuImageFileChange}
                  className="block w-full text-xs text-slate-300 file:mr-2.5 file:py-1.5 file:px-2.5 file:rounded-lg file:border file:border-slate-700 file:text-xs file:font-medium file:bg-[#121a24] file:text-slate-200 hover:file:bg-slate-800"
                />
              </div>

              {/* Slot 2: Menu Header Video */}
              <div className="bg-[#0b1118] border border-slate-800 rounded-xl p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Video className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                    <span className="text-xs font-semibold text-white truncate">Menu Header Video</span>
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                    {menuMedia.hasCustomVideo ? formatMediaBytes(menuMedia.videoSize) : 'Default'}
                  </span>
                </div>

                <div className="aspect-[16/10] w-full rounded-lg bg-[#121a24] border border-slate-800 overflow-hidden flex items-center justify-center">
                  {menuVideoPreviewUrl ? (
                    <video
                      src={menuVideoPreviewUrl}
                      controls
                      muted
                      loop
                      playsInline
                      className="w-full h-full object-cover"
                    />
                  ) : token && (menuMedia.hasCustomVideo || menuMedia.hasDefaultVideo) ? (
                    <video
                      key={`menu-vid-${menuMediaVersion}`}
                      src={`/api/settings/menu-media/video?token=${encodeURIComponent(token)}&v=${menuMediaVersion}`}
                      controls
                      muted
                      loop
                      playsInline
                      preload="metadata"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="px-4 text-center space-y-1.5">
                      <Video className="w-6 h-6 text-slate-600 mx-auto" aria-hidden="true" />
                      <p className="text-[11px] text-slate-500">
                        Upload an MP4 video below to enable Video + Image Rich Carousels.
                      </p>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span className="truncate font-mono">
                    {menuMedia.hasCustomVideo ? menuMedia.videoName : menuMedia.defaultVideoName}
                  </span>
                  {menuMedia.hasCustomVideo && (
                    <button
                      type="button"
                      disabled={uploadingMenuMedia}
                      onClick={() => handleResetMenuMedia('video')}
                      className="text-slate-300 hover:text-white underline inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3 h-3" aria-hidden="true" />
                      <span>Reset</span>
                    </button>
                  )}
                </div>

                <input
                  ref={menuVideoInputRef}
                  id="menu-header-video-input"
                  type="file"
                  accept="video/mp4,video/quicktime,video/webm"
                  onChange={handleMenuVideoFileChange}
                  className="block w-full text-xs text-slate-300 file:mr-2.5 file:py-1.5 file:px-2.5 file:rounded-lg file:border file:border-slate-700 file:text-xs file:font-medium file:bg-[#121a24] file:text-slate-200 hover:file:bg-slate-800"
                />
              </div>
            </div>

            {menuMediaMessage && (
              <div
                className={`p-3 rounded-lg text-xs border ${
                  menuMediaMessage.type === 'ok'
                    ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-200'
                    : 'bg-red-950/40 border-red-800/70 text-red-200'
                }`}
              >
                {menuMediaMessage.text}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[11px] text-slate-400">
                Style 5 Carousel &amp; <span className="font-mono text-slate-200">.metamenu</span> show both Video &amp; Image together in one swipeable message.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {(menuMedia.hasCustomImage || menuMedia.hasCustomVideo) && (
                  <button
                    type="button"
                    disabled={uploadingMenuMedia}
                    onClick={() => handleResetMenuMedia('all')}
                    className="px-3 h-9 text-xs font-medium bg-[#0b1118] hover:bg-slate-800 border border-slate-700 disabled:opacity-50 text-slate-300 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Reset All</span>
                  </button>
                )}
                <button
                  type="submit"
                  disabled={uploadingMenuMedia || (!menuImageFile && !menuVideoFile)}
                  className="px-4 h-9 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-2 whitespace-nowrap"
                >
                  {uploadingMenuMedia ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                  <span>Save Menu Image &amp; Video</span>
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>

      {/* Live Call Studio (Custom Calls + Real-Time Peer Voice + 9:16 HD Video) */}
      <div className="bg-[#121a24] border border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <PhoneCall className="w-4 h-4 text-emerald-400" aria-hidden="true" />
            <div>
              <h2 className="text-base font-semibold text-white">Live Call Studio</h2>
              <p className="text-xs text-slate-400">
                Place custom WhatsApp audio/9:16 HD video calls and hear the remote person&apos;s voice live.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="live-incoming-mode" className="text-xs text-slate-400">
              Incoming Calls:
            </label>
            <select
              id="live-incoming-mode"
              value={callState.incomingMode}
              disabled={callActionBusy}
              onChange={(e) => handleCallAction('set_incoming_mode', { mode: e.target.value })}
              className="h-8 px-2.5 bg-[#0b1118] border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-emerald-500"
            >
              <option value="menu">Ask Menu (Accept / Reject)</option>
              <option value="auto">Auto Answer</option>
              <option value="outgoing">Outgoing Only</option>
            </select>
          </div>
        </div>

        {/* Incoming Ringing Banner */}
        {callState.pendingIncoming.length > 0 && (
          <div className="space-y-2">
            {callState.pendingIncoming.map((inc) => (
              <div
                key={inc.callId}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-lg bg-emerald-950/35 border border-emerald-600/60"
              >
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-full bg-emerald-600/20 border border-emerald-500/50 flex items-center justify-center shrink-0">
                    <PhoneIncoming className="w-4 h-4 text-emerald-400 animate-pulse" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-white">
                      Incoming {inc.isVideo ? 'Video' : 'Voice'} Call · {inc.peerDisplay}
                    </p>
                    <p className="text-xs font-mono text-emerald-300">ID: {inc.callId}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={callActionBusy}
                    onClick={() => handleCallAction('accept_audio', { callId: inc.callId })}
                    className="px-3 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg inline-flex items-center gap-1.5"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>Accept Audio</span>
                  </button>
                  <button
                    type="button"
                    disabled={callActionBusy}
                    onClick={() => handleCallAction('accept_video', { callId: inc.callId })}
                    className="px-3 py-1.5 text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white rounded-lg inline-flex items-center gap-1.5"
                  >
                    <Video className="w-3.5 h-3.5" />
                    <span>Accept Video</span>
                  </button>
                  <button
                    type="button"
                    disabled={callActionBusy}
                    onClick={() => handleCallAction('reject', { callId: inc.callId })}
                    className="px-3 py-1.5 text-xs font-semibold bg-red-600 hover:bg-red-500 text-white rounded-lg inline-flex items-center gap-1.5"
                  >
                    <PhoneOff className="w-3.5 h-3.5" />
                    <span>Reject</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Custom Outgoing Call Form */}
          <form onSubmit={handleStartCustomCall} className="lg:col-span-6 space-y-3.5 bg-[#0b1118] border border-slate-800 rounded-xl p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Place Custom Call
              </p>
              <div className="inline-flex rounded-lg border border-slate-700 bg-[#121a24] p-0.5">
                <button
                  type="button"
                  onClick={() => setCallTypeInput('video')}
                  className={`px-3 py-1 text-xs font-medium rounded-md inline-flex items-center gap-1.5 transition-colors ${
                    callTypeInput === 'video' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Video className="w-3.5 h-3.5" />
                  <span>Video Call</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCallTypeInput('audio')}
                  className={`px-3 py-1 text-xs font-medium rounded-md inline-flex items-center gap-1.5 transition-colors ${
                    callTypeInput === 'audio' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>Audio Call</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="call-phone" className="block text-xs font-medium text-slate-300">
                  Target Number
                </label>
                <input
                  id="call-phone"
                  type="text"
                  value={callPhoneInput}
                  onChange={(e) => setCallPhoneInput(e.target.value)}
                  placeholder="03001234567 or +92300..."
                  className="w-full h-9 px-3 bg-[#121a24] border border-slate-700 rounded-lg text-sm font-mono text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="call-duration" className="block text-xs font-medium text-slate-300">
                  Duration (seconds)
                </label>
                <input
                  id="call-duration"
                  type="number"
                  min={10}
                  max={3600}
                  value={callDurationSec}
                  onChange={(e) => setCallDurationSec(Number(e.target.value) || 120)}
                  className="w-full h-9 px-3 bg-[#121a24] border border-slate-700 rounded-lg text-sm font-mono text-white focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            {callTypeInput === 'video' && (
              <div className="space-y-1">
                <label htmlFor="call-orientation" className="block text-xs font-medium text-slate-300">
                  Video Aspect &amp; Full-Screen Mode
                </label>
                <select
                  id="call-orientation"
                  value={callOrientation}
                  onChange={(e) =>
                    setCallOrientation(e.target.value as 'portrait' | 'auto' | 'landscape')
                  }
                  className="w-full h-9 px-3 bg-[#121a24] border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-emerald-500"
                >
                  <option value="portrait">Portrait 9:16 Full HD (1080×1920)</option>
                  <option value="auto">Auto Detect From Video Source (Full HD)</option>
                  <option value="landscape">Landscape 16:9 Full HD (1920×1080)</option>
                </select>
              </div>
            )}

            <div className="space-y-1">
              <label htmlFor="call-media-url" className="block text-xs font-medium text-slate-300">
                Direct Media / Stream / YouTube URL {callTypeInput === 'audio' ? '(Optional)' : ''}
              </label>
              <input
                id="call-media-url"
                type="url"
                value={callMediaUrl}
                onChange={(e) => setCallMediaUrl(e.target.value)}
                placeholder="https://example.com/video.mp4 or YouTube URL"
                className="w-full h-9 px-3 bg-[#121a24] border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="call-media-file" className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Upload className="w-3.5 h-3.5 text-slate-400" />
                <span>Or Upload Video / Audio File (Max 100 MB)</span>
              </label>
              <input
                id="call-media-file"
                type="file"
                accept={callTypeInput === 'video' ? 'video/*' : 'audio/*,video/*'}
                onChange={(e) => setCallMediaFile(e.target.files?.[0] || null)}
                className="block w-full text-xs text-slate-300 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-slate-700 file:text-xs file:font-medium file:bg-[#121a24] file:text-slate-200 hover:file:bg-slate-800"
              />
            </div>

            <button
              type="submit"
              disabled={!connected || startingCall || Boolean(callState.activeCall)}
              className="w-full h-10 px-4 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors inline-flex items-center justify-center gap-2"
            >
              {startingCall ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : callTypeInput === 'video' ? (
                <Video className="w-4 h-4" />
              ) : (
                <PhoneCall className="w-4 h-4" />
              )}
              <span>
                {startingCall
                  ? 'Connecting Call...'
                  : callTypeInput === 'video'
                    ? 'Start HD Video Call'
                    : 'Start Voice Call'}
              </span>
            </button>
          </form>

          {/* Live Monitor + Remote Voice Stream + Talkback */}
          <div className="lg:col-span-6 space-y-4 bg-[#0b1118] border border-slate-800 rounded-xl p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Radio
                  className={`w-4 h-4 ${callState.activeCall ? 'text-emerald-400 animate-pulse' : 'text-slate-500'}`}
                />
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Live Call &amp; Remote Voice Monitor
                </p>
              </div>
              {callState.activeCall && (
                <span className="px-2 py-0.5 text-[11px] font-mono rounded bg-emerald-950/60 border border-emerald-700/60 text-emerald-300">
                  {callState.activeCall.status.toUpperCase()} ·{' '}
                  {`${Math.floor(callElapsedSec / 60)}:${String(callElapsedSec % 60).padStart(2, '0')}`}
                </span>
              )}
            </div>

            {callState.activeCall ? (
              <div className="space-y-3">
                <div className="p-3 rounded-lg bg-[#121a24] border border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-white">
                      {callState.activeCall.peerDisplay}
                    </p>
                    <p className="text-xs text-slate-400 font-mono">
                      {callState.activeCall.isVideo
                        ? `HD Video (${callState.activeCall.videoResolution || 'Portrait'})`
                        : 'Audio Call'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={callActionBusy}
                    onClick={() => handleCallAction('end')}
                    className="px-3 py-1.5 text-xs font-semibold bg-red-600 hover:bg-red-500 text-white rounded-lg inline-flex items-center gap-1.5"
                  >
                    <PhoneOff className="w-3.5 h-3.5" />
                    <span>End Call</span>
                  </button>
                </div>

                {/* Live Peer Voice Player */}
                <div className="p-3 rounded-lg bg-[#121a24] border border-slate-800 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-200">
                      Next Person&apos;s Live Voice
                    </span>
                    <div className="flex items-center gap-2">
                      {!audioUnlocked && listenEnabled && (
                        <button
                          type="button"
                          onClick={unlockSpeakerAudio}
                          className="px-2.5 py-1 text-[11px] font-semibold bg-amber-600 hover:bg-amber-500 text-white rounded-md"
                        >
                          Enable Browser Audio
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          await unlockSpeakerAudio();
                          setListenEnabled((v) => !v);
                        }}
                        className={`px-2.5 py-1 text-xs font-medium rounded-lg border inline-flex items-center gap-1.5 ${
                          listenEnabled
                            ? 'bg-emerald-950/50 border-emerald-700/60 text-emerald-300'
                            : 'bg-[#0b1118] border-slate-700 text-slate-400'
                        }`}
                      >
                        {listenEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                        <span>{listenEnabled ? 'Listening' : 'Muted Speaker'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Live Voice Level Meter */}
                  <div className="space-y-1">
                    <div className="h-2 w-full rounded-full bg-[#0b1118] overflow-hidden border border-slate-800">
                      <div
                        className="h-full bg-emerald-500 transition-all duration-75"
                        style={{ width: `${peerAudioLevel}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[11px] text-slate-500">
                        Voice level: {peerAudioLevel}%
                      </span>
                      <input
                        type="range"
                        aria-label="Remote voice volume"
                        min={0}
                        max={1}
                        step={0.05}
                        value={speakerVolume}
                        onChange={(e) => setSpeakerVolume(Number(e.target.value))}
                        className="w-28 accent-emerald-500"
                      />
                    </div>
                  </div>
                </div>

                {/* Live Call Controls + Mic Talkback */}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={callActionBusy}
                    onClick={() =>
                      handleCallAction(callState.activeCall?.muted ? 'unmute' : 'mute')
                    }
                    className="px-3 py-1.5 text-xs font-medium bg-[#121a24] border border-slate-700 hover:bg-slate-800 text-slate-200 rounded-lg inline-flex items-center gap-1.5"
                  >
                    {callState.activeCall.muted ? (
                      <VolumeX className="w-3.5 h-3.5 text-amber-400" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
                    )}
                    <span>{callState.activeCall.muted ? 'Unmute Media' : 'Mute Media'}</span>
                  </button>

                  {callState.activeCall.isVideo ? (
                    <button
                      type="button"
                      disabled={callActionBusy}
                      onClick={() =>
                        handleCallAction(
                          callState.activeCall?.screenSharing ? 'screenshare_off' : 'screenshare_on'
                        )
                      }
                      className="px-3 py-1.5 text-xs font-medium bg-[#121a24] border border-slate-700 hover:bg-slate-800 text-slate-200 rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Monitor className="w-3.5 h-3.5 text-sky-400" />
                      <span>
                        {callState.activeCall.screenSharing ? 'Stop Screen Share' : 'Screen Share'}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={callActionBusy}
                      onClick={() => handleCallAction('upgrade_video')}
                      className="px-3 py-1.5 text-xs font-medium bg-[#121a24] border border-slate-700 hover:bg-slate-800 text-slate-200 rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Video className="w-3.5 h-3.5 text-sky-400" />
                      <span>Upgrade to Video</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleToggleMicTalkback}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border inline-flex items-center gap-1.5 transition-colors ${
                      micActive
                        ? 'bg-red-950/60 border-red-600 text-red-200'
                        : 'bg-[#121a24] border-slate-700 hover:bg-slate-800 text-slate-200'
                    }`}
                  >
                    {micActive ? <Mic className="w-3.5 h-3.5 animate-pulse" /> : <MicOff className="w-3.5 h-3.5" />}
                    <span>{micActive ? 'Mic Talkback ON' : 'Speak With Mic'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-lg bg-[#121a24] border border-slate-800/80 text-xs text-slate-400 space-y-2">
                <p className="text-slate-300 font-medium">No active call in progress.</p>
                <p>
                  Start an audio or 9:16 portrait video call on the left, or wait for an incoming call.
                  When connected, the next person&apos;s voice streams directly into your browser speakers here.
                </p>
              </div>
            )}

            {/* Recent Calls */}
            {callState.history.length > 0 && (
              <div className="border-t border-slate-800 pt-3 space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Recent Calls
                </p>
                <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                  {callState.history.slice(0, 5).map((item) => (
                    <div
                      key={`${item.callId}-${item.endedAt}`}
                      className="flex items-center justify-between gap-2 text-xs px-2.5 py-1.5 rounded-lg bg-[#121a24] border border-slate-800/80"
                    >
                      <span className="font-mono text-slate-200 truncate">
                        {item.isVideo ? 'Video' : 'Audio'} · {item.peerDisplay}
                      </span>
                      <span className="text-[11px] text-slate-400 shrink-0">
                        {item.talkSeconds > 0 ? `${item.talkSeconds}s` : item.reason}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {callFeedback && (
          <div
            className={`p-3 rounded-lg text-xs border ${
              callFeedback.type === 'ok'
                ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-200'
                : 'bg-red-950/40 border-red-800/70 text-red-200'
            }`}
          >
            {callFeedback.text}
          </div>
        )}

        {/* Persistent Anti-Call Custom Answer Audio (Plays for BOTH Audio & Video Calls) */}
        <form
          onSubmit={handleSaveCustomCallMedia}
          className="bg-[#0b1118] border border-slate-800 rounded-xl p-4 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                Anti-Call Custom Answer Audio (.anticall custom / .ccallmedia)
              </p>
              <p className="text-xs text-slate-400">
                Stops calls from ringing your device and plays this single saved audio automatically for BOTH incoming Audio &amp; Video calls (synced to Supabase).
              </p>
            </div>
            {callState.customCallMedia?.captureActive && (
              <span className="px-2.5 py-1 text-[11px] font-mono rounded-md bg-emerald-950/60 border border-emerald-600/60 text-emerald-300">
                2-Min WhatsApp Capture Active
              </span>
            )}
          </div>

          <div className="p-3 rounded-lg bg-[#121a24] border border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-200 inline-flex items-center gap-1.5">
                <Volume2 className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                <span>Saved Custom Answer Audio (Audio &amp; Video Calls)</span>
              </span>
              {callState.customCallMedia?.hasVoice ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-mono text-emerald-400 truncate max-w-[220px]">
                    {callState.customCallMedia.voiceName}
                  </span>
                  {callState.customCallMedia.syncedToSupabase && (
                    <span className="px-2 py-0.5 text-[10px] font-medium rounded bg-emerald-950/70 border border-emerald-700/60 text-emerald-300 inline-flex items-center gap-1">
                      <Check className="w-3 h-3" aria-hidden="true" />
                      <span>Supabase Synced</span>
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={savingCustomCallMedia}
                    onClick={() => handleClearCustomCallMedia('all')}
                    className="text-[11px] text-red-300 hover:text-red-200 underline inline-flex items-center gap-1"
                  >
                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                    <span>Clear</span>
                  </button>
                </div>
              ) : (
                <span className="text-[11px] text-slate-500">Not set</span>
              )}
            </div>

            {callState.customCallMedia?.hasVoice && token && (
              <div className="pt-1">
                <audio
                  key={callState.customCallMedia.updatedAt || callState.customCallMedia.voiceName || 'custom-audio'}
                  controls
                  preload="metadata"
                  src={`/api/settings/call/custom-media/audio?token=${encodeURIComponent(token)}&v=${callState.customCallMedia.updatedAt || 1}`}
                  className="w-full h-9"
                />
              </div>
            )}

            <input
              ref={customVoiceInputRef}
              id="custom-call-voice"
              type="file"
              accept="audio/*,video/*"
              onChange={(e) => setCustomVoiceFile(e.target.files?.[0] || null)}
              className="block w-full text-xs text-slate-300 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border file:border-slate-700 file:text-xs file:font-medium file:bg-[#0b1118] file:text-slate-200 hover:file:bg-slate-800"
            />
            <p className="text-[11px] text-slate-500">
              Upload any MP3, OGG, WAV, M4A voice note, or an MP4 video (audio track is extracted automatically and stored in Disk Cache &amp; Supabase PostgreSQL).
            </p>
          </div>

          {customMediaFeedback && (
            <div
              className={`p-3 rounded-lg text-xs border ${
                customMediaFeedback.type === 'ok'
                  ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-200'
                  : 'bg-red-950/40 border-red-800/70 text-red-200'
              }`}
            >
              {customMediaFeedback.text}
            </div>
          )}

          <button
            type="submit"
            disabled={savingCustomCallMedia || !customVoiceFile}
            className="px-4 h-9 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors inline-flex items-center gap-2"
          >
            {savingCustomCallMedia ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            <span>Save Custom Audio &amp; Enable Custom Anti-Call</span>
          </button>
        </form>
      </div>

      {/* 24/7 Cron & Keep-Alive Integration Card */}
      {cronStatus && (
        <div className="bg-[#121a24] border border-slate-800 rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2.5">
              <Activity className="w-4 h-4 text-emerald-400" aria-hidden="true" />
              <div>
                <h2 className="text-base font-semibold text-white">24/7 Cron &amp; Keep-Alive</h2>
                <p className="text-xs text-slate-400">
                  Keeps the site awake and revives any disconnected WhatsApp bots automatically.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleRunCronCheck}
              disabled={runningCron}
              className="px-3.5 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white rounded-lg inline-flex items-center gap-1.5 transition-colors"
            >
              {runningCron ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>Run Keep-Alive Now</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="bg-[#0b1118] border border-slate-800 rounded-lg p-3 space-y-1">
              <p className="text-slate-400">Internal Scheduler</p>
              <p className="font-mono font-semibold text-white">
                {cronStatus.cronEnabled
                  ? `Active (every ${cronStatus.intervalMinutes}m)`
                  : 'Disabled (CRON_ENABLED=false)'}
              </p>
            </div>
            <div className="bg-[#0b1118] border border-slate-800 rounded-lg p-3 space-y-1">
              <p className="text-slate-400">CRON_SECRET Guard</p>
              <p className="font-mono font-semibold text-white">
                {cronStatus.cronSecretConfigured ? 'Protected (Secret Required)' : 'Open (No Secret Set)'}
              </p>
            </div>
            <div className="bg-[#0b1118] border border-slate-800 rounded-lg p-3 space-y-1">
              <p className="text-slate-400">Runs / Last Self-Ping</p>
              <p className="font-mono font-semibold text-white">
                {cronStatus.totalRuns} runs · {cronStatus.lastSelfPingStatus || 'Ready'}
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#0b1118] border border-slate-800 rounded-lg p-3.5">
            <div className="space-y-0.5 min-w-0">
              <p className="text-xs font-medium text-slate-300">External Cron Target URL</p>
              <p className="text-xs font-mono text-emerald-400 break-all">
                {cronStatus.cronEndpointUrl}
                {cronStatus.cronSecretConfigured ? '?secret=YOUR_CRON_SECRET' : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => copyCronEndpoint(cronStatus.cronEndpointUrl)}
              className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-slate-900 border border-slate-700 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 shrink-0 self-start sm:self-center"
            >
              {copiedCronUrl ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Copied URL</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy URL</span>
                </>
              )}
            </button>
          </div>

          {cronMessage && (
            <div
              className={`p-3 rounded-lg text-xs border ${
                cronMessage.type === 'ok'
                  ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-200'
                  : 'bg-red-950/40 border-red-800/70 text-red-200'
              }`}
            >
              {cronMessage.text}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
