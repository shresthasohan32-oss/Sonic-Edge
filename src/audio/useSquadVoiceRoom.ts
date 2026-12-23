import { useCallback, useEffect, useRef, useState } from 'react';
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

interface RoomApiResponse {
  ok: boolean;
  reused?: boolean;
  code?: string;
  selfId?: string;
  roomToken?: string;
  isHost?: boolean;
  maxPlayers?: number;
  expiresAt?: number;
  peers?: Array<Record<string, unknown>>;
  iceServers?: RTCIceServer[];
  turnConfigured?: boolean;
  iceConfigWarning?: string;
  error?: string;
  message?: string;
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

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

function getWsUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

function getOrCreateClientId(): string {
  try {
    const key = 'sonic_edge_client_id';
    const existing = localStorage.getItem(key);
    if (existing && existing.length >= 8) return existing;
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `se_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
    localStorage.setItem(key, generated);
    return generated;
  } catch {
    return `se_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
  }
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
  const role: SquadRole =
    p.role === 'Rusher' || p.role === 'Sniper' || p.role === 'Support' ? p.role : 'IGL';
  const rtc: SquadPeer['rtcState'] =
    existingRtc ||
    (p.rtcState === 'connected' || p.rtcState === 'failed' ? p.rtcState : 'connecting');
  return {
    id,
    displayName: String(p.displayName || 'Player'),
    role,
    isHost: Boolean(p.isHost),
    client: p.client === 'android' ? 'android' : 'web',
    muted: Boolean(p.muted),
    deafened: Boolean(p.deafened),
    speaking: Boolean(p.speaking),
    online: p.online === undefined ? true : Boolean(p.online),
    mode: String(p.mode || 'tournament'),
    joinedAt: Number(p.joinedAt) || Date.now(),
    volume: peerVolumes.get(id) ?? 1,
    rtcState: rtc,
  };
}

export function useSquadVoiceRoom(
  audioConfig: AudioConfig,
  activeMode: GamingModeId,
  onSyncMicMuted?: (muted: boolean) => void
) {
  const [wsStatus, setWsStatus] = useState<'offline' | 'connecting' | 'open' | 'reconnecting' | 'error'>('offline');
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [selfId, setSelfId] = useState<string | null>(null);
  const [isHost, setIsHost] = useState(false);
  const [roomNotice, setRoomNotice] = useState<string | null>(null);
  const [maxPlayers, setMaxPlayers] = useState(8);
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
      const saved = localStorage.getItem('sonic_edge_role');
      return saved === 'Rusher' || saved === 'Sniper' || saved === 'Support' ? saved : 'IGL';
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
  const roomTokenRef = useRef<string | null>(null);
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
  const wsRef = useRef<WebSocket | null>(null);
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const makingOfferRef = useRef<Map<string, boolean>>(new Map());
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
  const reconnectTimerRef = useRef<number | null>(null);
  const intentToStayRef = useRef(false);

  // Compute HONEST real-time status: NEVER show 'connected' until WebRTC actually connects
  const status: SquadConnectionStatus = (() => {
    if (!roomCode) {
      if (wsStatus === 'connecting') return 'connecting';
      if (error || wsStatus === 'error') return 'error';
      return 'disconnected';
    }
    if (wsStatus === 'reconnecting') return 'reconnecting';
    if (wsStatus === 'connecting') return 'connecting';
    if (wsStatus === 'error') return 'error';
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
      // Ignore device enumeration errors.
    }
  }, []);

