import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  HeadphoneOff,
  Headphones,
  Layers,
  Link2,
  Mic,
  MicOff,
  PhoneOff,
  Plus,
  QrCode,
  Radio,
  Shield,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import sonicLogo from '../assets/images/sonic_edge_logo.jpg';
import { GAMING_MODES, VOICE_CHANGER_PRESETS } from '../data/presets';
import { getShareableBaseUrl, QrCodeCard } from './QrCodeCard';
import type {
  AudioConfig,
  GamingModeId,
  NoiseSuppressionLevel,
  SquadConnectionStatus,
  SquadPeer,
  SquadRole,
} from '../types/sonic';

interface SquadVoiceViewProps {
  status: SquadConnectionStatus;
  roomCode: string | null;
  isHost: boolean;
  roomNotice: string | null;
  recentCodes: string[];
  maxPlayers: number;
  peers: SquadPeer[];
  displayName: string;
  role: SquadRole;
  initialInviteCode: string;
  audioConfig: AudioConfig;
  activeMode: GamingModeId;
  deafened: boolean;
  selfSpeaking: boolean;
  pttEnabled: boolean;
  pttHeld: boolean;
  error: string | null;
  micWarning: string | null;
  turnConfigured: boolean;
  audioInputs: MediaDeviceInfo[];
  audioOutputs: MediaDeviceInfo[];
  selectedMicId: string;
  selectedOutputId: string;
  onSelectMic: (deviceId: string) => void;
  onSelectOutput: (deviceId: string) => void;
  onRetryConnection: () => void;
  onChangeName: (name: string) => void;
  onChangeRole: (role: SquadRole) => void;
  onCreateRoom: (customCode?: string) => void;
  onJoinRoom: (code: string) => void;
  onLeaveRoom: () => void;
  onToggleMute: () => void;
  onToggleDeafen: () => void;
  onTogglePtt: () => void;
  onPttPress: (held: boolean) => void;
  onPeerVolume: (peerId: string, volume: number) => void;
  onUpdateAudio: (patch: Partial<AudioConfig>, setCustom?: boolean) => void;
  onSelectMode: (id: GamingModeId) => void;
  onLaunchOverlay: () => void;
}

