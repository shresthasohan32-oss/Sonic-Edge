import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppliedTrackSettings,
  AudioCapabilities,
  AudioConfig,
  DetectedDevice,
  NoiseSuppressionLevel,
  PerformanceSnapshot,
} from '../types/sonic';

interface ChromiumMemoryInfo {
  usedJSHeapSize: number;
  totalJSHeapSize: number;
  jsHeapSizeLimit: number;
}

interface ExtendedPerformance extends Performance {
  memory?: ChromiumMemoryInfo;
}

export type TestToneKind = 'footsteps' | 'voice' | 'chord';

function classifyConnection(label: string): DetectedDevice['connectionType'] {
  const lower = label.toLowerCase();
  if (
    lower.includes('bluetooth') ||
    lower.includes('airpods') ||
    lower.includes('buds') ||
    lower.includes('hands-free') ||
    lower.includes('bt ')
  ) {
    return 'bluetooth';
  }
  if (lower.includes('usb') || lower.includes('dac') || lower.includes('dongle')) {
    return 'usb';
  }
  if (
    lower.includes('wired') ||
    lower.includes('3.5') ||
    lower.includes('headset') ||
    lower.includes('headphone') ||
    lower.includes('earphone')
  ) {
    return 'wired';
  }
  if (
    lower.includes('built-in') ||
    lower.includes('internal') ||
    lower.includes('speaker') ||
    lower.includes('microphone array') ||
    lower.includes('default')
  ) {
    return 'builtin';
  }
  return 'unknown';
}

