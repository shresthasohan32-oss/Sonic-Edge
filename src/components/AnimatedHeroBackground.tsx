import { useEffect, useState } from 'react';
import wolfBackdrop from '../assets/images/anime_hero_wolf_1797701125972.jpg';
import sniperBackdrop from '../assets/images/anime_hero_sniper_1797701126428.jpg';
import heroBackdrop from '../assets/images/anime_hero_backdrop_1797688083945.jpg';

interface AnimatedHeroBackgroundProps {
  animated?: boolean;
  sceneIndex?: number;
}

const HERO_SCENES = [
  {
    src: wolfBackdrop,
    position: 'object-[50%_12%] sm:object-[62%_14%]',
  },
  {
    src: sniperBackdrop,
    position: 'object-[50%_14%] sm:object-[65%_16%]',
  },
  {
    src: heroBackdrop,
    position: 'object-[68%_18%] sm:object-right-top',
  },
];

const EMBERS = [
  { left: '14%', top: '76%', size: 4, duration: '8.2s', delay: '0s', color: '#00D4FF' },
  { left: '31%', top: '82%', size: 3, duration: '9.8s', delay: '1.4s', color: '#8B5CF6' },
  { left: '54%', top: '72%', size: 5, duration: '9.1s', delay: '2.6s', color: '#00D4FF' },
  { left: '72%', top: '84%', size: 3, duration: '11s', delay: '0.8s', color: '#38BDF8' },
  { left: '84%', top: '74%', size: 4, duration: '8.6s', delay: '3.8s', color: '#A855F7' },
  { left: '66%', top: '62%', size: 3, duration: '12s', delay: '2.1s', color: '#38BDF8' },
];

/**
 * Full-bleed GIF-style cycling animated anime gaming backdrop.
 * Smoothly crossfades between 3 anime hero scenes with GPU-only Ken Burns drift,
 * cyan-violet energy sweep, and floating embers.
 */
export function AnimatedHeroBackground({
  animated = true,
  sceneIndex,
}: AnimatedHeroBackgroundProps) {
  const [autoIndex, setAutoIndex] = useState(0);

  useEffect(() => {
    if (!animated || typeof sceneIndex === 'number') return;
    const id = window.setInterval(() => {
      setAutoIndex((prev) => (prev + 1) % HERO_SCENES.length);
    }, 5200);
    return () => window.clearInterval(id);
  }, [animated, sceneIndex]);

  const activeIndex = typeof sceneIndex === 'number'
    ? ((sceneIndex % HERO_SCENES.length) + HERO_SCENES.length) % HERO_SCENES.length
    : autoIndex;

  return (
    <div
      className="fixed inset-0 z-0 pointer-events-none overflow-hidden bg-[#04060E]"
      aria-hidden="true"
    >
      {/* Cycling anime hero scenes (GIF-style crossfade) */}
      {HERO_SCENES.map((scene, idx) => {
        const isActive = idx === activeIndex;
        return (
          <img
            key={scene.src}
            src={scene.src}
            alt=""
            referrerPolicy="no-referrer"
            className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-[1400ms] ease-in-out ${
              scene.position
            } ${animated ? 'animate-hero-drift' : 'scale-[1.03]'} ${
              isActive ? 'opacity-85' : 'opacity-0'
            }`}
          />
        );
      })}

      {/* Neon indigo/obsidian vignette so glowing cards stay ultra readable */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(180deg, rgba(4,6,14,0.38) 0%, rgba(4,6,14,0.22) 32%, rgba(4,6,14,0.72) 70%, rgba(4,6,14,0.92) 100%)',
        }}
      />

      {/* Sweeping cyan→violet energy light beam */}
      {animated && (
        <div
          className="absolute inset-y-0 -left-1/3 w-2/3 animate-energy-sweep"
          style={{
            background:
              'linear-gradient(90deg, transparent 0%, rgba(0,212,255,0.16) 40%, rgba(139,92,246,0.16) 65%, transparent 100%)',
          }}
        />
      )}

      {/* Drifting neon embers */}
      {animated &&
        EMBERS.map((e, i) => (
          <span
            key={i}
            className="absolute rounded-full animate-ember-float"
            style={{
              left: e.left,
              top: e.top,
              width: `${e.size}px`,
              height: `${e.size}px`,
              backgroundColor: e.color,
              boxShadow: `0 0 12px ${e.color}`,
              animationDuration: e.duration,
              animationDelay: e.delay,
            }}
          />
        ))}
    </div>
  );
}
