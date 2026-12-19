import { useState } from 'react';
import { Lock, RotateCcw, Smartphone, Unlock } from 'lucide-react';
import type { OverlayConfig, OverlayCorner, OverlaySize } from '../types/sonic';

interface OverlaySettingsViewProps {
  overlayConfig: OverlayConfig;
  onUpdateOverlay: (patch: Partial<OverlayConfig>) => void;
}

const CORNERS: { id: OverlayCorner; label: string }[] = [
  { id: 'top-left', label: 'Top Left' },
  { id: 'top-right', label: 'Top Right' },
  { id: 'bottom-left', label: 'Bottom Left' },
  { id: 'bottom-right', label: 'Bottom Right' },
];

const SIZES: { id: OverlaySize; label: string; px: string }[] = [
  { id: 'mini', label: 'Mini', px: '36 px' },
  { id: 'compact', label: 'Compact', px: '40 px' },
  { id: 'standard', label: 'Standard', px: '44 px' },
];

export function OverlaySettingsView({
  overlayConfig,
  onUpdateOverlay,
}: OverlaySettingsViewProps) {
  const [orientation, setOrientation] = useState<'landscape' | 'portrait'>('landscape');
  const [tapCount, setTapCount] = useState(0);
  const [lastButton, setLastButton] = useState<string>('None');

  const registerPadTap = (name: string) => {
    setTapCount((c) => c + 1);
    setLastButton(name);
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Overlay Configuration */}
        <section className="rounded-xl border border-[#1E293B] bg-[#0E141F] p-5 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-100">Floating Control Panel</h2>
              <p className="mt-0.5 text-xs text-slate-400">
                Uses minimal bounds so game touches outside the icon pass straight through.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onUpdateOverlay({ enabled: !overlayConfig.enabled })}
              className={`rounded-lg px-4 py-2 text-xs font-semibold whitespace-nowrap cursor-pointer ${
                overlayConfig.enabled
                  ? 'bg-[#00D4FF] text-[#04131A]'
                  : 'border border-[#1E293B] bg-[#141D2D] text-slate-200 hover:border-slate-600'
              }`}
            >
              {overlayConfig.enabled ? 'Overlay Active' : 'Enable Overlay'}
            </button>
          </div>

          <div className="space-y-2">
            <span className="text-xs font-medium text-slate-300">Snap Corner Position</span>
            <div className="grid grid-cols-2 gap-2">
              {CORNERS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() =>
                    onUpdateOverlay({ corner: c.id, x: null, y: null, enabled: true })
                  }
                  className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${
                    overlayConfig.corner === c.id && overlayConfig.x === null
                      ? 'border-[#00D4FF] bg-[#00D4FF]/10 text-[#00D4FF]'
                      : 'border-[#1E293B] bg-[#141D2D] text-slate-300 hover:border-slate-600'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-300 font-medium">Transparency</span>
              <span className="font-mono tabular-nums text-[#00D4FF]">
                {Math.round(overlayConfig.opacity * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={35}
              max={100}
              value={Math.round(overlayConfig.opacity * 100)}
              onChange={(e) =>
                onUpdateOverlay({ opacity: Number(e.target.value) / 100 })
              }
              className="sonic-slider w-full"
              aria-label="Overlay transparency"
            />
          </div>

          <div className="space-y-2">
            <span className="text-xs font-medium text-slate-300">Button Size</span>
            <div className="grid grid-cols-3 gap-2">
              {SIZES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onUpdateOverlay({ size: s.id })}
                  className={`rounded-lg border px-3 py-2 text-xs transition-colors cursor-pointer ${
                    overlayConfig.size === s.id
                      ? 'border-[#00D4FF] bg-[#00D4FF]/10 text-[#00D4FF]'
                      : 'border-[#1E293B] bg-[#141D2D] text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <div className="font-medium">{s.label}</div>
                  <div className="text-[11px] font-mono opacity-75">{s.px}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-[#1E293B]">
            <button
              type="button"
              onClick={() => onUpdateOverlay({ autoHide: !overlayConfig.autoHide })}
              className={`rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
                overlayConfig.autoHide
                  ? 'border-[#00D4FF] bg-[#00D4FF]/10 text-[#00D4FF]'
                  : 'border-[#1E293B] bg-[#141D2D] text-slate-300'
              }`}
            >
              Auto-Dim: {overlayConfig.autoHide ? 'ON' : 'OFF'}
            </button>

            <button
              type="button"
              onClick={() => onUpdateOverlay({ locked: !overlayConfig.locked })}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
                overlayConfig.locked
                  ? 'border-amber-400/60 bg-amber-500/10 text-amber-200'
                  : 'border-[#1E293B] bg-[#141D2D] text-slate-300'
              }`}
            >
              {overlayConfig.locked ? (
                <Lock className="h-3.5 w-3.5" />
              ) : (
                <Unlock className="h-3.5 w-3.5" />
              )}
              {overlayConfig.locked ? 'Position Locked' : 'Unlocked (Draggable)'}
            </button>

            <button
              type="button"
              onClick={() =>
                onUpdateOverlay({ corner: 'bottom-right', x: null, y: null, locked: false })
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#141D2D] px-3.5 py-2 text-xs font-medium text-slate-300 hover:border-slate-600 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Position
            </button>
          </div>
        </section>

        {/* Interactive Touch-Stability Test Pad */}
        <section className="rounded-xl border border-[#1E293B] bg-[#0E141F] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-slate-100">
                Touch Pass-Through Test Area
              </h3>
              <p className="text-xs text-slate-400">
                Drag the floating SE icon anywhere, then tap simulated HUD controls to confirm zero blocked input.
              </p>
            </div>
            <div className="flex items-center gap-1 rounded-lg bg-[#141D2D] p-1">
              <button
                type="button"
                onClick={() => setOrientation('landscape')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer ${
                  orientation === 'landscape'
                    ? 'bg-[#00D4FF] text-[#04131A]'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Landscape
              </button>
              <button
                type="button"
                onClick={() => setOrientation('portrait')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer ${
                  orientation === 'portrait'
                    ? 'bg-[#00D4FF] text-[#04131A]'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Portrait
              </button>
            </div>
          </div>

          <div className="flex justify-center">
            <div
              className={`relative rounded-xl border border-[#1E293B] bg-[#090E17] p-4 flex flex-col justify-between transition-all ${
                orientation === 'landscape' ? 'w-full aspect-[16/9]' : 'w-56 aspect-[9/16]'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <Smartphone className="h-3 w-3" />
                  {orientation}
                </span>
                <span>Taps: {tapCount}</span>
              </div>

              <div className="grid grid-cols-2 gap-3 my-auto">
                {['Move / Strafe', 'Fire', 'Scope / ADS', 'Jump / Crouch'].map((btn) => (
                  <button
                    key={btn}
                    type="button"
                    onClick={() => registerPadTap(btn)}
                    className="rounded-lg border border-[#1E293B] bg-[#141D2D]/80 px-2 py-3.5 text-xs font-medium text-slate-300 active:bg-[#00D4FF]/20 active:border-[#00D4FF] active:text-[#00D4FF] cursor-pointer"
                  >
                    {btn}
                  </button>
                ))}
              </div>

              <div className="text-[11px] text-slate-500 flex items-center justify-between">
                <span>Last registered input:</span>
                <span className="font-mono text-slate-300">{lastButton}</span>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
