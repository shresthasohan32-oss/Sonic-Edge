import { useEffect, useRef, useState } from 'react';
import {
  Check,
  HeadphoneOff,
  Headphones,
  Mic,
  MicOff,
  PhoneOff,
  Radio,
  Shield,
  Waves,
  X,
} from 'lucide-react';
import sonicLogo from '../assets/images/sonic_edge_logo.jpg';
import type { AudioConfig, OverlayConfig, SquadPeer } from '../types/sonic';

interface FloatingOverlayProps {
  audioConfig: AudioConfig;
  overlayConfig: OverlayConfig;
  roomCode?: string | null;
  peers?: SquadPeer[];
  selfSpeaking?: boolean;
  deafened?: boolean;
  pttEnabled?: boolean;
  pttHeld?: boolean;
  onToggleDeafen?: () => void;
  onPttPress?: (held: boolean) => void;
  onLeaveRoom?: () => void;
  onUpdateAudio: (patch: Partial<AudioConfig>, setCustom?: boolean) => void;
  onUpdateOverlay: (patch: Partial<OverlayConfig>) => void;
  onClose: () => void;
}

const SIZE_STYLES = {
  mini: { iconBtn: 'h-8 w-8', barPad: 'p-1 gap-1', glyph: 'h-3.5 w-3.5' },
  compact: { iconBtn: 'h-9 w-9', barPad: 'p-1 gap-1', glyph: 'h-4 w-4' },
  standard: { iconBtn: 'h-10 w-10', barPad: 'p-1.5 gap-1.5', glyph: 'h-4 w-4' },
};

function getCornerPosition(corner: OverlayConfig['corner']): { x: number; y: number } {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const margin = 14;
  switch (corner) {
    case 'top-left':
      return { x: margin, y: 72 };
    case 'top-right':
      return { x: Math.max(margin, vw - 68), y: 72 };
    case 'bottom-left':
      return { x: margin, y: Math.max(margin, vh - 120) };
    case 'bottom-right':
    default:
      return { x: Math.max(margin, vw - 68), y: Math.max(margin, vh - 120) };
  }
}

/**
 * Zero-blur, minimal-footprint draggable Squad Voice Floating Overlay.
 * Built for maximum gaming FPS: no backdrop-filter, no shadows, minimal DOM nodes,
 * clean touch-slop separation between dragging and tapping.
 */
