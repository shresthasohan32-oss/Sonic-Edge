import { useState } from 'react';
import overlayPreviewImg from '../assets/images/overlay_tactical_card_1797701127266.jpg';
import {
  Check,
  ChevronRight,
  Copy,
  Database,
  Gamepad2,
  Gauge,
  HelpCircle,
  LogIn,
  Layers,
  Mic,
  MicOff,
  Music2,
  Palette,
  Pencil,
  Plus,
  Rocket,
  RotateCcw,
  Share2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Users,
  Volume2,
  WifiOff,
  Ban,
} from 'lucide-react';
import type {
  AudioCapabilities,
  AudioConfig,
  GamingModeId,
  OverlayConfig,
  SquadConnectionStatus,
} from '../types/sonic';
import { getShareableBaseUrl } from './QrCodeCard';

interface HomeDashboardViewProps {
  audioConfig: AudioConfig;
  activeMode: GamingModeId;
  capabilities: AudioCapabilities;
  overlayConfig: OverlayConfig;
  isMicActive: boolean;
  levelDb: number;
  roomCode: string | null;
  isHost: boolean;
  recentCodes: string[];
  initialInviteCode: string;
  roomNotice: string | null;
  squadError: string | null;
  displayName: string;
  squadStatus: SquadConnectionStatus;
  peerCount: number;
  manualScene: number | undefined;
  onChangeName: (name: string) => void;
  onCreateRoom: (customCode?: string) => void;
  onJoinRoom: (code: string) => void;
  onLeaveRoom: () => void;
  onToggleMic: () => void;
  onToggleOverlay: () => void;
  onResetOverlayPos: () => void;
  onUpdateOverlay: (patch: Partial<OverlayConfig>) => void;
  onSelectMode: (id: GamingModeId) => void;
  onOpenTab: (tab: 'voice' | 'audio' | 'overlay' | 'device') => void;
  onSelectScene: (scene: number | undefined) => void;
  onNextBgScene: () => void;
}

