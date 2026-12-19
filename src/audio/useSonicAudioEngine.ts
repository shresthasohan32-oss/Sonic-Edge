import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppliedTrackSettings,
  AudioCapabilities,
  AudioConfig,
  DetectedDevice,
  NoiseSuppressionLevel,
  PerformanceSnapshot,
  SpatialChannel,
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

function getNoiseGateThresholdDb(level: NoiseSuppressionLevel, customThreshold?: number): number {
  if (level === 'off') return -100;
  if (typeof customThreshold === 'number' && Number.isFinite(customThreshold)) {
    return Math.max(-60, Math.min(-20, customThreshold));
  }
  switch (level) {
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
  const [limiterReductionDb, setLimiterReductionDb] = useState(0);
  const [playingTone, setPlayingTone] = useState<TestToneKind | null>(null);
  const [playingChannel, setPlayingChannel] = useState<SpatialChannel | null>(null);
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
  const footstepFilterRef = useRef<BiquadFilterNode | null>(null);
  const trebleFilterRef = useRef<BiquadFilterNode | null>(null);
  const voiceLowRef = useRef<BiquadFilterNode | null>(null);
  const voiceHighRef = useRef<BiquadFilterNode | null>(null);
  const micBoostRef = useRef<GainNode | null>(null);
  const compressorRef = useRef<DynamicsCompressorNode | null>(null);
  const limiterRef = useRef<DynamicsCompressorNode | null>(null);
  const gateGainRef = useRef<GainNode | null>(null);
  const pannerRef = useRef<StereoPannerNode | null>(null);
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

    // Adjustable rumble cut high-pass (40–250 Hz), clamped slightly higher in Tournament mode
    if (highPassRef.current) {
      const baseHp = Math.max(40, Math.min(250, cfg.highPassHz ?? 110));
      const hpFreq = active ? (cfg.tournamentVoice ? Math.max(baseHp, 135) : baseHp) : 10;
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

    // Footstep Clarity presence peaking filter centered at 4.2 kHz
    if (footstepFilterRef.current) {
      const fsDb = active ? ((cfg.footstepClarity ?? 65) / 100) * 6.0 : 0;
      footstepFilterRef.current.gain.setTargetAtTime(fsDb, now, 0.03);
    }

    // Voice Changer coloration filters (Normal / Deep / Sharp / Radio)
    if (voiceLowRef.current && voiceHighRef.current) {
      const mode = active ? (cfg.voiceChanger ?? 'normal') : 'normal';
      if (mode === 'deep') {
        voiceLowRef.current.type = 'lowshelf';
        voiceLowRef.current.frequency.setTargetAtTime(240, now, 0.03);
        voiceLowRef.current.gain.setTargetAtTime(8.5, now, 0.03);
        voiceHighRef.current.type = 'lowpass';
        voiceHighRef.current.frequency.setTargetAtTime(2800, now, 0.03);
        voiceHighRef.current.gain.setTargetAtTime(0, now, 0.03);
      } else if (mode === 'sharp') {
        voiceLowRef.current.type = 'highpass';
        voiceLowRef.current.frequency.setTargetAtTime(280, now, 0.03);
        voiceLowRef.current.gain.setTargetAtTime(0, now, 0.03);
        voiceHighRef.current.type = 'highshelf';
        voiceHighRef.current.frequency.setTargetAtTime(2600, now, 0.03);
        voiceHighRef.current.gain.setTargetAtTime(7.5, now, 0.03);
      } else if (mode === 'radio') {
        voiceLowRef.current.type = 'highpass';
        voiceLowRef.current.frequency.setTargetAtTime(520, now, 0.03);
        voiceLowRef.current.gain.setTargetAtTime(0, now, 0.03);
        voiceHighRef.current.type = 'lowpass';
        voiceHighRef.current.frequency.setTargetAtTime(2600, now, 0.03);
        voiceHighRef.current.gain.setTargetAtTime(0, now, 0.03);
      } else {
        voiceLowRef.current.type = 'lowshelf';
        voiceLowRef.current.frequency.setTargetAtTime(200, now, 0.03);
        voiceLowRef.current.gain.setTargetAtTime(0, now, 0.03);
        voiceHighRef.current.type = 'highshelf';
        voiceHighRef.current.frequency.setTargetAtTime(4000, now, 0.03);
        voiceHighRef.current.gain.setTargetAtTime(0, now, 0.03);
      }
    }

    // Mic Boost pre-gain (0 to +18 dB)
    if (micBoostRef.current) {
      const boostDb = active ? Math.max(0, Math.min(18, cfg.micBoostDb ?? 0)) : 0;
      micBoostRef.current.gain.setTargetAtTime(Math.pow(10, boostDb / 20), now, 0.025);
    }

    // Dynamics compressor acts as smooth AGC leveling
    if (compressorRef.current) {
      const compress = active && cfg.autoGainControl;
      compressorRef.current.threshold.setTargetAtTime(compress ? -22 : -4, now, 0.05);
      compressorRef.current.ratio.setTargetAtTime(compress ? 4 : 1.5, now, 0.05);
      compressorRef.current.knee.setTargetAtTime(compress ? 18 : 6, now, 0.05);
    }

    // Dedicated safety peak limiter (-1 dBFS ceiling, 20:1 ratio)
    if (limiterRef.current) {
      const limOn = active && (cfg.limiterEnabled ?? true);
      limiterRef.current.threshold.setTargetAtTime(limOn ? -1.5 : 0, now, 0.02);
      limiterRef.current.ratio.setTargetAtTime(limOn ? 20 : 1, now, 0.02);
      limiterRef.current.knee.setTargetAtTime(limOn ? 2 : 0, now, 0.02);
    }

    // Headphone stereo balance (-1 Left to +1 Right)
    if (pannerRef.current) {
      const bal = Math.max(-1, Math.min(1, cfg.headphoneBalance ?? 0));
      pannerRef.current.pan.setTargetAtTime(bal, now, 0.03);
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

      const footstep = ctx.createBiquadFilter();
      footstep.type = 'peaking';
      footstep.frequency.value = 4200;
      footstep.Q.value = 1.1;

      const treble = ctx.createBiquadFilter();
      treble.type = 'highshelf';
      treble.frequency.value = 5200;

      const voiceLow = ctx.createBiquadFilter();
      voiceLow.type = 'lowshelf';
      voiceLow.frequency.value = 200;

      const voiceHigh = ctx.createBiquadFilter();
      voiceHigh.type = 'highshelf';
      voiceHigh.frequency.value = 4000;

      const micBoost = ctx.createGain();
      micBoost.gain.value = 1;

      const comp = ctx.createDynamicsCompressor();
      comp.attack.value = 0.008;
      comp.release.value = 0.14;

      const limiter = ctx.createDynamicsCompressor();
      limiter.attack.value = 0.002;
      limiter.release.value = 0.06;
      limiter.threshold.value = -1.5;
      limiter.ratio.value = 20;

      const gate = ctx.createGain();
      gate.gain.value = 1;

      const panner = ctx.createStereoPanner();
      panner.pan.value = 0;

      const outGain = ctx.createGain();
      outGain.gain.value = 1;

      const monGain = ctx.createGain();
      monGain.gain.value = 0;

      const toneGain = ctx.createGain();
      toneGain.gain.value = 0.25;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.75;

      // Processing bus: HP -> EQ -> Clarity -> Footstep -> VoiceFX -> Boost -> Comp -> Limiter -> Gate -> Analyser
      hp.connect(bass);
      bass.connect(mid);
      mid.connect(clarity);
      clarity.connect(footstep);
      footstep.connect(treble);
      treble.connect(voiceLow);
      voiceLow.connect(voiceHigh);
      voiceHigh.connect(micBoost);
      micBoost.connect(comp);
      comp.connect(limiter);
      limiter.connect(gate);
      gate.connect(analyser);

      // Optional mic monitor loopback (OFF by default to prevent echo/feedback)
      gate.connect(monGain);
      monGain.connect(panner);
      panner.connect(outGain);

      // Test tones enter the EQ bus so users hear real EQ changes
      toneGain.connect(bass);
      outGain.connect(ctx.destination);

      highPassRef.current = hp;
      bassFilterRef.current = bass;
      midFilterRef.current = mid;
      clarityFilterRef.current = clarity;
      footstepFilterRef.current = footstep;
      trebleFilterRef.current = treble;
      voiceLowRef.current = voiceLow;
      voiceHighRef.current = voiceHigh;
      micBoostRef.current = micBoost;
      compressorRef.current = comp;
      limiterRef.current = limiter;
      gateGainRef.current = gate;
      pannerRef.current = panner;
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
            const threshDb = getNoiseGateThresholdDb(cfg.noiseSuppression, cfg.gateThresholdDb);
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
          setLimiterReductionDb(
            limiterRef.current ? Number(Math.abs(limiterRef.current.reduction).toFixed(1)) : 0
          );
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
      const eqFootstep = ctx.createBiquadFilter();
      eqFootstep.type = 'peaking';
      eqFootstep.frequency.value = 4200;
      eqFootstep.Q.value = 1.1;
      const eqTreble = ctx.createBiquadFilter();
      eqTreble.type = 'highshelf';
      eqTreble.frequency.value = 5200;
      const tonePan = ctx.createStereoPanner();

      const cfg = configRef.current;
      eqBass.gain.value = cfg.masterEnabled ? cfg.eq.bass : 0;
      eqMid.gain.value = cfg.masterEnabled ? cfg.eq.mid : 0;
      eqFootstep.gain.value = cfg.masterEnabled ? ((cfg.footstepClarity ?? 65) / 100) * 6.0 : 0;
      eqTreble.gain.value = cfg.masterEnabled ? cfg.eq.treble : 0;
      tonePan.pan.value = Math.max(-1, Math.min(1, cfg.headphoneBalance ?? 0));

      const masterToneGain = ctx.createGain();
      masterToneGain.gain.value = 0.22 * Math.pow(10, Math.max(-6, Math.min(3, cfg.outputGainDb)) / 20);

      masterToneGain.connect(eqBass);
      eqBass.connect(eqMid);
      eqMid.connect(eqFootstep);
      eqFootstep.connect(eqTreble);
      eqTreble.connect(tonePan);
      tonePan.connect(ctx.destination);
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
          eqFootstep.disconnect();
          eqTreble.disconnect();
          tonePan.disconnect();
          masterToneGain.disconnect();
        } catch {
          // Ignore.
        }
      }, 3250);
    },
    [ensureAudioContext, playingTone, stopTestTone]
  );

  const playDirectionalChime = useCallback(
    async (channel: SpatialChannel) => {
      const ctx = await ensureAudioContext();
      const cfg = configRef.current;
      const widthScale = Math.max(0, Math.min(1.5, (cfg.stereoWidth ?? 100) / 100));
      const basePan = channel === 'left' ? -1 : channel === 'right' ? 1 : 0;
      const finalPan = Math.max(
        -1,
        Math.min(1, basePan * Math.min(1, widthScale) + (cfg.headphoneBalance ?? 0) * 0.35)
      );

      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      const freq = channel === 'left' ? 440 : channel === 'right' ? 660 : 523.25;
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.25, now + 0.16);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.24, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);

      const pan = ctx.createStereoPanner();
      pan.pan.value = finalPan;

      osc.connect(gain);
      gain.connect(pan);
      pan.connect(ctx.destination);

      setPlayingChannel(channel);
      osc.start(now);
      osc.stop(now + 0.42);
      window.setTimeout(() => {
        setPlayingChannel((curr) => (curr === channel ? null : curr));
        try {
          osc.disconnect();
          gain.disconnect();
          pan.disconnect();
        } catch {
          // Ignore.
        }
      }, 450);
    },
    [ensureAudioContext]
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
    limiterReductionDb,
    playingTone,
    playingChannel,
    perf,
    analyserRef,
    startMic,
    stopMic,
    playTestTone,
    playDirectionalChime,
    stopTestTone,
    refreshDevices,
    queryMicPermission,
  };
}