export function FloatingOverlay({
  audioConfig,
  overlayConfig,
  roomCode,
  peers = [],
  selfSpeaking = false,
  deafened = false,
  pttEnabled = false,
  pttHeld = false,
  onToggleDeafen,
  onPttPress,
  onLeaveRoom,
  onUpdateAudio,
  onUpdateOverlay,
  onClose,
}: FloatingOverlayProps) {
  const [expanded, setExpanded] = useState(false);
  const [isDimmed, setIsDimmed] = useState(false);
  const [copied, setCopied] = useState(false);
  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const idleTimerRef = useRef<number | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const pos =
    overlayConfig.x !== null && overlayConfig.y !== null
      ? { x: overlayConfig.x, y: overlayConfig.y }
      : getCornerPosition(overlayConfig.corner);

  useEffect(() => {
    const clamp = () => {
      if (overlayConfig.x === null || overlayConfig.y === null) return;
      const elW = panelRef.current?.offsetWidth ?? 44;
      const elH = panelRef.current?.offsetHeight ?? 44;
      const nextX = Math.max(8, Math.min(Math.max(8, window.innerWidth - elW - 8), overlayConfig.x));
      const nextY = Math.max(8, Math.min(Math.max(8, window.innerHeight - elH - 8), overlayConfig.y));
      if (nextX !== overlayConfig.x || nextY !== overlayConfig.y) {
        onUpdateOverlay({ x: nextX, y: nextY });
      }
    };
    window.addEventListener('resize', clamp);
    return () => window.removeEventListener('resize', clamp);
  }, [overlayConfig.x, overlayConfig.y, onUpdateOverlay]);

  useEffect(() => {
    if (!overlayConfig.autoHide) {
      setIsDimmed(false);
      return;
    }
    if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
    setIsDimmed(false);
    idleTimerRef.current = window.setTimeout(() => {
      if (!expanded) setIsDimmed(true);
    }, 3000);
    return () => {
      if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
    };
  }, [overlayConfig.autoHide, expanded]);

  if (!overlayConfig.enabled) return null;

  const sizes = SIZE_STYLES[overlayConfig.size];
  const effectiveOpacity = isDimmed ? Math.max(0.28, overlayConfig.opacity * 0.45) : overlayConfig.opacity;
  const activeSpeaker = peers.find((p) => p.speaking && !p.muted);
  const anyoneTalking = selfSpeaking || Boolean(activeSpeaker);
  const nsOn = audioConfig.noiseSuppression !== 'off';

  const collapsedLabel = activeSpeaker
    ? activeSpeaker.displayName.slice(0, 2).toUpperCase()
    : 'SE';

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    setIsDimmed(false);
    if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: pos.x,
      originY: pos.y,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d || !d.active || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!overlayConfig.locked && (Math.abs(dx) > 6 || Math.abs(dy) > 6)) {
      d.moved = true;
      const elW = panelRef.current?.offsetWidth ?? 44;
      const elH = panelRef.current?.offsetHeight ?? 44;
      const nextX = Math.max(8, Math.min(window.innerWidth - elW - 8, d.originX + dx));
      const nextY = Math.max(8, Math.min(window.innerHeight - elH - 8, d.originY + dy));
      onUpdateOverlay({ x: Math.round(nextX), y: Math.round(nextY) });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore.
    }
    if (!d.moved) setExpanded((prev) => !prev);
    dragRef.current = null;
  };

  const copyCode = async () => {
    if (!roomCode) return;
    try {
      await navigator.clipboard.writeText(roomCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      // Ignore.
    }
  };

  return (
    <div
      ref={panelRef}
      style={{
        transform: `translate3d(${pos.x}px, ${pos.y}px, 0)`,
        opacity: effectiveOpacity,
      }}
      className="fixed top-0 left-0 z-50 select-none touch-none"
      role="region"
      aria-label="SONIC EDGE squad voice overlay"
    >
      <div
        className={`flex items-center rounded-xl border bg-[#070B11] ${
          anyoneTalking ? 'border-[#00D4FF]' : 'border-[#1E293B]'
        } ${sizes.barPad}`}
      >
        {/* Emblem Drag / Expand Handle */}
        <button
          type="button"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          title={
            activeSpeaker
              ? `${activeSpeaker.displayName} speaking · Tap to expand`
              : overlayConfig.locked
              ? 'Tap to expand (locked)'
              : 'Drag to move · Tap to expand'
          }
          aria-label="SONIC EDGE overlay toggle"
          className={`${sizes.iconBtn} relative flex items-center justify-center rounded-lg overflow-hidden cursor-grab active:cursor-grabbing border ${
            anyoneTalking
              ? 'border-[#00D4FF] shadow-[0_0_12px_rgba(0,212,255,0.55)]'
              : audioConfig.micMuted || deafened
              ? 'border-red-500/70'
              : 'border-[#00D4FF]/35'
          }`}
        >
          <img
            src={sonicLogo}
            alt="SONIC EDGE"
            draggable={false}
            className="h-full w-full object-cover pointer-events-none"
          />
          {activeSpeaker && (
            <span className="absolute -bottom-0.5 -right-0.5 rounded-sm bg-[#00D4FF] px-1 text-[8px] font-bold leading-tight text-[#04131A]">
              {collapsedLabel}
            </span>
          )}
        </button>

        {/* Compact Icon Toolbar */}
        {expanded && (
          <div className="flex items-center gap-1 pl-1 border-l border-[#1E293B]">
            {roomCode && (
              <button
                type="button"
                onClick={copyCode}
                title="Copy squad room code"
                className="px-1.5 h-8 flex items-center gap-1 rounded-md bg-[#0E141F] font-mono text-[10px] font-semibold text-[#00D4FF] whitespace-nowrap cursor-pointer"
              >
                {copied ? <Check className="h-3 w-3 text-emerald-400" /> : roomCode}
              </button>
            )}

            <button
              type="button"
              onClick={() => onUpdateAudio({ micMuted: !audioConfig.micMuted }, false)}
              title={audioConfig.micMuted ? 'Unmute mic' : 'Mute mic'}
              aria-label={audioConfig.micMuted ? 'Unmute mic' : 'Mute mic'}
              className={`${sizes.iconBtn} flex items-center justify-center rounded-lg cursor-pointer ${
                audioConfig.micMuted ? 'bg-red-500/20 text-red-300' : 'bg-[#141D2D] text-[#00D4FF]'
              }`}
            >
              {audioConfig.micMuted ? <MicOff className={sizes.glyph} /> : <Mic className={sizes.glyph} />}
            </button>

            {roomCode && onToggleDeafen && (
              <button
                type="button"
                onClick={onToggleDeafen}
                title={deafened ? 'Undeafen' : 'Deafen'}
                aria-label={deafened ? 'Undeafen' : 'Deafen'}
                className={`${sizes.iconBtn} flex items-center justify-center rounded-lg cursor-pointer ${
                  deafened ? 'bg-red-500/20 text-red-300' : 'bg-[#141D2D] text-slate-200'
                }`}
              >
                {deafened ? <HeadphoneOff className={sizes.glyph} /> : <Headphones className={sizes.glyph} />}
              </button>
            )}

            {roomCode && pttEnabled && onPttPress && (
              <button
                type="button"
                onPointerDown={() => onPttPress(true)}
                onPointerUp={() => onPttPress(false)}
                onPointerLeave={() => onPttPress(false)}
                title="Hold to talk"
                aria-label="Hold to talk"
                className={`${sizes.iconBtn} flex items-center justify-center rounded-lg cursor-pointer ${
                  pttHeld ? 'bg-[#00D4FF] text-[#04131A]' : 'bg-[#141D2D] text-[#00D4FF]'
                }`}
              >
                <Radio className={sizes.glyph} />
              </button>
            )}

            <button
              type="button"
              onClick={() => onUpdateAudio({ noiseSuppression: nsOn ? 'off' : 'high' }, true)}
              title={`Noise Reduction: ${nsOn ? 'ON' : 'OFF'}`}
              aria-label="Toggle noise reduction"
              className={`${sizes.iconBtn} flex items-center justify-center rounded-lg cursor-pointer ${
                nsOn ? 'bg-[#141D2D] text-[#00D4FF]' : 'bg-[#141D2D] text-slate-500'
              }`}
            >
              <Waves className={sizes.glyph} />
            </button>

            <button
              type="button"
              onClick={() => onUpdateAudio({ echoCancellation: !audioConfig.echoCancellation }, true)}
              title={`Echo Cancel: ${audioConfig.echoCancellation ? 'ON' : 'OFF'}`}
              aria-label="Toggle echo cancel"
              className={`${sizes.iconBtn} flex items-center justify-center rounded-lg cursor-pointer ${
                audioConfig.echoCancellation ? 'bg-[#141D2D] text-emerald-400' : 'bg-[#141D2D] text-slate-500'
              }`}
            >
              <Shield className={sizes.glyph} />
            </button>

            {roomCode && onLeaveRoom && (
              <button
                type="button"
                onClick={() => {
                  setExpanded(false);
                  onLeaveRoom();
                }}
                title="Leave squad voice"
                aria-label="Leave squad voice"
                className={`${sizes.iconBtn} flex items-center justify-center rounded-lg bg-red-500/20 text-red-300 cursor-pointer`}
              >
                <PhoneOff className={sizes.glyph} />
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setExpanded(false);
                onClose();
              }}
              title="Hide overlay"
              aria-label="Hide overlay"
              className={`${sizes.iconBtn} flex items-center justify-center rounded-lg bg-[#141D2D] text-slate-400 cursor-pointer`}
            >
              <X className={sizes.glyph} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
