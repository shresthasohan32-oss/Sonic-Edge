/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Home,
  Layers,
  Mic,
  Settings,
  SlidersHorizontal,
} from 'lucide-react';
import sonicLogo from './assets/images/sonic_edge_logo.jpg';
import { useSonicAudioEngine } from './audio/useSonicAudioEngine';
import { useSquadVoiceRoom } from './audio/useSquadVoiceRoom';
import { AnimatedHeroBackground } from './components/AnimatedHeroBackground';
import { EarphoneView } from './components/EarphoneView';
import { FloatingOverlay } from './components/FloatingOverlay';
import { HomeDashboardView } from './components/HomeDashboardView';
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

type AppTab = 'home' | 'voice' | 'audio' | 'overlay' | 'device';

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
  opacity: 0.95,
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
  const [tab, setTab] = useState<AppTab>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const code = (params.get('room') || '').replace(/[^A-Za-z0-9]/g, '');
      return code.length >= 4 ? 'voice' : 'home';
    } catch {
      return 'home';
    }
  });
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
  const [manualScene, setManualScene] = useState<number | undefined>(undefined);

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

  const handleResetOverlayPos = useCallback(() => {
    setOverlayConfig((prev) => ({ ...prev, x: null, y: null, corner: 'bottom-right' }));
  }, []);

  const handleToggleMic = useCallback(() => {
    if (engine.isMicActive) engine.stopMic();
    else engine.startMic();
  }, [engine]);

  const handleNextScene = useCallback(() => {
    setManualScene((prev) => (prev === undefined ? 0 : prev >= 2 ? undefined : prev + 1));
  }, []);

  const navItems: { id: AppTab; label: string; icon: React.ReactNode }[] = [
    { id: 'home', label: 'Home', icon: <Home className="h-5 w-5" /> },
    { id: 'voice', label: 'Voice', icon: <Mic className="h-5 w-5" /> },
    { id: 'audio', label: 'Audio', icon: <SlidersHorizontal className="h-5 w-5" /> },
    { id: 'overlay', label: 'Overlay', icon: <Layers className="h-5 w-5" /> },
    { id: 'device', label: 'Device', icon: <Settings className="h-5 w-5" /> },
  ];

  return (
    <div className="relative min-h-screen bg-[#04060E] text-slate-100 flex flex-col">
      {/* Cycling Animated Anime Character Backdrop (GIF-style crossfade) */}
      <AnimatedHeroBackground animated={heroAnimated} sceneIndex={manualScene} />

      {/* Header matching Neon Cyber-Esports Dashboard */}
      <header className="sticky top-0 z-30 border-b border-[#1E2E4A]/65 bg-[#04060E]/72 pt-[env(safe-area-inset-top)] px-3.5 sm:px-6">
        <div className="h-16 flex items-center justify-between gap-2.5 sm:gap-4 max-w-4xl mx-auto">
          <button
            type="button"
            onClick={() => setTab('home')}
            className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 cursor-pointer text-left"
          >
            <img
              src={sonicLogo}
              alt="SONIC EDGE logo"
              className="h-10 w-10 rounded-full object-cover border-2 border-[#00D4FF]/70 shadow-[0_0_16px_rgba(0,212,255,0.45)]"
            />
            <div className="leading-tight">
              <span className="font-display text-lg font-extrabold tracking-wide text-white">
                SONIC <span className="text-[#00D4FF]">EDGE</span>
              </span>
              <p className="flex items-center gap-1 text-[11px] text-slate-300">
                <span>v2.4 · Live Squad &amp; DSP</span>
                <CheckCircle2 className="h-3 w-3 text-emerald-400" />
              </p>
            </div>
          </button>

          <nav className="hidden md:flex items-center gap-5" aria-label="Primary navigation">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`text-sm font-medium whitespace-nowrap shrink-0 py-1 cursor-pointer border-b-2 transition-colors ${
                  tab === item.id
                    ? 'border-[#00D4FF] text-white'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden sm:block">
              <PWAInstallButton compact />
            </div>
            {/* Pill-style FX ON Toggle Switch matching screenshot */}
            <button
              type="button"
              onClick={() => {
                setManualScene(undefined);
                setHeroAnimated((a) => !a);
              }}
              aria-label="Toggle animated anime background"
              className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1.5 text-[11px] font-bold cursor-pointer transition-colors ${
                heroAnimated
                  ? 'border-[#00D4FF]/65 bg-[#081C33] text-white'
                  : 'border-[#273654] bg-[#0B1222] text-slate-400'
              }`}
            >
              <span>{heroAnimated ? 'FX ON' : 'FX OFF'}</span>
              <span
                className={`h-5 w-5 rounded-full transition-colors ${
                  heroAnimated
                    ? 'bg-gradient-to-br from-[#22D3EE] to-[#2563EB] shadow-[0_0_12px_rgba(0,212,255,0.8)]'
                    : 'bg-slate-600'
                }`}
              />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 flex-1 w-full max-w-4xl mx-auto px-3.5 py-4 sm:px-6 sm:py-5 pb-[calc(6rem+env(safe-area-inset-bottom))] md:pb-8">
        {tab === 'home' && (
          <HomeDashboardView
            audioConfig={audioConfig}
            activeMode={activeMode}
            capabilities={engine.capabilities}
            overlayConfig={overlayConfig}
            isMicActive={engine.isMicActive}
            levelDb={engine.levelDb}
            roomCode={squad.roomCode}
            isHost={squad.isHost}
            recentCodes={squad.recentCodes}
            initialInviteCode={squad.initialInviteCode}
            roomNotice={squad.roomNotice}
            squadError={squad.error}
            displayName={squad.displayName}
            squadStatus={squad.status}
            peerCount={squad.peers.length}
            manualScene={manualScene}
            onChangeName={squad.setDisplayName}
            onCreateRoom={squad.createRoom}
            onJoinRoom={squad.joinRoom}
            onLeaveRoom={squad.leaveRoom}
            onToggleMic={handleToggleMic}
            onToggleOverlay={() => handleUpdateOverlay({ enabled: !overlayConfig.enabled })}
            onResetOverlayPos={handleResetOverlayPos}
            onUpdateOverlay={handleUpdateOverlay}
            onSelectMode={handleSelectMode}
            onOpenTab={setTab}
            onSelectScene={setManualScene}
            onNextBgScene={handleNextScene}
          />
        )}

        {tab === 'voice' && (
          <SquadVoiceView
            status={squad.status}
            roomCode={squad.roomCode}
            isHost={squad.isHost}
            roomNotice={squad.roomNotice}
            recentCodes={squad.recentCodes}
            maxPlayers={squad.maxPlayers}
            peers={squad.peers}
            displayName={squad.displayName}
            role={squad.role}
            initialInviteCode={squad.initialInviteCode}
            audioConfig={audioConfig}
            activeMode={activeMode}
            deafened={squad.deafened}
            selfSpeaking={squad.selfSpeaking}
            pttEnabled={squad.pttEnabled}
            pttHeld={squad.pttHeld}
            error={squad.error}
            micWarning={squad.micWarning}
            turnConfigured={squad.turnConfigured}
            audioInputs={squad.audioInputs}
            audioOutputs={squad.audioOutputs}
            selectedMicId={squad.selectedMicId}
            selectedOutputId={squad.selectedOutputId}
            onSelectMic={squad.setSelectedMicId}
            onSelectOutput={squad.setSelectedOutputId}
            onRetryConnection={squad.retryVoiceConnection}
            onChangeName={squad.setDisplayName}
            onChangeRole={squad.setRole}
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
            <div className="inline-flex items-center gap-1 rounded-xl bg-[#070B18]/90 border border-[#1E3A5F] p-1">
              <button
                type="button"
                onClick={() => setAudioSubTab('mic')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold cursor-pointer ${
                  audioSubTab === 'mic'
                    ? 'bg-gradient-to-r from-[#22D3EE] to-[#3B82F6] text-[#030B14]'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Mic className="h-3.5 w-3.5" />
                Mic Test &amp; Filters
              </button>
              <button
                type="button"
                onClick={() => setAudioSubTab('eq')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold cursor-pointer ${
                  audioSubTab === 'eq'
                    ? 'bg-gradient-to-r from-[#22D3EE] to-[#3B82F6] text-[#030B14]'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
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
                limiterReductionDb={engine.limiterReductionDb}
                analyserRef={engine.analyserRef}
                onUpdateConfig={handleUpdateAudio}
                onToggleMic={handleToggleMic}
              />
            ) : (
              <EarphoneView
                config={audioConfig}
                devices={engine.devices}
                playingTone={engine.playingTone}
                playingChannel={engine.playingChannel}
                onUpdateConfig={handleUpdateAudio}
                onSelectEqPreset={handleSelectEqPreset}
                onPlayTone={engine.playTestTone}
                onPlayChannel={engine.playDirectionalChime}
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

        {tab === 'device' && (
          <SettingsView
            language={language}
            onChangeLanguage={setLanguage}
            capabilities={engine.capabilities}
            perf={engine.perf}
            micPermission={engine.micPermission}
            overlayConfig={overlayConfig}
            playingChannel={engine.playingChannel}
            onPlayChannel={engine.playDirectionalChime}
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

      {/* Safe-Area 5-Tab Bottom Navigation Bar matching screenshot */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 border-t border-[#1E3A5F]/80 bg-[#050814]/96 pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-5 h-[66px]">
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
                <span className={active ? 'drop-shadow-[0_0_8px_rgba(0,212,255,0.8)]' : ''}>
                  {item.icon}
                </span>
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
