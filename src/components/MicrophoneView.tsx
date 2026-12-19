import { AlertTriangle, Mic, MicOff, Shield, Volume2 } from 'lucide-react';
import { VOICE_CHANGER_PRESETS } from '../data/presets';
import type {
  AppliedTrackSettings,
  AudioCapabilities,
  AudioConfig,
  NoiseSuppressionLevel,
} from '../types/sonic';
import { AudioCanvas } from './AudioCanvas';

interface MicrophoneViewProps {
  config: AudioConfig;
  capabilities: AudioCapabilities;
  appliedSettings: AppliedTrackSettings;
  isMicActive: boolean;
  isStartingMic: boolean;
  micError: string | null;
  levelDb: number;
  peakDb: number;
  isClipping: boolean;
  gateAttenuating: boolean;
  limiterReductionDb?: number;
  analyserRef: React.RefObject<AnalyserNode | null>;
  onUpdateConfig: (patch: Partial<AudioConfig>, setCustom?: boolean) => void;
  onToggleMic: () => void;
}

const NS_LEVELS: { id: NoiseSuppressionLevel; label: string; threshold: string }[] = [
  { id: 'off', label: 'Off', threshold: 'Gate disabled' },
  { id: 'low', label: 'Low', threshold: '-58 dBFS gate' },
  { id: 'medium', label: 'Medium', threshold: '-48 dBFS gate' },
  { id: 'high', label: 'High', threshold: '-38 dBFS gate' },
  { id: 'auto', label: 'Auto', threshold: '-44 dBFS adaptive' },
];

