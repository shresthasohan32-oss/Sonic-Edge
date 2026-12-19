/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import {
  Headphones,
  Layers,
  Mic,
  Settings,
  Users,
} from 'lucide-react';
import { useSonicAudioEngine } from './audio/useSonicAudioEngine';
import { useSquadVoiceRoom } from './audio/useSquadVoiceRoom';
import { AnimatedHeroBackground } from './components/AnimatedHeroBackground';
import { EarphoneView } from './components/EarphoneView';
import { FloatingOverlay } from './components/FloatingOverlay';
import { MicrophoneView } from './components/MicrophoneView';
import { OverlaySettingsView } from './components/OverlaySettingsView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SettingsView } from './components/SettingsView';
import { SquadVoiceView } from './components/SquadVoiceView';
import {
  DEFAULT_AUDIO_CONFIG,
  EQ_PRESET_MAP,
  GAMING_MODES,
} from './data/presets';
import type {
  AppLanguage,
  AudioConfig,
  EqPresetId,
  GamingModeId,
  OverlayConfig,
} from './types/sonic';

type LightTab = 'voice' | 'audio' | 'overlay' | 'settings';

const STORAGE_KEYS = {
  audio: 'sonic_edge_audio_v1',
  mode: 'sonic_edge_mode_v1',
  overlay: 'sonic_edge_overlay_v1',
  lang: 'sonic_edge_lang_v1',
  heroFx: 'sonic_edge_hero_fx_v1',
};

const DEFAULT_OVERLAY: OverlayConfig = {
  enabled: false,
  corner: 'bottom-right',
  opacity: 0.92,
  size: 'compact',
  autoHide: false,
  locked: false,
  x: null,
  y: null,
};

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return { ...fallback, ...JSON.parse(raw) };
  } catch {
    return fallback;
  }
}