  useEffect(() => {
    void refreshAudioDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', refreshAudioDevices);
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', refreshAudioDevices);
    };
  }, [refreshAudioDevices]);

  useEffect(() => {
    try {
      localStorage.setItem('sonic_edge_callsign', displayName);
    } catch {
      // Ignore storage errors.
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
        // Ignore storage errors.
      }
      return next;
    });
  }, []);

  const sendWs = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const applyIcePayload = useCallback(
    (data: { iceServers?: unknown; turnConfigured?: boolean; iceConfigWarning?: string }) => {
      if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
        iceConfigRef.current = buildRtcConfig(sanitizeClientIceServers(data.iceServers));
      }
      if (typeof data.turnConfigured === 'boolean') {
        setTurnConfigured(data.turnConfigured);
      }
      if (data.iceConfigWarning) {
        console.warn(`SONIC EDGE ICE notice: ${data.iceConfigWarning}`);
      }
    },
    []
  );

  const loadIceServers = useCallback(
    async (auth?: { code: string; peerId: string; roomToken: string }) => {
      try {
        const code = auth?.code || roomCodeRef.current;
        const peerId = auth?.peerId || selfIdRef.current;
        const token = auth?.roomToken || roomTokenRef.current;
        const useAuth = Boolean(code && peerId && token);
        const url = useAuth
          ? `/api/ice-servers?code=${encodeURIComponent(code!)}&peerId=${encodeURIComponent(peerId!)}`
          : '/api/ice-servers';
        const res = await fetch(url, {
          cache: 'no-store',
          headers: useAuth ? { Authorization: `Bearer ${token}` } : undefined,
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          iceServers?: RTCIceServer[];
          turnConfigured?: boolean;
          iceConfigWarning?: string;
        };
        applyIcePayload(data);
      } catch {
        // Keep current/default STUN servers.
      }
    },
    [applyIcePayload]
  );

  useEffect(() => {
    void loadIceServers();
  }, [loadIceServers]);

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
      const boost = active
        ? (cfg.voiceClarity / 100) * (cfg.tournamentVoice ? 5.5 : 3.5)
        : 0;
      clarityRef.current.gain.setTargetAtTime(boost, now, 0.03);
    }
    if (compressorRef.current) {
      const agc = active && cfg.autoGainControl;
      compressorRef.current.threshold.setTargetAtTime(agc ? -22 : -4, now, 0.05);
      compressorRef.current.ratio.setTargetAtTime(agc ? 4.2 : 1.4, now, 0.05);
    }
    if (rxBassRef.current) {
      rxBassRef.current.gain.setTargetAtTime(active ? cfg.eq.bass : 0, now, 0.03);
    }
    if (rxMidRef.current) {
      rxMidRef.current.gain.setTargetAtTime(active ? cfg.eq.mid : 0, now, 0.03);
    }
    if (rxTrebleRef.current) {
      rxTrebleRef.current.gain.setTargetAtTime(active ? cfg.eq.treble : 0, now, 0.03);
    }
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
          noiseSuppression:
            audioConfig.masterEnabled && audioConfig.noiseSuppression !== 'off',
          autoGainControl: audioConfig.masterEnabled && audioConfig.autoGainControl,
        })
        .catch(() => undefined);
    }
  }, [audioConfig, applyAllDsp]);

  useEffect(() => {
    if (!roomCode) return;
    sendWs({
      type: 'peer:update',
      muted: audioConfig.micMuted || deafened,
      deafened,
      mode: activeMode,
    });
  }, [audioConfig.micMuted, deafened, activeMode, roomCode, sendWs]);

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

  // Apply selected audio output device (setSinkId where browser supports it)
  const applyOutputSink = useCallback(async (deviceId: string) => {
    const ctx = audioCtxRef.current as (AudioContext & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (ctx && typeof ctx.setSinkId === 'function') {
      try {
        await ctx.setSinkId(deviceId || '');
      } catch {
        // Ignore unsupported sink switch.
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

  // Push-to-Talk Spacebar listener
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
        const offer = await pc.createOffer({
          offerToReceiveAudio: true,
          iceRestart,
        });
        await pc.setLocalDescription(offer);
        sendWs({
          type: 'rtc:signal',
          targetId: peerId,
          signal: { sdp: pc.localDescription },
        });
      } catch {
        // Ignore transient offer failure.
      } finally {
        makingOfferRef.current.set(peerId, false);
      }
    },
    [sendWs]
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
          // Fall back to default mic if previously selected device was unplugged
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

        // Stop previous mic capture cleanly before attaching new one
        if (rawStreamRef.current) {
          rawStreamRef.current.getTracks().forEach((t) => t.stop());
        }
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
            sendWs({ type: 'peer:update', speaking: speakingNow });
          }
        }, 80);

        // Attach or replace outgoing mic track on every active PeerConnection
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
              if (!polite) {
                void renegotiatePeer(peerId, pc, false);
              }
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
    [applyAllDsp, ensureAudioContext, refreshAudioDevices, renegotiatePeer, sendWs]
  );

  const cleanupPeer = useCallback((peerId: string) => {
    pendingIceRef.current.delete(peerId);
    makingOfferRef.current.delete(peerId);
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

      // Ensure an audio transceiver exists so receive works even in listen-only mode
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
          sendWs({
            type: 'rtc:signal',
            targetId: peerId,
            signal: { candidate: event.candidate.toJSON() },
          });
        }
      };

      pc.onicecandidateerror = (event) => {
        const code = event.errorCode;
        // Surface actionable non-secret relay/STUN errors (ignore normal 701/0 timeouts on unused interfaces)
        if (code === 401 || code === 403) {
          setRoomNotice('TURN authentication failed — check TURN_USERNAME and TURN_CREDENTIAL on server.');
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
            : st === 'failed' || st === 'closed' || st === 'disconnected' || iceSt === 'failed' || iceSt === 'closed' || iceSt === 'disconnected'
            ? 'failed'
            : 'connecting';
        setPeers((prev) =>
          prev.map((p) => (p.id === peerId ? { ...p, rtcState: mapped } : p))
        );
        sendWs({ type: 'peer:update', rtcState: mapped });

        if (st === 'failed' || st === 'disconnected') {
          const polite = (selfIdRef.current || '') < peerId;
          if (!polite && pc.signalingState === 'stable') {
            window.setTimeout(() => {
              if (pcsRef.current.get(peerId) === pc && (pc.connectionState === 'failed' || pc.connectionState === 'disconnected')) {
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
    [attachRemoteStream, renegotiatePeer, sendWs]
  );

  const handleServerMessage = useCallback(
    async (raw: string) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }

      const type = String(msg.type || '');
      if (type === 'room:error') {
        const errCode = String(msg.code || '');
        setError(String(msg.message || 'Unable to connect to room.'));
        setRoomNotice(null);
        setWsStatus('error');
        if (errCode === 'ROOM_NOT_FOUND' || errCode === 'ROOM_EXPIRED' || errCode === 'INVALID_SESSION') {
          intentToStayRef.current = false;
          roomCodeRef.current = null;
          roomTokenRef.current = null;
          setRoomCode(null);
          setPeers([]);
          cleanupAllPeers();
          stopVoiceCapture();
        }
        return;
      }

      if (type === 'room:joined') {
        const code = String(msg.code || '');
        const myId = String(msg.selfId || '');
        const amHost = Boolean(msg.isHost);
        const initialPeers = Array.isArray(msg.peers) ? msg.peers : [];
        roomCodeRef.current = code;
        selfIdRef.current = myId;
        setRoomCode(code);
        setSelfId(myId);
        setIsHost(amHost);
        setMaxPlayers(Number(msg.maxPlayers) || 8);
        setError(null);
        setWsStatus('open');
        saveRecentCode(code);

        setRoomNotice(
          initialPeers.length === 0
            ? amHost
              ? `Hosting room ${code} — waiting for players to join.`
              : `Joined room ${code} — waiting for teammates.`
            : `In room ${code} with ${initialPeers.length} teammate${initialPeers.length === 1 ? '' : 's'} — establishing live WebRTC voice...`
        );

        const mapped = initialPeers.map((p: Record<string, unknown>) =>
          mapPeerRecord(p, peerVolumesRef.current, 'connecting')
        );
        setPeers(mapped);
        // Connect WebRTC audio with EVERY teammate (Web and native Android APK alike!)
        mapped.forEach((p) => {
          createPeerConnection(p.id, true);
        });
        return;
      }

      if (type === 'peer:joined') {
        const p = msg.peer as Record<string, unknown> | undefined;
        if (!p || !p.id) return;
        const pid = String(p.id);
        setPeers((prev) => {
          if (prev.some((x) => x.id === pid)) return prev;
          return [...prev, mapPeerRecord(p, peerVolumesRef.current, 'connecting')];
        });
        setRoomNotice(`Player ${String(p.displayName || 'Player')} joined — connecting voice...`);
        createPeerConnection(pid, false);
        return;
      }

      if (type === 'peer:left') {
        const pid = String(msg.peerId || '');
        if (!pid) return;
        cleanupPeer(pid);
        setPeers((prev) => prev.filter((p) => p.id !== pid));
        return;
      }

      if (type === 'peer:updated') {
        const pid = String(msg.peerId || '');
        const patch = (msg.patch || {}) as Partial<SquadPeer>;
        if (!pid) return;
        if (pid === selfIdRef.current && typeof patch.isHost === 'boolean') {
          setIsHost(patch.isHost);
        }
        setPeers((prev) => prev.map((p) => (p.id === pid ? { ...p, ...patch } : p)));
        return;
      }

      if (type === 'rtc:signal') {
        const fromId = String(msg.fromId || '');
        const signal = msg.signal as {
          sdp?: RTCSessionDescriptionInit;
          candidate?: RTCIceCandidateInit;
        };
        if (!fromId || !signal) return;
        const pc = createPeerConnection(fromId, false);
        const polite = (selfIdRef.current || '') < fromId;

        if (signal.sdp) {
          const isOffer = signal.sdp.type === 'offer';
          const offerCollision =
            isOffer && (makingOfferRef.current.get(fromId) || pc.signalingState !== 'stable');
          if (offerCollision && !polite) {
            return; // Impolite peer wins collision
          }
          try {
            if (offerCollision && polite) {
              await pc.setLocalDescription({ type: 'rollback' });
            }
            await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
            await flushPendingIce(fromId, pc);
            if (isOffer) {
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              sendWs({
                type: 'rtc:signal',
                targetId: fromId,
                signal: { sdp: pc.localDescription },
              });
            }
          } catch {
            // Ignore malformed or out-of-order SDP.
          }
        } else if (signal.candidate) {
          if (pc.remoteDescription && pc.remoteDescription.type) {
            try {
              await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
            } catch {
              // Ignore late candidate.
            }
          } else {
            const list = pendingIceRef.current.get(fromId) || [];
            list.push(signal.candidate);
            pendingIceRef.current.set(fromId, list.slice(-40));
          }
        }
      }
    },
    [cleanupAllPeers, cleanupPeer, createPeerConnection, flushPendingIce, saveRecentCode, sendWs, stopVoiceCapture]
  );

  const openSignalingSocket = useCallback(
    (code: string, peerId: string, roomToken: string, seq: number) => {
      if (wsRef.current) {
        const old = wsRef.current;
        wsRef.current = null;
        old.onopen = null;
        old.onmessage = null;
        old.onerror = null;
        old.onclose = null;
        try {
          old.close();
        } catch {
          // Ignore.
        }
      }

      const ws = new WebSocket(getWsUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        if (wsRef.current !== ws || connectSeqRef.current !== seq) return;
        ws.send(
          JSON.stringify({
            type: 'room:attach',
            code,
            peerId,
            roomToken,
          })
        );
      };

      ws.onmessage = (event) => {
        if (wsRef.current !== ws || connectSeqRef.current !== seq) return;
        void handleServerMessage(String(event.data));
      };

      ws.onerror = () => {
        if (wsRef.current !== ws || connectSeqRef.current !== seq) return;
        setError('Signaling WebSocket error — check server connection and retry.');
        setWsStatus('error');
      };

      ws.onclose = () => {
        if (wsRef.current !== ws || connectSeqRef.current !== seq) return;
        wsRef.current = null;
        cleanupAllPeers();
        const stayCode = roomCodeRef.current;
        const stayToken = roomTokenRef.current;
        const stayPeer = selfIdRef.current;
        if (intentToStayRef.current && stayCode && stayPeer && stayToken) {
          setWsStatus('reconnecting');
          setRoomNotice(`Connection interrupted — reconnecting to ${stayCode}...`);
          reconnectTimerRef.current = window.setTimeout(() => {
            if (intentToStayRef.current && connectSeqRef.current === seq) {
              void loadIceServers({ code: stayCode, peerId: stayPeer, roomToken: stayToken }).finally(() => {
                if (intentToStayRef.current && connectSeqRef.current === seq) {
                  openSignalingSocket(stayCode, stayPeer, stayToken, seq);
                }
              });
            }
          }, 2200);
        } else {
          setWsStatus('offline');
        }
      };
    },
    [cleanupAllPeers, handleServerMessage, loadIceServers]
  );

  const enterViaRestApi = useCallback(
    async (endpoint: '/api/rooms/host' | '/api/rooms/join', code?: string) => {
      const seq = ++connectSeqRef.current;
      setError(null);
      setRoomNotice(
        endpoint === '/api/rooms/host'
          ? 'Creating room on backend server...'
          : `Verifying room ${code || ''} with backend...`
      );
      setWsStatus('connecting');
      intentToStayRef.current = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }

      cleanupAllPeers();
      setPeers([]);

      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            clientId: clientIdRef.current,
            code: code || undefined,
            displayName: displayNameRef.current.trim() || 'Player',
            role: roleRef.current,
            client: 'web',
            muted: configRef.current.micMuted || deafenedRef.current,
            deafened: deafenedRef.current,
            mode: modeRef.current,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as RoomApiResponse;
        if (connectSeqRef.current !== seq) return;

        if (!res.ok || !data.ok || !data.code || !data.selfId || !data.roomToken) {
          intentToStayRef.current = false;
          setWsStatus('error');
          setError(data.message || `Server rejected request (HTTP ${res.status}).`);
          setRoomNotice(null);
          return;
        }

        // Apply room-scoped STUN+TURN ICE servers returned directly by the backend
        applyIcePayload(data);

        roomCodeRef.current = data.code;
        selfIdRef.current = data.selfId;
        roomTokenRef.current = data.roomToken;
        setRoomCode(data.code);
        setSelfId(data.selfId);
        setIsHost(Boolean(data.isHost));
        setMaxPlayers(Number(data.maxPlayers) || 8);
        saveRecentCode(data.code);

        if (Array.isArray(data.peers)) {
          setPeers(data.peers.map((p) => mapPeerRecord(p, peerVolumesRef.current, 'connecting')));
        }

        openSignalingSocket(data.code, data.selfId, data.roomToken, seq);

        // Request microphone in parallel so voice tracks attach as soon as permission is granted
        if (!processedStreamRef.current) {
          void prepareProcessedMic();
        }
      } catch (err) {
        if (connectSeqRef.current !== seq) return;
        intentToStayRef.current = false;
        setWsStatus('error');
        setRoomNotice(null);
        setError(
          `Cannot reach voice backend (${err instanceof Error ? err.message : 'network error'}). Check server status.`
        );
      }
    },
    [applyIcePayload, cleanupAllPeers, openSignalingSocket, prepareProcessedMic, saveRecentCode]
  );

  const createRoom = useCallback(
    async (customCode?: string) => {
      const cleaned = (customCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
      if (customCode && cleaned.length > 0 && cleaned.length < 4) {
        setError('Custom host code must be 4–8 letters or numbers (or leave blank for unique random code).');
        return;
      }
      await enterViaRestApi('/api/rooms/host', cleaned || undefined);
    },
    [enterViaRestApi]
  );

  const joinRoom = useCallback(
    async (code: string) => {
      const normalized = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
      if (normalized.length < 4) {
        setError('Enter a valid 4–8 character room code.');
        return;
      }
      await enterViaRestApi('/api/rooms/join', normalized);
    },
    [enterViaRestApi]
  );

  const retryVoiceConnection = useCallback(() => {
    const code = roomCodeRef.current;
    const pid = selfIdRef.current;
    const tok = roomTokenRef.current;
    if (code && pid && tok) {
      const seq = ++connectSeqRef.current;
      setError(null);
      setWsStatus('connecting');
      void loadIceServers({ code, peerId: pid, roomToken: tok }).finally(() => {
        if (connectSeqRef.current === seq) {
          openSignalingSocket(code, pid, tok, seq);
        }
      });
      if (!processedStreamRef.current) void prepareProcessedMic();
    } else if (code) {
      void joinRoom(code);
    }
  }, [joinRoom, loadIceServers, openSignalingSocket, prepareProcessedMic]);

  const leaveRoom = useCallback(() => {
    const prevCode = roomCodeRef.current;
    const prevPeer = selfIdRef.current;
    const prevToken = roomTokenRef.current;

    connectSeqRef.current++;
    intentToStayRef.current = false;
    roomCodeRef.current = null;
    selfIdRef.current = null;
    roomTokenRef.current = null;
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      const old = wsRef.current;
      wsRef.current = null;
      old.onopen = null;
      old.onmessage = null;
      old.onerror = null;
      old.onclose = null;
      try {
        if (old.readyState === WebSocket.OPEN) {
          old.send(JSON.stringify({ type: 'room:leave' }));
        }
        old.close();
      } catch {
        // Ignore.
      }
    }
    if (prevCode && prevPeer && prevToken) {
      fetch('/api/rooms/leave', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: prevCode, peerId: prevPeer, roomToken: prevToken }),
      }).catch(() => undefined);
    }
    cleanupAllPeers();
    stopVoiceCapture();
    iceConfigRef.current = buildRtcConfig(DEFAULT_ICE_SERVERS);
    setRoomCode(null);
    setSelfId(null);
    setIsHost(false);
    setRoomNotice(null);
    setPeers([]);
    setWsStatus('offline');
    setError(null);
    setMicWarning(null);
  }, [cleanupAllPeers, stopVoiceCapture]);

  const setPeerVolume = useCallback((peerId: string, volume: number) => {
    const clamped = Math.max(0, Math.min(1.5, volume));
    peerVolumesRef.current.set(peerId, clamped);
    setPeers((prev) =>
      prev.map((p) => (p.id === peerId ? { ...p, volume: clamped } : p))
    );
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
      if (roomCodeRef.current) {
        void prepareProcessedMic(deviceId);
      }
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
        sendWs({ type: 'peer:update', displayName: name.trim() });
      }
    },
    [sendWs]
  );

  const updateRole = useCallback(
    (nextRole: SquadRole) => {
      setRoleState(nextRole);
      try {
        localStorage.setItem('sonic_edge_role', nextRole);
      } catch {
        // Ignore storage errors.
      }
      if (roomCodeRef.current) {
        sendWs({ type: 'peer:update', role: nextRole });
      }
    },
    [sendWs]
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
      intentToStayRef.current = false;
      if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }
      cleanupAllPeers();
      stopVoiceCapture();
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => undefined);
      }
    };
  }, [cleanupAllPeers, stopVoiceCapture]);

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
