import { Headphones, Info, Play, RefreshCw, Square, Volume2 } from 'lucide-react';
import type { TestToneKind } from '../audio/useSonicAudioEngine';
import { EQ_PRESETS } from '../data/presets';
import type { AudioConfig, DetectedDevice, EqPresetId, SpatialChannel } from '../types/sonic';
import { EqCurveChart } from './AudioCanvas';

interface EarphoneViewProps {
  config: AudioConfig;
  devices: DetectedDevice[];
  playingTone: TestToneKind | null;
  playingChannel?: SpatialChannel | null;
  onUpdateConfig: (patch: Partial<AudioConfig>, setCustom?: boolean) => void;
  onSelectEqPreset: (preset: EqPresetId) => void;
  onPlayTone: (kind: TestToneKind) => void;
  onPlayChannel?: (channel: SpatialChannel) => void;
  onRefreshDevices: () => void;
}

const CONNECTION_LABELS: Record<DetectedDevice['connectionType'], string> = {
  wired: 'Wired Headset',
  bluetooth: 'Bluetooth Audio',
  usb: 'USB-C Audio / DAC',
  builtin: 'Built-in Speaker / Mic',
  unknown: 'Standard Route',
};

export function EarphoneView({
  config,
  devices,
  playingTone,
  playingChannel = null,
  onUpdateConfig,
  onSelectEqPreset,
  onPlayTone,
  onPlayChannel,
  onRefreshDevices,
}: EarphoneViewProps) {
  const outputs = devices.filter((d) => d.kind === 'audiooutput');

  const updateBand = (band: 'bass' | 'mid' | 'treble', value: number) => {
    onUpdateConfig(
      {
        eq: {
          ...config.eq,
          [band]: value,
        },
      },
      true
    );
  };

  return (
    <div className="space-y-6">
      {/* Equalizer Curve + Presets */}
      <section className="rounded-xl border border-[#1E293B] bg-[#0E141F] p-5 md:p-6 space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-xl font-semibold text-slate-100">3-Band Earphone Equalizer</h2>
            <p className="mt-1 text-xs text-slate-400">
              Adjust bass, mid, and treble or audition presets with the built-in test tones below.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onSelectEqPreset('balanced')}
            className="rounded-lg border border-[#1E293B] bg-[#141D2D] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-600 whitespace-nowrap self-start sm:self-auto cursor-pointer"
          >
            Reset Flat (0 dB)
          </button>
        </div>

        {/* Preset Segmented Tabs */}
        <div className="flex flex-wrap gap-2">
          {EQ_PRESETS.map((preset) => {
            const active = config.eqPreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onSelectEqPreset(preset.id)}
                className={`rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'border-[#00D4FF] bg-[#00D4FF]/10 text-[#00D4FF]'
                    : 'border-[#1E293B] bg-[#141D2D] text-slate-300 hover:border-slate-600'
                }`}
              >
                {preset.name}
              </button>
            );
          })}
        </div>

        <EqCurveChart eq={config.eq} enabled={config.masterEnabled} />

        {/* Real 3-Band Sliders */}
        <div className="grid grid-cols-1 gap-5 md:grid-cols-3 pt-1">
          {[
            {
              key: 'bass' as const,
              label: 'Bass',
              freq: '160 Hz shelf',
              hint: 'Lower to reduce explosion rumble masking footsteps.',
            },
            {
              key: 'mid' as const,
              label: 'Mid',
              freq: '1.1 kHz peak',
              hint: 'Boost gently for teammate voice clarity.',
            },
            {
              key: 'treble' as const,
              label: 'Treble',
              freq: '5.2 kHz shelf',
              hint: 'Lift for crisp directional footstep & reload cues.',
            },
          ].map((band) => {
            const val = config.eq[band.key];
            return (
              <div key={band.key} className="space-y-2">
                <div className="flex items-baseline justify-between">
                  <div>
                    <span className="text-sm font-medium text-slate-100">{band.label}</span>
                    <span className="ml-2 text-xs text-slate-500">{band.freq}</span>
                  </div>
                  <span className="font-mono text-xs tabular-nums text-[#00D4FF]">
                    {val > 0 ? `+${val}` : val} dB
                  </span>
                </div>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={1}
                  value={val}
                  onChange={(e) => updateBand(band.key, Number(e.target.value))}
                  className="sonic-slider w-full"
                  aria-label={`${band.label} equalizer band`}
                />
                <p className="text-xs text-slate-500">{band.hint}</p>
              </div>
            );
          })}
        </div>

        {/* Built-In Real Audition Signals */}
        <div className="border-t border-[#1E293B] pt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-xs text-slate-400">
            <span className="font-medium text-slate-200">Audition EQ Live:</span> Plays real
            Web Audio reference tones routed through your active Bass/Mid/Treble filters.
          </div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'footsteps', label: 'Footsteps Cue' },
                { id: 'voice', label: 'Voice Sweep' },
                { id: 'chord', label: 'Reference Tone' },
              ] as { id: TestToneKind; label: string }[]
            ).map((item) => {
              const isPlaying = playingTone === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onPlayTone(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    isPlaying
                      ? 'border-[#00D4FF] bg-[#00D4FF] text-[#04131A]'
                      : 'border-[#1E293B] bg-[#141D2D] text-slate-200 hover:border-slate-600'
                  }`}
                >
                  {isPlaying ? (
                    <Square className="h-3 w-3 fill-current" />
                  ) : (
                    <Play className="h-3 w-3 fill-current" />
                  )}
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Footstep Clarity, Headphone Balance & Stereo Width Boost */}
      <section className="rounded-xl border border-[#2563EB]/45 bg-[#0B1226]/92 p-5 md:p-6 space-y-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-base font-semibold text-slate-100">
              Footstep Clarity &amp; Spatial Balance
            </h3>
            <p className="text-xs text-slate-400">
              Enhance 4.2 kHz directional movement cues, adjust left/right balance, and widen stereo separation.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              onUpdateConfig({ headphoneBalance: 0, stereoWidth: 100, footstepClarity: 65 }, true)
            }
            className="min-h-[38px] rounded-lg border border-[#1E2E4A] bg-[#0F1A33] px-3 text-xs font-medium text-slate-200 hover:border-slate-500 self-start sm:self-auto cursor-pointer whitespace-nowrap"
          >
            Center Reset
          </button>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-200">Footstep Clarity</span>
              <span className="font-mono tabular-nums text-[#00D4FF]">
                {config.footstepClarity ?? 65}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={config.footstepClarity ?? 65}
              onChange={(e) => onUpdateConfig({ footstepClarity: Number(e.target.value) }, true)}
              className="sonic-slider w-full"
              aria-label="Footstep clarity presence boost"
            />
            <p className="text-[11px] text-slate-500">Peaking lift around 4.2 kHz for crisp steps &amp; reloads.</p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-200">Headphone Balance</span>
              <span className="font-mono tabular-nums text-[#00D4FF]">
                {(config.headphoneBalance ?? 0) === 0
                  ? 'Center'
                  : (config.headphoneBalance ?? 0) < 0
                  ? `L ${Math.round(Math.abs(config.headphoneBalance ?? 0) * 100)}%`
                  : `R ${Math.round((config.headphoneBalance ?? 0) * 100)}%`}
              </span>
            </div>
            <input
              type="range"
              min={-1}
              max={1}
              step={0.05}
              value={config.headphoneBalance ?? 0}
              onChange={(e) => onUpdateConfig({ headphoneBalance: Number(e.target.value) }, true)}
              className="sonic-slider w-full"
              aria-label="Headphone left right balance"
            />
            <p className="text-[11px] text-slate-500">Compensates uneven earbuds or ear-cup volume.</p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-200">Stereo Width Boost</span>
              <span className="font-mono tabular-nums text-[#00D4FF]">
                {config.stereoWidth ?? 100}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={150}
              step={5}
              value={config.stereoWidth ?? 100}
              onChange={(e) => onUpdateConfig({ stereoWidth: Number(e.target.value) }, true)}
              className="sonic-slider w-full"
              aria-label="Stereo width boost"
            />
            <p className="text-[11px] text-slate-500">0% mono downmix, 100% natural, 150% wide stage.</p>
          </div>
        </div>

        {onPlayChannel && (
          <div className="border-t border-[#1E2E4A] pt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <span className="text-xs text-slate-300">Verify ear-cup direction with a live chime:</span>
            <div className="grid grid-cols-3 gap-2 sm:flex">
              {(['left', 'center', 'right'] as SpatialChannel[]).map((ch) => {
                const active = playingChannel === ch;
                return (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => onPlayChannel(ch)}
                    className={`min-h-[42px] px-4 rounded-xl border text-xs font-semibold capitalize cursor-pointer transition-colors ${
                      active
                        ? 'border-[#00D4FF] bg-[#00D4FF] text-[#030B14]'
                        : 'border-[#1E2E4A] bg-[#070B18] text-slate-200 hover:border-[#00D4FF]/60'
                    }`}
                  >
                    Test {ch}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Output Device Detection + Safe Volume Guidance */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="rounded-xl border border-[#1E293B] bg-[#0E141F] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Headphones className="h-4 w-4 text-[#00D4FF]" />
              <h3 className="text-base font-semibold text-slate-100">Detected Output Devices</h3>
            </div>
            <button
              type="button"
              onClick={onRefreshDevices}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#141D2D] px-2.5 py-1.5 text-xs text-slate-300 hover:border-slate-600 cursor-pointer"
            >
              <RefreshCw className="h-3 w-3" />
              Refresh
            </button>
          </div>

          {outputs.length === 0 ? (
            <div className="rounded-lg border border-[#1E293B] bg-[#0A0F18] p-4 text-xs text-slate-400">
              No explicit audio output labels were exposed by this browser. Standard system
              output remains active. Connect wired or Bluetooth earphones and tap Refresh
              (grant microphone permission once if device names are hidden).
            </div>
          ) : (
            <div className="divide-y divide-[#1E293B]">
              {outputs.map((dev) => (
                <div
                  key={dev.deviceId}
                  className="py-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-slate-200">{dev.label}</p>
                    <p className="text-xs text-slate-400">
                      {CONNECTION_LABELS[dev.connectionType]}
                    </p>
                  </div>
                  <span className="text-xs text-slate-400 whitespace-nowrap shrink-0">
                    Available
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-[#1E293B] bg-[#0E141F] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Volume2 className="h-4 w-4 text-[#00D4FF]" />
            <h3 className="text-base font-semibold text-slate-100">
              Safe Headroom Trim & Android Limits
            </h3>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-300">Safe Output Trim (capped at +3 dB)</span>
              <span className="font-mono tabular-nums text-slate-100">
                {config.outputGainDb > 0 ? `+${config.outputGainDb}` : config.outputGainDb} dB
              </span>
            </div>
            <input
              type="range"
              min={-6}
              max={3}
              step={1}
              value={config.outputGainDb}
              onChange={(e) =>
                onUpdateConfig({ outputGainDb: Number(e.target.value) }, true)
              }
              className="sonic-slider w-full"
              aria-label="Safe output trim"
            />
            <p className="text-xs text-slate-500">
              Deliberately capped to avoid digital clipping and hearing fatigue during long scrims.
              Keep hardware volume under 75% for prolonged earphone use.
            </p>
          </div>

          <div className="flex items-start gap-2.5 rounded-lg border border-[#1E293B] bg-[#0A0F18] p-3.5 text-xs text-slate-400">
            <Info className="h-4 w-4 text-slate-400 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              On Android, global EQ effects only attach to apps that advertise an audio session ID
              or OEMs that permit system-session equalization. Some competitive games use
              protected low-latency audio paths where external EQ cannot modify playback.
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
