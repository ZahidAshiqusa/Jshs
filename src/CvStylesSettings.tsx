import { ChangeEvent, useCallback, useEffect, useState } from 'react';
import { FileText, Loader2, RefreshCw, Trash2, Upload } from 'lucide-react';

interface CvStyleItem {
  id: string;
  name: string;
  tagline: string;
  layout: string;
  source: 'builtin' | 'zip';
  packId: string | null;
  hasPreview: boolean;
  previewUrl: string | null;
  colors: {
    primary: string;
    accent: string;
  };
}

interface CvPackItem {
  id: string;
  name: string;
  originalFilename: string;
  uploadedAt: string;
  styleCount: number;
}

interface Props {
  token: string | null;
}

export default function CvStylesSettings({ token }: Props) {
  const [styles, setStyles] = useState<CvStyleItem[]>([]);
  const [packs, setPacks] = useState<CvPackItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const authHeaders = useCallback(
    (extra: Record<string, string> = {}) => ({
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...extra,
    }),
    [token]
  );

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/settings/cv/overview', {
        headers: authHeaders(),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed to load CV styles');
      setStyles(Array.isArray(data?.styles) ? data.styles : []);
      setPacks(Array.isArray(data?.packs) ? data.packs : []);
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to load CV style library.',
      });
    } finally {
      setLoading(false);
    }
  }, [authHeaders]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const handleZipUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/\.zip$/i.test(file.name)) {
      setNotice({ type: 'err', text: 'Please select a .zip archive containing CV styles.' });
      return;
    }
    setUploading(true);
    setNotice(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/settings/cv/styles/zip', {
        method: 'POST',
        headers: authHeaders(),
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'ZIP import failed');
      const count = Array.isArray(data?.addedStyles) ? data.addedStyles.length : 0;
      setNotice({
        type: 'ok',
        text: `Imported ${count} style${count === 1 ? '' : 's'} into the WhatsApp CV Builder album.`,
      });
      await loadOverview();
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not import ZIP pack.',
      });
    } finally {
      setUploading(false);
    }
  };

  const handleDeletePack = async (packId: string) => {
    setBusyId(packId);
    setNotice(null);
    try {
      const res = await fetch(`/api/settings/cv/packs/${encodeURIComponent(packId)}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Delete failed');
      setNotice({ type: 'ok', text: 'Style pack removed.' });
      await loadOverview();
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to remove style pack.',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-[#E5E5DF] dark:border-[#2A2A27] pb-4">
        <div>
          <h2 className="text-lg font-semibold text-[#181816] dark:text-[#F4F4F0] flex items-center gap-2">
            <FileText className="w-5 h-5 text-[#1A7F5A]" />
            CV Builder Style Library
          </h2>
          <p className="text-xs text-[#5C5C56] dark:text-[#9E9E98] mt-1">
            All styles below appear as swipeable &quot;Zaid Ashiq&quot; preview cards when users run <span className="font-mono">.cv</span> in WhatsApp.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadOverview}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-[#D4D4CE] dark:border-[#3A3A35] text-[#181816] dark:text-[#F4F4F0] hover:bg-[#F3F3EE] dark:hover:bg-[#232320] rounded-lg transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#181816] dark:bg-[#F4F4F0] text-white dark:text-[#181816] rounded-lg cursor-pointer hover:opacity-90 transition-opacity">
            {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            {uploading ? 'Importing…' : 'Upload Style ZIP'}
            <input
              type="file"
              accept=".zip,application/zip"
              className="hidden"
              disabled={uploading}
              onChange={handleZipUpload}
            />
          </label>
        </div>
      </div>

      {notice && (
        <div
          className={`px-3.5 py-2.5 text-xs rounded-lg border ${
            notice.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
              : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800 text-red-800 dark:text-red-300'
          }`}
        >
          {notice.text}
        </div>
      )}

      {packs.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#5C5C56] dark:text-[#9E9E98]">
            Imported ZIP Packs ({packs.length})
          </h3>
          <div className="divide-y divide-[#E5E5DF] dark:divide-[#2A2A27] border border-[#E5E5DF] dark:border-[#2A2A27] rounded-lg bg-white dark:bg-[#181816]">
            {packs.map((pack) => (
              <div key={pack.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#181816] dark:text-[#F4F4F0] truncate">
                    {pack.name}
                  </p>
                  <p className="text-xs text-[#5C5C56] dark:text-[#9E9E98] truncate">
                    {pack.originalFilename} • {pack.styleCount} style{pack.styleCount === 1 ? '' : 's'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeletePack(pack.id)}
                  disabled={busyId === pack.id}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-md transition-colors"
                >
                  {busyId === pack.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                  Remove
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {loading ? (
        <div className="py-12 flex items-center justify-center text-xs text-[#5C5C56] dark:text-[#9E9E98]">
          <Loader2 className="w-4 h-4 animate-spin mr-2" />
          Loading CV styles…
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {styles.map((style) => (
            <div
              key={style.id}
              className="border border-[#E5E5DF] dark:border-[#2A2A27] rounded-lg overflow-hidden bg-white dark:bg-[#181816] flex flex-col"
            >
              <div className="aspect-[3/4] bg-[#F3F3EE] dark:bg-[#22221F] overflow-hidden border-b border-[#E5E5DF] dark:border-[#2A2A27]">
                {style.previewUrl ? (
                  <img
                    src={style.previewUrl}
                    alt={`${style.name} sample preview`}
                    className="w-full h-full object-cover object-top"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-xs text-[#5C5C56]">
                    No preview
                  </div>
                )}
              </div>
              <div className="p-3.5 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold text-[#181816] dark:text-[#F4F4F0] truncate">
                    {style.name}
                  </h4>
                  <span className="text-[11px] uppercase tracking-wider text-[#5C5C56] dark:text-[#9E9E98] shrink-0">
                    {style.source === 'zip' ? 'ZIP' : 'Built-in'}
                  </span>
                </div>
                <p className="text-xs text-[#5C5C56] dark:text-[#9E9E98] line-clamp-2">
                  {style.tagline}
                </p>
                <div className="pt-2 flex items-center gap-2 text-[11px] text-[#5C5C56] dark:text-[#9E9E98]">
                  <span
                    className="inline-block w-3 h-3 rounded-sm border border-black/10"
                    style={{ backgroundColor: style.colors.primary }}
                  />
                  <span
                    className="inline-block w-3 h-3 rounded-sm border border-black/10"
                    style={{ backgroundColor: style.colors.accent }}
                  />
                  <span className="capitalize">{style.layout} layout</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
