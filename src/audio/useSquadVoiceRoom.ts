import { useCallback, useEffect, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  db,
  handleFirestoreError,
  OperationType,
  testFirestoreConnection,
} from '../firebase/config';
import type {
  AudioConfig,
  GamingModeId,
  SquadConnectionStatus,
  SquadPeer,
  SquadRole,
} from '../types/sonic';

interface RemoteAudioHandle {
  audioEl: HTMLAudioElement;
  source?: MediaStreamAudioSourceNode;
  gain?: GainNode;
}

const ROOM_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const MAX_PLAYERS = 8;
const ROOM_TTL_MS = 6 * 60 * 60 * 1000;
const STALE_PEER_MS = 45_000;
const HEARTBEAT_MS = 20_000;

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];

function generateRoomCode(): string {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 6; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return out;
}

function generateId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`.slice(0, 48);
}

function getOrCreateClientId(): string {
  try {
    const key = 'sonic_edge_client_id';
    const existing = localStorage.getItem(key);
    const cleaned = (existing || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (cleaned.length >= 8) return cleaned.slice(0, 48);
    const generated = generateId('cli');
    localStorage.setItem(key, generated);
    return generated;
  } catch {
    return generateId('cli');
  }
}

function sanitizeDisplayName(raw: string): string {
  const cleaned = raw.trim().replace(/[\r\n\t<>]/g, '').slice(0, 24);
  return cleaned || 'Player';
}

function sanitizeRole(raw: unknown): SquadRole {
  return raw === 'Rusher' || raw === 'Sniper' || raw === 'Support' ? raw : 'IGL';
}

function sanitizeMode(raw: string): string {
  const allowed = new Set([
    'tournament',
    'headphone',
    'lowResource',
    'voiceFocus',
    'balanced',
    'custom',
    'voice',
    'music',
  ]);
  return allowed.has(raw) ? raw : 'tournament';
}

function sanitizeClientIceServers(raw: unknown): RTCIceServer[] {
  if (!Array.isArray(raw) || raw.length === 0) return DEFAULT_ICE_SERVERS;
  const sanitized: RTCIceServer[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as { urls?: unknown; username?: unknown; credential?: unknown };
    const rawUrls = Array.isArray(entry.urls)
      ? entry.urls
      : typeof entry.urls === 'string'
      ? [entry.urls]
      : [];
    const stunUrls: string[] = [];
    const turnUrls: string[] = [];
    for (const u of rawUrls) {
      if (typeof u !== 'string') continue;
      const trimmed = u.trim();
      const key = trimmed.toLowerCase();
      if (!trimmed || seen.has(key)) continue;
      if (/^stuns?:/i.test(trimmed)) {
        seen.add(key);
        stunUrls.push(trimmed);
      } else if (/^turns?:/i.test(trimmed)) {
        seen.add(key);
        turnUrls.push(trimmed);
      }
    }
    if (stunUrls.length > 0) {
      sanitized.push({ urls: stunUrls.length === 1 ? stunUrls[0] : stunUrls });
    }
    if (turnUrls.length > 0) {
      const username = typeof entry.username === 'string' ? entry.username.trim() : '';
      const credential = typeof entry.credential === 'string' ? entry.credential.trim() : '';
      if (username && credential) {
        sanitized.push({
          urls: turnUrls.length === 1 ? turnUrls[0] : turnUrls,
          username,
          credential,
        });
      }
    }
  }
  return sanitized.length > 0 ? sanitized : DEFAULT_ICE_SERVERS;
}

function buildRtcConfig(iceServers: RTCIceServer[]): RTCConfiguration {
  return {
    iceServers,
    iceCandidatePoolSize: 4,
    iceTransportPolicy: 'all',
  };
}

function getGateThresholdDb(level: AudioConfig['noiseSuppression']): number {
  switch (level) {
    case 'off':
      return -100;
    case 'low':
      return -58;
    case 'medium':
      return -48;
    case 'high':
      return -38;
    case 'auto':
      return -44;
  }
}

function mapPeerRecord(
  p: Record<string, unknown>,
  peerVolumes: Map<string, number>,
  existingRtc?: SquadPeer['rtcState']
): SquadPeer {
  const id = String(p.id || '');
  const lastSeen = Number(p.lastSeenAt) || Date.now();
  const isFresh = Date.now() - lastSeen < STALE_PEER_MS;
  const rtc: SquadPeer['rtcState'] =
    existingRtc ||
    (p.rtcState === 'connected' || p.rtcState === 'failed' ? p.rtcState : 'connecting');
  return {
    id,
    displayName: String(p.displayName || 'Player'),
    role: sanitizeRole(p.role),
    isHost: Boolean(p.isHost),
    client: p.client === 'android' ? 'android' : 'web',
    muted: Boolean(p.muted),
    deafened: Boolean(p.deafened),
    speaking: Boolean(p.speaking) && isFresh,
    online: Boolean(p.online) && isFresh,
    mode: String(p.mode || 'tournament'),
    joinedAt: Number(p.joinedAt) || Date.now(),
    volume: peerVolumes.get(id) ?? 1,
    rtcState: rtc,
  };
}

function readableError(err: unknown, fallback: string): string {
  if (err instanceof Error) {
    try {
      const parsed = JSON.parse(err.message) as { error?: string };
      if (parsed?.error) return parsed.error;
    } catch {
      // Plain error message
    }
    return err.message || fallback;
  }
  return fallback;
}

function isFirestoreAuthError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  if (code === 'permission-denied' || code === 'unauthenticated') return true;
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
  return msg.includes('permission-denied') || msg.includes('missing or insufficient permissions') || msg.includes('unauthenticated');
}

export function useSquadVoiceRoom(
  audioConfig: AudioConfig,
  activeMode: GamingModeId,
  onSyncMicMuted?: (muted: boolean) => void
) {
  const [connPhase, setConnPhase] = useState<'offline' | 'connecting' | 'open' | 'reconnecting' | 'error'>('offline');
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [selfId, setSelfId] = useState<string | null>(null);
  const [isHost, setIsHost] = useState(false);
  const [roomNotice, setRoomNotice] = useState<string | null>(null);
  const [maxPlayers, setMaxPlayers] = useState(MAX_PLAYERS);
  const [peers, setPeers] = useState<SquadPeer[]>([]);
  const [deafened, setDeafened] = useState(false);
  const [selfSpeaking, setSelfSpeaking] = useState(false);
  const [pttEnabled, setPttEnabled] = useState(false);
  const [pttHeld, setPttHeld] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [micWarning, setMicWarning] = useState<string | null>(null);
  const [turnConfigured, setTurnConfigured] = useState(false);
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedMicId, setSelectedMicIdState] = useState<string>(() => {
    try {
      return localStorage.getItem('sonic_edge_mic_id') || '';
    } catch {
      return '';
    }
  });
  const [selectedOutputId, setSelectedOutputIdState] = useState<string>(() => {
    try {
      return localStorage.getItem('sonic_edge_output_id') || '';
    } catch {
      return '';
    }
  });
  const [displayName, setDisplayName] = useState<string>(() => {
    try {
      return localStorage.getItem('sonic_edge_callsign') || 'Player';
    } catch {
      return 'Player';
    }
  });
  const [role, setRoleState] = useState<SquadRole>(() => {
    try {
      return sanitizeRole(localStorage.getItem('sonic_edge_role'));
    } catch {
      return 'IGL';
    }
  });
  const [recentCodes, setRecentCodes] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('sonic_edge_recent_codes');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed)
        ? parsed.filter((c): c is string => typeof c === 'string' && c.length >= 4).slice(0, 6)
        : [];
    } catch {
      return [];
    }
  });
  const [initialInviteCode] = useState<string>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    } catch {
      return '';
    }
  });

  const clientIdRef = useRef<string>(getOrCreateClientId());
  const iceConfigRef = useRef<RTCConfiguration>(buildRtcConfig(DEFAULT_ICE_SERVERS));

  const configRef = useRef(audioConfig);
  configRef.current = audioConfig;
  const modeRef = useRef(activeMode);
  modeRef.current = activeMode;
  const roleRef = useRef<SquadRole>(role);
  roleRef.current = role;
  const deafenedRef = useRef(deafened);
  deafenedRef.current = deafened;
  const pttEnabledRef = useRef(pttEnabled);
  pttEnabledRef.current = pttEnabled;
  const pttHeldRef = useRef(pttHeld);
  pttHeldRef.current = pttHeld;
  const displayNameRef = useRef(displayName);
  displayNameRef.current = displayName;
  const roomCodeRef = useRef<string | null>(null);
  roomCodeRef.current = roomCode;
  const selfIdRef = useRef<string | null>(null);
  selfIdRef.current = selfId;
  const selectedMicIdRef = useRef(selectedMicId);
  selectedMicIdRef.current = selectedMicId;
  const selectedOutputIdRef = useRef(selectedOutputId);
  selectedOutputIdRef.current = selectedOutputId;

  const connectSeqRef = useRef(0);
  const unsubPeersRef = useRef<Unsubscribe | null>(null);
  const unsubSignalsRef = useRef<Unsubscribe | null>(null);
  const heartbeatRef = useRef<number | null>(null);
  const lastPeerSyncSigRef = useRef<string>('');
  const processedSignalsRef = useRef<Set<string>>(new Set());

  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const makingOfferRef = useRef<Map<string, boolean>>(new Map());
  const peerRtcStateRef = useRef<Map<string, SquadPeer['rtcState']>>(new Map());
  const remoteHandlesRef = useRef<Map<string, RemoteAudioHandle>>(new Map());
  const peerVolumesRef = useRef<Map<string, number>>(new Map());

  const audioCtxRef = useRef<AudioContext | null>(null);
  const rawStreamRef = useRef<MediaStream | null>(null);
  const processedStreamRef = useRef<MediaStream | null>(null);

  // Outgoing Mic DSP chain
  const highPassRef = useRef<BiquadFilterNode | null>(null);
  const clarityRef = useRef<BiquadFilterNode | null>(null);
  const compressorRef = useRef<DynamicsCompressorNode | null>(null);
  const gateRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);

  // Incoming Squad Audio EQ chain
  const rxBassRef = useRef<BiquadFilterNode | null>(null);
  const rxMidRef = useRef<BiquadFilterNode | null>(null);
  const rxTrebleRef = useRef<BiquadFilterNode | null>(null);
  const rxGainRef = useRef<GainNode | null>(null);

  const vadTimerRef = useRef<number | null>(null);
  const lastSpeakingSentRef = useRef(false);

  // Honest real-time status: CONNECTED only when >= 1 real WebRTC audio link is live
  const status: SquadConnectionStatus = (() => {
    if (!roomCode) {
      if (connPhase === 'connecting') return 'connecting';
      if (error || connPhase === 'error') return 'error';
      return 'disconnected';
    }
    if (connPhase === 'reconnecting') return 'reconnecting';
    if (connPhase === 'connecting') return 'connecting';
    if (connPhase === 'error') return 'error';
    if (peers.length === 0) return isHost ? 'hosting' : 'joined';
    if (peers.some((p) => p.rtcState === 'connected')) return 'connected';
    if (peers.some((p) => p.rtcState === 'connecting')) return isHost ? 'hosting' : 'joined';
    return 'reconnecting';
  })();

  const refreshAudioDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      setAudioInputs(list.filter((d) => d.kind === 'audioinput'));
      setAudioOutputs(list.filter((d) => d.kind === 'audiooutput'));
    } catch {
      // Ignore enumeration errors.
    }
  }, []);

  useEffect(() => {
    void refreshAudioDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', refreshAudioDevices);
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', refreshAudioDevices);
    };
  }, [refreshAudioDevices]);

  // Verify live Firestore connectivity on boot & optionally load TURN config if server route is present
  useEffect(() => {
    void testFirestoreConnection();
    fetch('/api/ice-servers', { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as {
          iceServers?: RTCIceServer[];
          turnConfigured?: boolean;
        };
        if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
          iceConfigRef.current = buildRtcConfig(sanitizeClientIceServers(data.iceServers));
        }
        if (typeof data.turnConfigured === 'boolean') {
          setTurnConfigured(data.turnConfigured);
        }
      })
      .catch(() => {
        // Firestore signaling + default Google STUN work standalone without any backend API.
      });
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('sonic_edge_callsign', displayName);
    } catch {
      // Ignore.
    }
  }, [displayName]);

  const saveRecentCode = useCallback((code: string) => {
    const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    if (clean.length < 4) return;
    setRecentCodes((prev) => {
      const next = [clean, ...prev.filter((c) => c !== clean)].slice(0, 6);
      try {
        localStorage.setItem('sonic_edge_recent_codes', JSON.stringify(next));
      } catch {
        // Ignore.
      }
      return next;
    });
  }, []);

  const detachListeners = useCallback(() => {
    if (unsubPeersRef.current) {
      unsubPeersRef.current();
      unsubPeersRef.current = null;
    }
    if (unsubSignalsRef.current) {
      unsubSignalsRef.current();
      unsubSignalsRef.current = null;
    }
    if (heartbeatRef.current !== null) {
      window.clearInterval(heartbeatRef.current);
      heartbeatRef.current = null;
    }
    processedSignalsRef.current.clear();
  }, []);

  const updateSelfPeerDoc = useCallback(
    async (patch: Partial<{
      displayName: string;
      role: SquadRole;
      muted: boolean;
      deafened: boolean;
      speaking: boolean;
      online: boolean;
      rtcState: SquadPeer['rtcState'];
      mode: string;
    }>) => {
      const code = roomCodeRef.current;
      const pid = selfIdRef.current;
      if (!code || !pid) return;
      const path = `rooms/${code}/peers/${pid}`;
      try {
        await updateDoc(doc(db, 'rooms', code, 'peers', pid), {
          ...patch,
          lastSeenAt: Date.now(),
        });
      } catch (err) {
        if (isFirestoreAuthError(err)) {
          detachListeners();
          setConnPhase('error');
          setRoomNotice(null);
          setError(
            `Cloud authorization denied updating peer (${path}): ${readableError(err, 'Missing or insufficient permissions')}. Sync stopped; local mic DSP remains active.`
          );
          return;
        }
        // Ignore missing doc if room was already exited
        if (err instanceof Error && !err.message.toLowerCase().includes('no document to update')) {
          console.warn('Peer update skipped:', err.message);
        }
      }
    },
    [detachListeners]
  );

  const sendSignal = useCallback(
    async (
      targetId: string,
      payload: {
        kind: 'offer' | 'answer' | 'candidate';
        sdp?: string;
        candidate?: string;
        sdpMid?: string;
        sdpMLineIndex?: number;
      }
    ) => {
      const code = roomCodeRef.current;
      const fromId = selfIdRef.current;
      if (!code || !fromId || !targetId || fromId === targetId) return;
      const sigId = generateId('sig');
      const data: Record<string, unknown> = {
        id: sigId,
        fromId,
        targetId,
        kind: payload.kind,
        createdAt: Date.now(),
      };
      if (payload.sdp !== undefined) data.sdp = payload.sdp.slice(0, 24000);
      if (payload.candidate !== undefined) data.candidate = payload.candidate.slice(0, 2000);
      if (payload.sdpMid !== undefined) data.sdpMid = payload.sdpMid.slice(0, 64);
      if (payload.sdpMLineIndex !== undefined) {
        data.sdpMLineIndex = Math.max(0, Math.min(16, Math.round(payload.sdpMLineIndex)));
      }
      try {
        await setDoc(doc(db, 'rooms', code, 'signals', sigId), data);
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `rooms/${code}/signals/${sigId}`);
      }
    },
    []
  );

  const ensureAudioContext = useCallback(async () => {
    let ctx = audioCtxRef.current;
    if (!ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx = new AudioCtx({ latencyHint: 'interactive' });
      audioCtxRef.current = ctx;

      const rxBass = ctx.createBiquadFilter();
      rxBass.type = 'lowshelf';
      rxBass.frequency.value = 160;
      const rxMid = ctx.createBiquadFilter();
      rxMid.type = 'peaking';
      rxMid.frequency.value = 1100;
      rxMid.Q.value = 1.0;
      const rxTreble = ctx.createBiquadFilter();
      rxTreble.type = 'highshelf';
      rxTreble.frequency.value = 5200;
      const rxGain = ctx.createGain();
      rxGain.gain.value = 1;

      rxBass.connect(rxMid);
      rxMid.connect(rxTreble);
      rxTreble.connect(rxGain);
      rxGain.connect(ctx.destination);

      rxBassRef.current = rxBass;
      rxMidRef.current = rxMid;
      rxTrebleRef.current = rxTreble;
      rxGainRef.current = rxGain;
    }
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    return ctx;
  }, []);

  const applyAllDsp = useCallback(() => {
    const ctx = audioCtxRef.current;
    const cfg = configRef.current;
    if (!ctx) return;
    const now = ctx.currentTime;
    const active = cfg.masterEnabled;

    if (highPassRef.current) {
      highPassRef.current.frequency.setTargetAtTime(
        active ? Math.max(40, Math.min(250, cfg.highPassHz || 110)) : 10,
        now,
        0.03
      );
    }
    if (clarityRef.current) {
      const boost = active ? (cfg.voiceClarity / 100) * (cfg.tournamentVoice ? 5.5 : 3.5) : 0;
      clarityRef.current.gain.setTargetAtTime(boost, now, 0.03);
    }
    if (compressorRef.current) {
      const agc = active && cfg.autoGainControl;
      compressorRef.current.threshold.setTargetAtTime(agc ? -22 : -4, now, 0.05);
      compressorRef.current.ratio.setTargetAtTime(agc ? 4.2 : 1.4, now, 0.05);
    }
    if (rxBassRef.current) rxBassRef.current.gain.setTargetAtTime(active ? cfg.eq.bass : 0, now, 0.03);
    if (rxMidRef.current) rxMidRef.current.gain.setTargetAtTime(active ? cfg.eq.mid : 0, now, 0.03);
    if (rxTrebleRef.current) rxTrebleRef.current.gain.setTargetAtTime(active ? cfg.eq.treble : 0, now, 0.03);
    if (rxGainRef.current) {
      const safeDb = Math.max(-6, Math.min(3, active ? cfg.outputGainDb : 0));
      rxGainRef.current.gain.setTargetAtTime(
        deafenedRef.current ? 0 : Math.pow(10, safeDb / 20),
        now,
        0.03
      );
    }
  }, []);

  useEffect(() => {
    applyAllDsp();
    const track = rawStreamRef.current?.getAudioTracks?.()[0];
    if (track) {
      track
        .applyConstraints({
          echoCancellation: audioConfig.masterEnabled && audioConfig.echoCancellation,
          noiseSuppression: audioConfig.masterEnabled && audioConfig.noiseSuppression !== 'off',
          autoGainControl: audioConfig.masterEnabled && audioConfig.autoGainControl,
        })
        .catch(() => undefined);
    }
  }, [audioConfig, applyAllDsp]);

  useEffect(() => {
    if (!roomCode || !selfId) return;
    const mutedNow = audioConfig.micMuted || deafened;
    const modeNow = sanitizeMode(activeMode);
    const sig = `${mutedNow}|${deafened}|${modeNow}`;
    if (sig === lastPeerSyncSigRef.current) return;
    lastPeerSyncSigRef.current = sig;
    void updateSelfPeerDoc({ muted: mutedNow, deafened, mode: modeNow });
  }, [audioConfig.micMuted, deafened, activeMode, roomCode, selfId, updateSelfPeerDoc]);

  useEffect(() => {
    applyAllDsp();
    for (const [peerId, handle] of remoteHandlesRef.current.entries()) {
      const vol = peerVolumesRef.current.get(peerId) ?? 1;
      if (handle.gain && audioCtxRef.current) {
        handle.gain.gain.setTargetAtTime(
          deafened ? 0 : vol,
          audioCtxRef.current.currentTime,
          0.02
        );
      } else {
        handle.audioEl.muted = deafened;
        handle.audioEl.volume = Math.min(1, vol);
      }
    }
  }, [deafened, applyAllDsp]);

  const applyOutputSink = useCallback(async (deviceId: string) => {
    const ctx = audioCtxRef.current as (AudioContext & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (ctx && typeof ctx.setSinkId === 'function') {
      try {
        await ctx.setSinkId(deviceId || '');
      } catch {
        // Ignore.
      }
    }
    for (const handle of remoteHandlesRef.current.values()) {
      const el = handle.audioEl as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
      if (typeof el.setSinkId === 'function') {
        try {
          await el.setSinkId(deviceId || '');
        } catch {
          // Ignore.
        }
      }
    }
  }, []);

  useEffect(() => {
    if (!pttEnabled || !roomCode) {
      setPttHeld(false);
      return;
    }
    const isTypingTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName.toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat && !isTypingTarget(e.target)) {
        e.preventDefault();
        setPttHeld(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setPttHeld(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [pttEnabled, roomCode]);

  const stopVoiceCapture = useCallback(() => {
    if (vadTimerRef.current !== null) {
      window.clearInterval(vadTimerRef.current);
      vadTimerRef.current = null;
    }
    if (rawStreamRef.current) {
      rawStreamRef.current.getTracks().forEach((t) => t.stop());
      rawStreamRef.current = null;
    }
    processedStreamRef.current = null;
    highPassRef.current = null;
    clarityRef.current = null;
    compressorRef.current = null;
    gateRef.current = null;
    analyserRef.current = null;
    setSelfSpeaking(false);
    lastSpeakingSentRef.current = false;
  }, []);

  const renegotiatePeer = useCallback(
    async (peerId: string, pc: RTCPeerConnection, iceRestart = false) => {
      if (makingOfferRef.current.get(peerId)) return;
      if (!iceRestart && pc.signalingState !== 'stable') return;
      makingOfferRef.current.set(peerId, true);
      try {
        const offer = await pc.createOffer({ offerToReceiveAudio: true, iceRestart });
        await pc.setLocalDescription(offer);
        if (pc.localDescription?.sdp) {
          await sendSignal(peerId, { kind: 'offer', sdp: pc.localDescription.sdp });
        }
      } catch {
        // Ignore transient offer failure.
      } finally {
        makingOfferRef.current.set(peerId, false);
      }
    },
    [sendSignal]
  );

  const prepareProcessedMic = useCallback(
    async (overrideDeviceId?: string): Promise<MediaStream | null> => {
      setMicWarning(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setMicWarning('Microphone unavailable on this browser — joined in listen-only mode.');
        return null;
      }
      try {
        const cfg = configRef.current;
        const devId = overrideDeviceId ?? selectedMicIdRef.current;
        const audioConstraints: MediaTrackConstraints = {
          echoCancellation: cfg.masterEnabled && cfg.echoCancellation,
          noiseSuppression: cfg.masterEnabled && cfg.noiseSuppression !== 'off',
          autoGainControl: cfg.masterEnabled && cfg.autoGainControl,
          channelCount: 1,
        };
        if (devId) audioConstraints.deviceId = { exact: devId };

        let raw: MediaStream;
        try {
          raw = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints, video: false });
        } catch {
          if (devId) {
            raw = await navigator.mediaDevices.getUserMedia({
              audio: {
                echoCancellation: cfg.masterEnabled && cfg.echoCancellation,
                noiseSuppression: cfg.masterEnabled && cfg.noiseSuppression !== 'off',
                autoGainControl: cfg.masterEnabled && cfg.autoGainControl,
                channelCount: 1,
              },
              video: false,
            });
          } else {
            throw new Error('Microphone permission denied');
          }
        }

        if (rawStreamRef.current) rawStreamRef.current.getTracks().forEach((t) => t.stop());
        if (vadTimerRef.current !== null) {
          window.clearInterval(vadTimerRef.current);
          vadTimerRef.current = null;
        }

        const ctx = await ensureAudioContext();
        const source = ctx.createMediaStreamSource(raw);
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = Math.max(40, Math.min(250, cfg.highPassHz || 110));

        const clarity = ctx.createBiquadFilter();
        clarity.type = 'peaking';
        clarity.frequency.value = 2800;
        clarity.Q.value = 1.3;

        const comp = ctx.createDynamicsCompressor();
        comp.attack.value = 0.008;
        comp.release.value = 0.14;

        const gate = ctx.createGain();
        gate.gain.value = 1;

        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;

        const dest = ctx.createMediaStreamDestination();
        source.connect(hp);
        hp.connect(clarity);
        clarity.connect(comp);
        comp.connect(gate);
        gate.connect(analyser);
        gate.connect(dest);

        rawStreamRef.current = raw;
        processedStreamRef.current = dest.stream;
        highPassRef.current = hp;
        clarityRef.current = clarity;
        compressorRef.current = comp;
        gateRef.current = gate;
        analyserRef.current = analyser;
        applyAllDsp();
        void refreshAudioDevices();

        const buf = new Float32Array(analyser.fftSize);
        let holdFrames = 0;
        vadTimerRef.current = window.setInterval(() => {
          const a = analyserRef.current;
          const g = gateRef.current;
          const c = audioCtxRef.current;
          if (!a || !g || !c) return;

          a.getFloatTimeDomainData(buf);
          let sumSq = 0;
          for (let i = 0; i < buf.length; i++) sumSq += buf[i] * buf[i];
          const rms = Math.sqrt(sumSq / buf.length);
          const db = rms > 1e-5 ? Math.max(-60, 20 * Math.log10(rms)) : -60;

          const curCfg = configRef.current;
          const isMutedNow =
            curCfg.micMuted ||
            deafenedRef.current ||
            (pttEnabledRef.current && !pttHeldRef.current);

          if (isMutedNow) {
            g.gain.setTargetAtTime(0, c.currentTime, 0.015);
            holdFrames = 0;
          } else if (curCfg.masterEnabled && curCfg.noiseSuppression !== 'off') {
            const thresh = Math.max(
              -60,
              Math.min(-15, curCfg.gateThresholdDb ?? getGateThresholdDb(curCfg.noiseSuppression))
            );
            const open = db >= thresh;
            g.gain.setTargetAtTime(open ? 1.0 : 0.04, c.currentTime, open ? 0.012 : 0.08);
            holdFrames = open ? 4 : Math.max(0, holdFrames - 1);
          } else {
            g.gain.setTargetAtTime(1.0, c.currentTime, 0.02);
            holdFrames = db >= -46 ? 4 : Math.max(0, holdFrames - 1);
          }

          const speakingNow = !isMutedNow && holdFrames > 0;
          if (speakingNow !== lastSpeakingSentRef.current) {
            lastSpeakingSentRef.current = speakingNow;
            setSelfSpeaking(speakingNow);
            void updateSelfPeerDoc({ speaking: speakingNow });
          }
        }, 120);

        const stream = dest.stream;
        const newTrack = stream.getAudioTracks()[0];
        if (newTrack) {
          for (const [peerId, pc] of pcsRef.current.entries()) {
            const existingSender = pc.getSenders().find((s) => s.track?.kind === 'audio');
            if (existingSender) {
              existingSender.replaceTrack(newTrack).catch(() => undefined);
            } else {
              pc.addTrack(newTrack, stream);
              const polite = (selfIdRef.current || '') < peerId;
              if (!polite) void renegotiatePeer(peerId, pc, false);
            }
          }
        }
        return stream;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Microphone permission denied';
        setMicWarning(`Microphone unavailable (${msg}) — joined as listener. Allow mic permission to speak.`);
        return null;
      }
    },
    [applyAllDsp, ensureAudioContext, refreshAudioDevices, renegotiatePeer, updateSelfPeerDoc]
  );

  const cleanupPeer = useCallback((peerId: string) => {
    pendingIceRef.current.delete(peerId);
    makingOfferRef.current.delete(peerId);
    peerRtcStateRef.current.delete(peerId);
    const pc = pcsRef.current.get(peerId);
    if (pc) {
      pc.onicecandidate = null;
      pc.onicecandidateerror = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.oniceconnectionstatechange = null;
      pc.close();
      pcsRef.current.delete(peerId);
    }
    const handle = remoteHandlesRef.current.get(peerId);
    if (handle) {
      try {
        handle.source?.disconnect();
        handle.gain?.disconnect();
      } catch {
        // Ignore.
      }
      handle.audioEl.srcObject = null;
      handle.audioEl.remove();
      remoteHandlesRef.current.delete(peerId);
    }
  }, []);

  const cleanupAllPeers = useCallback(() => {
    for (const peerId of Array.from(pcsRef.current.keys())) cleanupPeer(peerId);
    for (const peerId of Array.from(remoteHandlesRef.current.keys())) cleanupPeer(peerId);
  }, [cleanupPeer]);

  const attachRemoteStream = useCallback(
    async (peerId: string, stream: MediaStream) => {
      const existing = remoteHandlesRef.current.get(peerId);
      if (existing) {
        existing.audioEl.srcObject = stream;
        existing.audioEl.play().catch(() => undefined);
        return;
      }

      const audioEl = document.createElement('audio');
      audioEl.autoplay = true;
      audioEl.setAttribute('playsinline', 'true');
      audioEl.srcObject = stream;
      audioEl.style.display = 'none';
      document.body.appendChild(audioEl);

      const sinkId = selectedOutputIdRef.current;
      if (sinkId) {
        const elWithSink = audioEl as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
        if (typeof elWithSink.setSinkId === 'function') {
          elWithSink.setSinkId(sinkId).catch(() => undefined);
        }
      }

      const vol = peerVolumesRef.current.get(peerId) ?? 1;
      try {
        const ctx = await ensureAudioContext();
        audioEl.muted = true;
        audioEl.play().catch(() => undefined);

        const source = ctx.createMediaStreamSource(stream);
        const gain = ctx.createGain();
        gain.gain.value = deafenedRef.current ? 0 : vol;
        source.connect(gain);
        if (rxBassRef.current) {
          gain.connect(rxBassRef.current);
        } else {
          gain.connect(ctx.destination);
        }
        remoteHandlesRef.current.set(peerId, { audioEl, source, gain });
      } catch {
        audioEl.muted = deafenedRef.current;
        audioEl.volume = Math.min(1, vol);
        audioEl.play().catch(() => undefined);
        remoteHandlesRef.current.set(peerId, { audioEl });
      }
    },
    [ensureAudioContext]
  );

  const flushPendingIce = useCallback(async (peerId: string, pc: RTCPeerConnection) => {
    const queue = pendingIceRef.current.get(peerId);
    if (!queue || queue.length === 0) return;
    pendingIceRef.current.delete(peerId);
    for (const candidate of queue) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // Ignore stale candidate.
      }
    }
  }, []);

  const createPeerConnection = useCallback(
    (peerId: string, shouldOffer: boolean) => {
      const existing = pcsRef.current.get(peerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection(iceConfigRef.current);
      pcsRef.current.set(peerId, pc);
      peerRtcStateRef.current.set(peerId, 'connecting');

      const stream = processedStreamRef.current;
      if (stream && stream.getAudioTracks().length > 0) {
        stream.getAudioTracks().forEach((track) => pc.addTrack(track, stream));
      } else {
        try {
          pc.addTransceiver('audio', { direction: 'recvonly' });
        } catch {
          // Ignore on older browsers.
        }
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          void sendSignal(peerId, {
            kind: 'candidate',
            candidate: event.candidate.candidate,
            sdpMid: event.candidate.sdpMid || '0',
            sdpMLineIndex: event.candidate.sdpMLineIndex ?? 0,
          });
        }
      };

      pc.onicecandidateerror = (event) => {
        const code = event.errorCode;
        if (code === 401 || code === 403) {
          setRoomNotice('TURN authentication failed — check TURN_USERNAME and TURN_CREDENTIAL.');
        } else if (code >= 500 && code < 600) {
          setRoomNotice(`ICE relay error (${code}) — verify TURN server reachability.`);
        }
      };

      pc.ontrack = (event) => {
        const remoteStream = event.streams[0] || new MediaStream([event.track]);
        void attachRemoteStream(peerId, remoteStream);
      };

      const syncRtcState = () => {
        const st = pc.connectionState;
        const iceSt = pc.iceConnectionState;
        const mapped: SquadPeer['rtcState'] =
          st === 'connected' || iceSt === 'connected' || iceSt === 'completed'
            ? 'connected'
            : st === 'failed' ||
              st === 'closed' ||
              st === 'disconnected' ||
              iceSt === 'failed' ||
              iceSt === 'closed' ||
              iceSt === 'disconnected'
            ? 'failed'
            : 'connecting';

        peerRtcStateRef.current.set(peerId, mapped);
        setPeers((prev) => prev.map((p) => (p.id === peerId ? { ...p, rtcState: mapped } : p)));
        void updateSelfPeerDoc({ rtcState: mapped });

        if (st === 'failed' || st === 'disconnected') {
          const polite = (selfIdRef.current || '') < peerId;
          if (!polite && pc.signalingState === 'stable') {
            window.setTimeout(() => {
              if (
                pcsRef.current.get(peerId) === pc &&
                (pc.connectionState === 'failed' || pc.connectionState === 'disconnected')
              ) {
                void renegotiatePeer(peerId, pc, true);
              }
            }, 1800);
          }
        }
      };

      pc.onconnectionstatechange = syncRtcState;
      pc.oniceconnectionstatechange = syncRtcState;

      if (shouldOffer) {
        void renegotiatePeer(peerId, pc, false);
      }
      return pc;
    },
    [attachRemoteStream, renegotiatePeer, sendSignal, updateSelfPeerDoc]
  );

  const attachRoomListeners = useCallback(
    (code: string, myPeerId: string, seq: number) => {
      detachListeners();

      const peersRef = query(collection(db, 'rooms', code, 'peers'), limit(12));
      unsubPeersRef.current = onSnapshot(
        peersRef,
        (snapshot) => {
          if (connectSeqRef.current !== seq) return;
          const now = Date.now();
          const others: SquadPeer[] = [];
          const activeIds = new Set<string>();
          let amStillHost = false;

          for (const d of snapshot.docs) {
            const raw = d.data() as Record<string, unknown>;
            const pid = String(raw.id || d.id);
            const lastSeen = Number(raw.lastSeenAt) || 0;
            if (pid === myPeerId) {
              amStillHost = Boolean(raw.isHost);
              continue;
            }
            if (now - lastSeen > STALE_PEER_MS) {
              continue;
            }
            activeIds.add(pid);
            others.push(mapPeerRecord(raw, peerVolumesRef.current, peerRtcStateRef.current.get(pid)));
          }

          setIsHost(amStillHost);
          setPeers(others);
          setConnPhase('open');
          setError(null);

          setRoomNotice(
            others.length === 0
              ? amStillHost
                ? `Live room ${code} ready — waiting for players to join.`
                : `Joined live room ${code} — waiting for teammates.`
              : others.some((p) => p.rtcState === 'connected')
              ? `Live WebRTC voice connected in ${code} (${others.length + 1}/${MAX_PLAYERS}).`
              : `In room ${code} with ${others.length} teammate${others.length === 1 ? '' : 's'} — connecting voice...`
          );

          // Remove closed peers
          for (const existingPeerId of Array.from(pcsRef.current.keys())) {
            if (!activeIds.has(existingPeerId)) {
              cleanupPeer(existingPeerId);
            }
          }

          // Connect deterministically (impolite peer initiates offer so Web↔Android never collide)
          for (const peer of others) {
            if (!pcsRef.current.has(peer.id)) {
              const shouldOffer = myPeerId > peer.id;
              createPeerConnection(peer.id, shouldOffer);
            }
          }
        },
        (err) => {
          if (connectSeqRef.current !== seq) return;
          if (isFirestoreAuthError(err)) {
            detachListeners();
            setConnPhase('error');
            setRoomNotice(null);
            setError(
              `Cloud authorization denied reading squad roster (rooms/${code}/peers): ${readableError(err, 'Missing or insufficient permissions')}. Sync stopped; local mic DSP remains active.`
            );
            return;
          }
          setConnPhase('error');
          setError(readableError(err, 'Lost live connection to room peers.'));
        }
      );

      const signalsQuery = query(
        collection(db, 'rooms', code, 'signals'),
        where('targetId', '==', myPeerId),
        limit(40)
      );
      unsubSignalsRef.current = onSnapshot(
        signalsQuery,
        (snapshot) => {
          if (connectSeqRef.current !== seq) return;
          for (const change of snapshot.docChanges()) {
            if (change.type !== 'added') continue;
            const sigDoc = change.doc;
            const sigId = sigDoc.id;
            if (processedSignalsRef.current.has(sigId)) continue;
            processedSignalsRef.current.add(sigId);

            const data = sigDoc.data() as Record<string, unknown>;
            const fromId = String(data.fromId || '');
            const kind = String(data.kind || '');

            // Clean up processed signal document asynchronously
            void deleteDoc(sigDoc.ref).catch(() => undefined);

            if (!fromId || fromId === myPeerId) continue;
            const pc = createPeerConnection(fromId, false);
            const polite = myPeerId < fromId;

            if (kind === 'offer' || kind === 'answer') {
              const sdpStr = String(data.sdp || '');
              if (!sdpStr) continue;
              const isOffer = kind === 'offer';
              const offerCollision =
                isOffer && (makingOfferRef.current.get(fromId) || pc.signalingState !== 'stable');
              if (offerCollision && !polite) continue;

              void (async () => {
                try {
                  if (offerCollision && polite) {
                    await pc.setLocalDescription({ type: 'rollback' });
                  }
                  await pc.setRemoteDescription(
                    new RTCSessionDescription({ type: isOffer ? 'offer' : 'answer', sdp: sdpStr })
                  );
                  await flushPendingIce(fromId, pc);
                  if (isOffer) {
                    const answer = await pc.createAnswer();
                    await pc.setLocalDescription(answer);
                    if (pc.localDescription?.sdp) {
                      await sendSignal(fromId, { kind: 'answer', sdp: pc.localDescription.sdp });
                    }
                  }
                } catch {
                  // Ignore stale or out-of-order SDP.
                }
              })();
            } else if (kind === 'candidate') {
              const candidateStr = String(data.candidate || '');
              if (!candidateStr) continue;
              const init: RTCIceCandidateInit = {
                candidate: candidateStr,
                sdpMid: data.sdpMid ? String(data.sdpMid) : '0',
                sdpMLineIndex: typeof data.sdpMLineIndex === 'number' ? data.sdpMLineIndex : 0,
              };
              if (pc.remoteDescription && pc.remoteDescription.type) {
                void pc.addIceCandidate(new RTCIceCandidate(init)).catch(() => undefined);
              } else {
                const list = pendingIceRef.current.get(fromId) || [];
                list.push(init);
                pendingIceRef.current.set(fromId, list.slice(-40));
              }
            }
          }
        },
        (err) => {
          if (connectSeqRef.current !== seq) return;
          if (isFirestoreAuthError(err)) {
            detachListeners();
            setConnPhase('error');
            setRoomNotice(null);
            setError(
              `Cloud authorization denied reading signaling queue (rooms/${code}/signals): ${readableError(err, 'Missing or insufficient permissions')}. Sync stopped; local mic DSP remains active.`
            );
            return;
          }
          setConnPhase('reconnecting');
          setRoomNotice(`Signaling interrupted (${readableError(err, 'network error')}) — retrying...`);
        }
      );

      // Keep presence alive while in room (0 requests when offline/out of room)
      heartbeatRef.current = window.setInterval(() => {
        if (connectSeqRef.current !== seq) return;
        void updateSelfPeerDoc({ online: true });
      }, HEARTBEAT_MS);
    },
    [
      cleanupPeer,
      createPeerConnection,
      detachListeners,
      flushPendingIce,
      sendSignal,
      updateSelfPeerDoc,
    ]
  );

  const createRoom = useCallback(
    async (customCode?: string) => {
      const cleanedCustom = (customCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
      if (customCode && cleanedCustom.length > 0 && cleanedCustom.length < 4) {
        setError('Custom host code must be 4–8 letters or numbers (or leave blank for random code).');
        return;
      }

      const seq = ++connectSeqRef.current;
      detachListeners();
      cleanupAllPeers();
      setPeers([]);
      setError(null);
      setRoomNotice('Creating live online room...');
      setConnPhase('connecting');

      try {
        let code = cleanedCustom || '';
        const now = Date.now();

        if (code) {
          const existingSnap = await getDoc(doc(db, 'rooms', code));
          if (existingSnap.exists()) {
            const d = existingSnap.data() as Record<string, unknown>;
            if (d.status === 'active' && Number(d.expiresAt) > now) {
              setConnPhase('error');
              setRoomNotice(null);
              setError(`Room "${code}" already exists. Use Join Team or choose another code.`);
              return;
            }
          }
        } else {
          for (let attempt = 0; attempt < 8; attempt++) {
            const candidate = generateRoomCode();
            const snap = await getDoc(doc(db, 'rooms', candidate));
            if (!snap.exists() || Number(snap.data()?.expiresAt || 0) <= now) {
              code = candidate;
              break;
            }
          }
          if (!code) code = generateRoomCode();
        }

        if (connectSeqRef.current !== seq) return;

        const myPeerId = generateId('web');
        const roomPayload = {
          code,
          hostPeerId: myPeerId,
          hostClientId: clientIdRef.current,
          status: 'active',
          maxPlayers: MAX_PLAYERS,
          playerCount: 1,
          createdAt: now,
          updatedAt: now,
          expiresAt: now + ROOM_TTL_MS,
        };
        const peerPayload = {
          id: myPeerId,
          clientId: clientIdRef.current,
          displayName: sanitizeDisplayName(displayNameRef.current),
          role: roleRef.current,
          isHost: true,
          client: 'web',
          muted: configRef.current.micMuted || deafenedRef.current,
          deafened: deafenedRef.current,
          speaking: false,
          online: true,
          rtcState: 'connecting',
          mode: sanitizeMode(modeRef.current),
          joinedAt: now,
          lastSeenAt: now,
        };

        await setDoc(doc(db, 'rooms', code), roomPayload);
        await setDoc(doc(db, 'rooms', code, 'peers', myPeerId), peerPayload);
        if (connectSeqRef.current !== seq) return;

        roomCodeRef.current = code;
        selfIdRef.current = myPeerId;
        lastPeerSyncSigRef.current = `${peerPayload.muted}|${peerPayload.deafened}|${peerPayload.mode}`;
        setRoomCode(code);
        setSelfId(myPeerId);
        setIsHost(true);
        setMaxPlayers(MAX_PLAYERS);
        setConnPhase('open');
        setRoomNotice(`Hosting live room ${code} — waiting for players to join.`);
        saveRecentCode(code);

        attachRoomListeners(code, myPeerId, seq);
        if (!processedStreamRef.current) void prepareProcessedMic();
      } catch (err) {
        if (connectSeqRef.current !== seq) return;
        setConnPhase('error');
        setRoomNotice(null);
        setError(readableError(err, 'Failed to create online room. Check internet connection.'));
      }
    },
    [attachRoomListeners, cleanupAllPeers, detachListeners, prepareProcessedMic, saveRecentCode]
  );

  const joinRoom = useCallback(
    async (rawCode: string) => {
      const code = rawCode.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
      if (code.length < 4) {
        setError('Enter a valid 4–8 character room code.');
        return;
      }

      const seq = ++connectSeqRef.current;
      detachListeners();
      cleanupAllPeers();
      setPeers([]);
      setError(null);
      setRoomNotice(`Verifying live room ${code}...`);
      setConnPhase('connecting');

      try {
        const roomRef = doc(db, 'rooms', code);
        const roomSnap = await getDoc(roomRef);
        if (connectSeqRef.current !== seq) return;

        if (!roomSnap.exists()) {
          setConnPhase('error');
          setRoomNotice(null);
          setError(`Room "${code}" was not found. Double-check the exact code with your host.`);
          return;
        }
        const roomData = roomSnap.data() as Record<string, unknown>;
        const now = Date.now();
        if (roomData.status !== 'active' || Number(roomData.expiresAt) <= now) {
          setConnPhase('error');
          setRoomNotice(null);
          setError(`Room "${code}" has expired. Ask the host for a new code.`);
          return;
        }

        const peerDocs = await getDocs(query(collection(db, 'rooms', code, 'peers'), limit(12)));
        const activePeers = peerDocs.docs.filter(
          (d) => now - Number(d.data()?.lastSeenAt || 0) < STALE_PEER_MS
        );
        const existingSelf = activePeers.find(
          (d) => String(d.data()?.clientId || '') === clientIdRef.current
        );
        if (!existingSelf && activePeers.length >= MAX_PLAYERS) {
          setConnPhase('error');
          setRoomNotice(null);
          setError(`Room "${code}" is full (max ${MAX_PLAYERS} players).`);
          return;
        }

        const myPeerId = existingSelf ? existingSelf.id : generateId('web');
        const nextCount = Math.min(MAX_PLAYERS, existingSelf ? activePeers.length : activePeers.length + 1);
        const amHost = existingSelf ? Boolean(existingSelf.data()?.isHost) : activePeers.length === 0;

        const peerPayload = {
          id: myPeerId,
          clientId: clientIdRef.current,
          displayName: sanitizeDisplayName(displayNameRef.current),
          role: roleRef.current,
          isHost: amHost,
          client: 'web',
          muted: configRef.current.micMuted || deafenedRef.current,
          deafened: deafenedRef.current,
          speaking: false,
          online: true,
          rtcState: 'connecting',
          mode: sanitizeMode(modeRef.current),
          joinedAt: existingSelf ? Number(existingSelf.data()?.joinedAt || now) : now,
          lastSeenAt: now,
        };

        await setDoc(doc(db, 'rooms', code, 'peers', myPeerId), peerPayload);
        await updateDoc(roomRef, {
          playerCount: nextCount,
          updatedAt: now,
          expiresAt: Math.min(Number(roomData.createdAt) + 86_400_000, now + ROOM_TTL_MS),
          ...(amHost ? { hostPeerId: myPeerId, hostClientId: clientIdRef.current } : {}),
        });
        if (connectSeqRef.current !== seq) return;

        roomCodeRef.current = code;
        selfIdRef.current = myPeerId;
        lastPeerSyncSigRef.current = `${peerPayload.muted}|${peerPayload.deafened}|${peerPayload.mode}`;
        setRoomCode(code);
        setSelfId(myPeerId);
        setIsHost(amHost);
        setMaxPlayers(MAX_PLAYERS);
        setConnPhase('open');
        setRoomNotice(`Joined live room ${code} — establishing voice...`);
        saveRecentCode(code);

        attachRoomListeners(code, myPeerId, seq);
        if (!processedStreamRef.current) void prepareProcessedMic();
      } catch (err) {
        if (connectSeqRef.current !== seq) return;
        setConnPhase('error');
        setRoomNotice(null);
        setError(readableError(err, 'Failed to join online room. Check internet connection.'));
      }
    },
    [attachRoomListeners, cleanupAllPeers, detachListeners, prepareProcessedMic, saveRecentCode]
  );

  const retryVoiceConnection = useCallback(() => {
    const code = roomCodeRef.current;
    const pid = selfIdRef.current;
    if (code && pid) {
      const seq = ++connectSeqRef.current;
      setError(null);
      setConnPhase('connecting');
      attachRoomListeners(code, pid, seq);
      if (!processedStreamRef.current) void prepareProcessedMic();
    } else if (code) {
      void joinRoom(code);
    }
  }, [attachRoomListeners, joinRoom, prepareProcessedMic]);

  const leaveRoom = useCallback(() => {
    const prevCode = roomCodeRef.current;
    const prevPeer = selfIdRef.current;

    connectSeqRef.current++;
    roomCodeRef.current = null;
    selfIdRef.current = null;
    lastPeerSyncSigRef.current = '';
    detachListeners();
    cleanupAllPeers();
    stopVoiceCapture();

    setRoomCode(null);
    setSelfId(null);
    setIsHost(false);
    setRoomNotice(null);
    setPeers([]);
    setConnPhase('offline');
    setError(null);
    setMicWarning(null);

    if (prevCode && prevPeer) {
      void (async () => {
        try {
          await deleteDoc(doc(db, 'rooms', prevCode, 'peers', prevPeer));
          const remSnap = await getDocs(query(collection(db, 'rooms', prevCode, 'peers'), limit(12)));
          if (remSnap.empty) {
            await deleteDoc(doc(db, 'rooms', prevCode));
          } else {
            const sorted = remSnap.docs
              .map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }))
              .sort((a, b) => Number(a.data.joinedAt || 0) - Number(b.data.joinedAt || 0));
            const nextHost = sorted[0];
            if (!nextHost.data.isHost) {
              await updateDoc(doc(db, 'rooms', prevCode, 'peers', nextHost.id), {
                isHost: true,
                lastSeenAt: Date.now(),
              });
            }
            await updateDoc(doc(db, 'rooms', prevCode), {
              hostPeerId: nextHost.id,
              hostClientId: String(nextHost.data.clientId || clientIdRef.current),
              playerCount: Math.min(MAX_PLAYERS, sorted.length),
              updatedAt: Date.now(),
            });
          }
        } catch {
          // Best-effort cleanup
        }
      })();
    }
  }, [cleanupAllPeers, detachListeners, stopVoiceCapture]);

  const setPeerVolume = useCallback((peerId: string, volume: number) => {
    const clamped = Math.max(0, Math.min(1.5, volume));
    peerVolumesRef.current.set(peerId, clamped);
    setPeers((prev) => prev.map((p) => (p.id === peerId ? { ...p, volume: clamped } : p)));
    const handle = remoteHandlesRef.current.get(peerId);
    if (handle) {
      if (handle.gain && audioCtxRef.current) {
        handle.gain.gain.setTargetAtTime(
          deafenedRef.current ? 0 : clamped,
          audioCtxRef.current.currentTime,
          0.02
        );
      } else {
        handle.audioEl.volume = Math.min(1, clamped);
      }
    }
  }, []);

  const setSelectedMicId = useCallback(
    (deviceId: string) => {
      setSelectedMicIdState(deviceId);
      try {
        localStorage.setItem('sonic_edge_mic_id', deviceId);
      } catch {
        // Ignore.
      }
      if (roomCodeRef.current) void prepareProcessedMic(deviceId);
    },
    [prepareProcessedMic]
  );

  const setSelectedOutputId = useCallback(
    (deviceId: string) => {
      setSelectedOutputIdState(deviceId);
      try {
        localStorage.setItem('sonic_edge_output_id', deviceId);
      } catch {
        // Ignore.
      }
      void applyOutputSink(deviceId);
    },
    [applyOutputSink]
  );

  const updateCallsign = useCallback(
    (name: string) => {
      setDisplayName(name);
      if (roomCodeRef.current && name.trim()) {
        void updateSelfPeerDoc({ displayName: sanitizeDisplayName(name) });
      }
    },
    [updateSelfPeerDoc]
  );

  const updateRole = useCallback(
    (nextRole: SquadRole) => {
      setRoleState(nextRole);
      try {
        localStorage.setItem('sonic_edge_role', nextRole);
      } catch {
        // Ignore.
      }
      if (roomCodeRef.current) void updateSelfPeerDoc({ role: nextRole });
    },
    [updateSelfPeerDoc]
  );

  const toggleDeafen = useCallback(() => {
    setDeafened((prev) => {
      const next = !prev;
      if (next && onSyncMicMuted) onSyncMicMuted(true);
      return next;
    });
  }, [onSyncMicMuted]);

  useEffect(() => {
    return () => {
      detachListeners();
      cleanupAllPeers();
      stopVoiceCapture();
      if (audioCtxRef.current) audioCtxRef.current.close().catch(() => undefined);
    };
  }, [cleanupAllPeers, detachListeners, stopVoiceCapture]);

  return {
    status,
    roomCode,
    selfId,
    isHost,
    roomNotice,
    recentCodes,
    maxPlayers,
    peers,
    turnConfigured,
    audioInputs,
    audioOutputs,
    selectedMicId,
    setSelectedMicId,
    selectedOutputId,
    setSelectedOutputId,
    refreshAudioDevices,
    displayName,
    setDisplayName: updateCallsign,
    role,
    setRole: updateRole,
    initialInviteCode,
    deafened,
    toggleDeafen,
    selfSpeaking,
    pttEnabled,
    setPttEnabled,
    pttHeld,
    setPttHeld,
    error,
    micWarning,
    createRoom,
    joinRoom,
    leaveRoom,
    retryVoiceConnection,
    setPeerVolume,
  };
}
