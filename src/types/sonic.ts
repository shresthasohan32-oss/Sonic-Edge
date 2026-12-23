export type NavSection =
  | 'dashboard'
  | 'squad'
  | 'microphone'
  | 'earphones'
  | 'overlay'
  | 'performance'
  | 'settings';

export type SquadConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'hosting'
  | 'joined'
  | 'connected'
  | 'reconnecting'
  | 'error';

export type SquadRole = 'IGL' | 'Rusher' | 'Sniper' | 'Support';

export interface SquadPeer {
  id: string;
  displayName: string;
  role: SquadRole;
  isHost: boolean;
  muted: boolean;
  deafened: boolean;
  speaking: boolean;
  online?: boolean;
  mode: string;
  joinedAt: number;
  volume: number; // 0 to 1.5 (local only)
  rtcState: 'connecting' | 'connected' | 'failed';
  client?: 'web' | 'android';
}

export type GamingModeId =
  | 'tournament'
  | 'headphone'
  | 'lowResource'
  | 'voiceFocus'
  | 'balanced'
  | 'custom';

export type NoiseSuppressionLevel = 'off' | 'low' | 'medium' | 'high' | 'auto';

export type EqPresetId = 'gaming' | 'footsteps' | 'balanced' | 'voiceFocus' | 'music';

export type OverlayCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export type OverlaySize = 'mini' | 'compact' | 'standard';

export type AppLanguage = 'en' | 'hi' | 'ne' | 'es';

export type VoiceChangerId = 'normal' | 'deep' | 'sharp' | 'radio';

export type SpatialChannel = 'left' | 'center' | 'right';

export interface EqBands {
  bass: number; // -12 to +12 dB
  mid: number; // -12 to +12 dB
  treble: number; // -12 to +12 dB
}

export interface AudioConfig {
  masterEnabled: boolean;
  micMuted: boolean;
  noiseSuppression: NoiseSuppressionLevel;
  echoCancellation: boolean;
  autoGainControl: boolean;
  voiceClarity: number; // 0 to 100
  tournamentVoice: boolean;
  monitorLoopback: boolean;
  micBoostDb: number; // 0 to +18 dB
  limiterEnabled: boolean; // -1 dBFS safety ceiling
  highPassHz: number; // 40 to 250 Hz rumble cut
  gateThresholdDb: number; // -60 to -20 dBFS
  voiceChanger: VoiceChangerId;
  footstepClarity: number; // 0 to 100
  headphoneBalance: number; // -1 (L) to +1 (R)
  stereoWidth: number; // 0 to 150%
  eqPreset: EqPresetId;
  eq: EqBands;
  outputGainDb: number; // -6 to +3 dB (capped safely to avoid distortion)
}

export interface OverlayConfig {
  enabled: boolean;
  corner: OverlayCorner;
  opacity: number; // 0.35 to 1.0
  size: OverlaySize;
  autoHide: boolean;
  locked: boolean;
  x: number | null;
  y: number | null;
}

export interface GamingModePreset {
  id: GamingModeId;
  name: string;
  tagline: string;
  description: string;
  config: Partial<AudioConfig>;
}

export interface EqPresetDef {
  id: EqPresetId;
  name: string;
  description: string;
  bands: EqBands;
}

export interface DetectedDevice {
  deviceId: string;
  kind: MediaDeviceKind;
  label: string;
  connectionType: 'wired' | 'bluetooth' | 'usb' | 'builtin' | 'unknown';
}

export interface AudioCapabilities {
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
  audioContextSupported: boolean;
  mediaDevicesSupported: boolean;
  permissionsApiSupported: boolean;
  deviceMemoryGb: number | null;
  hardwareConcurrency: number | null;
}

export interface AppliedTrackSettings {
  echoCancellation?: boolean;
  noiseSuppression?: boolean;
  autoGainControl?: boolean;
  sampleRate?: number;
  channelCount?: number;
}

export interface PerformanceSnapshot {
  audioState: AudioContextState | 'idle';
  sampleRateHz: number | null;
  baseLatencyMs: number | null;
  outputLatencyMs: number | null;
  activeDspNodes: number;
  jsHeapUsedMb: number | null;
  jsHeapTotalMb: number | null;
  jsHeapLimitMb: number | null;
}

export interface OemCompatRow {
  brand: string;
  deviceFocus: string;
  androidVersions: string;
  aec: 'hardware' | 'varies' | 'software';
  ns: 'hardware' | 'varies' | 'software';
  eq: 'supported' | 'varies';
  overlayNotes: string;
}

export interface AndroidSourceFile {
  path: string;
  filename: string;
  language: 'kotlin' | 'xml' | 'gradle' | 'markdown';
  summary: string;
  content: string;
}