const NS_OPTIONS: NoiseSuppressionLevel[] = ['off', 'low', 'medium', 'high', 'auto'];
const SQUAD_ROLES: SquadRole[] = ['IGL', 'Rusher', 'Sniper', 'Support'];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'PL';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export function SquadVoiceView({
  status,
  roomCode,
  isHost,
  roomNotice,
  recentCodes,
  maxPlayers,
  peers,
  displayName,
  role,
  initialInviteCode,
  audioConfig,
  activeMode,
  deafened,
  selfSpeaking,
  pttEnabled,
  pttHeld,
  error,
  micWarning,
  turnConfigured,
  audioInputs,
  audioOutputs,
  selectedMicId,
  selectedOutputId,
  onSelectMic,
  onSelectOutput,
  onRetryConnection,
  onChangeName,
  onChangeRole,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onToggleMute,
  onToggleDeafen,
  onTogglePtt,
  onPttPress,
  onPeerVolume,
  onUpdateAudio,
  onSelectMode,
  onLaunchOverlay,
}: SquadVoiceViewProps) {
  const [joinInput, setJoinInput] = useState(initialInviteCode);
  const [hostInput, setHostInput] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [showRoomQr, setShowRoomQr] = useState(false);

  const isInRoom = Boolean(roomCode) && status !== 'disconnected';
  const effectiveMuted = audioConfig.micMuted || deafened;

  const statusMeta = (() => {
    switch (status) {
      case 'connected':
        return { label: 'CONNECTED', cls: 'text-emerald-400' };
      case 'hosting':
        return {
          label: peers.length === 0 ? 'HOSTING · WAITING FOR PLAYERS' : 'HOSTING · CONNECTING VOICE',
          cls: 'text-[#00D4FF]',
        };
      case 'joined':
        return {
          label: peers.length === 0 ? 'JOINED · WAITING FOR PLAYERS' : 'JOINED · CONNECTING VOICE',
          cls: 'text-[#00D4FF]',
        };
      case 'reconnecting':
        return { label: 'RECONNECTING...', cls: 'text-amber-300' };
      case 'connecting':
        return { label: 'CONNECTING...', cls: 'text-amber-300' };
      case 'error':
        return { label: 'ERROR', cls: 'text-red-400' };
      default:
        return { label: 'OFFLINE', cls: 'text-slate-400' };
    }
  })();

  const copyText = async (text: string, which: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'code') {
        setCopiedCode(true);
        window.setTimeout(() => setCopiedCode(false), 1600);
      } else {
        setCopiedLink(true);
        window.setTimeout(() => setCopiedLink(false), 1600);
      }
    } catch {
      // Ignore clipboard failures.
    }
  };

  // Compact shared Voice Cancellation & Mode Controls applied live to Squad Voice
  const voiceFilterPanel = (
    <section className="rounded-xl border border-[#1E293B]/90 bg-[#0E141F]/84 p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
          <Shield className="h-3.5 w-3.5 text-[#00D4FF]" />
          <span>Voice Cancellation & Clarity</span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {GAMING_MODES.filter((m) => m.id !== 'custom').map((mode) => (
            <button
              key={mode.id}
              type="button"
              onClick={() => onSelectMode(mode.id)}
              className={`rounded-md border px-2 py-1 text-[11px] font-medium whitespace-nowrap cursor-pointer ${
                activeMode === mode.id
                  ? 'border-[#00D4FF] bg-[#00D4FF]/10 text-[#00D4FF]'
                  : 'border-[#1E293B] bg-[#141D2D] text-slate-400 hover:text-slate-200'
              }`}
            >
              {mode.name}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {/* Noise Suppression */}
        <div className="space-y-1.5">
          <span className="text-[11px] text-slate-400">Noise Suppression</span>
          <div className="grid grid-cols-5 gap-1">
            {NS_OPTIONS.map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => onUpdateAudio({ noiseSuppression: lvl }, true)}
                className={`rounded-md border py-1.5 text-[11px] font-medium capitalize cursor-pointer ${
                  audioConfig.noiseSuppression === lvl
                    ? 'border-[#00D4FF] bg-[#00D4FF]/10 text-[#00D4FF]'
                    : 'border-[#1E293B] bg-[#141D2D] text-slate-400 hover:text-slate-200'
                }`}
              >
                {lvl}
              </button>
            ))}
          </div>
        </div>

        {/* Toggle Chips */}
        <div className="space-y-1.5">
          <span className="text-[11px] text-slate-400">Mic Processing</span>
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() =>
                onUpdateAudio({ echoCancellation: !audioConfig.echoCancellation }, true)
              }
              className={`rounded-md border py-1.5 text-[11px] font-medium cursor-pointer ${
                audioConfig.echoCancellation
                  ? 'border-[#00D4FF] bg-[#00D4FF]/10 text-[#00D4FF]'
                  : 'border-[#1E293B] bg-[#141D2D] text-slate-400'
              }`}
            >
              Echo {audioConfig.echoCancellation ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              onClick={() =>
                onUpdateAudio({ autoGainControl: !audioConfig.autoGainControl }, true)
              }
              className={`rounded-md border py-1.5 text-[11px] font-medium cursor-pointer ${
                audioConfig.autoGainControl
                  ? 'border-[#00D4FF] bg-[#00D4FF]/10 text-[#00D4FF]'
                  : 'border-[#1E293B] bg-[#141D2D] text-slate-400'
              }`}
            >
              AGC {audioConfig.autoGainControl ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              onClick={() =>
                onUpdateAudio({ tournamentVoice: !audioConfig.tournamentVoice }, true)
              }
              className={`rounded-md border py-1.5 text-[11px] font-medium cursor-pointer ${
                audioConfig.tournamentVoice
                  ? 'border-[#00D4FF] bg-[#00D4FF]/10 text-[#00D4FF]'
                  : 'border-[#1E293B] bg-[#141D2D] text-slate-400'
              }`}
            >
              LAN {audioConfig.tournamentVoice ? 'ON' : 'OFF'}
            </button>
          </div>
        </div>
      </div>

      {/* Voice Clarity Slider */}
      <div className="pt-0.5">
        <div className="flex items-center justify-between text-[11px] mb-1">
          <span className="text-slate-400">Voice Clarity (2.8 kHz speech boost)</span>
          <span className="font-mono tabular-nums text-[#00D4FF]">{audioConfig.voiceClarity}%</span>
        </div>
        <input
          type="range"
          min={0}
          max={100}
          value={audioConfig.voiceClarity}
          onChange={(e) => onUpdateAudio({ voiceClarity: Number(e.target.value) }, true)}
          className="sonic-slider w-full"
          aria-label="Squad voice clarity"
        />
      </div>

      {/* Quick Voice Changer */}
      <div className="space-y-1.5 pt-1 border-t border-[#1E293B]">
        <span className="text-[11px] text-slate-400">Voice Changer Preset</span>
        <div className="grid grid-cols-4 gap-1.5">
          {VOICE_CHANGER_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => onUpdateAudio({ voiceChanger: preset.id }, true)}
              className={`rounded-md border py-1.5 text-[11px] font-medium cursor-pointer ${
                audioConfig.voiceChanger === preset.id
                  ? 'border-[#00D4FF] bg-[#00D4FF]/15 text-[#00D4FF]'
                  : 'border-[#1E293B] bg-[#141D2D] text-slate-300 hover:text-white'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {/* Microphone Input & Speaker/Headset Output Routing */}
      <div className="grid grid-cols-1 gap-2.5 pt-1 border-t border-[#1E293B] sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor="squad-mic-select" className="block text-[11px] text-slate-400">
            Microphone Input (Built-in / Wired / BT)
          </label>
          <select
            id="squad-mic-select"
            value={selectedMicId}
            onChange={(e) => onSelectMic(e.target.value)}
            className="w-full rounded-lg border border-[#1E293B] bg-[#090E17] px-2.5 py-1.5 text-xs text-slate-100 focus:border-[#00D4FF]"
          >
            <option value="">System Default Mic</option>
            {audioInputs.map((dev, i) => (
              <option key={dev.deviceId || i} value={dev.deviceId}>
                {dev.label || `Microphone ${i + 1}`}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="squad-out-select" className="block text-[11px] text-slate-400">
            Audio Output (Speaker / Headset / BT)
          </label>
          <select
            id="squad-out-select"
            value={selectedOutputId}
            onChange={(e) => onSelectOutput(e.target.value)}
            className="w-full rounded-lg border border-[#1E293B] bg-[#090E17] px-2.5 py-1.5 text-xs text-slate-100 focus:border-[#00D4FF]"
          >
            <option value="">System Default Output</option>
            {audioOutputs.map((dev, i) => (
              <option key={dev.deviceId || i} value={dev.deviceId}>
                {dev.label || `Output ${i + 1}`}
              </option>
            ))}
          </select>
        </div>
      </div>

      <p className="text-[11px] text-slate-400">
        Transport: WebRTC Audio ({turnConfigured ? 'STUN + TURN relay active' : 'STUN direct P2P — set TURN_URLS on server for strict mobile networks'}).
      </p>
    </section>
  );

  if (!isInRoom) {
    return (
      <div className="space-y-4">
        <section className="rounded-xl border border-[#1E293B]/90 bg-[#0E141F]/84 p-4 sm:p-5 space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="flex items-center gap-3.5">
              <img
                src={sonicLogo}
                alt="SONIC EDGE emblem"
                className="h-12 w-12 rounded-xl object-cover border border-[#00D4FF]/45 shrink-0"
              />
              <div>
                <h2 className="text-xl font-semibold text-slate-100">Squad Group Voice</h2>
                <p className="text-xs text-slate-300 mt-0.5">
                  Host or join the exact same room code across phones and browsers with real noise gating and echo cancel.
                </p>
              </div>
            </div>
            <div className="w-full sm:w-52">
              <label htmlFor="squad-callsign" className="block text-[11px] text-slate-400 mb-1">
                Callsign
              </label>
              <input
                id="squad-callsign"
                type="text"
                maxLength={24}
                value={displayName}
                onChange={(e) => onChangeName(e.target.value)}
                placeholder="Your name"
                className="w-full rounded-lg border border-[#1E293B] bg-[#090E17] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:border-[#00D4FF]"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="text-[11px] text-slate-400">Your Squad Role</span>
            <div className="grid grid-cols-4 gap-1.5">
              {SQUAD_ROLES.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => onChangeRole(r)}
                  className={`rounded-lg border py-1.5 text-xs font-semibold cursor-pointer ${
                    role === r
                      ? 'border-[#00D4FF] bg-[#00D4FF]/15 text-[#00D4FF]'
                      : 'border-[#1E293B] bg-[#090E17] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 p-2.5 text-xs text-red-200">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {/* Host Room Card */}
            <div className="rounded-xl border border-[#8B5CF6]/45 bg-[#120E24]/80 p-3.5 space-y-2.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-purple-200">
                <Plus className="h-4 w-4 text-[#C084FC]" />
                <span>Host Squad Room</span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={8}
                  value={hostInput}
                  onChange={(e) =>
                    setHostInput(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
                  }
                  placeholder="OPTIONAL CODE (E.G. TEAM7)"
                  aria-label="Custom host code"
                  className="min-w-0 flex-1 rounded-lg border border-[#2D2A4E] bg-[#090E17] px-2.5 py-2 font-mono text-xs tracking-[0.14em] text-center text-purple-200 placeholder:text-slate-500 focus:border-[#C084FC]"
                />
                <button
                  type="button"
                  disabled={status === 'connecting'}
                  onClick={() => onCreateRoom(hostInput || undefined)}
                  className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-[#A855F7] to-[#22D3EE] px-4 py-2 text-xs font-bold text-[#04131A] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {status === 'connecting' ? 'Hosting...' : 'Host'}
                </button>
              </div>
              <p className="text-[11px] text-slate-400">
                Leave blank for a random 6-character code, or choose your own.
              </p>
            </div>

            {/* Join Room Card */}
            <div className="rounded-xl border border-[#00D4FF]/45 bg-[#081526]/85 p-3.5 space-y-2.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#00D4FF]">
                <Radio className="h-4 w-4" />
                <span>Join Squad Room</span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={8}
                  value={joinInput}
                  onChange={(e) =>
                    setJoinInput(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && joinInput.length >= 4) onJoinRoom(joinInput);
                  }}
                  placeholder="ENTER EXACT CODE"
                  aria-label="Room code"
                  className="min-w-0 flex-1 rounded-lg border border-[#1E3A5F] bg-[#090E17] px-2.5 py-2 font-mono text-xs tracking-[0.18em] text-center text-[#00D4FF] placeholder:text-slate-500 focus:border-[#00D4FF]"
                />
                <button
                  type="button"
                  disabled={status === 'connecting' || joinInput.length < 4}
                  onClick={() => onJoinRoom(joinInput)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#00D4FF] px-4 py-2 text-xs font-bold text-[#04131A] hover:bg-[#33DCFF] disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Join
                </button>
              </div>
              <p className="text-[11px] text-slate-400">
                Verifies exact room code on the backend before joining (rejects invalid, expired, or full rooms).
              </p>
            </div>
          </div>

          {recentCodes.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[11px] text-slate-400 mr-1">Recent rooms:</span>
              {recentCodes.map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => onJoinRoom(code)}
                  className="rounded-md border border-[#1E3A5F] bg-[#0B1830] px-2.5 py-1 font-mono text-[11px] tracking-wider text-cyan-200 hover:border-[#00D4FF] cursor-pointer"
                >
                  {code}
                </button>
              ))}
            </div>
          )}
        </section>

        {voiceFilterPanel}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Compact Connected Room Bar */}
      <section className="rounded-xl border border-[#1E293B]/90 bg-[#0E141F]/84 p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-[11px] text-slate-400">
            <span className={`font-semibold ${statusMeta.cls}`}>
              {statusMeta.label}
            </span>
            <span aria-hidden="true" className="mx-1.5">·</span>
            <span className="tabular-nums">{peers.length + 1}/{maxPlayers} players</span>
          </p>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="text-xs text-slate-400">Code:</span>
            <span className="font-mono text-xl font-bold tracking-[0.18em] text-[#00D4FF] tabular-nums">
              {roomCode}
            </span>
          </div>
          {roomNotice && <p className="text-[11px] text-cyan-200/90 mt-1">{roomNotice}</p>}
          {error && (
            <div className="flex items-center gap-2 mt-1.5 text-[11px] text-red-300">
              <span>{error}</span>
              <button
                type="button"
                onClick={onRetryConnection}
                className="underline font-semibold text-cyan-300 cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => roomCode && copyText(roomCode, 'code')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#141D2D] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500 cursor-pointer"
          >
            {copiedCode ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedCode ? 'Copied' : 'Copy Code'}
          </button>
          <button
            type="button"
            onClick={() =>
              roomCode &&
              copyText(`${getShareableBaseUrl()}/?room=${roomCode}`, 'link')
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#141D2D] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500 cursor-pointer"
          >
            {copiedLink ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Link2 className="h-3.5 w-3.5" />}
            {copiedLink ? 'Copied' : 'Invite Link'}
          </button>
          <button
            type="button"
            onClick={() => setShowRoomQr(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E293B] bg-[#141D2D] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-[#00D4FF] hover:text-[#00D4FF] cursor-pointer"
          >
            <QrCode className="h-3.5 w-3.5" />
            Room QR
          </button>
          <button
            type="button"
            onClick={onLaunchOverlay}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#00D4FF]/40 bg-[#00D4FF]/10 px-3 py-1.5 text-xs font-medium text-[#00D4FF] cursor-pointer"
          >
            <Layers className="h-3.5 w-3.5" />
            Overlay
          </button>
        </div>
      </section>

      {showRoomQr && roomCode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Scan QR to join squad voice room"
        >
          <div className="w-full max-w-xs rounded-xl border border-[#1E293B] bg-[#0E141F] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-slate-100">
                Join Room {roomCode}
              </h3>
              <button
                type="button"
                onClick={() => setShowRoomQr(false)}
                aria-label="Close room QR"
                className="rounded-lg p-1 text-slate-400 hover:text-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex justify-center">
              <QrCodeCard
                value={`${getShareableBaseUrl()}/?room=${roomCode}`}
                size={188}
                label="Teammates can scan to join this voice room"
              />
            </div>
            <button
              type="button"
              onClick={() => setShowRoomQr(false)}
              className="w-full rounded-lg border border-[#1E293B] bg-[#141D2D] py-2 text-xs font-medium text-slate-200 cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {micWarning && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 p-2.5 text-xs text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{micWarning}</span>
        </div>
      )}

      {/* Compact Participant Grid */}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <article
          className={`rounded-xl border p-3.5 bg-[#0E141F]/84 flex items-center gap-3 ${
            selfSpeaking ? 'border-[#00D4FF]' : 'border-[#1E293B]/90'
          }`}
        >
          <div
            className={`h-10 w-10 rounded-full flex items-center justify-center font-display text-xs font-bold shrink-0 ${
              selfSpeaking ? 'bg-[#00D4FF] text-[#04131A]' : 'bg-[#141D2D] text-slate-200'
            }`}
          >
            {getInitials(displayName)}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-slate-100">
              {displayName || 'Player'} <span className="text-xs font-normal text-slate-400">(You)</span>
            </p>
            <p className="text-xs text-slate-400">
              <span className="text-[#00D4FF] font-semibold">{isHost ? 'HOST · ' : ''}{role}</span>
              <span aria-hidden="true" className="mx-1">·</span>
              {effectiveMuted
                ? deafened
                  ? 'Deafened'
                  : 'Muted'
                : selfSpeaking
                ? 'Speaking'
                : pttEnabled
                ? 'Push-to-Talk'
                : 'Ready'}
            </p>
          </div>
        </article>

        {peers.map((peer) => (
          <article
            key={peer.id}
            className={`rounded-xl border p-3.5 bg-[#0E141F] space-y-2.5 ${
              peer.speaking && !peer.muted ? 'border-[#00D4FF]' : 'border-[#1E293B]'
            }`}
          >
            <div className="flex items-center gap-3">
              <div
                className={`h-10 w-10 rounded-full flex items-center justify-center font-display text-xs font-bold shrink-0 ${
                  peer.speaking && !peer.muted
                    ? 'bg-[#00D4FF] text-[#04131A]'
                    : 'bg-[#141D2D] text-slate-200'
                }`}
              >
                {getInitials(peer.displayName)}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-slate-100">
                  {peer.displayName}
                  {peer.client === 'android' && (
                    <span className="ml-1.5 text-[10px] font-medium text-emerald-400">APK</span>
                  )}
                </p>
                <p className="text-xs text-slate-400">
                  <span className="text-[#C084FC] font-semibold">
                    {peer.isHost ? 'HOST · ' : ''}{peer.role || 'IGL'}
                  </span>
                  <span aria-hidden="true" className="mx-1">·</span>
                  {peer.online === false
                    ? 'Reconnecting'
                    : peer.muted
                    ? peer.deafened
                      ? 'Deafened'
                      : 'Muted'
                    : peer.speaking
                    ? 'Speaking'
                    : peer.rtcState === 'connected'
                    ? 'Connected'
                    : peer.rtcState === 'failed'
                    ? 'Voice failed'
                    : 'Connecting...'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Volume2 className="h-3.5 w-3.5 text-slate-500 shrink-0" />
              <input
                type="range"
                min={0}
                max={150}
                step={5}
                value={Math.round(peer.volume * 100)}
                onChange={(e) => onPeerVolume(peer.id, Number(e.target.value) / 100)}
                className="sonic-slider flex-1"
                aria-label={`${peer.displayName} volume`}
              />
              <span className="font-mono text-[11px] tabular-nums text-slate-300 w-9 text-right">
                {Math.round(peer.volume * 100)}%
              </span>
            </div>
          </article>
        ))}

        {peers.length === 0 && (
          <div className="rounded-xl border border-dashed border-[#1E293B] bg-[#090E17] p-3.5 flex items-center gap-2.5 text-xs text-slate-400">
            <Users className="h-4 w-4 shrink-0 text-slate-500" />
            <span>
              Share code <strong className="font-mono text-slate-200">{roomCode}</strong> for teammates to join.
            </span>
          </div>
        )}
      </section>

      {/* Compact Voice Action Bar */}
      <section className="rounded-xl border border-[#1E293B]/90 bg-[#0E141F]/84 p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleMute}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold cursor-pointer ${
              effectiveMuted
                ? 'border-red-500/50 bg-red-500/15 text-red-200'
                : 'border-[#1E293B] bg-[#141D2D] text-slate-100'
            }`}
          >
            {effectiveMuted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5 text-[#00D4FF]" />}
            {effectiveMuted ? 'Unmute' : 'Mute'}
          </button>

          <button
            type="button"
            onClick={onToggleDeafen}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold cursor-pointer ${
              deafened
                ? 'border-red-500/50 bg-red-500/15 text-red-200'
                : 'border-[#1E293B] bg-[#141D2D] text-slate-100'
            }`}
          >
            {deafened ? <HeadphoneOff className="h-3.5 w-3.5" /> : <Headphones className="h-3.5 w-3.5" />}
            {deafened ? 'Undeafen' : 'Deafen'}
          </button>

          <button
            type="button"
            onClick={onTogglePtt}
            className={`rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer ${
              pttEnabled
                ? 'border-[#00D4FF] bg-[#00D4FF]/10 text-[#00D4FF]'
                : 'border-[#1E293B] bg-[#141D2D] text-slate-300'
            }`}
          >
            {pttEnabled ? 'PTT ON' : 'Open Mic'}
          </button>

          {pttEnabled && (
            <button
              type="button"
              onPointerDown={() => onPttPress(true)}
              onPointerUp={() => onPttPress(false)}
              onPointerLeave={() => onPttPress(false)}
              className={`rounded-lg px-3.5 py-2 text-xs font-semibold select-none touch-none cursor-pointer ${
                pttHeld ? 'bg-[#00D4FF] text-[#04131A]' : 'border border-[#00D4FF]/40 bg-[#141D2D] text-[#00D4FF]'
              }`}
            >
              Hold
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onLeaveRoom}
          className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/15 px-3.5 py-2 text-xs font-semibold text-red-200 cursor-pointer"
        >
          <PhoneOff className="h-3.5 w-3.5" />
          Leave
        </button>
      </section>

      {voiceFilterPanel}
    </div>
  );
}