export function MicrophoneView({
  config,
  capabilities,
  appliedSettings,
  isMicActive,
  isStartingMic,
  micError,
  levelDb,
  peakDb,
  isClipping,
  gateAttenuating,
  limiterReductionDb = 0,
  analyserRef,
  onUpdateConfig,
  onToggleMic,
}: MicrophoneViewProps) {
  const meterPct = Math.max(0, Math.min(100, ((levelDb + 60) / 60) * 100));
  const peakPct = Math.max(0, Math.min(100, ((peakDb + 60) / 60) * 100));

  const formatApplied = (val: boolean | undefined, supported: boolean) => {
    if (!supported) return 'Unsupported';
    if (!isMicActive) return 'Pending mic test';
    if (val === undefined) return 'Driver-managed';
    return val ? 'Applied by browser' : 'Off';
  };

  return (
    <div className="space-y-6">
      {/* Live Microphone Test Bench */}
      <section className="rounded-xl border border-[#1E293B] bg-[#0E141F] p-5 md:p-6 space-y-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-xl font-semibold text-slate-100">Live Microphone Test</h2>
            <p className="mt-1 text-xs text-slate-400">
              Audio is processed purely in local RAM. Nothing is recorded to disk or uploaded.
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onUpdateConfig({ micMuted: !config.micMuted }, false)}
              className={`rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                config.micMuted
                  ? 'border-red-500/50 bg-red-500/10 text-red-300'
                  : 'border-[#1E293B] bg-[#141D2D] text-slate-200 hover:border-slate-600'
              }`}
            >
              {config.micMuted ? 'Unmute Mic' : 'Mute Mic'}
            </button>
            <button
              type="button"
              onClick={onToggleMic}
              disabled={isStartingMic}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                isMicActive
                  ? 'bg-red-500/20 text-red-200 border border-red-500/40 hover:bg-red-500/30'
                  : 'bg-[#00D4FF] text-[#04131A] hover:bg-[#33DCFF]'
              }`}
            >
              {isMicActive ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
              {isStartingMic ? 'Requesting...' : isMicActive ? 'Stop Test' : 'Start Mic Test'}
            </button>
          </div>
        </div>

        {micError && (
          <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{micError}</span>
          </div>
        )}

        <AudioCanvas
          analyserRef={analyserRef}
          active={isMicActive}
          muted={config.micMuted || !config.masterEnabled}
          height={116}
        />

        {/* Level Meter with Peak Hold */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-3 font-mono tabular-nums">
              <span className="text-slate-200">Input: {levelDb.toFixed(1)} dBFS</span>
              <span className="text-slate-500">Peak: {peakDb.toFixed(1)} dBFS</span>
            </div>
            <span
              className={`font-medium ${
                isClipping
                  ? 'text-red-400'
                  : isMicActive && gateAttenuating
                  ? 'text-amber-300'
                  : isMicActive
                  ? 'text-[#00D4FF]'
                  : 'text-slate-500'
              }`}
            >
              {isClipping
                ? 'Clipping detected — lower mic distance'
                : !isMicActive
                ? 'Mic stopped'
                : config.micMuted
                ? 'Muted'
                : gateAttenuating
                ? 'Noise gate active'
                : 'Clean speech level'}
            </span>
          </div>

          <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-[#141D2D]">
            <div
              className={`h-full transition-transform duration-75 origin-left ${
                isClipping ? 'bg-red-500' : 'bg-[#00D4FF]'
              }`}
              style={{ transform: `scaleX(${meterPct / 100})` }}
            />
            {isMicActive && peakPct > 1 && (
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-slate-100"
                style={{ left: `${peakPct}%` }}
              />
            )}
          </div>
          <div className="flex justify-between font-mono text-[10px] text-slate-500 tabular-nums">
            <span>-60 dB</span>
            <span>-40 dB</span>
            <span>-20 dB</span>
            <span>-6 dB</span>
            <span>0 dB</span>
          </div>
        </div>

        {/* Optional Headphone Loopback Monitor */}
        <div className="flex flex-col gap-3 rounded-lg border border-[#1E293B] bg-[#0A0F18] p-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <Volume2 className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" />
            <div>
              <p className="text-xs font-medium text-slate-200">
                Hear Yourself (Headphone Loopback)
              </p>
              <p className="text-xs text-slate-400">
                Keep OFF on open speakers to avoid acoustic feedback loop squeal.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              onUpdateConfig({ monitorLoopback: !config.monitorLoopback }, false)
            }
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              config.monitorLoopback
                ? 'border-amber-400/60 bg-amber-500/15 text-amber-200'
                : 'border-[#1E293B] bg-[#141D2D] text-slate-300 hover:border-slate-600'
            }`}
          >
            {config.monitorLoopback ? 'Monitor ON' : 'Monitor OFF'}
          </button>
        </div>
      </section>

      {/* Noise Reduction & Echo Controls */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <section className="rounded-xl border border-[#1E293B] bg-[#0E141F] p-5 space-y-4">
          <div>
            <h3 className="text-base font-semibold text-slate-100">
              Smart Noise Reduction
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Combines browser/OS NoiseSuppressor with an adaptive low-latency noise gate.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {NS_LEVELS.map((lvl) => {
              const selected = config.noiseSuppression === lvl.id;
              return (
                <button
                  key={lvl.id}
                  type="button"
                  onClick={() => onUpdateConfig({ noiseSuppression: lvl.id }, true)}
                  className={`rounded-lg border px-2 py-2.5 text-center transition-colors cursor-pointer ${
                    selected
                      ? 'border-[#00D4FF] bg-[#00D4FF]/10 text-[#00D4FF]'
                      : 'border-[#1E293B] bg-[#141D2D] text-slate-300 hover:border-slate-600'
                  }`}
                >
                  <div className="text-xs font-semibold">{lvl.label}</div>
                </button>
              );
            })}
          </div>

          <p className="text-xs text-slate-400">
            Active gate profile:{' '}
            <span className="font-mono text-slate-200">
              {NS_LEVELS.find((l) => l.id === config.noiseSuppression)?.threshold}
            </span>
            . Reduces room hum, fan noise, keyboard clicks, and quiet nearby chatter between callouts.
          </p>

          <div className="pt-2 border-t border-[#1E293B] space-y-4">
            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <span className="text-slate-200 font-medium">Voice Clarity Enhancement</span>
                <span className="font-mono tabular-nums text-[#00D4FF]">
                  {config.voiceClarity}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={config.voiceClarity}
                onChange={(e) =>
                  onUpdateConfig({ voiceClarity: Number(e.target.value) }, true)
                }
                className="sonic-slider w-full"
                aria-label="Voice Clarity Enhancement"
              />
              <p className="mt-1.5 text-xs text-slate-500">
                Gently boosts 2.8 kHz consonant articulation without metallic distortion.
              </p>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-slate-200">Tournament Voice Mode</p>
                <p className="text-xs text-slate-400">
                  Tighter 135 Hz high-pass cut to suppress desk bumps and booth rumble.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  onUpdateConfig({ tournamentVoice: !config.tournamentVoice }, true)
                }
                className={`rounded-lg border px-3.5 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
                  config.tournamentVoice
                    ? 'border-[#00D4FF] bg-[#00D4FF]/10 text-[#00D4FF]'
                    : 'border-[#1E293B] bg-[#141D2D] text-slate-300'
                }`}
              >
                {config.tournamentVoice ? 'Enabled' : 'Disabled'}
              </button>
            </div>
          </div>
        </section>

        {/* Hardware / Browser DSP Capability Readout */}
        <section className="rounded-xl border border-[#1E293B] bg-[#0E141F] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-100">
              Echo Reduction & Audio Effects
            </h3>
            <Shield className="h-4 w-4 text-slate-500" />
          </div>

          <div className="divide-y divide-[#1E293B]">
            <div className="py-3 flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-slate-200">
                  Acoustic Echo Canceler (AEC)
                </p>
                <p className="text-xs text-slate-400">
                  {formatApplied(
                    appliedSettings.echoCancellation,
                    capabilities.echoCancellation
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  onUpdateConfig({ echoCancellation: !config.echoCancellation }, true)
                }
                className={`rounded-lg border px-3.5 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
                  config.echoCancellation
                    ? 'border-[#00D4FF] bg-[#00D4FF]/10 text-[#00D4FF]'
                    : 'border-[#1E293B] bg-[#141D2D] text-slate-300'
                }`}
              >
                {config.echoCancellation ? 'ON' : 'OFF'}
              </button>
            </div>

            <div className="py-3 flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-slate-200">
                  Automatic Gain Control (AGC)
                </p>
                <p className="text-xs text-slate-400">
                  {formatApplied(
                    appliedSettings.autoGainControl,
                    capabilities.autoGainControl
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  onUpdateConfig({ autoGainControl: !config.autoGainControl }, true)
                }
                className={`rounded-lg border px-3.5 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
                  config.autoGainControl
                    ? 'border-[#00D4FF] bg-[#00D4FF]/10 text-[#00D4FF]'
                    : 'border-[#1E293B] bg-[#141D2D] text-slate-300'
                }`}
              >
                {config.autoGainControl ? 'ON' : 'OFF'}
              </button>
            </div>

            <div className="py-3 flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-slate-200">
                  Hardware Noise Suppressor (NS)
                </p>
                <p className="text-xs text-slate-400">
                  {formatApplied(
                    appliedSettings.noiseSuppression,
                    capabilities.noiseSuppression
                  )}
                </p>
              </div>
              <span className="text-xs font-mono text-slate-300">
                {config.noiseSuppression === 'off' ? 'OFF' : 'ON'}
              </span>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-slate-400">
            Android compatibility note: manufacturer HALs decide whether hardware AEC/NS
            are attached to <span className="font-mono text-slate-300">VOICE_COMMUNICATION</span>.
            No app can guarantee total elimination of adjacent loud speakers in open LAN rooms.
          </p>
        </section>
      </div>

      {/* Pro Gaming Voice Enhancements (Boost, Limiter, Rumble Cut, Gate, Voice Changer) */}
      <section className="rounded-xl border border-[#2563EB]/45 bg-[#0B1226]/92 p-5 md:p-6 space-y-5">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-base font-semibold text-slate-100">
              Pro Voice Enhancement Suite
            </h3>
            <p className="text-xs text-slate-400">
              Real-time pre-gain boost, anti-clipping limiter, bass rumble filter, gate sensitivity, and voice coloration.
            </p>
          </div>
          {isMicActive && limiterReductionDb > 0.2 && (
            <span className="font-mono text-xs tabular-nums text-amber-300">
              Limiter GR: -{limiterReductionDb.toFixed(1)} dB
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {/* Mic Boost + Safety Limiter */}
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-200">Mic Boost (Pre-Gain)</span>
              <span className="font-mono tabular-nums text-[#00D4FF]">
                +{config.micBoostDb ?? 0} dB
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={18}
              step={1}
              value={config.micBoostDb ?? 0}
              onChange={(e) => onUpdateConfig({ micBoostDb: Number(e.target.value) }, true)}
              className="sonic-slider w-full"
              aria-label="Microphone boost gain"
            />
            <div className="flex items-center justify-between gap-3 pt-1">
              <div>
                <p className="text-xs font-medium text-slate-200">Safety Peak Limiter (-1.5 dBFS)</p>
                <p className="text-[11px] text-slate-400">Stops loud callouts from distorting teammates’ ears.</p>
              </div>
              <button
                type="button"
                onClick={() =>
                  onUpdateConfig({ limiterEnabled: !(config.limiterEnabled ?? true) }, true)
                }
                className={`min-h-[40px] rounded-lg border px-3.5 text-xs font-semibold whitespace-nowrap cursor-pointer ${
                  (config.limiterEnabled ?? true)
                    ? 'border-[#00D4FF] bg-[#00D4FF]/15 text-[#00D4FF]'
                    : 'border-[#1E293B] bg-[#141D2D] text-slate-300'
                }`}
              >
                {(config.limiterEnabled ?? true) ? 'ON' : 'OFF'}
              </button>
            </div>
          </div>

          {/* Bass Rumble Cut + Custom Voice Gate Threshold */}
          <div className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-200">Bass Rumble Cut (High-Pass)</span>
                <span className="font-mono tabular-nums text-[#00D4FF]">
                  {config.highPassHz ?? 110} Hz
                </span>
              </div>
              <input
                type="range"
                min={40}
                max={250}
                step={5}
                value={config.highPassHz ?? 110}
                onChange={(e) => onUpdateConfig({ highPassHz: Number(e.target.value) }, true)}
                className="sonic-slider w-full"
                aria-label="Bass rumble high-pass cutoff"
              />
              <p className="text-[11px] text-slate-500">
                Removes AC hum, fan rumble, and desk thumps below the selected frequency.
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-200">Voice Gate Threshold</span>
                <span className="font-mono tabular-nums text-[#00D4FF]">
                  {config.gateThresholdDb ?? -42} dBFS
                </span>
              </div>
              <input
                type="range"
                min={-60}
                max={-20}
                step={1}
                value={config.gateThresholdDb ?? -42}
                onChange={(e) => onUpdateConfig({ gateThresholdDb: Number(e.target.value) }, true)}
                className="sonic-slider w-full"
                aria-label="Voice gate threshold"
              />
              <p className="text-[11px] text-slate-500">
                Audio quieter than this threshold is automatically muted between callouts.
              </p>
            </div>
          </div>
        </div>

        {/* Voice Changer Presets */}
        <div className="border-t border-[#1E2E4A] pt-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-200">Voice Changer Presets</span>
            <span className="text-[11px] text-slate-400">
              {VOICE_CHANGER_PRESETS.find((v) => v.id === (config.voiceChanger ?? 'normal'))?.hint}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {VOICE_CHANGER_PRESETS.map((preset) => {
              const active = (config.voiceChanger ?? 'normal') === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onUpdateConfig({ voiceChanger: preset.id }, true)}
                  className={`min-h-[44px] rounded-xl border px-3 py-2 text-xs font-semibold cursor-pointer transition-colors ${
                    active
                      ? 'border-[#00D4FF] bg-gradient-to-r from-[#22D3EE]/20 to-[#8B5CF6]/20 text-white'
                      : 'border-[#1E2E4A] bg-[#070B18] text-slate-300 hover:border-slate-500'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
