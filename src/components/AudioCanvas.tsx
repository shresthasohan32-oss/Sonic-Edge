import { useEffect, useRef } from 'react';
import type { EqBands } from '../types/sonic';

interface AudioCanvasProps {
  analyserRef: React.RefObject<AnalyserNode | null>;
  active: boolean;
  muted?: boolean;
  height?: number;
}

/**
 * Lightweight 2D Canvas oscilloscope waveform.
 * Draws a quiet static baseline when idle so CPU consumption stays near zero.
 */
export function AudioCanvas({ analyserRef, active, muted = false, height = 96 }: AudioCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const width = Math.max(200, Math.floor(rect.width));
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);

    const drawBaseline = () => {
      ctx.clearRect(0, 0, width, height);
      // Subtle hairline center grid
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, height / 2);
      ctx.lineTo(width, height / 2);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
      ctx.beginPath();
      ctx.moveTo(0, height * 0.25);
      ctx.lineTo(width, height * 0.25);
      ctx.moveTo(0, height * 0.75);
      ctx.lineTo(width, height * 0.75);
      ctx.stroke();
    };

    if (!active) {
      drawBaseline();
      return;
    }

    let rafId = 0;
    const buffer = new Uint8Array(1024);

    const render = () => {
      drawBaseline();
      const analyser = analyserRef.current;
      if (analyser) {
        analyser.getByteTimeDomainData(buffer);
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = muted ? '#64748B' : '#00D4FF';
        ctx.beginPath();
        const slice = width / buffer.length;
        let x = 0;
        for (let i = 0; i < buffer.length; i++) {
          const v = buffer[i] / 128.0;
          const y = (v * height) / 2;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
          x += slice;
        }
        ctx.stroke();
      }
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [analyserRef, active, muted, height]);

  return (
    <canvas
      ref={canvasRef}
      style={{ height: `${height}px` }}
      className="w-full block rounded-lg bg-[#090E17]"
      aria-label="Live audio waveform display"
    />
  );
}

interface EqCurveProps {
  eq: EqBands;
  enabled: boolean;
}

/**
 * Clean vector frequency response curve approximating the 3-band EQ
 * (160 Hz low-shelf, 1.1 kHz mid peaking, 5.2 kHz high-shelf).
 */
export function EqCurveChart({ eq, enabled }: EqCurveProps) {
  const width = 460;
  const height = 112;
  const padX = 24;
  const padY = 16;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;
  const midY = padY + plotH / 2;

  const bassDb = enabled ? eq.bass : 0;
  const midDb = enabled ? eq.mid : 0;
  const trebleDb = enabled ? eq.treble : 0;

  const yForDb = (db: number) => midY - (db / 14) * (plotH / 2);

  // Sample curve smoothly across 40 log-spaced points
  const points: string[] = [];
  for (let i = 0; i <= 40; i++) {
    const t = i / 40;
    const x = padX + t * plotW;
    // Smooth shelf/bell approximation across normalized log frequency (0..1)
    const bassW = 1 / (1 + Math.exp((t - 0.24) * 14));
    const midW = Math.exp(-Math.pow((t - 0.52) / 0.16, 2));
    const trebleW = 1 / (1 + Math.exp(-(t - 0.72) * 14));
    const db = bassDb * bassW + midDb * midW + trebleDb * trebleW;
    const y = yForDb(Math.max(-13, Math.min(13, db)));
    points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }

  const linePath = `M ${points.join(' L ')}`;
  const areaPath = `${linePath} L ${(padX + plotW).toFixed(1)},${midY} L ${padX},${midY} Z`;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-28 rounded-lg bg-[#090E17]"
      role="img"
      aria-label="Equalizer frequency response curve"
    >
      {/* Grid */}
      {[-12, 0, 12].map((db) => {
        const y = yForDb(db);
        return (
          <line
            key={db}
            x1={padX}
            y1={y}
            x2={width - padX}
            y2={y}
            stroke={db === 0 ? 'rgba(148,163,184,0.22)' : 'rgba(148,163,184,0.08)'}
            strokeDasharray={db === 0 ? undefined : '3 4'}
            strokeWidth={1}
          />
        );
      })}
      <path d={areaPath} fill={enabled ? 'rgba(0,212,255,0.12)' : 'rgba(100,116,139,0.08)'} />
      <path
        d={linePath}
        fill="none"
        stroke={enabled ? '#00D4FF' : '#64748B'}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Frequency markers */}
      {[
        { label: '160 Hz', t: 0.1 },
        { label: '1.1 kHz', t: 0.52 },
        { label: '5.2 kHz', t: 0.88 },
      ].map((m) => (
        <text
          key={m.label}
          x={padX + m.t * plotW}
          y={height - 3}
          textAnchor="middle"
          fill="#64748B"
          fontSize="10"
          fontFamily="JetBrains Mono, monospace"
        >
          {m.label}
        </text>
      ))}
    </svg>
  );
}
