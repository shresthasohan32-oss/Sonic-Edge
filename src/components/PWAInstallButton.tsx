import { useEffect, useState } from 'react';
import { Check, Copy, Download, QrCode, X } from 'lucide-react';
import sonicLogo from '../assets/images/sonic_edge_logo.jpg';
import { getShareableBaseUrl, QrCodeCard } from './QrCodeCard';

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

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}

interface PWAInstallButtonProps {
  compact?: boolean;
}

export function PWAInstallButton({ compact = false }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showModal, setShowModal] = useState(false);
  const [copied, setCopied] = useState(false);

  const installUrl = getShareableBaseUrl();

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(installUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures.
    }
  };

  if (isInstalled && compact) return null;

  return (
    <>
      <div className="flex items-center gap-2">
        {isInstallable && !isInstalled && (
          <button
            type="button"
            onClick={install}
            className={`inline-flex items-center gap-1.5 rounded-lg font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
              compact
                ? 'bg-[#00D4FF] px-3 py-1.5 text-xs text-[#04131A]'
                : 'bg-[#00D4FF] px-4 py-2 text-xs text-[#04131A] hover:bg-[#33DCFF]'
            }`}
          >
            <Download className="h-3.5 w-3.5" />
            Install App
          </button>
        )}

        <button
          type="button"
          onClick={() => setShowModal(true)}
          className={`inline-flex items-center gap-1.5 rounded-lg font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
            compact
              ? 'border border-[#1E293B] bg-[#0E141F]/90 px-2.5 py-1.5 text-xs text-slate-200 hover:border-[#00D4FF] hover:text-[#00D4FF]'
              : 'border border-[#00D4FF]/45 bg-[#00D4FF]/10 px-4 py-2 text-xs text-[#00D4FF] hover:bg-[#00D4FF]/20'
          }`}
          title="Scan QR code to install on phone"
        >
          <QrCode className="h-3.5 w-3.5" />
          {compact ? 'QR' : 'Show Install QR'}
        </button>
      </div>

      {showModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Scan QR code to install SONIC EDGE on your phone"
        >
          <div className="w-full max-w-sm rounded-xl border border-[#1E293B] bg-[#0E141F] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <img
                  src={sonicLogo}
                  alt="SONIC EDGE"
                  className="h-8 w-8 rounded-lg object-cover border border-[#00D4FF]/40"
                />
                <h3 className="text-base font-semibold text-slate-100">
                  Scan to Install App
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                aria-label="Close QR modal"
                className="rounded-lg p-1 text-slate-400 hover:text-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex justify-center py-1">
              <QrCodeCard
                value={installUrl}
                size={188}
                label="Point your phone camera at this QR code"
              />
            </div>

            <div className="flex items-center gap-2 rounded-lg border border-[#1E293B] bg-[#090E17] px-3 py-2">
              <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-slate-300">
                {installUrl}
              </span>
              <button
                type="button"
                onClick={copyLink}
                className="inline-flex items-center gap-1 rounded-md border border-[#1E293B] bg-[#141D2D] px-2.5 py-1 text-[11px] text-slate-200 hover:border-[#00D4FF] shrink-0 cursor-pointer"
              >
                {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>

            {isIOS ? (
              <ol className="space-y-1.5 text-xs leading-relaxed text-slate-300 list-decimal pl-4">
                <li>Scan with Camera and open in <strong>Safari</strong>.</li>
                <li>Tap <strong>Share</strong> → <strong>Add to Home Screen</strong>.</li>
              </ol>
            ) : (
              <ol className="space-y-1.5 text-xs leading-relaxed text-slate-300 list-decimal pl-4">
                <li>Scan with Camera and open in <strong>Chrome</strong>.</li>
                <li>Tap <strong>⋮ menu</strong> → <strong>Install app</strong> (or <strong>Add to Home screen</strong>).</li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowModal(false)}
              className="w-full rounded-lg border border-[#1E293B] bg-[#141D2D] py-2 text-xs font-medium text-slate-200 hover:border-slate-500 cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </>
  );
}
