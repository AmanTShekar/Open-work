"use client";

import React from "react";

interface SplitResizeHandleProps {
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onDoubleClick?: () => void;
  onStep?: (deltaPx: number) => void;
  label?: string;
  className?: string;
}

/**
 * Slim vertical drag handle for resizing adjacent workspace panels on desktop viewports.
 */
export function SplitResizeHandle({
  onPointerDown,
  onDoubleClick,
  onStep,
  label = "Resize side panel",
  className = "",
}: SplitResizeHandleProps) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      tabIndex={0}
      title={`${label} (drag to adjust, double-click to reset)`}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      onKeyDown={(e) => {
        if (!onStep) return;
        if (e.key === "ArrowRight") {
          e.preventDefault();
          onStep(24);
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          onStep(-24);
        }
      }}
      className={`group hidden md:flex w-2 -mx-1 z-20 shrink-0 cursor-col-resize select-none items-center justify-center focus-visible:outline-none ${className}`}
    >
      <div className="w-[3px] h-full bg-transparent group-hover:bg-indigo-400/75 group-focus-visible:bg-indigo-400 transition-colors flex items-center justify-center">
        <span className="w-[3px] h-10 rounded-full bg-zinc-700/80 group-hover:bg-indigo-300 transition-colors" />
      </div>
    </div>
  );
}
