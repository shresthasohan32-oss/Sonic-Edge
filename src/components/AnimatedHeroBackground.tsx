interface AnimatedHeroBackgroundProps {
  animated?: boolean;
}

const EMBERS = [
  { left: '54%', top: '76%', size: 4, duration: '8.5s', delay: '0s', color: '#00D4FF' },
  { left: '63%', top: '82%', size: 3, duration: '10.2s', delay: '1.6s', color: '#38BDF8' },
  { left: '72%', top: '70%', size: 5, duration: '9.4s', delay: '3.1s', color: '#00D4FF' },
  { left: '81%', top: '84%', size: 3, duration: '11.5s', delay: '0.8s', color: '#60A5FA' },
  { left: '89%', top: '74%', size: 4, duration: '8.8s', delay: '4.2s', color: '#00D4FF' },
  { left: '68%', top: '62%', size: 3, duration: '12s', delay: '2.4s', color: '#38BDF8' },
  { left: '46%', top: '80%', size: 3, duration: '10.8s', delay: '5.1s', color: '#22D3EE' },
];

/**
 * Full-bleed grand animated anime gaming hero backdrop.
 * Uses GPU compositor-only properties (transform & opacity) and respects prefers-reduced-motion.
 */
export function AnimatedHeroBackground({ animated = true }: AnimatedHeroBackgroundProps) {
  return (
    <div
      className="fixed inset-0 z-0 pointer-events-none overflow-hidden bg-[#05080F]"
      aria-hidden="true"
    >
      {/* Anime hero artwork with slow Ken Burns cinematic drift */}
      <img
        src="/src/assets/images/anime_hero_backdrop_1797688083945.jpg"
        alt=""
        referrerPolicy="no-referrer"
        className={`h-full w-full object-cover object-[68%_18%] sm:object-right-top opacity-80 ${
          animated ? 'animate-hero-drift' : 'scale-[1.03]'
        }`}
      />

      {/* Directional contrast scrim so UI cards stay crisp while anime hero shines through */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(125deg, rgba(5,8,15,0.78) 0%, rgba(5,8,15,0.52) 48%, rgba(5,8,15,0.28) 78%, rgba(5,8,15,0.48) 100%)',
        }}
      />

      {/* Subtle bottom vignette for mobile tab bar legibility */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(180deg, rgba(5,8,15,0.42) 0%, rgba(5,8,15,0.06) 36%, rgba(5,8,15,0.76) 100%)',
        }}
      />

      {/* Sweeping cyan energy light beam */}
      {animated && (
        <div
          className="absolute inset-y-0 -left-1/3 w-2/3 animate-energy-sweep"
          style={{
            background:
              'linear-gradient(90deg, transparent 0%, rgba(0,212,255,0.16) 50%, transparent 100%)',
          }}
        />
      )}

      {/* Drifting electric cyan embers */}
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
              boxShadow: `0 0 10px ${e.color}`,
              animationDuration: e.duration,
              animationDelay: e.delay,
            }}
          />
        ))}
    </div>
  );
}
