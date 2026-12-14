"use client";

import React from "react";

interface OpenWorkLogoProps {
  size?: number;
  variant?: "static" | "fluid" | "error" | "warning" | "redirect";
  className?: string;
}

/**
 * Crisp white open-frame monogram logo mark with line-art O, dot separator, and W.
 * Supports fluid SVG stroke/morph animation for loading, fallback, and redirect states.
 */
export function OpenWorkLogo({
  size = 32,
  variant = "static",
  className = "",
}: OpenWorkLogoProps) {
  const isAnimated = variant !== "static";
  const tileFill = variant === "error" ? "#FEF2F2" : "#FFFFFF";
  const auraColor =
    variant === "error"
      ? "bg-gradient-to-tr from-rose-500/35 via-red-400/20 to-zinc-100/20"
      : variant === "redirect"
        ? "bg-gradient-to-tr from-sky-400/35 via-white/25 to-zinc-300/25"
        : "bg-gradient-to-tr from-white/30 via-zinc-300/25 to-sky-400/25";

  const svg = (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="OpenWork logo"
      className={`relative z-10 shrink-0 ${isAnimated ? "ow-logo-svg-fluid" : ""} ${className}`}
    >
      {/* Square tile with subtle tone adaptation for error/warning/redirect states */}
      <rect x="1.5" y="1.5" width="37" height="37" rx="9.5" fill={tileFill} />

      {/* Open-outside architectural frame (top-right corner left open) */}
      <path
        d="M 26.5 4.75 H 10.25 A 5.5 5.5 0 0 0 4.75 10.25 V 29.75 A 5.5 5.5 0 0 0 10.25 35.25 H 29.75 A 5.5 5.5 0 0 0 35.25 29.75 V 14.25"
        pathLength={isAnimated ? 100 : undefined}
        stroke="#09090B"
        strokeWidth="1.55"
        strokeLinecap="round"
        className={isAnimated ? "ow-logo-frame-fluid" : undefined}
      />

      {/* Geometric 'O' (interior dash & '.' divider shown only on the static logo mark) */}
      <circle
        cx="13"
        cy="20"
        r="4.3"
        pathLength={isAnimated ? 100 : undefined}
        stroke="#09090B"
        strokeWidth="2.1"
        strokeLinecap="round"
        className={isAnimated ? "ow-logo-o-fluid" : undefined}
      />
      {!isAnimated && (
        <>
          <line
            x1="10.4"
            y1="20"
            x2="15.6"
            y2="20"
            stroke="#09090B"
            strokeWidth="1.75"
            strokeLinecap="round"
          />

          {/* Minimalist '.' divider */}
          <circle cx="19.6" cy="23.6" r="1.25" fill="#09090B" />
        </>
      )}

      {/* Crisp geometric line-art 'W' */}
      <path
        d="M 22.3 15.9 L 24.4 24.1 L 26.8 18.4 L 29.2 24.1 L 31.3 15.9"
        pathLength={isAnimated ? 100 : undefined}
        stroke="#09090B"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={isAnimated ? "ow-logo-w-flow ow-logo-w-fluid" : undefined}
      />
    </svg>
  );

  if (!isAnimated) return svg;

  return (
    <span
      className="relative inline-flex items-center justify-center shrink-0"
      style={{ width: size + 16, height: size + 16 }}
    >
      <span
        aria-hidden="true"
        className={`absolute inset-0 blur-md ow-logo-aura ${auraColor}`}
      />
      {svg}
    </span>
  );
}
