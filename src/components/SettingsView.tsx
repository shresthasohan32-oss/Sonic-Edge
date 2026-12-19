import { useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  Globe,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { ANDROID_SOURCE_FILES, downloadAndroidProjectZip } from '../data/androidProject';
import { LANGUAGE_LABELS } from '../data/i18n';
import { OEM_COMPAT_MATRIX } from '../data/presets';
import type {
  AppLanguage,
  AudioCapabilities,
  OverlayConfig,
  PerformanceSnapshot,
} from '../types/sonic';
import { PWAInstallButton } from './PWAInstallButton';
import { getShareableBaseUrl, QrCodeCard } from './QrCodeCard';

interface SettingsViewProps {
  language: AppLanguage;
  onChangeLanguage: (lang: AppLanguage) => void;
  capabilities: AudioCapabilities;
  perf: PerformanceSnapshot;
  micPermission: PermissionState | 'unknown';
  overlayConfig: OverlayConfig;
  onRequestMicTest: () => void;
  onToggleOverlay: () => void;
}

export function SettingsView({
  language,
  onChangeLanguage,
  capabilities,
  perf,
  micPermission,
  overlayConfig,
  onRequestMicTest,
  onToggleOverlay,
}: SettingsViewProps) {
  const [selectedPath, setSelectedPath] = useState(ANDROID_SOURCE_FILES[0].path);
  const [copied, setCopied] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [githubUrl, setGithubUrl] = useState<string>(() => {
    try {
      return localStorage.getItem('sonic_edge_github_url') || '';
    } catch {
      return '';
    }
  });

  const normalizedGithubActionsUrl = (() => {
    const trimmed = githubUrl.trim().replace(/\/+$/, '');
    if (!trimmed) return '';
    try {
      const parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
      if (!parsed.hostname.includes('github.com')) return '';
      const cleanPath = parsed.pathname.replace(/\.git$/, '').replace(/\/actions\/?$/, '');
      if (!cleanPath || cleanPath === '/') return '';
      return `https://github.com${cleanPath}/actions`;
    } catch {
      return '';
    }
  })();

  const handleGithubUrlChange = (val: string) => {
    setGithubUrl(val);
    try {
      localStorage.setItem('sonic_edge_github_url', val);
    } catch {
      // Ignore.
    }
  };

  const handleDownloadZip = async () => {
    setZipping(true);
    try {
      await downloadAndroidProjectZip();
    } finally {
      setZipping(false);
    }
  };

  const activeFile =
    ANDROID_SOURCE_FILES.find((f) => f.path === selectedPath) ?? ANDROID_SOURCE_FILES[0];

  const downloadFile = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const downloadBundleJson = () => {
    const bundle = {
      project: 'SONIC EDGE – Gaming Voice Enhancer',
      version: '1.0.0',
      note: 'Native Kotlin Android Studio source bundle (no Jetpack Compose, no INTERNET permission, no ads).',
      files: ANDROID_SOURCE_FILES.map((f) => ({ path: f.path, content: f.content })),
    };
    downloadFile('sonic-edge-android-source.json', JSON.stringify(bundle, null, 2));
  };

  const copyActiveFile = async () => {
    try {
      await navigator.clipboard.writeText(activeFile.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in some sandboxes.
    }
  };

  return (
    <div className="space-y-5">
      {/* Install on Phone (PWA) with Always-Visible QR Code */}
      <section className="rounded-xl border border-[#00D4FF]/35 bg-[#0E141F]/90 p-5 flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
        <div className="space-y-3 flex-1">
          <h2 className="text-base font-semibold text-slate-100">
            Scan QR to Install on Your Phone
          </h2>
          <p className="text-xs leading-relaxed text-slate-300 max-w-xl">
            Point your phone camera at the QR code to open <strong>SONIC EDGE</strong> right away, then install it on your home screen:
          </p>
          <ol className="text-xs text-slate-400 space-y-1 list-decimal pl-4">
            <li><strong>Android (Chrome):</strong> Scan QR → tap <strong>⋮</strong> → <strong>Install app</strong> (or <strong>Add to Home screen</strong>).</li>
            <li><strong>iPhone (Safari):</strong> Scan QR → tap <strong>Share</strong> → <strong>Add to Home Screen</strong>.</li>
          </ol>
          <div className="pt-1">
            <PWAInstallButton />
          </div>
        </div>
        <div className="flex justify-center shrink-0">
          <QrCodeCard
            value={getShareableBaseUrl()}
            size={140}
            label="Scan with phone camera"
          />
        </div>
      </section>

      {/* Real Runtime Performance Strip */}
      <section className="rounded-xl border border-[#1E293B] bg-[#0E141F] p-4 grid grid-cols-2 gap-4 sm:grid-cols-4 text-xs">
        <div>
          <span className="text-slate-500">Audio Engine</span>
          <p className="mt-1 font-mono text-slate-100">{perf.audioState}</p>
        </div>
        <div>
          <span className="text-slate-500">Sample Rate</span>
          <p className="mt-1 font-mono tabular-nums text-slate-100">
            {perf.sampleRateHz ? `${(perf.sampleRateHz / 1000).toFixed(1)} kHz` : 'Idle'}
          </p>
        </div>
        <div>
          <span className="text-slate-500">Base Latency</span>
          <p className="mt-1 font-mono tabular-nums text-slate-100">
            {perf.baseLatencyMs !== null ? `${perf.baseLatencyMs} ms` : 'Unavailable'}
          </p>
        </div>
        <div>
          <span className="text-slate-500">JS Heap Memory</span>
          <p className="mt-1 font-mono tabular-nums text-slate-100">
            {perf.jsHeapUsedMb !== null ? `${perf.jsHeapUsedMb} MB` : 'Restricted'}
          </p>
        </div>
      </section>

      {/* Language, Permissions, Privacy */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <section className="rounded-xl border border-[#1E293B] bg-[#0E141F] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-[#00D4FF]" />
            <h3 className="text-base font-semibold text-slate-100">Language & Theme</h3>
          </div>
          <div className="space-y-2">
            <label htmlFor="lang-select" className="text-xs text-slate-400">
              Interface Language
            </label>
            <select
              id="lang-select"
              value={language}
              onChange={(e) => onChangeLanguage(e.target.value as AppLanguage)}
              className="w-full rounded-lg border border-[#1E293B] bg-[#141D2D] px-3 py-2 text-sm text-slate-100"
            >
              {(Object.keys(LANGUAGE_LABELS) as AppLanguage[]).map((code) => (
                <option key={code} value={code}>
                  {LANGUAGE_LABELS[code]}
                </option>
              ))}
            </select>
          </div>
          <div className="pt-2 border-t border-[#1E293B] text-xs text-slate-400">
            Theme locked to <span className="text-slate-200">Near-Black Gaming Dark</span> to
            minimize AMOLED battery draw during tournaments.
          </div>
        </section>

        <section className="rounded-xl border border-[#1E293B] bg-[#0E141F] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Smartphone className="h-4 w-4 text-[#00D4FF]" />
            <h3 className="text-base font-semibold text-slate-100">Permission Manager</h3>
          </div>
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="font-medium text-slate-200">Microphone</p>
                <p className="text-slate-400 capitalize">Status: {micPermission}</p>
              </div>
              <button
                type="button"
                onClick={onRequestMicTest}
                className="rounded-lg border border-[#1E293B] bg-[#141D2D] px-3 py-1.5 text-slate-200 hover:border-slate-600 cursor-pointer"
              >
                {micPermission === 'granted' ? 'Test' : 'Request'}
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#1E293B]">
              <div>
                <p className="font-medium text-slate-200">Display Over Apps</p>
                <p className="text-slate-400">
                  {overlayConfig.enabled ? 'Active in preview' : 'Disabled'}
                </p>
              </div>
              <button
                type="button"
                onClick={onToggleOverlay}
                className="rounded-lg border border-[#1E293B] bg-[#141D2D] px-3 py-1.5 text-slate-200 hover:border-slate-600 cursor-pointer"
              >
                {overlayConfig.enabled ? 'Disable' : 'Enable'}
              </button>
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-[#1E293B] bg-[#0E141F] p-5 space-y-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#00D4FF]" />
            <h3 className="text-base font-semibold text-slate-100">Security & Privacy</h3>
          </div>
          <ul className="space-y-1.5 text-xs text-slate-400 list-disc pl-4">
            <li>Zero INTERNET permission in the Android manifest.</li>
            <li>Zero voice recording saved to disk by default.</li>
            <li>Zero ads, trackers, or third-party analytics SDKs.</li>
            <li>Zero Accessibility service required for core features.</li>
          </ul>
          <p className="pt-2 border-t border-[#1E293B] text-xs text-slate-500">
            SONIC EDGE v1.0.0 · Local DSP Studio + Native Kotlin Source
          </p>
        </section>
      </div>

      {/* Live Audio Compatibility Checker + OEM Matrix */}
      <section className="rounded-xl border border-[#1E293B] bg-[#0E141F] p-5 md:p-6 space-y-4">
        <div>
          <h3 className="text-base font-semibold text-slate-100">
            Audio Compatibility Checker
          </h3>
          <p className="mt-1 text-xs text-slate-400">
            Live capabilities probed in this browser alongside Android OEM notes for Infinix GT 20 Pro, Xiaomi, Samsung, and Realme.
          </p>
        </div>

        <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs pb-3 border-b border-[#1E293B]">
          <span>
            Web Audio API:{' '}
            <strong className={capabilities.audioContextSupported ? 'text-emerald-400' : 'text-red-400'}>
              {capabilities.audioContextSupported ? 'Supported' : 'Unavailable'}
            </strong>
          </span>
          <span>
            Echo Cancellation:{' '}
            <strong className={capabilities.echoCancellation ? 'text-emerald-400' : 'text-amber-300'}>
              {capabilities.echoCancellation ? 'Supported' : 'Unavailable'}
            </strong>
          </span>
          <span>
            Noise Suppression:{' '}
            <strong className={capabilities.noiseSuppression ? 'text-emerald-400' : 'text-amber-300'}>
              {capabilities.noiseSuppression ? 'Supported' : 'Unavailable'}
            </strong>
          </span>
          <span>
            Auto Gain Control:{' '}
            <strong className={capabilities.autoGainControl ? 'text-emerald-400' : 'text-amber-300'}>
              {capabilities.autoGainControl ? 'Supported' : 'Unavailable'}
            </strong>
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#1E293B] text-slate-400">
                <th className="py-2.5 pr-4 font-medium">OEM</th>
                <th className="py-2.5 pr-4 font-medium">Target / Notes</th>
                <th className="py-2.5 pr-4 font-medium">Android</th>
                <th className="py-2.5 pr-4 font-medium">AEC</th>
                <th className="py-2.5 pr-4 font-medium">NS</th>
                <th className="py-2.5 pr-4 font-medium">EQ</th>
                <th className="py-2.5 font-medium">Overlay Guidance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E293B]">
              {OEM_COMPAT_MATRIX.map((row) => (
                <tr key={row.brand} className="align-top">
                  <td className="py-3 pr-4 font-semibold text-slate-100 whitespace-nowrap">
                    {row.brand}
                  </td>
                  <td className="py-3 pr-4 text-slate-300">{row.deviceFocus}</td>
                  <td className="py-3 pr-4 font-mono text-slate-400 whitespace-nowrap">
                    {row.androidVersions}
                  </td>
                  <td className="py-3 pr-4 capitalize text-slate-300">{row.aec}</td>
                  <td className="py-3 pr-4 capitalize text-slate-300">{row.ns}</td>
                  <td className="py-3 pr-4 capitalize text-emerald-400">{row.eq}</td>
                  <td className="py-3 text-slate-400 leading-relaxed max-w-md">
                    {row.overlayNotes}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Native Android Kotlin Source Bundle (Real Standalone APK — NO Browser) */}
      <section className="rounded-xl border border-[#00D4FF]/40 bg-[#0E141F]/90 p-5 md:p-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Code2 className="h-4 w-4 text-[#00D4FF]" />
              <h3 className="text-base font-semibold text-slate-100">
                Real Standalone Android App (.APK Project — No Chrome!)
              </h3>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-300 max-w-2xl">
              Web links always run through Chrome/Safari. This ZIP is a complete <strong>100% native Kotlin Android app</strong> (with your uploaded logo as the app icon) that installs into <strong>Settings → Apps</strong> with a real system-level floating overlay over games. Includes a free GitHub Actions cloud APK builder so you don&apos;t even need Android Studio.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0 self-start sm:self-auto">
            <button
              type="button"
              disabled={zipping}
              onClick={handleDownloadZip}
              className="inline-flex items-center gap-2 rounded-lg bg-[#00D4FF] px-4 py-2 text-xs font-semibold text-[#04131A] hover:bg-[#33DCFF] whitespace-nowrap cursor-pointer disabled:opacity-60"
            >
              <Download className="h-3.5 w-3.5" />
              {zipping ? 'Packing ZIP...' : 'Download Android Project (.zip)'}
            </button>
            <button
              type="button"
              onClick={downloadBundleJson}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#141D2D] px-3 py-2 text-xs font-medium text-slate-300 hover:border-slate-500 whitespace-nowrap cursor-pointer"
            >
              JSON
            </button>
          </div>
        </div>

        {/* GitHub Actions APK Install QR Generator */}
        <div className="rounded-lg border border-[#1E293B] bg-[#090E17] p-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-2 flex-1 min-w-0">
            <label htmlFor="github-repo-url" className="block text-xs font-semibold text-slate-200">
              GitHub APK Download Page QR
            </label>
            <p className="text-xs text-slate-400">
              Paste your GitHub repository link after uploading the project — this creates a real QR code straight to your GitHub <strong>Actions</strong> page where your phone downloads the <code>.apk</code>.
            </p>
            <input
              id="github-repo-url"
              type="url"
              value={githubUrl}
              onChange={(e) => handleGithubUrlChange(e.target.value)}
              placeholder="https://github.com/your-name/sonic-edge"
              className="w-full rounded-lg border border-[#1E293B] bg-[#0E141F] px-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:border-[#00D4FF]"
            />
            {normalizedGithubActionsUrl && (
              <p className="text-[11px] font-mono text-[#00D4FF] truncate">
                QR opens: {normalizedGithubActionsUrl}
              </p>
            )}
          </div>
          {normalizedGithubActionsUrl && (
            <div className="shrink-0 flex justify-center">
              <QrCodeCard
                value={normalizedGithubActionsUrl}
                size={128}
                label="Scan for GitHub APK"
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {ANDROID_SOURCE_FILES.map((file) => {
            const active = file.path === activeFile.path;
            return (
              <button
                key={file.path}
                type="button"
                onClick={() => setSelectedPath(file.path)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-mono transition-colors cursor-pointer ${
                  active
                    ? 'border-[#00D4FF] bg-[#00D4FF]/10 text-[#00D4FF]'
                    : 'border-[#1E293B] bg-[#141D2D] text-slate-300 hover:border-slate-600'
                }`}
              >
                {file.filename}
              </button>
            );
          })}
        </div>

        <div className="rounded-lg border border-[#1E293B] bg-[#090E17] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[#1E293B] bg-[#0C121D]">
            <div className="min-w-0">
              <p className="font-mono text-xs text-slate-200 truncate">{activeFile.path}</p>
              <p className="text-[11px] text-slate-500">{activeFile.summary}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={copyActiveFile}
                className="inline-flex items-center gap-1 rounded-md border border-[#1E293B] bg-[#141D2D] px-2.5 py-1 text-xs text-slate-200 hover:border-slate-600 cursor-pointer"
              >
                {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={() => downloadFile(activeFile.filename, activeFile.content)}
                className="inline-flex items-center gap-1 rounded-md border border-[#1E293B] bg-[#141D2D] px-2.5 py-1 text-xs text-slate-200 hover:border-slate-600 cursor-pointer"
              >
                <Download className="h-3 w-3" />
                Save File
              </button>
            </div>
          </div>
          <pre className="p-4 text-xs font-mono leading-relaxed text-slate-300 overflow-x-auto max-h-96 overflow-y-auto">
            <code>{activeFile.content}</code>
          </pre>
        </div>
      </section>
    </div>
  );
}
