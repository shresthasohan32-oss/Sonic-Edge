import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Cpu,
  Download,
  Globe,
  Headphones,
  MonitorSmartphone,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { ANDROID_SOURCE_FILES, downloadAndroidProjectZip } from '../data/androidProject';
import { LANGUAGE_LABELS } from '../data/i18n';
import { AUDIO_ROUTE_COMPARISON, OEM_COMPAT_MATRIX } from '../data/presets';
import type {
  AppLanguage,
  AudioCapabilities,
  OverlayConfig,
  PerformanceSnapshot,
  SpatialChannel,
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
  playingChannel?: SpatialChannel | null;
  onPlayChannel?: (channel: SpatialChannel) => void;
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
  playingChannel = null,
  onPlayChannel,
  onRequestMicTest,
  onToggleOverlay,
}: SettingsViewProps) {
  const [selectedPath, setSelectedPath] = useState(ANDROID_SOURCE_FILES[0].path);
  const [copied, setCopied] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [measuredHz, setMeasuredHz] = useState<number | null>(null);
  const [selectedBrand, setSelectedBrand] = useState<string>('all');
  const [serverCheck, setServerCheck] = useState<{
    state: 'idle' | 'checking' | 'online' | 'error';
    latencyMs?: number;
    activeRooms?: number;
    totalPlayers?: number;
  }>({ state: 'idle' });
  const [githubUrl, setGithubUrl] = useState<string>(() => {
    try {
      return localStorage.getItem('sonic_edge_github_url') || '';
    } catch {
      return '';
    }
  });

  const checkRoomServer = async () => {
    setServerCheck({ state: 'checking' });
    const start = performance.now();
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (!res.ok) throw new Error('bad status');
      const data = await res.json();
      setServerCheck({
        state: 'online',
        latencyMs: Math.round(performance.now() - start),
        activeRooms: Number(data.activeRooms ?? 0),
        totalPlayers: Number(data.totalPlayers ?? 0),
      });
    } catch {
      setServerCheck({ state: 'error' });
    }
  };

  useEffect(() => {
    let frames = 0;
    let start = performance.now();
    let rafId = 0;
    const sample = (now: number) => {
      frames += 1;
      const elapsed = now - start;
      if (elapsed >= 600) {
        const hz = Math.round((frames * 1000) / elapsed);
        setMeasuredHz(hz >= 24 && hz <= 360 ? hz : 60);
        return;
      }
      rafId = requestAnimationFrame(sample);
    };
    rafId = requestAnimationFrame(sample);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const deviceDetails = useMemo(() => {
    if (typeof navigator === 'undefined') {
      return {
        brand: 'Unknown',
        model: 'Web Device',
        os: 'Unknown',
        browser: 'Browser',
        resolution: '—',
        viewport: '—',
        dpr: '—',
        detectedOem: '',
      };
    }
    const ua = navigator.userAgent;
    let brand = 'Desktop / Generic';
    let model = 'Standard Device';
    let detectedOem = '';
    if (/Infinix/i.test(ua)) {
      brand = 'Infinix';
      const m = ua.match(/Infinix\s+([A-Za-z0-9_-]+)/i);
      model = m ? `Infinix ${m[1]}` : 'Infinix Smartphone';
      detectedOem = 'Infinix';
    } else if (/iPhone/i.test(ua)) {
      brand = 'Apple';
      model = 'iPhone';
      detectedOem = 'Apple iPhone';
    } else if (/iPad/i.test(ua)) {
      brand = 'Apple';
      model = 'iPad';
      detectedOem = 'Apple iPhone';
    } else if (/SM-|Samsung/i.test(ua)) {
      brand = 'Samsung';
      const m = ua.match(/(SM-[A-Za-z0-9]+)/i);
      model = m ? `Galaxy ${m[1]}` : 'Samsung Galaxy';
      detectedOem = 'Samsung';
    } else if (/POCO|Redmi|Xiaomi|M2\d/i.test(ua)) {
      brand = 'Xiaomi / Redmi / POCO';
      const m = ua.match(/(POCO\s*[A-Za-z0-9]+|Redmi\s*[A-Za-z0-9]+|Xiaomi\s*[A-Za-z0-9]+)/i);
      model = m ? m[1] : 'Xiaomi Series';
      detectedOem = 'Xiaomi / Redmi / POCO';
    } else if (/RMX|Realme|CPH|OPPO/i.test(ua)) {
      brand = 'Realme / OPPO';
      const m = ua.match(/(RMX\d+|CPH\d+)/i);
      model = m ? m[1] : 'Realme / OPPO Phone';
      detectedOem = 'Realme / OPPO';
    } else if (/vivo|iQOO|V2\d/i.test(ua)) {
      brand = 'Vivo / iQOO';
      detectedOem = 'Vivo / iQOO';
    } else if (/OnePlus|ONEPLUS/i.test(ua)) {
      brand = 'OnePlus';
      detectedOem = 'OnePlus';
    } else if (/Pixel/i.test(ua)) {
      brand = 'Google Pixel';
      const m = ua.match(/(Pixel\s+[A-Za-z0-9 ]+)/i);
      model = m ? m[1].trim() : 'Google Pixel';
      detectedOem = 'Google Pixel';
    } else if (/Moto|Motorola/i.test(ua)) {
      brand = 'Motorola';
      detectedOem = 'Motorola';
    }

    const osMatch = ua.match(/Android\s+([\d.]+)/i);
    const iosMatch = ua.match(/OS\s+([\d_]+)/i);
    const os = osMatch
      ? `Android ${osMatch[1]}`
      : iosMatch
      ? `iOS ${iosMatch[1].replace(/_/g, '.')}`
      : navigator.platform || 'Desktop OS';

    const browser = /Edg\//i.test(ua)
      ? 'Microsoft Edge'
      : /Chrome\//i.test(ua)
      ? 'Chrome / Chromium'
      : /Safari\//i.test(ua) && !/Chrome/i.test(ua)
      ? 'Safari'
      : /Firefox\//i.test(ua)
      ? 'Firefox'
      : 'Web Browser';

    const w = window.screen?.width ?? 0;
    const h = window.screen?.height ?? 0;
    const dpr = window.devicePixelRatio ?? 1;

    return {
      brand,
      model,
      os,
      browser,
      resolution: `${Math.round(w * dpr)} × ${Math.round(h * dpr)} px`,
      viewport: `${window.innerWidth} × ${window.innerHeight} CSS px`,
      dpr: `${dpr.toFixed(2)}x`,
      detectedOem,
    };
  }, []);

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

      {/* Full Device Identity, Variant & Display Diagnostics */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <section className="rounded-xl border border-[#2563EB]/45 bg-[#0B1226]/92 p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-[#00D4FF]" />
            <h3 className="text-sm font-semibold text-slate-100">Device &amp; OS Variant Details</h3>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
            <div>
              <dt className="text-slate-400">Brand / Variant</dt>
              <dd className="mt-0.5 font-semibold text-slate-100">{deviceDetails.brand}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Model</dt>
              <dd className="mt-0.5 font-mono text-slate-100 truncate">{deviceDetails.model}</dd>
            </div>
            <div>
              <dt className="text-slate-400">OS Version</dt>
              <dd className="mt-0.5 font-mono text-slate-100">{deviceDetails.os}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Runtime</dt>
              <dd className="mt-0.5 text-slate-100">{deviceDetails.browser}</dd>
            </div>
            <div>
              <dt className="text-slate-400">CPU Threads</dt>
              <dd className="mt-0.5 font-mono tabular-nums text-slate-100">
                {capabilities.hardwareConcurrency ? `${capabilities.hardwareConcurrency} cores` : 'Browser-limited'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Approx. RAM</dt>
              <dd className="mt-0.5 font-mono tabular-nums text-slate-100">
                {capabilities.deviceMemoryGb ? `${capabilities.deviceMemoryGb} GB` : 'Browser-limited'}
              </dd>
            </div>
          </dl>
          <p className="text-[11px] text-slate-400 pt-1 border-t border-[#1E2E4A]">
            Web browsers hide exact SoC silicon IDs and security patch dates for privacy. Install the native Android APK below for full Build, SoC, ABI, and free RAM diagnostics.
          </p>
        </section>

        <section className="rounded-xl border border-[#2563EB]/45 bg-[#0B1226]/92 p-5 space-y-3">
          <div className="flex items-center gap-2">
            <MonitorSmartphone className="h-4 w-4 text-[#00D4FF]" />
            <h3 className="text-sm font-semibold text-slate-100">Display &amp; Audio Engine</h3>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
            <div>
              <dt className="text-slate-400">Physical Screen</dt>
              <dd className="mt-0.5 font-mono tabular-nums text-slate-100">{deviceDetails.resolution}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Measured Refresh</dt>
              <dd className="mt-0.5 font-mono tabular-nums text-[#00D4FF]">
                {measuredHz ? `${measuredHz} Hz` : 'Measuring...'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Viewport / DPR</dt>
              <dd className="mt-0.5 font-mono tabular-nums text-slate-100">
                {deviceDetails.dpr} · {deviceDetails.viewport}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Audio Engine</dt>
              <dd className="mt-0.5 font-mono text-slate-100">{perf.audioState}</dd>
            </div>
            <div>
              <dt className="text-slate-400">Sample Rate</dt>
              <dd className="mt-0.5 font-mono tabular-nums text-slate-100">
                {perf.sampleRateHz ? `${(perf.sampleRateHz / 1000).toFixed(1)} kHz` : 'Idle'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-400">Base / Output Latency</dt>
              <dd className="mt-0.5 font-mono tabular-nums text-slate-100">
                {perf.baseLatencyMs !== null ? `${perf.baseLatencyMs} ms` : 'Unavailable'}
                {perf.outputLatencyMs !== null ? ` / ${perf.outputLatencyMs} ms` : ''}
              </dd>
            </div>
          </dl>
        </section>
      </div>

      {/* Audio Route Comparison & L/C/R Spatial Chime */}
      <section className="rounded-xl border border-[#1E2E4A] bg-[#0E141F]/92 p-5 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Headphones className="h-4 w-4 text-[#00D4FF]" />
            <div>
              <h3 className="text-sm font-semibold text-slate-100">Audio Device Comparison &amp; Test Chime</h3>
              <p className="text-[11px] text-slate-400">Compare latency across headset types and test L / Center / R stereo placement.</p>
            </div>
          </div>
          {onPlayChannel && (
            <div className="grid grid-cols-3 gap-2 sm:flex">
              {(['left', 'center', 'right'] as SpatialChannel[]).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => onPlayChannel(ch)}
                  className={`min-h-[38px] px-3 rounded-lg border text-xs font-semibold capitalize cursor-pointer ${
                    playingChannel === ch
                      ? 'border-[#00D4FF] bg-[#00D4FF] text-[#030B14]'
                      : 'border-[#1E2E4A] bg-[#070B18] text-slate-200 hover:border-[#00D4FF]/60'
                  }`}
                >
                  {ch}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#1E293B] text-slate-400">
                <th className="py-2 pr-4 font-medium">Route</th>
                <th className="py-2 pr-4 font-medium">Typical Latency</th>
                <th className="py-2 pr-4 font-medium">Stereo Imaging</th>
                <th className="py-2 pr-4 font-medium">Mic Path</th>
                <th className="py-2 font-medium">Gaming Verdict</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E293B]">
              {AUDIO_ROUTE_COMPARISON.map((row) => (
                <tr key={row.route}>
                  <td className="py-2.5 pr-4 font-semibold text-slate-100 whitespace-nowrap">{row.route}</td>
                  <td className="py-2.5 pr-4 font-mono text-slate-300 whitespace-nowrap">{row.latency}</td>
                  <td className="py-2.5 pr-4 text-slate-300">{row.stereo}</td>
                  <td className="py-2.5 pr-4 text-slate-300">{row.micQuality}</td>
                  <td className="py-2.5 text-[#00D4FF] whitespace-nowrap">{row.verdict}</td>
                </tr>
              ))}
            </tbody>
          </table>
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
            <li>Live squad room sync uses INTERNET only when you Host or Join a room.</li>
            <li>Zero voice recording saved to disk by default.</li>
            <li>Zero ads, trackers, or third-party analytics SDKs.</li>
            <li>Zero Accessibility service required for core features.</li>
          </ul>
          <div className="pt-2 border-t border-[#1E293B] flex items-center justify-between gap-2 text-xs">
            <span className="text-slate-400">
              {serverCheck.state === 'online'
                ? `Room server online · ${serverCheck.latencyMs} ms · ${serverCheck.activeRooms} rooms (${serverCheck.totalPlayers} players)`
                : serverCheck.state === 'error'
                ? 'Room server unreachable'
                : serverCheck.state === 'checking'
                ? 'Checking server...'
                : 'Live room server check'}
            </span>
            <button
              type="button"
              onClick={checkRoomServer}
              className="rounded-md border border-[#1E3A5F] bg-[#141D2D] px-2.5 py-1 text-[11px] font-semibold text-[#00D4FF] cursor-pointer shrink-0"
            >
              Test Server
            </button>
          </div>
          <p className="pt-2 border-t border-[#1E293B] text-xs text-slate-500">
            SONIC EDGE v2.4.0 · Live Squad + DSP Studio + Native Kotlin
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

        <div className="flex flex-wrap gap-1.5 pb-1">
          <button
            type="button"
            onClick={() => setSelectedBrand('all')}
            className={`min-h-[34px] rounded-lg border px-2.5 text-xs font-medium cursor-pointer ${
              selectedBrand === 'all'
                ? 'border-[#00D4FF] bg-[#00D4FF]/15 text-[#00D4FF]'
                : 'border-[#1E293B] bg-[#0A0F18] text-slate-300'
            }`}
          >
            All Variants ({OEM_COMPAT_MATRIX.length})
          </button>
          {OEM_COMPAT_MATRIX.map((row) => {
            const isDetected = row.brand === deviceDetails.detectedOem;
            const active = selectedBrand === row.brand;
            return (
              <button
                key={row.brand}
                type="button"
                onClick={() => setSelectedBrand(row.brand)}
                className={`min-h-[34px] rounded-lg border px-2.5 text-xs font-medium cursor-pointer ${
                  active
                    ? 'border-[#00D4FF] bg-[#00D4FF]/15 text-[#00D4FF]'
                    : isDetected
                    ? 'border-emerald-400/60 bg-emerald-500/10 text-emerald-300'
                    : 'border-[#1E293B] bg-[#0A0F18] text-slate-300'
                }`}
              >
                {row.brand}{isDetected ? ' (Detected)' : ''}
              </button>
            );
          })}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#1E293B] text-slate-400">
                <th className="py-2.5 pr-4 font-medium">OEM</th>
                <th className="py-2.5 pr-4 font-medium">Variant / OS Skin</th>
                <th className="py-2.5 pr-4 font-medium">Versions</th>
                <th className="py-2.5 pr-4 font-medium">AEC</th>
                <th className="py-2.5 pr-4 font-medium">NS</th>
                <th className="py-2.5 pr-4 font-medium">EQ</th>
                <th className="py-2.5 font-medium">Overlay &amp; Battery Tuning</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E293B]">
              {OEM_COMPAT_MATRIX.filter(
                (row) => selectedBrand === 'all' || row.brand === selectedBrand
              ).map((row) => {
                const isDetected = row.brand === deviceDetails.detectedOem;
                return (
                  <tr
                    key={row.brand}
                    className={`align-top ${isDetected ? 'bg-emerald-500/5' : ''}`}
                  >
                    <td className="py-3 pr-4 font-semibold text-slate-100 whitespace-nowrap">
                      {row.brand}
                      {isDetected && (
                        <span className="ml-1.5 text-[10px] font-normal text-emerald-400">
                          · This device
                        </span>
                      )}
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
                );
              })}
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
