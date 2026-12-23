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

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

function getWsUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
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

export function useSquadVoiceRoom(
  audioConfig: AudioConfig,
  activeMode: GamingModeId,
  onSyncMicMuted?: (muted: boolean) => void
) {
  const [status, setStatus] = useState<SquadConnectionStatus>('disconnected');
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
  const connectSeqRef = useRef(0);

  const wsRef = useRef<WebSocket | null>(null);
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const remoteHandlesRef = useRef<Map<string, RemoteAudioHandle>>(new Map());
  const peerVolumesRef = useRef<Map<string, number>>(new Map());
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rawStreamRef = useRef<MediaStream | null>(null);
  const processedStreamRef = useRef<MediaStream | null>(null);

  // Outgoing Mic DSP chain (runs before WebRTC encode so teammates hear clean voice!)
  const highPassRef = useRef<BiquadFilterNode | null>(null);
  const clarityRef = useRef<BiquadFilterNode | null>(null);
  const compressorRef = useRef<DynamicsCompressorNode | null>(null);
  const gateRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);

  // Incoming Squad Audio EQ chain (Bass / Mid / Treble + Safe Output Trim)
  const rxBassRef = useRef<BiquadFilterNode | null>(null);
  const rxMidRef = useRef<BiquadFilterNode | null>(null);
  const rxTrebleRef = useRef<BiquadFilterNode | null>(null);
  const rxGainRef = useRef<GainNode | null>(null);

  const vadTimerRef = useRef<number | null>(null);
  const lastSpeakingSentRef = useRef(false);
  const reconnectTimerRef = useRef<number | null>(null);
  const intentToStayRef = useRef(false);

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

  const ensureAudioContext = useCallback(async () => {
    let ctx = audioCtxRef.current;
    if (!ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      ctx = new AudioCtx({ latencyHint: 'interactive' });
      audioCtxRef.current = ctx;

      // Build shared incoming squad voice EQ bus once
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

    // Outgoing voice cancellation & clarity
    if (highPassRef.current) {
      highPassRef.current.frequency.setTargetAtTime(
        active ? (cfg.tournamentVoice ? 140 : 85) : 10,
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

    // Incoming squad audio EQ & safe trim cap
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

  // Synchronize live DSP whenever any setting changes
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

  const prepareProcessedMic = useCallback(async (): Promise<MediaStream | null> => {
    setMicWarning(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setMicWarning('Microphone unavailable — joined in listen-only mode.');
      return null;
    }
    try {
      const cfg = configRef.current;
      const raw = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: cfg.masterEnabled && cfg.echoCancellation,
          noiseSuppression: cfg.masterEnabled && cfg.noiseSuppression !== 'off',
          autoGainControl: cfg.masterEnabled && cfg.autoGainControl,
          channelCount: 1,
        },
        video: false,
      });

      const ctx = await ensureAudioContext();
      const source = ctx.createMediaStreamSource(raw);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = cfg.tournamentVoice ? 140 : 85;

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
      analyser.fftSize = 256; // tiny FFT = minimal CPU during games!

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

      // Ultra-light 12 Hz setInterval (instead of 60 FPS rAF) to save mobile battery & GPU!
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

      // Attach new mic tracks to any peer connections that opened before mic resolved
      const stream = dest.stream;
      const tracks = stream.getAudioTracks();
      if (tracks.length > 0) {
        for (const [peerId, pc] of pcsRef.current.entries()) {
          const hasAudio = pc.getSenders().some((s) => s.track && s.track.kind === 'audio');
          if (!hasAudio) {
            tracks.forEach((t) => pc.addTrack(t, stream));
            pc.createOffer({ offerToReceiveAudio: true })
              .then((offer) => pc.setLocalDescription(offer).then(() => offer))
              .then((offer) =>
                sendWs({ type: 'rtc:signal', targetId: peerId, signal: { sdp: offer } })
              )
              .catch(() => undefined);
          }
        }
      }

      return stream;
    } catch {
      setMicWarning('Microphone blocked — joined as listener. Enable mic permission to speak.');
      return null;
    }
  }, [applyAllDsp, ensureAudioContext, sendWs]);

  const cleanupPeer = useCallback((peerId: string) => {
    const pc = pcsRef.current.get(peerId);
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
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

      const vol = peerVolumesRef.current.get(peerId) ?? 1;
      try {
        const ctx = await ensureAudioContext();
        audioEl.muted = true;
        audioEl.play().catch(() => undefined);

        const source = ctx.createMediaStreamSource(stream);
        const gain = ctx.createGain();
        gain.gain.value = deafenedRef.current ? 0 : vol;
        source.connect(gain);
        // Route teammate voices through the shared Earphone EQ bus!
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

  const createPeerConnection = useCallback(
    (peerId: string, shouldOffer: boolean) => {
      const existing = pcsRef.current.get(peerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection(RTC_CONFIG);
      pcsRef.current.set(peerId, pc);

      const stream = processedStreamRef.current;
      if (stream) {
        stream.getAudioTracks().forEach((track) => pc.addTrack(track, stream));
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          sendWs({
            type: 'rtc:signal',
            targetId: peerId,
            signal: { candidate: event.candidate },
          });
        }
      };

      pc.ontrack = (event) => {
        const remoteStream = event.streams[0];
        if (remoteStream) attachRemoteStream(peerId, remoteStream);
      };

      pc.onconnectionstatechange = () => {
        const st = pc.connectionState;
        const mapped: SquadPeer['rtcState'] =
          st === 'connected'
            ? 'connected'
            : st === 'failed' || st === 'closed' || st === 'disconnected'
            ? 'failed'
            : 'connecting';
        setPeers((prev) =>
          prev.map((p) => (p.id === peerId ? { ...p, rtcState: mapped } : p))
        );
      };

      if (shouldOffer) {
        pc.createOffer({ offerToReceiveAudio: true })
          .then((offer) => pc.setLocalDescription(offer).then(() => offer))
          .then((offer) =>
            sendWs({ type: 'rtc:signal', targetId: peerId, signal: { sdp: offer } })
          )
          .catch(() => undefined);
      }

      return pc;
    },
    [attachRemoteStream, sendWs]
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
        setError(String(msg.message || 'Unable to join room.'));
        setRoomNotice(null);
        setStatus('disconnected');
        stopVoiceCapture();
        return;
      }

      if (type === 'room:joined') {
        const code = String(msg.code || '');
        const myId = String(msg.selfId || '');
        const amHost = Boolean(msg.isHost);
        const wasAutoCreated = Boolean(msg.autoCreated);
        const initialPeers = Array.isArray(msg.peers) ? msg.peers : [];
        roomCodeRef.current = code;
        selfIdRef.current = myId;
        setRoomCode(code);
        setSelfId(myId);
        setIsHost(amHost);
        setMaxPlayers(Number(msg.maxPlayers) || 8);
        setError(null);
        setStatus('connected');
        saveRecentCode(code);

        if (initialPeers.length === 0) {
          setRoomNotice(
            wasAutoCreated
              ? `Opened room ${code} as Host — share this exact code so your squad joins the same room.`
              : `Hosting room ${code} — share this code for teammates to join.`
          );
        } else {
          setRoomNotice(
            `Joined room ${code} with ${initialPeers.length} teammate${initialPeers.length === 1 ? '' : 's'}.`
          );
        }

        const mapped: SquadPeer[] = initialPeers.map((p: Record<string, unknown>) => ({
          id: String(p.id),
          displayName: String(p.displayName || 'Player'),
          role: (p.role === 'Rusher' || p.role === 'Sniper' || p.role === 'Support' ? p.role : 'IGL') as SquadRole,
          isHost: Boolean(p.isHost),
          client: p.client === 'android' ? 'android' : 'web',
          muted: Boolean(p.muted),
          deafened: Boolean(p.deafened),
          speaking: Boolean(p.speaking),
          mode: String(p.mode || 'tournament'),
          joinedAt: Number(p.joinedAt) || Date.now(),
          volume: peerVolumesRef.current.get(String(p.id)) ?? 1,
          rtcState: 'connecting',
        }));
        setPeers(mapped);
        mapped.forEach((p) => {
          if (p.client !== 'android') createPeerConnection(p.id, true);
        });
        return;
      }

      if (type === 'peer:joined') {
        const p = msg.peer as Record<string, unknown> | undefined;
        if (!p || !p.id) return;
        const pid = String(p.id);
        const peerClient: 'web' | 'android' = p.client === 'android' ? 'android' : 'web';
        setPeers((prev) => {
          if (prev.some((x) => x.id === pid)) return prev;
          return [
            ...prev,
            {
              id: pid,
              displayName: String(p.displayName || 'Player'),
              role: (p.role === 'Rusher' || p.role === 'Sniper' || p.role === 'Support' ? p.role : 'IGL') as SquadRole,
              isHost: Boolean(p.isHost),
              client: peerClient,
              muted: Boolean(p.muted),
              deafened: Boolean(p.deafened),
              speaking: Boolean(p.speaking),
              mode: String(p.mode || 'tournament'),
              joinedAt: Number(p.joinedAt) || Date.now(),
              volume: peerVolumesRef.current.get(pid) ?? 1,
              rtcState: peerClient === 'android' ? 'connected' : 'connecting',
            },
          ];
        });
        if (peerClient !== 'android') createPeerConnection(pid, false);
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
        if (signal.sdp) {
          if (signal.sdp.type === 'offer' && pc.signalingState !== 'stable') {
            try {
              await pc.setLocalDescription({ type: 'rollback' });
            } catch {
              // Ignore rollback issues on older browsers.
            }
          }
          await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
          if (signal.sdp.type === 'offer') {
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            sendWs({ type: 'rtc:signal', targetId: fromId, signal: { sdp: answer } });
          }
        } else if (signal.candidate) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
          } catch {
            // Ignore late ICE candidate.
          }
        }
      }
    },
    [cleanupPeer, createPeerConnection, saveRecentCode, sendWs, stopVoiceCapture]
  );

  const connectAndEnterRoom = useCallback(
    (action: 'create' | 'join', targetCode?: string) => {
      const seq = ++connectSeqRef.current;
      const normalized = (targetCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);

      setError(null);
      setRoomNotice(null);
      setStatus('connecting');
      intentToStayRef.current = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }

      // Immediately clear previous room state so a closing socket can never reconnect to an old room
      cleanupAllPeers();
      setPeers([]);
      setIsHost(false);
      roomCodeRef.current = normalized.length >= 4 ? normalized : null;
      if (action === 'join' && normalized.length >= 4) {
        setRoomCode(normalized);
      } else {
        setRoomCode(null);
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
          // Ignore close failures.
        }
      }

      // Open signaling WebSocket immediately; prepare mic in parallel so joins feel instant!
      const ws = new WebSocket(getWsUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        if (wsRef.current !== ws || connectSeqRef.current !== seq) return;
        const payload: Record<string, unknown> = {
          type: action === 'create' ? 'room:create' : 'room:join',
          displayName: displayNameRef.current.trim() || 'Player',
          role: roleRef.current,
          client: 'web',
          muted: configRef.current.micMuted || deafenedRef.current,
          deafened: deafenedRef.current,
          mode: modeRef.current,
        };
        if (normalized.length >= 4) payload.code = normalized;
        ws.send(JSON.stringify(payload));
      };

      ws.onmessage = (event) => {
        if (wsRef.current !== ws || connectSeqRef.current !== seq) return;
        handleServerMessage(String(event.data));
      };
      ws.onerror = () => {
        if (wsRef.current !== ws || connectSeqRef.current !== seq) return;
        setError('Could not reach the voice server. Check your internet connection.');
      };
      ws.onclose = () => {
        if (wsRef.current !== ws || connectSeqRef.current !== seq) return;
        wsRef.current = null;
        cleanupAllPeers();
        const stayCode = roomCodeRef.current;
        if (intentToStayRef.current && stayCode) {
          setStatus('reconnecting');
          reconnectTimerRef.current = window.setTimeout(() => {
            if (intentToStayRef.current && roomCodeRef.current === stayCode) {
              connectAndEnterRoom('join', stayCode);
            }
          }, 2200);
        } else {
          setStatus('disconnected');
        }
      };

      // Capture mic asynchronously without blocking room join
      if (!processedStreamRef.current) {
        void prepareProcessedMic();
      }
    },
    [cleanupAllPeers, handleServerMessage, prepareProcessedMic]
  );

  const createRoom = useCallback(
    async (customCode?: string) => {
      const cleaned = (customCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
      if (customCode && cleaned.length > 0 && cleaned.length < 4) {
        setError('Custom host code must be 4–8 letters or numbers (or leave blank for random).');
        return;
      }
      connectAndEnterRoom('create', cleaned || undefined);
    },
    [connectAndEnterRoom]
  );

  const joinRoom = useCallback(
    async (code: string) => {
      const normalized = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
      if (normalized.length < 4) {
        setError('Enter a valid 4–8 character room code.');
        return;
      }
      connectAndEnterRoom('join', normalized);
    },
    [connectAndEnterRoom]
  );

  const leaveRoom = useCallback(() => {
    connectSeqRef.current++;
    intentToStayRef.current = false;
    roomCodeRef.current = null;
    selfIdRef.current = null;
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
        // Ignore close errors.
      }
    }
    cleanupAllPeers();
    stopVoiceCapture();
    setRoomCode(null);
    setSelfId(null);
    setIsHost(false);
    setRoomNotice(null);
    setPeers([]);
    setStatus('disconnected');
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
    setPeerVolume,
  };
}