export default function App() {
  const [tab, setTab] = useState<LightTab>('voice');
  const [audioSubTab, setAudioSubTab] = useState<'mic' | 'eq'>('mic');
  const [audioConfig, setAudioConfig] = useState<AudioConfig>(() =>
    loadJson<AudioConfig>(STORAGE_KEYS.audio, DEFAULT_AUDIO_CONFIG)
  );
  const [activeMode, setActiveMode] = useState<GamingModeId>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.mode) as GamingModeId | null;
      return saved && GAMING_MODES.some((m) => m.id === saved) ? saved : 'tournament';
    } catch {
      return 'tournament';
    }
  });
  const [overlayConfig, setOverlayConfig] = useState<OverlayConfig>(() =>
    loadJson<OverlayConfig>(STORAGE_KEYS.overlay, DEFAULT_OVERLAY)
  );
  const [language, setLanguage] = useState<AppLanguage>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.lang) as AppLanguage | null;
      return saved === 'hi' || saved === 'ne' || saved === 'es' ? saved : 'en';
    } catch {
      return 'en';
    }
  });
  const [heroAnimated, setHeroAnimated] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.heroFx);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.heroFx, String(heroAnimated));
    } catch {
      // Ignore.
    }
  }, [heroAnimated]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.audio, JSON.stringify(audioConfig));
    } catch {
      // Ignore.
    }
  }, [audioConfig]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.mode, activeMode);
    } catch {
      // Ignore.
    }
  }, [activeMode]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.overlay, JSON.stringify(overlayConfig));
    } catch {
      // Ignore.
    }
  }, [overlayConfig]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.lang, language);
    } catch {
      // Ignore.
    }
  }, [language]);

  const engine = useSonicAudioEngine(audioConfig);

  const handleSyncMicMuted = useCallback((muted: boolean) => {
    setAudioConfig((prev) => ({ ...prev, micMuted: muted }));
  }, []);

  const squad = useSquadVoiceRoom(audioConfig, activeMode, handleSyncMicMuted);

  const handleUpdateAudio = useCallback(
    (patch: Partial<AudioConfig>, setCustom = false) => {
      setAudioConfig((prev) => ({ ...prev, ...patch }));
      if (setCustom) setActiveMode('custom');
    },
    []
  );

  const handleSelectMode = useCallback((id: GamingModeId) => {
    setActiveMode(id);
    const preset = GAMING_MODES.find((m) => m.id === id);
    if (preset && Object.keys(preset.config).length > 0) {
      setAudioConfig((prev) => ({ ...prev, ...preset.config, masterEnabled: true }));
    }
  }, []);

  const handleSelectEqPreset = useCallback((presetId: EqPresetId) => {
    setAudioConfig((prev) => ({
      ...prev,
      eqPreset: presetId,
      eq: { ...EQ_PRESET_MAP[presetId] },
    }));
  }, []);

  const handleUpdateOverlay = useCallback((patch: Partial<OverlayConfig>) => {
    setOverlayConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleToggleMic = useCallback(() => {
    if (engine.isMicActive) engine.stopMic();
    else engine.startMic();
  }, [engine]);

  const navItems: { id: LightTab; label: string; icon: React.ReactNode }[] = [
    { id: 'voice', label: 'Voice', icon: <Users className="h-4 w-4" /> },
    { id: 'audio', label: 'Audio', icon: <Headphones className="h-4 w-4" /> },
    { id: 'overlay', label: 'Overlay', icon: <Layers className="h-4 w-4" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="h-4 w-4" /> },
  ];

  return (
    <div className="relative min-h-screen bg-[#05080F] text-slate-100 flex flex-col">
      {/* Grand Animated Anime Gaming Hero Backdrop */}
      <AnimatedHeroBackground animated={heroAnimated} />

      {/* Top Bar with Uploaded Emblem Crest */}
      <header className="sticky top-0 z-30 border-b border-[#1E293B]/80 bg-[#05080F]/82 pt-[env(safe-area-inset-top)] px-3.5 sm:px-6">
        <div className="h-14 flex items-center justify-between gap-2.5 sm:gap-4">
        <button
          type="button"
          onClick={() => setTab('voice')}
          className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <img
            src="/assets/aistudio/Neon_Gaming_Voice_Emblem_7f44cebd.png"
            alt="SONIC EDGE logo"
            className="h-8 w-8 rounded-lg object-cover border border-[#00D4FF]/40"
          />
          <span className="font-display text-base font-bold tracking-tight text-slate-100">
            SONIC <span className="text-[#00D4FF]">EDGE</span>
          </span>
        </button>

        <nav className="hidden sm:flex items-center gap-6" aria-label="Primary navigation">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`text-sm font-medium whitespace-nowrap shrink-0 py-1 cursor-pointer border-b-2 transition-colors ${
                tab === item.id
                  ? 'border-[#00D4FF] text-slate-100'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setHeroAnimated((a) => !a)}
            title="Toggle background anime animation"
            className={`inline-flex items-center rounded-lg border px-2 sm:px-2.5 py-1.5 text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
              heroAnimated
                ? 'border-[#00D4FF]/40 bg-[#00D4FF]/10 text-[#00D4FF]'
                : 'border-[#1E293B] bg-[#0E141F]/90 text-slate-400'
            }`}
          >
            {heroAnimated ? 'FX' : 'OFF'}
          </button>
          <PWAInstallButton compact />
          <button
            type="button"
            onClick={() => handleUpdateOverlay({ enabled: !overlayConfig.enabled })}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 sm:px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
              overlayConfig.enabled
                ? 'border border-[#00D4FF]/50 bg-[#00D4FF]/10 text-[#00D4FF]'
                : 'bg-[#00D4FF] text-[#04131A]'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{overlayConfig.enabled ? 'Hide' : 'Overlay'}</span>
          </button>
        </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 flex-1 w-full max-w-4xl mx-auto px-3.5 py-4 sm:px-6 sm:py-5 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:pb-8">
        {tab === 'voice' && (
          <SquadVoiceView
            status={squad.status}
            roomCode={squad.roomCode}
            maxPlayers={squad.maxPlayers}
            peers={squad.peers}
            displayName={squad.displayName}
            initialInviteCode={squad.initialInviteCode}
            audioConfig={audioConfig}
            activeMode={activeMode}
            deafened={squad.deafened}
            selfSpeaking={squad.selfSpeaking}
            pttEnabled={squad.pttEnabled}
            pttHeld={squad.pttHeld}
            error={squad.error}
            micWarning={squad.micWarning}
            onChangeName={squad.setDisplayName}
            onCreateRoom={squad.createRoom}
            onJoinRoom={squad.joinRoom}
            onLeaveRoom={squad.leaveRoom}
            onToggleMute={() => handleUpdateAudio({ micMuted: !audioConfig.micMuted }, false)}
            onToggleDeafen={squad.toggleDeafen}
            onTogglePtt={() => squad.setPttEnabled((p) => !p)}
            onPttPress={squad.setPttHeld}
            onPeerVolume={squad.setPeerVolume}
            onUpdateAudio={handleUpdateAudio}
            onSelectMode={handleSelectMode}
            onLaunchOverlay={() => handleUpdateOverlay({ enabled: true })}
          />
        )}

        {tab === 'audio' && (
          <div className="space-y-4">
            <div className="inline-flex items-center gap-1 rounded-lg bg-[#0E141F] border border-[#1E293B] p-1">
              <button
                type="button"
                onClick={() => setAudioSubTab('mic')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium cursor-pointer ${
                  audioSubTab === 'mic'
                    ? 'bg-[#00D4FF] text-[#04131A]'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Mic className="h-3.5 w-3.5" />
                Mic Test & Filters
              </button>
              <button
                type="button"
                onClick={() => setAudioSubTab('eq')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium cursor-pointer ${
                  audioSubTab === 'eq'
                    ? 'bg-[#00D4FF] text-[#04131A]'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Headphones className="h-3.5 w-3.5" />
                Earphone EQ
              </button>
            </div>

            {audioSubTab === 'mic' ? (
              <MicrophoneView
                config={audioConfig}
                capabilities={engine.capabilities}
                appliedSettings={engine.appliedSettings}
                isMicActive={engine.isMicActive}
                isStartingMic={engine.isStartingMic}
                micError={engine.micError}
                levelDb={engine.levelDb}
                peakDb={engine.peakDb}
                isClipping={engine.isClipping}
                gateAttenuating={engine.gateAttenuating}
                analyserRef={engine.analyserRef}
                onUpdateConfig={handleUpdateAudio}
                onToggleMic={handleToggleMic}
              />
            ) : (
              <EarphoneView
                config={audioConfig}
                devices={engine.devices}
                playingTone={engine.playingTone}
                onUpdateConfig={handleUpdateAudio}
                onSelectEqPreset={handleSelectEqPreset}
                onPlayTone={engine.playTestTone}
                onRefreshDevices={engine.refreshDevices}
              />
            )}
          </div>
        )}

        {tab === 'overlay' && (
          <OverlaySettingsView
            overlayConfig={overlayConfig}
            onUpdateOverlay={handleUpdateOverlay}
          />
        )}

        {tab === 'settings' && (
          <SettingsView
            language={language}
            onChangeLanguage={setLanguage}
            capabilities={engine.capabilities}
            perf={engine.perf}
            micPermission={engine.micPermission}
            overlayConfig={overlayConfig}
            onRequestMicTest={() => {
              setTab('audio');
              setAudioSubTab('mic');
              engine.startMic();
            }}
            onToggleOverlay={() =>
              handleUpdateOverlay({ enabled: !overlayConfig.enabled })
            }
          />
        )}
      </main>

      {/* Lightweight 4-Tab Mobile Bottom Bar with Safe-Area Inset */}
      <nav
        aria-label="Mobile navigation"
        className="sm:hidden fixed bottom-0 inset-x-0 z-30 border-t border-[#1E293B]/90 bg-[#0A0F18]/95 pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-4 h-[60px]">
        {navItems.map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold cursor-pointer active:scale-95 transition-transform ${
                active ? 'text-[#00D4FF]' : 'text-slate-400'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
        </div>
      </nav>

      {/* Zero-Blur Squad Voice Floating Overlay */}
      <FloatingOverlay
        audioConfig={audioConfig}
        overlayConfig={overlayConfig}
        roomCode={squad.roomCode}
        peers={squad.peers}
        selfSpeaking={squad.selfSpeaking}
        deafened={squad.deafened}
        pttEnabled={squad.pttEnabled}
        pttHeld={squad.pttHeld}
        onToggleDeafen={squad.toggleDeafen}
        onPttPress={squad.setPttHeld}
        onLeaveRoom={squad.leaveRoom}
        onUpdateAudio={handleUpdateAudio}
        onUpdateOverlay={handleUpdateOverlay}
        onClose={() => handleUpdateOverlay({ enabled: false })}
      />
    </div>
  );
}
