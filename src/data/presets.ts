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
  micBoostDb: 0,
  limiterEnabled: true,
  highPassHz: 110,
  gateThresholdDb: -42,
  voiceChanger: 'normal',
  footstepClarity: 65,
  headphoneBalance: 0,
  stereoWidth: 100,
  eqPreset: 'gaming',
  eq: { bass: -1, mid: 3, treble: 4 },
  outputGainDb: 0,
};

export const VOICE_CHANGER_PRESETS = [
  { id: 'normal' as const, label: 'Normal', hint: 'Clean natural callout voice' },
  { id: 'deep' as const, label: 'Deep', hint: 'Warm low-chest vocal weight' },
  { id: 'sharp' as const, label: 'Sharp', hint: 'Bright cut-through esports tone' },
  { id: 'radio' as const, label: 'Radio', hint: 'Tight tactical comms bandpass' },
];

export const AUDIO_ROUTE_COMPARISON = [
  {
    route: 'Wired 3.5mm',
    latency: 'Lowest (10–25 ms)',
    stereo: 'True stereo',
    micQuality: 'Consistent',
    verdict: 'Best for ranked',
  },
  {
    route: 'USB-C DAC',
    latency: 'Very low (15–35 ms)',
    stereo: 'High clarity',
    micQuality: 'Clean digital',
    verdict: 'Tournament pick',
  },
  {
    route: 'Bluetooth Earbuds',
    latency: 'Higher (120–260 ms)',
    stereo: 'Drops in SCO mic mode',
    micQuality: 'Compressed',
    verdict: 'Enable Gaming Mode',
  },
  {
    route: 'Built-in Speaker',
    latency: 'Low (20–45 ms)',
    stereo: 'Narrow stage',
    micQuality: 'Echo prone (use AEC)',
    verdict: 'Use headphones',
  },
];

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
    deviceFocus: 'GT / Note / Zero / Hot (XOS)',
    androidVersions: 'Android 12 – 16',
    aec: 'hardware',
    ns: 'varies',
    eq: 'supported',
    overlayNotes:
      'Allow Display Over Other Apps, enable Autostart, and lock SONIC EDGE out of XOS Game Mode auto-clean.',
  },
  {
    brand: 'Xiaomi / Redmi / POCO',
    deviceFocus: 'HyperOS / MIUI gaming series',
    androidVersions: 'Android 12 – 15',
    aec: 'hardware',
    ns: 'varies',
    eq: 'supported',
    overlayNotes:
      'Enable both Display Over Other Apps and "Display pop-up windows while running in background" plus No Restrictions battery.',
  },
  {
    brand: 'Samsung',
    deviceFocus: 'One UI Galaxy S / A / M / FE',
    androidVersions: 'Android 12 – 15',
    aec: 'hardware',
    ns: 'hardware',
    eq: 'supported',
    overlayNotes:
      'Strong AudioEffect support. Exclude from Sleeping Apps and keep Game Booster power saving from pausing the mic service.',
  },
  {
    brand: 'Realme / OPPO',
    deviceFocus: 'Realme UI / ColorOS',
    androidVersions: 'Android 12 – 15',
    aec: 'varies',
    ns: 'varies',
    eq: 'supported',
    overlayNotes:
      'Some MediaTek variants skip hardware NS; keep software noise gate enabled and allow background activity in Battery settings.',
  },
  {
    brand: 'Vivo / iQOO',
    deviceFocus: 'Funtouch OS / OriginOS',
    androidVersions: 'Android 12 – 15',
    aec: 'hardware',
    ns: 'varies',
    eq: 'supported',
    overlayNotes:
      'Turn on High Background Power Usage & Floating Window permission so Ultra Game Mode does not dismiss the bubble.',
  },
  {
    brand: 'OnePlus',
    deviceFocus: 'OxygenOS (10/11/12/13/Nord)',
    androidVersions: 'Android 12 – 15',
    aec: 'hardware',
    ns: 'hardware',
    eq: 'supported',
    overlayNotes:
      'Set Battery Optimization to Don’t Optimize and disable Dolby Atmos conflict when tuning Footstep Clarity.',
  },
  {
    brand: 'Google Pixel',
    deviceFocus: 'Pixel 6 / 7 / 8 / 9 (Stock Android)',
    androidVersions: 'Android 13 – 16',
    aec: 'hardware',
    ns: 'hardware',
    eq: 'supported',
    overlayNotes:
      'Cleanest VOICE_COMMUNICATION routing and accurate AEC/NS descriptors; set App Battery Usage to Unrestricted.',
  },
  {
    brand: 'Motorola',
    deviceFocus: 'MyUX / Hello UI (Edge / Moto G)',
    androidVersions: 'Android 12 – 15',
    aec: 'varies',
    ns: 'software',
    eq: 'supported',
    overlayNotes:
      'Allow Unrestricted background battery and disable Moto Gametime silent-block for persistent mic notifications.',
  },
  {
    brand: 'Apple iPhone',
    deviceFocus: 'iOS Safari / Home Screen Web App',
    androidVersions: 'iOS 16 – 19',
    aec: 'hardware',
    ns: 'hardware',
    eq: 'supported',
    overlayNotes:
      'Safari enforces strict privacy caps on SoC/RAM readouts. Use Share → Add to Home Screen for full-screen thumb layout.',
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
