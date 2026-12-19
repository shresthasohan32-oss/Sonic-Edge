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
import { GAMING_MODES } from '../data/presets';
import { getShareableBaseUrl, QrCodeCard } from './QrCodeCard';
import type {
  AudioConfig,
  GamingModeId,
  NoiseSuppressionLevel,
  SquadConnectionStatus,
  SquadPeer,
} from '../types/sonic';

interface SquadVoiceViewProps {
  status: SquadConnectionStatus;
  roomCode: string | null;
  maxPlayers: number;
  peers: SquadPeer[];
  displayName: string;
  initialInviteCode: string;
  audioConfig: AudioConfig;
  activeMode: GamingModeId;
  deafened: boolean;
  selfSpeaking: boolean;
  pttEnabled: boolean;
  pttHeld: boolean;
  error: string | null;
  micWarning: string | null;
  onChangeName: (name: string) => void;
  onCreateRoom: () => void;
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

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'PL';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export function SquadVoiceView({
  status,
  roomCode,
  maxPlayers,
  peers,
  displayName,
  initialInviteCode,
  audioConfig,
  activeMode,
  deafened,
  selfSpeaking,
  pttEnabled,
  pttHeld,
  error,
  micWarning,
  onChangeName,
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
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [showRoomQr, setShowRoomQr] = useState(false);

  const isInRoom = Boolean(roomCode) && (status === 'connected' || status === 'reconnecting');
  const effectiveMuted = audioConfig.micMuted || deafened;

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
    </section>
  );

  if (!isInRoom) {
    return (
      <div className="space-y-4">
        <section className="rounded-xl border border-[#1E293B]/90 bg-[#0E141F]/84 p-4 sm:p-5 space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="flex items-center gap-3.5">
              <img
                src="/assets/aistudio/Neon_Gaming_Voice_Emblem_7f44cebd.png"
                alt="SONIC EDGE emblem"
                className="h-12 w-12 rounded-xl object-cover border border-[#00D4FF]/45 shrink-0"
              />
              <div>
                <h2 className="text-xl font-semibold text-slate-100">Squad Group Voice</h2>
                <p className="text-xs text-slate-300 mt-0.5">
                  Low-latency WebRTC voice rooms with real noise gating, echo cancellation, and voice clarity.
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

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 p-2.5 text-xs text-red-200">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <button
              type="button"
              disabled={status === 'connecting'}
              onClick={onCreateRoom}
              className="rounded-xl border border-[#00D4FF]/40 bg-[#00D4FF]/10 p-4 text-left hover:bg-[#00D4FF]/15 disabled:opacity-60 cursor-pointer space-y-1.5"
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-[#00D4FF]">
                <Plus className="h-4 w-4" />
                {status === 'connecting' ? 'Creating Room...' : 'Create Squad Room'}
              </div>
              <p className="text-xs text-slate-400">
                Get a 6-character code for up to {maxPlayers} players to join immediately.
              </p>
            </button>

            <div className="rounded-xl border border-[#1E293B] bg-[#090E17] p-3.5 flex items-center gap-2">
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
                placeholder="ROOM CODE"
                aria-label="Room code"
                className="min-w-0 flex-1 rounded-lg border border-[#1E293B] bg-[#0E141F] px-3 py-2 font-mono text-sm tracking-[0.2em] text-center text-[#00D4FF] placeholder:text-slate-600 focus:border-[#00D4FF]"
              />
              <button
                type="button"
                disabled={status === 'connecting' || joinInput.length < 4}
                onClick={() => onJoinRoom(joinInput)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#00D4FF] px-4 py-2 text-xs font-semibold text-[#04131A] hover:bg-[#33DCFF] disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Radio className="h-3.5 w-3.5" />
                Join
              </button>
            </div>
          </div>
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
            <span className={status === 'reconnecting' ? 'text-amber-300' : 'text-emerald-400'}>
              {status === 'reconnecting' ? 'Reconnecting' : 'Voice Connected'}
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
                </p>
                <p className="text-xs text-slate-400">
                  {peer.muted
                    ? peer.deafened
                      ? 'Deafened'
                      : 'Muted'
                    : peer.speaking
                    ? 'Speaking'
                    : peer.rtcState === 'connected'
                    ? 'Connected'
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