export function HomeDashboardView({
  audioConfig,
  activeMode,
  capabilities,
  overlayConfig,
  isMicActive,
  levelDb,
  roomCode,
  isHost,
  recentCodes,
  initialInviteCode,
  roomNotice,
  squadError,
  displayName,
  squadStatus,
  peerCount,
  manualScene,
  onChangeName,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onToggleMic,
  onToggleOverlay,
  onResetOverlayPos,
  onUpdateOverlay,
  onSelectMode,
  onOpenTab,
  onSelectScene,
  onNextBgScene,
}: HomeDashboardViewProps) {
  const [joinCode, setJoinCode] = useState(initialInviteCode || '');
  const [hostCode, setHostCode] = useState('');
  const [joinError, setJoinError] = useState('');
  const [editingName, setEditingName] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleJoinSubmit = (targetCode?: string) => {
    const code = (targetCode ?? joinCode).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    if (code.length < 4) {
      setJoinError('Enter at least 4 letters or numbers.');
      return;
    }
    setJoinError('');
    onJoinRoom(code);
    setJoinCode('');
    onOpenTab('voice');
  };

  const handleHostSubmit = () => {
    const cleaned = hostCode.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    if (hostCode.trim() && cleaned.length < 4) {
      setJoinError('Custom host code must be 4–8 characters (or leave blank for random).');
      return;
    }
    setJoinError('');
    onCreateRoom(cleaned || undefined);
    setHostCode('');
    onOpenTab('voice');
  };

  const meterPct = Math.max(0, Math.min(100, Math.round(((levelDb + 60) / 60) * 100)));
  const sizePx = overlayConfig.size === 'mini' ? 36 : overlayConfig.size === 'standard' ? 52 : 44;

  const deviceLabel = (() => {
    if (typeof navigator === 'undefined') return 'Mobile Browser';
    const ua = navigator.userAgent;
    if (/Infinix/i.test(ua)) return 'Infinix Gaming Phone';
    if (/iPhone/i.test(ua)) return 'iPhone (iOS)';
    if (/iPad/i.test(ua)) return 'iPad (iPadOS)';
    if (/SM-|Samsung/i.test(ua)) return 'Samsung Galaxy';
    if (/Redmi|POCO|Xiaomi|M21/i.test(ua)) return 'Xiaomi / Redmi';
    if (/Realme|RMX/i.test(ua)) return 'Realme Phone';
    if (/Android/i.test(ua)) return 'Android Device';
    return 'Desktop Browser';
  })();

  const handleCopy = async () => {
    const text = roomCode || 'Create room first';
    if (!roomCode) {
      onCreateRoom();
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures.
    }
  };

  const handleShare = async () => {
    if (!roomCode) {
      onCreateRoom();
      return;
    }
    const url = `${getShareableBaseUrl()}/?room=${roomCode}`;
    const text = `Join my SONIC EDGE squad voice room! Code: ${roomCode}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'SONIC EDGE Squad', text, url });
        return;
      } catch {
        // User cancelled or unsupported.
      }
    }
    try {
      await navigator.clipboard.writeText(`${text} — ${url}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore.
    }
  };

  const audioCategory =
    activeMode === 'headphone'
      ? 'music'
      : activeMode === 'voiceFocus'
      ? 'voice'
      : 'game';

  return (
    <div className="space-y-3.5">
      {/* Card 1: Device & Audio Hardware */}
      <section className="rounded-2xl p-[1px] bg-gradient-to-r from-[#00D4FF] via-[#3B82F6] to-[#8B5CF6] shadow-[0_0_24px_rgba(0,212,255,0.18)]">
        <div
          onClick={() => onOpenTab('device')}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => e.key === 'Enter' && onOpenTab('device')}
          className="rounded-[15px] bg-[#070B18]/88 p-4 space-y-3 cursor-pointer"
        >
          <div className="flex items-center gap-3.5">
            <div className="h-14 w-11 rounded-xl border border-[#00D4FF]/60 bg-[#0A1730] flex items-center justify-center shrink-0">
              <div className="flex flex-col items-center gap-0.5 text-[#00D4FF]">
                <Smartphone className="h-5 w-5" />
                <Gamepad2 className="h-3 w-3" />
              </div>
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-xs text-slate-300">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <span>Device &amp; Audio Hardware</span>
              </div>
              <p className="text-lg font-display font-bold text-white truncate">
                {deviceLabel}
              </p>
              <p className="text-xs text-slate-400">
                {capabilities.audioContextSupported ? 'Web Audio DSP Ready' : 'Standard Audio'}
              </p>
            </div>
            <ChevronRight className="h-5 w-5 text-slate-300 shrink-0" />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#1E3A5F] bg-[#0B162C]/90 px-3 py-1 text-[11px] font-medium text-slate-200">
              <Mic className="h-3 w-3 text-[#00D4FF]" />
              Echo Canceler (AEC)
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#1E3A5F] bg-[#0B162C]/90 px-3 py-1 text-[11px] font-medium text-slate-200">
              <Volume2 className="h-3 w-3 text-[#00D4FF]" />
              Noise Suppressor (NS)
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-[#1E3A5F] bg-[#0B162C]/90 px-2.5 py-1 text-[11px] font-medium text-slate-300">
              +3
            </span>
          </div>
        </div>
      </section>

      {/* Card 2: Floating Game Overlay */}
      <section className="rounded-2xl p-[1px] bg-gradient-to-r from-[#3B82F6]/70 via-[#00D4FF]/60 to-[#8B5CF6]/70">
        <div className="rounded-[15px] bg-[#070B18]/88 p-4 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Layers className="h-5 w-5 text-[#38BDF8] shrink-0" />
              <div>
                <h2 className="text-sm font-semibold text-white">Floating Game Overlay</h2>
                <p className="text-xs text-slate-400">Launch overlay while gaming</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onOpenTab('overlay')}
              aria-label="Overlay settings help"
              className="text-slate-400 hover:text-cyan-300 cursor-pointer p-1"
            >
              <HelpCircle className="h-4 w-4" />
            </button>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch gap-3">
            <div className="relative h-24 sm:w-36 rounded-xl overflow-hidden border border-[#2563EB]/45 shrink-0">
              <img
                src={overlayPreviewImg}
                alt="Floating overlay preview"
                className="h-full w-full object-cover"
              />
              <div className="absolute bottom-1.5 right-1.5 h-7 w-7 rounded-lg bg-[#05080F]/90 border border-[#00D4FF]/70 flex items-center justify-center">
                <Layers className="h-3.5 w-3.5 text-[#00D4FF]" />
              </div>
            </div>

            <div className="flex-1 flex flex-col justify-center gap-2">
              <button
                type="button"
                onClick={onToggleOverlay}
                className={`w-full h-12 rounded-xl px-4 inline-flex items-center justify-center gap-2 text-sm font-bold cursor-pointer transition-transform active:scale-[0.98] ${
                  overlayConfig.enabled
                    ? 'border border-red-400/60 bg-red-500/20 text-red-200'
                    : 'bg-gradient-to-r from-[#22D3EE] via-[#3B82F6] to-[#A855F7] text-[#030B14] shadow-[0_0_20px_rgba(0,212,255,0.35)]'
                }`}
              >
                <Rocket className="h-4 w-4" />
                <span>{overlayConfig.enabled ? 'Hide Overlay' : 'Launch Overlay'}</span>
                <ChevronRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={onResetOverlayPos}
                className="w-full h-9 rounded-xl border border-[#243452] bg-[#0B1426]/90 inline-flex items-center justify-center gap-2 text-xs font-medium text-slate-200 hover:border-cyan-400/50 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5 text-slate-300" />
                Reset Position
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Card 3: Dual Column — Trust Highlights + Overlay Appearance */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <section className="rounded-2xl p-[1px] bg-gradient-to-br from-[#00D4FF]/65 via-[#1E293B] to-[#8B5CF6]/55">
          <div className="rounded-[15px] bg-[#070B18]/88 p-4 h-full space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                <span>Sonic Edge v2.4</span>
              </div>
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl border border-[#1E3150] bg-[#0B1426]/80 p-2.5 flex flex-col items-center text-center gap-1">
                <WifiOff className="h-4 w-4 text-[#38BDF8]" />
                <span className="text-[11px] font-medium text-slate-200 leading-tight">
                  Local DSP
                </span>
              </div>
              <div className="rounded-xl border border-[#1E3150] bg-[#0B1426]/80 p-2.5 flex flex-col items-center text-center gap-1">
                <Database className="h-4 w-4 text-[#818CF8]" />
                <span className="text-[11px] font-medium text-slate-200 leading-tight">
                  Zero Saved
                </span>
              </div>
              <div className="rounded-xl border border-[#1E3150] bg-[#0B1426]/80 p-2.5 flex flex-col items-center text-center gap-1">
                <Ban className="h-4 w-4 text-[#38BDF8]" />
                <span className="text-[11px] font-medium text-slate-200 leading-tight">
                  No Ads
                </span>
              </div>
              <div className="rounded-xl border border-[#1E3150] bg-[#0B1426]/80 p-2.5 flex flex-col items-center text-center gap-1">
                <Gauge className="h-4 w-4 text-[#00D4FF]" />
                <span className="text-[11px] font-medium text-slate-200 leading-tight">
                  Low Overhead
                </span>
              </div>
            </div>
          </div>
        </section>

        <section className="rounded-2xl p-[1px] bg-gradient-to-br from-[#3B82F6]/60 via-[#1E293B] to-[#00D4FF]/65">
          <div className="rounded-[15px] bg-[#070B18]/88 p-4 h-full flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <Palette className="h-4 w-4 text-[#38BDF8]" />
                <span>Overlay Appearance</span>
              </div>
              <button
                type="button"
                onClick={onNextBgScene}
                title="Cycle anime hero background scene"
                className="inline-flex items-center gap-1 rounded-lg border border-[#253759] bg-[#0C172B] px-2 py-1 text-[10px] font-semibold text-cyan-300 cursor-pointer"
              >
                <Sparkles className="h-3 w-3" />
                {manualScene === undefined ? 'Auto' : manualScene === 0 ? 'Wolf' : manualScene === 1 ? 'Sniper' : 'Hero'}
              </button>
            </div>

            <div className="grid grid-cols-4 gap-1">
              {[
                { label: 'Auto', val: undefined as number | undefined },
                { label: 'Wolf', val: 0 },
                { label: 'Sniper', val: 1 },
                { label: 'Hero', val: 2 },
              ].map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => onSelectScene(item.val)}
                  className={`rounded-md border py-1 text-[10px] font-semibold cursor-pointer ${
                    manualScene === item.val
                      ? 'border-[#00D4FF] bg-[#00D4FF]/15 text-[#00D4FF]'
                      : 'border-[#1E3150] bg-[#0B1426] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="space-y-3">
              <div>
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="text-slate-300">Icon Size</span>
                  <span className="font-mono text-[#00D4FF] font-semibold">{sizePx} dp</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={1}
                  value={overlayConfig.size === 'mini' ? 0 : overlayConfig.size === 'standard' ? 2 : 1}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    onUpdateOverlay({ size: v === 0 ? 'mini' : v === 2 ? 'standard' : 'compact' });
                  }}
                  className="sonic-slider w-full"
                  aria-label="Overlay icon size"
                />
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="text-slate-300">Opacity</span>
                  <span className="font-mono text-[#00D4FF] font-semibold">
                    {Math.round(overlayConfig.opacity * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={40}
                  max={100}
                  step={5}
                  value={Math.round(overlayConfig.opacity * 100)}
                  onChange={(e) => onUpdateOverlay({ opacity: Number(e.target.value) / 100 })}
                  className="sonic-slider w-full"
                  aria-label="Overlay opacity"
                />
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Card 4: Audio Control (3 glowing mode tiles) */}
      <section className="rounded-2xl p-[1px] bg-gradient-to-r from-[#1E3A5F] via-[#3B82F6]/50 to-[#1E3A5F]">
        <div className="rounded-[15px] bg-[#070B18]/88 p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Volume2 className="h-4 w-4 text-[#00D4FF]" />
            <span>Audio Control</span>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() => onSelectMode('headphone')}
              className={`rounded-xl py-3 px-2 flex flex-col items-center gap-1.5 text-[11px] font-semibold cursor-pointer border transition-colors ${
                audioCategory === 'music'
                  ? 'border-[#00D4FF] bg-[#0B1E3D] text-white shadow-[0_0_16px_rgba(0,212,255,0.35)]'
                  : 'border-[#1E2E4A] bg-[#0B1324]/80 text-slate-300'
              }`}
            >
              <Music2 className={`h-5 w-5 ${audioCategory === 'music' ? 'text-[#00D4FF]' : 'text-slate-400'}`} />
              <span>Music/FX</span>
            </button>

            <button
              type="button"
              onClick={() => onSelectMode('tournament')}
              className={`rounded-xl py-3 px-2 flex flex-col items-center gap-1.5 text-[11px] font-semibold cursor-pointer border transition-colors ${
                audioCategory === 'game'
                  ? 'border-[#00D4FF] bg-[#0B1E3D] text-white shadow-[0_0_16px_rgba(0,212,255,0.35)]'
                  : 'border-[#1E2E4A] bg-[#0B1324]/80 text-slate-300'
              }`}
            >
              <Gamepad2 className={`h-5 w-5 ${audioCategory === 'game' ? 'text-[#00D4FF]' : 'text-slate-400'}`} />
              <span>Game Audio</span>
            </button>

            <button
              type="button"
              onClick={() => onSelectMode('voiceFocus')}
              className={`rounded-xl py-3 px-2 flex flex-col items-center gap-1.5 text-[11px] font-semibold cursor-pointer border transition-colors ${
                audioCategory === 'voice'
                  ? 'border-[#00D4FF] bg-[#0B1E3D] text-white shadow-[0_0_16px_rgba(0,212,255,0.35)]'
                  : 'border-[#1E2E4A] bg-[#0B1324]/80 text-slate-300'
              }`}
            >
              <Mic className={`h-5 w-5 ${audioCategory === 'voice' ? 'text-[#00D4FF]' : 'text-slate-400'}`} />
              <span>Voice Chat</span>
            </button>
          </div>
        </div>
      </section>

      {/* Card 5: Microphone Live Meter + Glowing Mic Circle Button */}
      <section className="rounded-2xl p-[1px] bg-gradient-to-r from-[#1E3A5F] via-[#00D4FF]/55 to-[#3B82F6]/65">
        <div className="rounded-[15px] bg-[#070B18]/88 p-4 flex items-center gap-3.5">
          <div className="min-w-0 flex-1 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {audioConfig.micMuted ? (
                  <MicOff className="h-4 w-4 text-red-400" />
                ) : (
                  <Mic className="h-4 w-4 text-[#00D4FF]" />
                )}
                <div>
                  <p className="text-sm font-semibold text-white leading-none">Microphone</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {isMicActive
                      ? audioConfig.micMuted
                        ? 'Mic Muted'
                        : 'Mic Live · Filtering Active'
                      : 'Mic Standby · Ready'}
                  </p>
                </div>
              </div>
              <span className="rounded-full border border-[#243B5E] bg-[#0B1830] px-2.5 py-1 font-mono text-[11px] text-[#00D4FF] tabular-nums">
                {levelDb.toFixed(1)} dB
              </span>
            </div>

            <div className="h-2.5 w-full rounded-full bg-[#13203A] overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-75"
                style={{
                  width: `${Math.max(isMicActive ? meterPct : 4, 4)}%`,
                  background: 'linear-gradient(90deg, #10B981 0%, #22D3EE 65%, #3B82F6 100%)',
                }}
              />
            </div>
          </div>

          <button
            type="button"
            onClick={onToggleMic}
            aria-label={isMicActive ? 'Stop microphone' : 'Start microphone'}
            className={`h-14 w-14 rounded-full flex items-center justify-center shrink-0 cursor-pointer transition-transform active:scale-95 ${
              isMicActive
                ? 'bg-gradient-to-br from-[#22D3EE] to-[#2563EB] text-[#030B14] shadow-[0_0_24px_rgba(0,212,255,0.6)]'
                : 'border-2 border-[#00D4FF] bg-[#0A1E38] text-[#00D4FF] shadow-[0_0_16px_rgba(0,212,255,0.28)]'
            }`}
          >
            <Mic className="h-6 w-6" />
          </button>
        </div>
      </section>

      {/* Card 6: Your Squad Team + Host Room (Random or Custom Code) */}
      <section className="rounded-2xl p-[1px] bg-gradient-to-r from-[#8B5CF6] via-[#3B82F6] to-[#00D4FF] shadow-[0_0_24px_rgba(139,92,246,0.2)]">
        <div className="rounded-[15px] bg-[#0B0920]/90 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Users className="h-4 w-4 text-[#C084FC]" />
              <span>Your Squad Team</span>
              {roomCode && (
                <span
                  className={`text-[11px] font-semibold ${
                    squadStatus === 'connected'
                      ? 'text-emerald-400'
                      : squadStatus === 'error'
                      ? 'text-red-400'
                      : squadStatus === 'reconnecting' || squadStatus === 'connecting'
                      ? 'text-amber-300'
                      : 'text-[#00D4FF]'
                  }`}
                >
                  ·{' '}
                  {squadStatus === 'connected'
                    ? 'CONNECTED'
                    : squadStatus === 'hosting'
                    ? peerCount === 0
                      ? 'HOSTING · WAITING'
                      : 'HOSTING'
                    : squadStatus === 'joined'
                    ? 'JOINED'
                    : squadStatus === 'reconnecting'
                    ? 'RECONNECTING'
                    : squadStatus === 'error'
                    ? 'ERROR'
                    : isHost
                    ? 'HOST'
                    : 'CONNECTING'}{' '}
                  · {peerCount + 1}/8
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              {roomCode && (
                <button
                  type="button"
                  onClick={onLeaveRoom}
                  className="rounded-xl border border-red-500/40 bg-red-500/15 px-3 py-2 text-[11px] font-semibold text-red-200 cursor-pointer"
                >
                  Leave
                </button>
              )}
              <button
                type="button"
                disabled={squadStatus === 'connecting'}
                onClick={() => (roomCode ? onOpenTab('voice') : handleHostSubmit())}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#22D3EE] to-[#8B5CF6] px-3.5 py-2 text-xs font-bold text-[#040914] cursor-pointer disabled:opacity-60"
              >
                <Plus className="h-3.5 w-3.5" />
                {roomCode ? 'Open Room' : 'Host Room'}
              </button>
            </div>
          </div>

          {!roomCode && (
            <div className="flex items-center gap-2">
              <input
                type="text"
                maxLength={8}
                value={hostCode}
                onChange={(e) => {
                  setJoinError('');
                  setHostCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''));
                }}
                placeholder="CUSTOM HOST CODE (OPTIONAL)"
                aria-label="Optional custom host code"
                className="min-w-0 flex-1 h-9 rounded-xl border border-[#2D3B5E] bg-[#060B18] px-3 font-mono text-[11px] tracking-[0.14em] text-center text-purple-200 placeholder:text-slate-500 focus:border-[#A855F7] focus:outline-none"
              />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-mono text-2xl font-bold tracking-[0.18em] text-white tabular-nums">
                {roomCode || '------'}
              </p>
              <div className="flex items-center gap-1.5 mt-0.5 text-xs text-slate-300">
                <span>Callsign:</span>
                {editingName ? (
                  <input
                    type="text"
                    autoFocus
                    maxLength={24}
                    value={displayName}
                    onChange={(e) => onChangeName(e.target.value)}
                    onBlur={() => setEditingName(false)}
                    onKeyDown={(e) => e.key === 'Enter' && setEditingName(false)}
                    className="w-28 rounded border border-[#00D4FF]/60 bg-[#05080F] px-1.5 py-0.5 text-xs text-white"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setEditingName(true)}
                    className="inline-flex items-center gap-1 font-semibold text-white cursor-pointer"
                  >
                    <span>{displayName || 'Player'}</span>
                    <Pencil className="h-3 w-3 text-[#38BDF8]" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopy}
                className="h-9 px-3 rounded-xl border border-[#2D3B5E] bg-[#121A33] inline-flex items-center gap-1.5 text-xs font-medium text-slate-100 cursor-pointer"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copied' : 'Copy Code'}
              </button>
              <button
                type="button"
                onClick={handleShare}
                className="h-9 px-3.5 rounded-xl bg-gradient-to-r from-[#22D3EE] to-[#3B82F6] inline-flex items-center gap-1.5 text-xs font-bold text-[#030B14] cursor-pointer"
              >
                <Share2 className="h-3.5 w-3.5" />
                Share Invite
              </button>
            </div>
          </div>

          {(roomNotice || squadError) && (
            <p className={`text-[11px] ${squadError ? 'text-red-300' : 'text-cyan-200'}`}>
              {squadError || roomNotice}
            </p>
          )}
        </div>
      </section>

      {/* Card 7: Dedicated Compact Join Team Card (Home Dashboard Only) */}
      <section className="rounded-2xl border border-[#22D3EE]/45 bg-[#081226]/92 p-4 shadow-[0_0_20px_rgba(0,212,255,0.12)] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <LogIn className="h-4 w-4 text-[#00D4FF]" />
            <span>Join Team</span>
          </div>
          <span className="text-[11px] text-slate-400">Joins exact room code</span>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleJoinSubmit();
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            maxLength={8}
            value={joinCode}
            onChange={(e) => {
              setJoinError('');
              setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''));
            }}
            placeholder="ENTER CODE (E.G. TEAM7)"
            aria-label="Team room code to join"
            className="min-w-0 flex-1 h-11 rounded-xl border border-[#273B63] bg-[#060B18] px-3 font-mono text-xs tracking-[0.16em] text-center text-[#00D4FF] placeholder:text-slate-500 focus:border-[#00D4FF] focus:outline-none"
          />
          <button
            type="submit"
            disabled={joinCode.length < 4 || squadStatus === 'connecting'}
            className="h-11 px-5 rounded-xl bg-gradient-to-r from-[#22D3EE] to-[#3B82F6] text-xs font-bold text-[#030B14] disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
          >
            {squadStatus === 'connecting' ? 'Joining...' : 'Join'}
          </button>
        </form>

        {joinError && (
          <p className="text-[11px] text-amber-300">{joinError}</p>
        )}

        {recentCodes.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <span className="text-[11px] text-slate-400 mr-1">Recent:</span>
            {recentCodes.map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => handleJoinSubmit(code)}
                className="h-7 px-2.5 rounded-lg border border-[#273B63] bg-[#0D1A33] font-mono text-[11px] tracking-wider text-cyan-200 hover:border-[#00D4FF] cursor-pointer"
              >
                {code}
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
