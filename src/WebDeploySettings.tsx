import { ChangeEvent, FormEvent, useCallback, useEffect, useState } from 'react';
import {
  Check,
  ExternalLink,
  FolderGit2,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';

interface IntegrationStatus {
  github: {
    configured: boolean;
    ownerHint: string | null;
    verifiedLogin: string | null;
    error: string | null;
  };
  vercel: {
    configured: boolean;
    teamIdConfigured: boolean;
    userName: string | null;
    error: string | null;
  };
  ready: boolean;
  templatesCount: number;
  enabledTemplatesCount: number;
  pendingApprovalsCount: number;
}

interface TemplateItem {
  id: string;
  slug: string;
  name: string;
  description: string;
  sourceType: 'github' | 'zip';
  sourceRepo: string | null;
  sourceUrl: string | null;
  branch: string;
  rootDir: string;
  framework: string;
  fileCount: number | null;
  enabled: boolean;
  createdAt: string;
}

interface DeployRequestItem {
  id: string;
  templateName: string;
  siteName: string;
  siteSlug: string;
  targetDomain: string;
  requesterNumber: string;
  status: 'pending_approval' | 'deploying' | 'live' | 'failed' | 'rejected';
  githubRepoUrl: string | null;
  liveUrl: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

interface Props {
  token: string | null;
}

type SourceMode = 'github' | 'zip';
type QueueFilter = 'all' | 'pending_approval' | 'deploying' | 'live' | 'failed';

function formatShortTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function isSafeHttpsUrl(raw: string | null): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function formatStatusLabel(status: DeployRequestItem['status']): { label: string; colorClass: string } {
  switch (status) {
    case 'pending_approval':
      return { label: 'Pending Approval', colorClass: 'text-amber-700 dark:text-amber-400' };
    case 'deploying':
      return { label: 'Deploying', colorClass: 'text-sky-700 dark:text-sky-400' };
    case 'live':
      return { label: 'Live', colorClass: 'text-emerald-700 dark:text-emerald-400' };
    case 'failed':
      return { label: 'Failed', colorClass: 'text-red-700 dark:text-red-400' };
    case 'rejected':
      return { label: 'Rejected', colorClass: 'text-[#5C5C56] dark:text-[#9E9E98]' };
    default:
      return { label: status, colorClass: 'text-[#5C5C56] dark:text-[#9E9E98]' };
  }
}

export default function WebDeploySettings({ token }: Props) {
  const [status, setStatus] = useState<IntegrationStatus | null>(null);
  const [templates, setTemplates] = useState<TemplateItem[]>([]);
  const [requests, setRequests] = useState<DeployRequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Add template form
  const [sourceMode, setSourceMode] = useState<SourceMode>('github');
  const [tplName, setTplName] = useState('');
  const [tplDesc, setTplDesc] = useState('');
  const [tplRepoUrl, setTplRepoUrl] = useState('');
  const [tplBranch, setTplBranch] = useState('main');
  const [tplRootDir, setTplRootDir] = useState('');
  const [tplFramework, setTplFramework] = useState('auto');
  const [tplZipFile, setTplZipFile] = useState<File | null>(null);
  const [savingTpl, setSavingTpl] = useState(false);

  // Queue filter & row actions
  const [queueFilter, setQueueFilter] = useState<QueueFilter>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const fetchOverview = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const res = await fetch('/api/settings/webdeploy/overview', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to load templates and deployments.');
      }
      setStatus(data.status || null);
      setTemplates(Array.isArray(data.templates) ? data.templates : []);
      setRequests(Array.isArray(data.requests) ? data.requests : []);
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to load deployment overview.',
      });
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    fetchOverview();
  }, [fetchOverview]);

  const handleAddTemplate = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setNotice(null);

    if (!tplName.trim()) {
      setNotice({ type: 'err', text: 'Enter a template name first.' });
      return;
    }

    setSavingTpl(true);
    try {
      let res: Response;
      if (sourceMode === 'github') {
        if (!tplRepoUrl.trim()) {
          throw new Error('Paste a GitHub repository URL (https://github.com/owner/repo).');
        }
        res = await fetch('/api/settings/webdeploy/templates/github', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            name: tplName.trim(),
            description: tplDesc.trim(),
            repoUrl: tplRepoUrl.trim(),
            branch: tplBranch.trim() || 'main',
            rootDir: tplRootDir.trim(),
            framework: tplFramework,
          }),
        });
      } else {
        if (!tplZipFile) {
          throw new Error('Select a .zip website template file to upload.');
        }
        const form = new FormData();
        form.append('name', tplName.trim());
        form.append('description', tplDesc.trim());
        form.append('framework', tplFramework);
        form.append('file', tplZipFile);
        res = await fetch('/api/settings/webdeploy/templates/zip', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: form,
        });
      }

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Could not save template.');
      }

      setTplName('');
      setTplDesc('');
      setTplRepoUrl('');
      setTplBranch('main');
      setTplRootDir('');
      setTplFramework('auto');
      setTplZipFile(null);
      setNotice({ type: 'ok', text: `Saved template "${data.template?.name || tplName.trim()}".` });
      await fetchOverview();
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save template.' });
    } finally {
      setSavingTpl(false);
    }
  };

  const handleToggleTemplate = async (tpl: TemplateItem) => {
    if (!token) return;
    setBusyId(tpl.id);
    setNotice(null);
    try {
      const res = await fetch(`/api/settings/webdeploy/templates/${encodeURIComponent(tpl.id)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ enabled: !tpl.enabled }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Update failed.');
      await fetchOverview();
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Could not update template.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    if (!token) return;
    setBusyId(id);
    setNotice(null);
    try {
      const res = await fetch(`/api/settings/webdeploy/templates/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Delete failed.');
      setConfirmDeleteId(null);
      setNotice({ type: 'ok', text: 'Template deleted.' });
      await fetchOverview();
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Could not delete template.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleRequestAction = async (id: string, action: 'approve' | 'reject') => {
    if (!token) return;
    setBusyId(id);
    setNotice(null);
    try {
      const res = await fetch(`/api/settings/webdeploy/requests/${encodeURIComponent(id)}/${action}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || `Failed to ${action} request.`);
      setNotice({
        type: 'ok',
        text: action === 'approve' ? `Approved ${id}. Deployment started.` : `Rejected ${id}.`,
      });
      await fetchOverview();
      if (action === 'approve') {
        window.setTimeout(() => {
          fetchOverview();
        }, 4000);
      }
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : `Failed to ${action} request.` });
    } finally {
      setBusyId(null);
    }
  };

  const filteredRequests =
    queueFilter === 'all' ? requests : requests.filter((r) => r.status === queueFilter);

  return (
    <div className="space-y-6">
      {/* Header & Connection Status */}
      <section className="studio-panel rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-[#141413] dark:text-[#F2F2EE] tracking-tight">
              Templates &amp; Auto-Deploy
            </h2>
            <p className="text-xs text-[#5C5C56] dark:text-[#9E9E98] max-w-2xl">
              Save website templates here. WhatsApp users run <span className="font-mono">.deploy</span>, choose a template, enter a website name, and wait for your approval before the bot creates a new repo on your GitHub account and deploys it to Vercel.
            </p>
          </div>
          <button
            type="button"
            onClick={fetchOverview}
            disabled={loading}
            className="h-9 px-3.5 rounded-lg border border-[#D4D4CC] dark:border-[#34383D] text-xs font-medium text-[#141413] dark:text-[#F2F2EE] inline-flex items-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            <span>Refresh</span>
          </button>
        </div>

        {/* Read-only server-side API connection status */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <div className="p-4 rounded-xl studio-well space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#141413] dark:text-[#F2F2EE] inline-flex items-center gap-1.5">
                <FolderGit2 className="w-3.5 h-3.5" aria-hidden="true" />
                GitHub API
              </span>
              <span
                className={`text-[11px] font-mono ${
                  status?.github.configured
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {status?.github.configured ? 'Connected' : 'Missing Token'}
              </span>
            </div>
            <p className="text-[11px] text-[#5C5C56] dark:text-[#9E9E98]">
              {status?.github.configured
                ? `Target owner: ${status.github.verifiedLogin}`
                : status?.github.error || 'Set GITHUB_TOKEN on the server (and optional GITHUB_OWNER).'}
            </p>
          </div>

          <div className="p-4 rounded-xl studio-well space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#141413] dark:text-[#F2F2EE] inline-flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                Vercel API
              </span>
              <span
                className={`text-[11px] font-mono ${
                  status?.vercel.configured
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {status?.vercel.configured ? 'Connected' : 'Missing Token'}
              </span>
            </div>
            <p className="text-[11px] text-[#5C5C56] dark:text-[#9E9E98]">
              {status?.vercel.configured
                ? `Account: ${status.vercel.userName || 'Verified'}${status.vercel.teamIdConfigured ? ' · Team scope' : ''}`
                : status?.vercel.error || 'Set VERCEL_TOKEN on the server (and optional VERCEL_TEAM_ID).'}
            </p>
          </div>
        </div>

        <p className="text-[11px] text-[#5C5C56] dark:text-[#9E9E98]">
          Tokens are read strictly from server environment variables (<span className="font-mono">GITHUB_TOKEN</span>, <span className="font-mono">VERCEL_TOKEN</span>) and never stored in browser settings. Install the Vercel GitHub App on your GitHub account with access to all repositories for automatic deploys.
        </p>

        {notice && (
          <p
            className={`text-xs ${
              notice.type === 'ok'
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-red-700 dark:text-red-400'
            }`}
          >
            {notice.text}
          </p>
        )}
      </section>

      {/* Add Website Template Form */}
      <form onSubmit={handleAddTemplate} className="studio-panel rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-[#141413] dark:text-[#F2F2EE]">Add Website Template</h3>
            <p className="text-[11px] text-[#5C5C56] dark:text-[#9E9E98]">
              Optional placeholders <span className="font-mono">{'{{SITE_NAME}}'}</span> and <span className="font-mono">{'{{SITE_SLUG}}'}</span> are replaced automatically when duplicating.
            </p>
          </div>

          <div className="inline-flex items-center p-1 rounded-lg bg-black/[0.04] dark:bg-white/[0.06] gap-1">
            <button
              type="button"
              onClick={() => setSourceMode('github')}
              className={`px-3 py-1.5 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                sourceMode === 'github'
                  ? 'bg-white dark:bg-[#23262A] text-[#141413] dark:text-[#F2F2EE]'
                  : 'text-[#5C5C56] dark:text-[#9E9E98] hover:text-[#141413] dark:hover:text-[#F2F2EE]'
              }`}
            >
              GitHub Repo
            </button>
            <button
              type="button"
              onClick={() => setSourceMode('zip')}
              className={`px-3 py-1.5 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                sourceMode === 'zip'
                  ? 'bg-white dark:bg-[#23262A] text-[#141413] dark:text-[#F2F2EE]'
                  : 'text-[#5C5C56] dark:text-[#9E9E98] hover:text-[#141413] dark:hover:text-[#F2F2EE]'
              }`}
            >
              ZIP Upload
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="text-[11px] font-medium text-[#42423E] dark:text-[#C8C8C1]">Template Name</label>
            <input
              type="text"
              value={tplName}
              onChange={(e) => setTplName(e.target.value)}
              placeholder="e.g. Modern Restaurant Site"
              className="w-full h-10 px-3 studio-well rounded-lg text-sm text-[#141413] dark:text-[#F2F2EE] focus:outline-none focus:border-emerald-500/80"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-medium text-[#42423E] dark:text-[#C8C8C1]">Framework</label>
            <select
              value={tplFramework}
              onChange={(e) => setTplFramework(e.target.value)}
              className="w-full h-10 px-3 studio-well rounded-lg text-sm text-[#141413] dark:text-[#F2F2EE] focus:outline-none focus:border-emerald-500/80"
            >
              <option value="auto">Auto-detect</option>
              <option value="static">Static HTML / CSS / JS</option>
              <option value="vite">Vite</option>
              <option value="nextjs">Next.js</option>
              <option value="astro">Astro</option>
              <option value="svelte">SvelteKit</option>
              <option value="vue">Vue</option>
            </select>
          </div>

          <div className="space-y-1.5 md:col-span-2">
            <label className="text-[11px] font-medium text-[#42423E] dark:text-[#C8C8C1]">Short Description</label>
            <input
              type="text"
              value={tplDesc}
              onChange={(e) => setTplDesc(e.target.value)}
              placeholder="Shown in the WhatsApp template selector"
              className="w-full h-10 px-3 studio-well rounded-lg text-sm text-[#141413] dark:text-[#F2F2EE] focus:outline-none focus:border-emerald-500/80"
            />
          </div>

          {sourceMode === 'github' ? (
            <>
              <div className="space-y-1.5 md:col-span-2">
                <label className="text-[11px] font-medium text-[#42423E] dark:text-[#C8C8C1]">Source GitHub Repo URL</label>
                <input
                  type="url"
                  value={tplRepoUrl}
                  onChange={(e) => setTplRepoUrl(e.target.value)}
                  placeholder="https://github.com/your-account/template-repo"
                  className="w-full h-10 px-3 studio-well rounded-lg text-sm text-[#141413] dark:text-[#F2F2EE] font-mono focus:outline-none focus:border-emerald-500/80"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-[11px] font-medium text-[#42423E] dark:text-[#C8C8C1]">Branch</label>
                <input
                  type="text"
                  value={tplBranch}
                  onChange={(e) => setTplBranch(e.target.value)}
                  placeholder="main"
                  className="w-full h-10 px-3 studio-well rounded-lg text-sm text-[#141413] dark:text-[#F2F2EE] font-mono focus:outline-none focus:border-emerald-500/80"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-[11px] font-medium text-[#42423E] dark:text-[#C8C8C1]">Subfolder (Optional)</label>
                <input
                  type="text"
                  value={tplRootDir}
                  onChange={(e) => setTplRootDir(e.target.value)}
                  placeholder="Leave empty for repo root"
                  className="w-full h-10 px-3 studio-well rounded-lg text-sm text-[#141413] dark:text-[#F2F2EE] font-mono focus:outline-none focus:border-emerald-500/80"
                />
              </div>
            </>
          ) : (
            <div className="space-y-1.5 md:col-span-2">
              <label className="text-[11px] font-medium text-[#42423E] dark:text-[#C8C8C1]">Template Archive (.zip, max 25 MB uncompressed)</label>
              <label className="h-12 px-4 studio-well rounded-lg border-dashed flex items-center justify-between gap-3 cursor-pointer hover:border-emerald-500/70 transition-colors">
                <span className="text-xs text-[#42423E] dark:text-[#C8C8C1] truncate">
                  {tplZipFile ? tplZipFile.name : 'Choose a .zip file containing your website source...'}
                </span>
                <Upload className="w-4 h-4 text-[#5C5C56] dark:text-[#9E9E98] shrink-0" aria-hidden="true" />
                <input
                  type="file"
                  accept=".zip,application/zip"
                  className="hidden"
                  onChange={(e: ChangeEvent<HTMLInputElement>) => {
                    const file = e.target.files?.[0] || null;
                    setTplZipFile(file);
                  }}
                />
              </label>
            </div>
          )}
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="submit"
            disabled={savingTpl}
            className="h-9 px-4 rounded-lg bg-[#141413] dark:bg-[#F2F2EE] text-white dark:text-[#141413] text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {savingTpl ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            <span>Save Template</span>
          </button>
        </div>
      </form>

      {/* Saved Templates List */}
      <section className="studio-panel rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-[#141413] dark:text-[#F2F2EE]">
            Saved Templates
          </h3>
          <span className="text-[11px] font-mono tabular-nums text-[#5C5C56] dark:text-[#9E9E98]">
            {templates.length} total
          </span>
        </div>

        {templates.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#5C5C56] dark:text-[#9E9E98] border-t border-[#E3E3DD] dark:border-[#272A2D]">
            No website templates added yet. Save a GitHub template repo or upload a ZIP archive above when you are ready.
          </div>
        ) : (
          <div className="divide-y divide-[#E3E3DD] dark:divide-[#272A2D] border-t border-[#E3E3DD] dark:border-[#272A2D]">
            {templates.map((tpl) => (
              <div key={tpl.id} className="py-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium text-[#141413] dark:text-[#F2F2EE] truncate">{tpl.name}</p>
                  <p className="text-[11px] text-[#5C5C56] dark:text-[#9E9E98]">
                    {tpl.sourceType === 'github' ? `GitHub · ${tpl.sourceRepo}` : `ZIP · ${tpl.fileCount || 0} files`}
                    {' · '}
                    <span className="font-mono">{tpl.framework}</span>
                    {tpl.description ? ` · ${tpl.description}` : ''}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busyId === tpl.id}
                    onClick={() => handleToggleTemplate(tpl)}
                    className="h-8 px-2.5 rounded-md border border-[#D4D4CC] dark:border-[#34383D] text-[11px] font-medium text-[#141413] dark:text-[#F2F2EE] hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer whitespace-nowrap"
                  >
                    {tpl.enabled ? 'Visible' : 'Hidden'}
                  </button>

                  {confirmDeleteId === tpl.id ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyId === tpl.id}
                        onClick={() => handleDeleteTemplate(tpl.id)}
                        className="h-8 px-2.5 rounded-md bg-red-600 text-white text-[11px] font-medium cursor-pointer"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="h-8 px-2 rounded-md border border-[#D4D4CC] dark:border-[#34383D] text-[11px] text-[#5C5C56] dark:text-[#9E9E98] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(tpl.id)}
                      aria-label={`Delete ${tpl.name}`}
                      className="h-8 w-8 rounded-md border border-[#D4D4CC] dark:border-[#34383D] inline-flex items-center justify-center text-[#5C5C56] hover:text-red-600 dark:text-[#9E9E98] dark:hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Deployment Approval Queue & History */}
      <section className="studio-panel rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-[#141413] dark:text-[#F2F2EE]">
            Deployment Requests &amp; History
          </h3>
          <div className="flex items-center gap-1 p-1 rounded-lg bg-black/[0.04] dark:bg-white/[0.06] overflow-x-auto">
            {(
              [
                ['all', 'All'],
                ['pending_approval', 'Pending'],
                ['deploying', 'Deploying'],
                ['live', 'Live'],
                ['failed', 'Failed'],
              ] as Array<[QueueFilter, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setQueueFilter(id)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  queueFilter === id
                    ? 'bg-white dark:bg-[#23262A] text-[#141413] dark:text-[#F2F2EE]'
                    : 'text-[#5C5C56] dark:text-[#9E9E98] hover:text-[#141413] dark:hover:text-[#F2F2EE]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {filteredRequests.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#5C5C56] dark:text-[#9E9E98] border-t border-[#E3E3DD] dark:border-[#272A2D]">
            No deployment requests in this view yet. Users can start one from WhatsApp by sending <span className="font-mono">.deploy</span>.
          </div>
        ) : (
          <div className="divide-y divide-[#E3E3DD] dark:divide-[#272A2D] border-t border-[#E3E3DD] dark:border-[#272A2D]">
            {filteredRequests.map((req) => {
              const st = formatStatusLabel(req.status);
              return (
                <div key={req.id} className="py-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono tabular-nums font-semibold text-[#141413] dark:text-[#F2F2EE]">
                        {req.id}
                      </span>
                      <span className="text-[#141413] dark:text-[#F2F2EE] font-medium">{req.siteName}</span>
                      <span aria-hidden="true" className="text-[#9E9E98]">·</span>
                      <span className={`font-medium ${st.colorClass}`}>{st.label}</span>
                    </div>
                    <p className="text-[11px] text-[#5C5C56] dark:text-[#9E9E98] font-mono tabular-nums">
                      {req.targetDomain} · {req.templateName} · +{req.requesterNumber || 'user'} · {formatShortTime(req.createdAt)}
                    </p>
                    {req.error && (
                      <p className="text-[11px] text-red-700 dark:text-red-400">{req.error}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {req.status === 'pending_approval' && (
                      <>
                        <button
                          type="button"
                          disabled={busyId === req.id || !status?.ready}
                          onClick={() => handleRequestAction(req.id, 'approve')}
                          className="h-8 px-3 rounded-md bg-emerald-700 hover:bg-emerald-600 text-white text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          {busyId === req.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Check className="w-3 h-3" />
                          )}
                          <span>Approve &amp; Deploy</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyId === req.id}
                          onClick={() => handleRequestAction(req.id, 'reject')}
                          className="h-8 px-2.5 rounded-md border border-[#D4D4CC] dark:border-[#34383D] text-[11px] text-[#5C5C56] dark:text-[#9E9E98] hover:text-red-600 dark:hover:text-red-400 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        >
                          <X className="w-3 h-3" />
                          <span>Reject</span>
                        </button>
                      </>
                    )}

                    {isSafeHttpsUrl(req.liveUrl) && (
                      <a
                        href={req.liveUrl!}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-8 px-2.5 rounded-md border border-[#D4D4CC] dark:border-[#34383D] text-[11px] font-medium text-[#141413] dark:text-[#F2F2EE] inline-flex items-center gap-1 hover:bg-black/5 dark:hover:bg-white/5 whitespace-nowrap"
                      >
                        <span>Live Site</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}

                    {isSafeHttpsUrl(req.githubRepoUrl) && (
                      <a
                        href={req.githubRepoUrl!}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="h-8 px-2.5 rounded-md border border-[#D4D4CC] dark:border-[#34383D] text-[11px] font-medium text-[#141413] dark:text-[#F2F2EE] inline-flex items-center gap-1 hover:bg-black/5 dark:hover:bg-white/5 whitespace-nowrap"
                      >
                        <span>GitHub</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
