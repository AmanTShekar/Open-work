"use client";

import React from "react";

interface VoiceSpectrumProps {
  bands?: number[];
  active?: boolean;
  bars?: number;
  heightPx?: number;
  showWhenIdle?: boolean;
  className?: string;
}

/** Real-time FFT multi-band voice spectrum driven directly by live vocal frequency amplitudes. */
export function VoiceSpectrum({
  bands = [],
  active = false,
  bars = 6,
  heightPx = 14,
  showWhenIdle = false,
  className = "",
}: VoiceSpectrumProps) {
  if (!active && !showWhenIdle) return null;

  const displayCount = Math.max(3, bars);
  const srcLen = bands.length;
  const barValues: number[] = [];
  for (let i = 0; i < displayCount; i++) {
    if (!active) {
      barValues.push(0);
      continue;
    }
    if (srcLen > 0) {
      const mapped = bands[Math.min(srcLen - 1, Math.floor((i * srcLen) / displayCount))] ?? 0;
      barValues.push(mapped);
    } else {
      barValues.push(0.45);
    }
  }

  return (
    <span
      className={`inline-flex items-end gap-[2px] ${className}`}
      style={{ height: heightPx }}
      aria-label={active ? "Speaking spectrum" : "Idle spectrum"}
    >
      {barValues.map((val, idx) => {
        const pct = active ? Math.max(22, Math.min(100, Math.round(val * 100))) : 16;
        return (
          <span
            key={idx}
            className={`w-[2.5px] rounded-full transition-[height,background-color] duration-75 ${
              active
                ? val > 0.65
                  ? "bg-cyan-300 shadow-[0_0_6px_rgba(34,211,238,0.7)]"
                  : "bg-sky-400"
                : "bg-zinc-700/80"
            }`}
            style={{ height: `${pct}%` }}
          />
        );
      })}
    </span>
  );
}
