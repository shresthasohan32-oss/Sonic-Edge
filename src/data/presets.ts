import type {
  AudioConfig,
  EqBands,
  EqPresetDef,
  EqPresetId,
  GamingModePreset,
  OemCompatRow,
} from '../types/sonic';

export const DEFAULT_AUDIO_CONFIG: AudioConfig = {
  masterEnabled: true,
  micMuted: false,
  noiseSuppression: 'high',
  echoCancellation: true,
  autoGainControl: true,
  voiceClarity: 75,
  tournamentVoice: true,
  monitorLoopback: false,
  eqPreset: 'gaming',
  eq: { bass: -1, mid: 3, treble: 4 },
  outputGainDb: 0,
};

export const EQ_PRESETS: EqPresetDef[] = [
  {
    id: 'gaming',
    name: 'Gaming',
    description: 'Tightens low rumble and lifts mid-high cues for positional clarity.',
    bands: { bass: -1, mid: 3, treble: 4 },
  },
  {
    id: 'footsteps',
    name: 'Footsteps',
    description: 'Cuts sub-bass masking and highlights upper-mid movement transients.',
    bands: { bass: -4, mid: 2, treble: 6 },
  },
  {
    id: 'balanced',
    name: 'Balanced',
    description: 'Neutral flat response without tonal coloration.',
    bands: { bass: 0, mid: 0, treble: 0 },
  },
  {
    id: 'voiceFocus',
    name: 'Voice Focus',
    description: 'Centers energy in the 1 kHz–4 kHz speech intelligibility band.',
    bands: { bass: -5, mid: 5, treble: 2 },
  },
  {
    id: 'music',
    name: 'Music',
    description: 'Gentle warm low-end lift and crisp air for casual playback.',
    bands: { bass: 3, mid: 0, treble: 2 },
  },
];

export const EQ_PRESET_MAP: Record<EqPresetId, EqBands> = EQ_PRESETS.reduce(
  (acc, item) => {
    acc[item.id] = item.bands;
    return acc;
  },
  {} as Record<EqPresetId, EqBands>
);

export const GAMING_MODES: GamingModePreset[] = [
  {
    id: 'tournament',
    name: 'Tournament',
    tagline: 'LAN crowd & mic bleed control',
    description:
      'Prioritizes aggressive noise gating, hardware echo cancellation, and speech presence for crowded team booths.',
    config: {
      noiseSuppression: 'high',
      echoCancellation: true,
      autoGainControl: true,
      voiceClarity: 85,
      tournamentVoice: true,
      eqPreset: 'voiceFocus',
      eq: EQ_PRESET_MAP.voiceFocus,
    },
  },
  {
    id: 'headphone',
    name: 'Headphone',
    tagline: 'Directional cue clarity',
    description:
      'Applies footsteps-tuned EQ while keeping microphone processing moderate for wired or Bluetooth headsets.',
    config: {
      noiseSuppression: 'medium',
      echoCancellation: true,
      autoGainControl: false,
      voiceClarity: 55,
      tournamentVoice: false,
      eqPreset: 'footsteps',
      eq: EQ_PRESET_MAP.footsteps,
    },
  },
  {
    id: 'lowResource',
    name: 'Low Resource',
    tagline: 'Minimal DSP overhead',
    description:
      'Disables extra voice peaking and flattens EQ bands to preserve frame pacing and memory on entry devices.',
    config: {
      noiseSuppression: 'low',
      echoCancellation: true,
      autoGainControl: false,
      voiceClarity: 0,
      tournamentVoice: false,
      eqPreset: 'balanced',
      eq: EQ_PRESET_MAP.balanced,
    },
  },
  {
    id: 'voiceFocus',
    name: 'Voice Focus',
    tagline: 'Callout intelligibility first',
    description:
      'High-passes room hum, boosts 2.8 kHz vocal clarity, and trims distracting bass so teammates catch short calls.',
    config: {
      noiseSuppression: 'auto',
      echoCancellation: true,
      autoGainControl: true,
      voiceClarity: 90,
      tournamentVoice: true,
      eqPreset: 'voiceFocus',
      eq: EQ_PRESET_MAP.voiceFocus,
    },
  },
  {
    id: 'balanced',
    name: 'Balanced',
    tagline: 'Natural everyday tuning',
    description:
      'Moderate noise control paired with light gaming EQ for natural tone during long casual or ranked sessions.',
    config: {
      noiseSuppression: 'medium',
      echoCancellation: true,
      autoGainControl: true,
      voiceClarity: 40,
      tournamentVoice: false,
      eqPreset: 'gaming',
      eq: EQ_PRESET_MAP.gaming,
    },
  },
  {
    id: 'custom',
    name: 'Custom',
    tagline: 'Manual studio settings',
    description:
      'Automatically activates whenever you dial custom EQ gains, noise suppression, or clarity sliders.',
    config: {},
  },
];

export const OEM_COMPAT_MATRIX: OemCompatRow[] = [
  {
    brand: 'Infinix',
    deviceFocus: 'Infinix GT 20 Pro (XOS / Dimensity 8200 Ultimate)',
    androidVersions: 'Android 14 / 15',
    aec: 'hardware',
    ns: 'varies',
    eq: 'supported',
    overlayNotes:
      'Allow Display Over Other Apps and exclude from XOS Game Mode battery killer so the overlay stays responsive.',
  },
  {
    brand: 'Xiaomi / POCO',
    deviceFocus: 'HyperOS / MIUI gaming series',
    androidVersions: 'Android 12 – 15',
    aec: 'hardware',
    ns: 'varies',
    eq: 'supported',
    overlayNotes:
      'MIUI/HyperOS enforces an extra "Display pop-up windows while running in background" toggle alongside overlay permission.',
  },
  {
    brand: 'Samsung',
    deviceFocus: 'One UI Galaxy S / A / M series',
    androidVersions: 'Android 12 – 15',
    aec: 'hardware',
    ns: 'hardware',
    eq: 'supported',
    overlayNotes:
      'Reliable AudioEffect session descriptors; keep Game Booster priority mode from force-stopping foreground audio service.',
  },
  {
    brand: 'Realme / OPPO',
    deviceFocus: 'Realme UI / ColorOS',
    androidVersions: 'Android 12 – 15',
    aec: 'varies',
    ns: 'varies',
    eq: 'supported',
    overlayNotes:
      'Some MediaTek builds skip dedicated hardware NS; fallback gracefully to software gate and show live descriptor status.',
  },
];

export const ANDROID_VERIFICATION_CHECKLIST: string[] = [
  'App launch and clean cold initialization under 600 ms',
  'Runtime microphone permission request & graceful denial UI',
  'Microphone test with live RMS meter and feedback warning',
  'AudioEffect availability check (AEC / NS / AGC descriptors)',
  'Wired 3.5 mm / USB-C earphone detection via AudioDeviceCallback',
  'Bluetooth earphone connection and SCO/A2DP routing notice',
  'Immediate resource handling on sudden audio device disconnect',
  'SYSTEM_ALERT_WINDOW floating overlay permission flow',
  'Overlay dragging with touch-slop separation from taps',
  'Overlay quick-toggle button responsiveness under load',
  'Landscape gaming orientation bounds clamping & notch safety',
  'Background / foreground transitions with audio release when idle',
  'Incoming call / audio focus interruption recovery',
  'LeakCanary / profiler verification for zero retained contexts',
  'Extended battery & thermal draw check during 60 min scrim',
  'Release APK size check with R8 shrinking enabled (target 5–10 MB)',
  '60 FPS / 120 FPS gameplay stability with zero full-screen touch layers',
];
