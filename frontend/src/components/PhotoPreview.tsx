"use client";

import React, { useRef, useState } from "react";
import {
  Download,
  ExternalLink,
  Image as ImageIcon,
  Maximize2,
  RotateCcw,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

interface PhotoPreviewProps {
  url: string;
  fileName: string;
  allowDownload?: boolean;
  onDownload?: () => void;
  heightClassName?: string;
  className?: string;
}

/**
 * Interactive photo lightbox stage supporting wheel/button zoom (50%–400%),
 * click-and-drag panning, 90° rotation, and native browser fullscreen.
 */
export function PhotoPreview({
  url,
  fileName,
  allowDownload = true,
  onDownload,
  heightClassName = "h-[64vh]",
  className = "",
}: PhotoPreviewProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragStartRef = useRef({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [rotation, setRotation] = useState(0);
  const [dragging, setDragging] = useState(false);

  function resetTransform() {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setRotation(0);
  }

  function enterNativeFullscreen() {
    stageRef.current?.requestFullscreen?.().catch(() => {});
  }

  return (
    <div
      ref={stageRef}
      className={`w-full flex flex-col rounded-xl border border-zinc-800 bg-zinc-950 overflow-hidden text-zinc-100 ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-zinc-800 bg-zinc-900/85 text-xs">
        <span className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-200">
          <ImageIcon className="w-3.5 h-3.5" /> Photo Viewer
        </span>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-950 p-0.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
              aria-label="Zoom out photo"
              title="Zoom Out"
              className="p-1.5 rounded hover:bg-zinc-800 text-zinc-300 hover:text-white"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono text-[11px] text-zinc-200 px-2 min-w-[48px] text-center">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
              aria-label="Zoom in photo"
              title="Zoom In"
              className="p-1.5 rounded hover:bg-zinc-800 text-zinc-300 hover:text-white"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setRotation((r) => (r + 90) % 360)}
            aria-label="Rotate 90 degrees"
            title="Rotate 90°"
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 px-2 py-1.5 text-[11px] text-zinc-200 transition"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={resetTransform}
            aria-label="Reset zoom and rotation"
            title="Reset View"
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 px-2 py-1.5 text-[11px] text-zinc-200 transition"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset
          </button>
          <button
            type="button"
            onClick={enterNativeFullscreen}
            aria-label="Fullscreen photo"
            title="Native Fullscreen"
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 px-2 py-1.5 text-[11px] text-zinc-200 transition"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>

          {allowDownload && (
            <>
              <button
                type="button"
                onClick={() => window.open(url, "_blank", "noopener,noreferrer")}
                aria-label="Open photo in new tab"
                title="Open in New Tab"
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 px-2 py-1.5 text-[11px] text-zinc-200 transition"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
              {onDownload && (
                <button
                  type="button"
                  onClick={onDownload}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 px-2.5 py-1.5 text-[11px] text-zinc-200 transition"
                >
                  <Download className="w-3.5 h-3.5" /> Download
                </button>
              )}
            </>
          )}
        </div>
      </div>

      <div
        className={`w-full ${heightClassName} overflow-hidden flex items-center justify-center bg-black/80 select-none ${
          zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"
        }`}
        onWheel={(e) => {
          const delta = e.deltaY < 0 ? 0.2 : -0.2;
          setZoom((z) => {
            const next = Math.min(4, Math.max(0.5, Number((z + delta).toFixed(2))));
            if (next <= 1) setPan({ x: 0, y: 0 });
            return next;
          });
        }}
        onDoubleClick={() => {
          if (zoom > 1) {
            resetTransform();
          } else {
            setZoom(2);
          }
        }}
        onMouseDown={(e) => {
          if (zoom <= 1) return;
          setDragging(true);
          dragStartRef.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
        }}
        onMouseMove={(e) => {
          if (!dragging) return;
          setPan({ x: e.clientX - dragStartRef.current.x, y: e.clientY - dragStartRef.current.y });
        }}
        onMouseUp={() => setDragging(false)}
        onMouseLeave={() => setDragging(false)}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={url}
          alt={fileName}
          draggable={false}
          onContextMenu={(e) => {
            if (!allowDownload) e.preventDefault();
          }}
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg)`,
          }}
          className="max-h-full max-w-full object-contain transition-transform duration-75"
        />
      </div>
    </div>
  );
}
