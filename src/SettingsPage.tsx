import { ChangeEvent, FormEvent, useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Camera,
  Check,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  Save,
  Shield,
  Sliders,
  Smartphone,
  Trash2,
  User,
} from 'lucide-react';

interface BotSettingsState {
  prefix: string;
  alwaysOnline: boolean;
  autoRead: boolean;
  commandMode: 'public' | 'private';
  antiCall: 'decline' | 'block' | 'off';
  buttonMode: boolean;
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

interface SettingsApiResponse {
  success?: boolean;
  error?: string;
  message?: string;
  cleanNumber?: string;
  connected?: boolean;
  profile?: ProfileState;
  botSettings?: BotSettingsState;
  autoReact?: AutoReactState;
  privacy?: PrivacyState;
  disappearingDuration?: number;
  disableLinkPreviews?: boolean;
  cron?: CronStatusState;
  warnings?: string[];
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
    antiCall: 'decline',
    buttonMode: true,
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
    }
  }, [token, fetchSettingsState]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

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
                  placeholder="+923291001302"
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
                onChange={(val) => setBotSettings((prev) => ({ ...prev, buttonMode: val }))}
              />
            </div>

            {/* Prefix, Mode & Anti-Call */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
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
                <label htmlFor="anti-call" className="block text-xs font-medium text-slate-300">
                  Anti-Call
                </label>
                <select
                  id="anti-call"
                  value={botSettings.antiCall}
                  onChange={(e) =>
                    setBotSettings((prev) => ({
                      ...prev,
                      antiCall: e.target.value as 'decline' | 'block' | 'off',
                    }))
                  }
                  className="w-full h-10 px-3 bg-[#0b1118] border border-slate-700 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
                >
                  <option value="decline">Decline Calls</option>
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
                    placeholder="Dani Joiya"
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