function getNoiseGateThresholdDb(level: NoiseSuppressionLevel): number {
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

export function detectAudioCapabilities(): AudioCapabilities {
  const mediaDevicesSupported =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  const supported =
    mediaDevicesSupported && navigator.mediaDevices.getSupportedConstraints
      ? navigator.mediaDevices.getSupportedConstraints()
      : {};
  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext
      : undefined;

  const nav = navigator as Navigator & { deviceMemory?: number };

  return {
    echoCancellation: Boolean(supported.echoCancellation),
    noiseSuppression: Boolean(supported.noiseSuppression),
    autoGainControl: Boolean(supported.autoGainControl),
    audioContextSupported: Boolean(AudioCtx),
    mediaDevicesSupported,
    permissionsApiSupported: typeof navigator !== 'undefined' && 'permissions' in navigator,
    deviceMemoryGb: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    hardwareConcurrency:
      typeof navigator.hardwareConcurrency === 'number'
        ? navigator.hardwareConcurrency
        : null,
  };
}

export function useSonicAudioEngine(config: AudioConfig) {
  const configRef = useRef<AudioConfig>(config);
  configRef.current = config;

  const [capabilities] = useState<AudioCapabilities>(() => detectAudioCapabilities());
  const [devices, setDevices] = useState<DetectedDevice[]>([]);
  const [micPermission, setMicPermission] = useState<PermissionState | 'unknown'>('unknown');
  const [isMicActive, setIsMicActive] = useState(false);
  const [isStartingMic, setIsStartingMic] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [appliedSettings, setAppliedSettings] = useState<AppliedTrackSettings>({});
  const [levelDb, setLevelDb] = useState(-60);
  const [peakDb, setPeakDb] = useState(-60);
  const [isClipping, setIsClipping] = useState(false);
  const [gateAttenuating, setGateAttenuating] = useState(false);
  const [playingTone, setPlayingTone] = useState<TestToneKind | null>(null);
  const [perf, setPerf] = useState<PerformanceSnapshot>({
    audioState: 'idle',
    sampleRateHz: null,
    baseLatencyMs: null,
    outputLatencyMs: null,
    activeDspNodes: 0,
    jsHeapUsedMb: null,
    jsHeapTotalMb: null,
    jsHeapLimitMb: null,
  });

  // Persistent AudioContext & DSP nodes
  const audioCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const highPassRef = useRef<BiquadFilterNode | null>(null);
  const bassFilterRef = useRef<BiquadFilterNode | null>(null);
  const midFilterRef = useRef<BiquadFilterNode | null>(null);
  const clarityFilterRef = useRef<BiquadFilterNode | null>(null);
  const trebleFilterRef = useRef<BiquadFilterNode | null>(null);
  const compressorRef = useRef<DynamicsCompressorNode | null>(null);
  const gateGainRef = useRef<GainNode | null>(null);
  const monitorGainRef = useRef<GainNode | null>(null);
  const toneGainRef = useRef<GainNode | null>(null);
  const outputGainRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const timeDomainRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  const toneTimerRef = useRef<number | null>(null);
  const toneOscsRef = useRef<AudioScheduledSourceNode[]>([]);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const mapped: DetectedDevice[] = list
        .filter((d) => d.kind === 'audioinput' || d.kind === 'audiooutput')
        .map((d, idx) => ({
          deviceId: d.deviceId || `${d.kind}-${idx}`,
          kind: d.kind,
          label:
            d.label ||
            (d.kind === 'audioinput'
              ? `Microphone ${idx + 1} (grant mic permission for name)`
              : `Audio Output ${idx + 1}`),
          connectionType: d.label ? classifyConnection(d.label) : 'unknown',
        }));
      setDevices(mapped);
    } catch {
      // Ignore permission/sandbox device enumeration errors cleanly.
    }
  }, []);

  const queryMicPermission = useCallback(async () => {
    if (!navigator.permissions?.query) return;
    try {
      const status = await navigator.permissions.query({
        name: 'microphone' as PermissionName,
      });
      setMicPermission(status.state);
      status.onchange = () => setMicPermission(status.state);
    } catch {
      setMicPermission('unknown');
    }
  }, []);

  useEffect(() => {
    refreshDevices();
    queryMicPermission();
    const handleChange = () => refreshDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', handleChange);
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', handleChange);
    };
  }, [refreshDevices, queryMicPermission]);

  const applyDspParams = useCallback((cfg: AudioConfig) => {
    const ctx = audioCtxRef.current;
    if (!ctx) return;
    const now = ctx.currentTime;
    const active = cfg.masterEnabled;

    // Rumble cut high-pass: stronger in Tournament Voice mode
    if (highPassRef.current) {
      const hpFreq = active ? (cfg.tournamentVoice ? 135 : 85) : 10;
      highPassRef.current.frequency.setTargetAtTime(hpFreq, now, 0.03);
    }

    // 3-band EQ
    if (bassFilterRef.current) {
      bassFilterRef.current.gain.setTargetAtTime(active ? cfg.eq.bass : 0, now, 0.03);
    }
    if (midFilterRef.current) {
      midFilterRef.current.gain.setTargetAtTime(active ? cfg.eq.mid : 0, now, 0.03);
    }
    if (trebleFilterRef.current) {
      trebleFilterRef.current.gain.setTargetAtTime(active ? cfg.eq.treble : 0, now, 0.03);
    }

    // Voice Clarity peaking filter centered at 2.8 kHz
    if (clarityFilterRef.current) {
      const boostDb = active
        ? (cfg.voiceClarity / 100) * (cfg.tournamentVoice ? 5.5 : 3.5)
        : 0;
      clarityFilterRef.current.gain.setTargetAtTime(boostDb, now, 0.03);
    }

    // Dynamics compressor acts as smooth AGC / safety limiter
    if (compressorRef.current) {
      const compress = active && cfg.autoGainControl;
      compressorRef.current.threshold.setTargetAtTime(compress ? -22 : -4, now, 0.05);
      compressorRef.current.ratio.setTargetAtTime(compress ? 4 : 1.5, now, 0.05);
      compressorRef.current.knee.setTargetAtTime(compress ? 18 : 6, now, 0.05);
    }

    // Safe output gain cap (-6 to +3 dB)
    if (outputGainRef.current) {
      const safeDb = Math.max(-6, Math.min(3, active ? cfg.outputGainDb : 0));
      const linear = Math.pow(10, safeDb / 20);
      outputGainRef.current.gain.setTargetAtTime(linear, now, 0.03);
    }

    // Monitor loopback gain (muted when micMuted or disabled)
    if (monitorGainRef.current) {
      const monGain = active && cfg.monitorLoopback && !cfg.micMuted ? 0.65 : 0;
      monitorGainRef.current.gain.setTargetAtTime(monGain, now, 0.02);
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

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 110;
      hp.Q.value = 0.707;

      const bass = ctx.createBiquadFilter();
      bass.type = 'lowshelf';
      bass.frequency.value = 160;

      const mid = ctx.createBiquadFilter();
      mid.type = 'peaking';
      mid.frequency.value = 1100;
      mid.Q.value = 1.0;

      const clarity = ctx.createBiquadFilter();
      clarity.type = 'peaking';
      clarity.frequency.value = 2800;
      clarity.Q.value = 1.35;

      const treble = ctx.createBiquadFilter();
      treble.type = 'highshelf';
      treble.frequency.value = 5200;

      const comp = ctx.createDynamicsCompressor();
      comp.attack.value = 0.008;
      comp.release.value = 0.14;

      const gate = ctx.createGain();
      gate.gain.value = 1;

      const outGain = ctx.createGain();
      outGain.gain.value = 1;

      const monGain = ctx.createGain();
      monGain.gain.value = 0;

      const toneGain = ctx.createGain();
      toneGain.gain.value = 0.25;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.75;

      // Processing bus: Filters -> Compressor -> Gate -> Analyser
      hp.connect(bass);
      bass.connect(mid);
      mid.connect(clarity);
      clarity.connect(treble);
      treble.connect(comp);
      comp.connect(gate);
      gate.connect(analyser);

      // Optional mic monitor loopback (OFF by default to prevent echo/feedback)
      gate.connect(monGain);
      monGain.connect(outGain);

      // Test tones enter the EQ bus so users hear real EQ changes
      toneGain.connect(bass);
      // Direct tone path to speakers via output gain when mic is closed
      toneGain.connect(outGain);
      outGain.connect(ctx.destination);

      highPassRef.current = hp;
      bassFilterRef.current = bass;
      midFilterRef.current = mid;
      clarityFilterRef.current = clarity;
      trebleFilterRef.current = treble;
      compressorRef.current = comp;
      gateGainRef.current = gate;
      monitorGainRef.current = monGain;
      toneGainRef.current = toneGain;
      outputGainRef.current = outGain;
      analyserRef.current = analyser;
      timeDomainRef.current = new Float32Array(
        new ArrayBuffer(analyser.fftSize * Float32Array.BYTES_PER_ELEMENT)
      );
    }

    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    applyDspParams(configRef.current);
    return ctx;
  }, [applyDspParams]);

  // Keep DSP parameters synchronized whenever config changes
  useEffect(() => {
    applyDspParams(config);
    // Also update live mic track constraints if stream is open
    const track = streamRef.current?.getAudioTracks?.()[0];
    if (track && isMicActive) {
      const wantsNs = config.masterEnabled && config.noiseSuppression !== 'off';
      const wantsEc = config.masterEnabled && config.echoCancellation;
      const wantsAgc = config.masterEnabled && config.autoGainControl;
      track
        .applyConstraints({
          echoCancellation: wantsEc,
          noiseSuppression: wantsNs,
          autoGainControl: wantsAgc,
        })
        .then(() => {
          const settings = track.getSettings();
          setAppliedSettings({
            echoCancellation:
              typeof settings.echoCancellation === 'boolean'
                ? settings.echoCancellation
                : settings.echoCancellation
                ? true
                : undefined,
            noiseSuppression: settings.noiseSuppression,
            autoGainControl: settings.autoGainControl,
            sampleRate: settings.sampleRate,
            channelCount: settings.channelCount,
          });
        })
        .catch(() => {
          // Some browsers refuse live constraint updates without reopening the stream.
        });
    }
  }, [config, applyDspParams, isMicActive]);

  // Lightweight live meter loop (runs only when mic or test tone is active!)
  useEffect(() => {
    if (!isMicActive && !playingTone) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      setLevelDb(-60);
      setIsClipping(false);
      setGateAttenuating(false);
      return;
    }

    let lastMeterUpdate = 0;
    let peakHold = -60;

    const tick = (ts: number) => {
      const analyser = analyserRef.current;
      const buf = timeDomainRef.current;
      const ctx = audioCtxRef.current;

      if (analyser && buf && ctx) {
        analyser.getFloatTimeDomainData(buf);
        let sumSq = 0;
        let maxAbs = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = buf[i];
          sumSq += v * v;
          const a = Math.abs(v);
          if (a > maxAbs) maxAbs = a;
        }
        const rms = Math.sqrt(sumSq / buf.length);
        const db = rms > 0.00001 ? Math.max(-60, Math.min(0, 20 * Math.log10(rms))) : -60;
        const maxDb =
          maxAbs > 0.00001 ? Math.max(-60, Math.min(0, 20 * Math.log10(maxAbs))) : -60;

        // Apply real-time adaptive noise gate shaping on mic stream
        const cfg = configRef.current;
        if (gateGainRef.current && isMicActive) {
          if (cfg.micMuted) {
            gateGainRef.current.gain.setTargetAtTime(0, ctx.currentTime, 0.015);
            setGateAttenuating(true);
          } else if (cfg.masterEnabled && cfg.noiseSuppression !== 'off') {
            const threshDb = getNoiseGateThresholdDb(cfg.noiseSuppression);
            const shouldGate = db < threshDb;
            const target = shouldGate ? 0.14 : 1.0;
            gateGainRef.current.gain.setTargetAtTime(
              target,
              ctx.currentTime,
              shouldGate ? 0.09 : 0.015
            );
            setGateAttenuating(shouldGate);
          } else {
            gateGainRef.current.gain.setTargetAtTime(1.0, ctx.currentTime, 0.02);
            setGateAttenuating(false);
          }
        }

        // Throttle React state updates to ~20 Hz so UI stays whisper-light
        if (ts - lastMeterUpdate > 50) {
          lastMeterUpdate = ts;
          peakHold = Math.max(maxDb, peakHold - 1.4);
          setLevelDb(db);
          setPeakDb(peakHold);
          setIsClipping(maxAbs >= 0.96);
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [isMicActive, playingTone]);

  // Periodically snapshot ONLY real measurable browser telemetry
  useEffect(() => {
    const updatePerf = () => {
      const ctx = audioCtxRef.current;
      const mem = (performance as ExtendedPerformance).memory;
      const activeNodes = ctx ? (isMicActive ? 10 : playingTone ? 6 : 0) : 0;
      const extCtx = ctx as (AudioContext & { outputLatency?: number }) | null;

      setPerf({
        audioState: ctx ? ctx.state : 'idle',
        sampleRateHz: ctx ? ctx.sampleRate : null,
        baseLatencyMs:
          ctx && typeof ctx.baseLatency === 'number'
            ? Number((ctx.baseLatency * 1000).toFixed(1))
            : null,
        outputLatencyMs:
          extCtx && typeof extCtx.outputLatency === 'number' && extCtx.outputLatency > 0
            ? Number((extCtx.outputLatency * 1000).toFixed(1))
            : null,
        activeDspNodes: activeNodes,
        jsHeapUsedMb: mem ? Number((mem.usedJSHeapSize / (1024 * 1024)).toFixed(1)) : null,
        jsHeapTotalMb: mem
          ? Number((mem.totalJSHeapSize / (1024 * 1024)).toFixed(1))
          : null,
        jsHeapLimitMb: mem
          ? Number((mem.jsHeapSizeLimit / (1024 * 1024)).toFixed(0))
          : null,
      });
    };

    updatePerf();
    if (!isMicActive && !playingTone) return;
    const id = window.setInterval(updatePerf, 2000);
    return () => window.clearInterval(id);
  }, [isMicActive, playingTone]);

  const stopMic = useCallback(() => {
    if (sourceRef.current) {
      try {
        sourceRef.current.disconnect();
      } catch {
        // Ignore disconnect error.
      }
      sourceRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setIsMicActive(false);
    setGateAttenuating(false);
    setPeakDb(-60);
    setIsClipping(false);
  }, []);

  const startMic = useCallback(async () => {
    if (!capabilities.mediaDevicesSupported || !capabilities.audioContextSupported) {
      setMicError('This browser does not expose Web Audio microphone APIs.');
      return;
    }
    setIsStartingMic(true);
    setMicError(null);
    try {
      const cfg = configRef.current;
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: cfg.masterEnabled && cfg.echoCancellation,
          noiseSuppression: cfg.masterEnabled && cfg.noiseSuppression !== 'off',
          autoGainControl: cfg.masterEnabled && cfg.autoGainControl,
          channelCount: 1,
        },
        video: false,
      });

      const ctx = await ensureAudioContext();
      stopMic();
      streamRef.current = stream;

      const source = ctx.createMediaStreamSource(stream);
      sourceRef.current = source;
      if (highPassRef.current) {
        source.connect(highPassRef.current);
      }

      const track = stream.getAudioTracks()[0];
      if (track) {
        const s = track.getSettings();
        setAppliedSettings({
          echoCancellation:
            typeof s.echoCancellation === 'boolean'
              ? s.echoCancellation
              : s.echoCancellation
              ? true
              : undefined,
          noiseSuppression: s.noiseSuppression,
          autoGainControl: s.autoGainControl,
          sampleRate: s.sampleRate,
          channelCount: s.channelCount,
        });
        track.onended = () => {
          stopMic();
        };
      }

      setMicPermission('granted');
      setIsMicActive(true);
      await refreshDevices();
    } catch (err) {
      const e = err as DOMException;
      if (e?.name === 'NotAllowedError' || e?.name === 'PermissionDeniedError') {
        setMicPermission('denied');
        setMicError(
          'Microphone permission was denied. Enable microphone access in your browser site settings to run live tests.'
        );
      } else if (e?.name === 'NotFoundError') {
        setMicError('No microphone input device was found on this system.');
      } else {
        setMicError(`Could not open microphone: ${e?.message || 'Unknown error'}`);
      }
    } finally {
      setIsStartingMic(false);
    }
  }, [capabilities, ensureAudioContext, refreshDevices, stopMic]);

  const stopTestTone = useCallback(() => {
    if (toneTimerRef.current !== null) {
      window.clearTimeout(toneTimerRef.current);
      toneTimerRef.current = null;
    }
    toneOscsRef.current.forEach((node) => {
      try {
        node.stop();
        node.disconnect();
      } catch {
        // Already stopped.
      }
    });
    toneOscsRef.current = [];
    setPlayingTone(null);
  }, []);

  const playTestTone = useCallback(
    async (kind: TestToneKind) => {
      if (playingTone === kind) {
        stopTestTone();
        return;
      }
      stopTestTone();
      const ctx = await ensureAudioContext();
      if (!toneGainRef.current || !bassFilterRef.current) return;

      // Disconnect direct tone bypass and route strictly through EQ chain for authentic A/B listening
      try {
        toneGainRef.current.disconnect();
      } catch {
        // Ignore.
      }
      const eqBass = ctx.createBiquadFilter();
      eqBass.type = 'lowshelf';
      eqBass.frequency.value = 160;
      const eqMid = ctx.createBiquadFilter();
      eqMid.type = 'peaking';
      eqMid.frequency.value = 1100;
      eqMid.Q.value = 1.0;
      const eqTreble = ctx.createBiquadFilter();
      eqTreble.type = 'highshelf';
      eqTreble.frequency.value = 5200;

      const cfg = configRef.current;
      eqBass.gain.value = cfg.masterEnabled ? cfg.eq.bass : 0;
      eqMid.gain.value = cfg.masterEnabled ? cfg.eq.mid : 0;
      eqTreble.gain.value = cfg.masterEnabled ? cfg.eq.treble : 0;

      const masterToneGain = ctx.createGain();
      masterToneGain.gain.value = 0.22;

      masterToneGain.connect(eqBass);
      eqBass.connect(eqMid);
      eqMid.connect(eqTreble);
      eqTreble.connect(ctx.destination);
      if (analyserRef.current) {
        eqTreble.connect(analyserRef.current);
      }

      const nodes: AudioScheduledSourceNode[] = [];
      const now = ctx.currentTime;

      if (kind === 'footsteps') {
        // Short percussive filtered noise bursts mimicking competitive footstep cues
        const length = Math.floor(ctx.sampleRate * 3.2);
        const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
        const data = buffer.getChannelData(0);
        const stepOffsets = [0.05, 0.55, 1.05, 1.55, 2.05, 2.55];
        for (const offset of stepOffsets) {
          const start = Math.floor(offset * ctx.sampleRate);
          const burstLen = Math.floor(0.08 * ctx.sampleRate);
          for (let i = 0; i < burstLen && start + i < length; i++) {
            const env = Math.exp(-i / (burstLen * 0.25));
            const noise = Math.random() * 2 - 1;
            const thud = Math.sin((i / ctx.sampleRate) * Math.PI * 2 * 140) * 0.5;
            data[start + i] += (noise * 0.65 + thud) * env * 0.85;
          }
        }
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(masterToneGain);
        src.start(now);
        nodes.push(src);
      } else if (kind === 'voice') {
        // Formant-weighted mid-band sweep simulating speech range (180 Hz – 3.4 kHz)
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(190, now);
        osc.frequency.exponentialRampToValueAtTime(320, now + 0.6);
        osc.frequency.exponentialRampToValueAtTime(220, now + 1.4);
        osc.frequency.exponentialRampToValueAtTime(420, now + 2.2);
        osc.frequency.exponentialRampToValueAtTime(185, now + 3.0);

        const formant = ctx.createBiquadFilter();
        formant.type = 'bandpass';
        formant.frequency.value = 1650;
        formant.Q.value = 1.4;

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.001, now);
        env.gain.linearRampToValueAtTime(0.75, now + 0.12);
        env.gain.setValueAtTime(0.65, now + 2.75);
        env.gain.exponentialRampToValueAtTime(0.001, now + 3.15);

        osc.connect(formant);
        formant.connect(env);
        env.connect(masterToneGain);
        osc.start(now);
        osc.stop(now + 3.2);
        nodes.push(osc);
      } else {
        // Clean warm reference triad (bass + mid + sparkle) to audition Bass/Mid/Treble EQ
        const freqs = [110, 220, 440, 880, 1760];
        freqs.forEach((f, idx) => {
          const osc = ctx.createOscillator();
          osc.type = idx === 0 ? 'triangle' : 'sine';
          osc.frequency.value = f;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.001, now);
          g.gain.linearRampToValueAtTime(0.24 / (idx * 0.45 + 1), now + 0.15);
          g.gain.setValueAtTime(0.2 / (idx * 0.45 + 1), now + 2.6);
          g.gain.exponentialRampToValueAtTime(0.001, now + 3.15);
          osc.connect(g);
          g.connect(masterToneGain);
          osc.start(now);
          osc.stop(now + 3.2);
          nodes.push(osc);
        });
      }

      toneOscsRef.current = nodes;
      setPlayingTone(kind);

      // Cleanly close tone indicator after playback finishes
      toneTimerRef.current = window.setTimeout(() => {
        setPlayingTone(null);
        toneOscsRef.current = [];
        try {
          eqBass.disconnect();
          eqMid.disconnect();
          eqTreble.disconnect();
          masterToneGain.disconnect();
        } catch {
          // Ignore.
        }
      }, 3250);
    },
    [ensureAudioContext, playingTone, stopTestTone]
  );

  // Release all audio hardware cleanly on unmount
  useEffect(() => {
    return () => {
      stopTestTone();
      stopMic();
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => undefined);
        audioCtxRef.current = null;
      }
    };
  }, [stopMic, stopTestTone]);

  return {
    capabilities,
    devices,
    micPermission,
    isMicActive,
    isStartingMic,
    micError,
    appliedSettings,
    levelDb,
    peakDb,
    isClipping,
    gateAttenuating,
    playingTone,
    perf,
    analyserRef,
    startMic,
    stopMic,
    playTestTone,
    stopTestTone,
    refreshDevices,
    queryMicPermission,
  };
}
