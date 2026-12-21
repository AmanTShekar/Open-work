"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Download,
  ExternalLink,
  Film,
  Maximize2,
  PictureInPicture2,
} from "lucide-react";
import { classifyVideoFile } from "@/lib/filePreview";
import { CustomSelect } from "./CustomSelect";
import { MediaPreviewSkeleton } from "./MediaSkeletons";

interface VideoPreviewProps {
  url: string;
  fileName: string;
  mimeType?: string;
  allowDownload?: boolean;
  onDownload?: () => void;
  externalVideoRef?: React.RefObject<HTMLVideoElement | null>;
  heightClassName?: string;
  className?: string;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

/**
 * Unified video player supporting MP4, WebM, MOV, MKV, AVI, OGV, 3GP, WMV, FLV, and MPEG streams
 * with playback rate control, PiP, fullscreen, and graceful codec fallback.
 */
export function VideoPreview({
  url,
  fileName,
  mimeType,
  allowDownload = true,
  onDownload,
  externalVideoRef,
  heightClassName = "max-h-[68vh]",
  className = "",
}: VideoPreviewProps) {
  const internalRef = useRef<HTMLVideoElement | null>(null);
  const videoRef = externalVideoRef || internalRef;
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [speed, setSpeed] = useState<number>(1);
  const [codecError, setCodecError] = useState(false);
  const [videoReady, setVideoReady] = useState(false);

  useEffect(() => {
    setVideoReady(false);
    setCodecError(false);
  }, [url]);

  const variant = useMemo(
    () => classifyVideoFile(fileName, mimeType) || { mime: mimeType || "video/mp4", label: "Video Stream" },
    [fileName, mimeType]
  );

  function changeSpeed(next: number) {
    setSpeed(next);
    if (videoRef.current) {
      videoRef.current.playbackRate = next;
    }
  }

  async function togglePiP() {
    const el = videoRef.current;
    if (!el || typeof document === "undefined") return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (typeof el.requestPictureInPicture === "function") {
        await el.requestPictureInPicture();
      }
    } catch {}
  }

  function enterFullscreen() {
    const el = videoRef.current || stageRef.current;
    el?.requestFullscreen?.().catch(() => {});
  }

  return (
    <div
      ref={stageRef}
      className={`w-full flex flex-col rounded-xl border border-zinc-800 bg-zinc-950 overflow-hidden text-zinc-100 ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-zinc-800 bg-zinc-900/85 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-pink-500/30 bg-pink-500/10 px-2 py-0.5 text-[11px] font-medium text-pink-200">
            <Film className="w-3.5 h-3.5" /> {variant.label}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <CustomSelect
            ariaLabel="Playback speed"
            size="xs"
            align="right"
            value={String(speed)}
            onChange={(val) => changeSpeed(Number(val))}
            options={SPEED_OPTIONS.map((s) => ({
              value: String(s),
              label: `${s}x`,
            }))}
            className="w-20"
            minMenuWidth={100}
          />

          <button
            type="button"
            onClick={togglePiP}
            aria-label="Picture in Picture"
            title="Picture-in-Picture"
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 px-2 py-1.5 text-[11px] text-zinc-200 transition"
          >
            <PictureInPicture2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={enterFullscreen}
            aria-label="Fullscreen video"
            title="Fullscreen Player"
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 px-2 py-1.5 text-[11px] text-zinc-200 transition"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>

          {allowDownload && (
            <>
              <button
                type="button"
                onClick={() => window.open(url, "_blank", "noopener,noreferrer")}
                aria-label="Open video in new tab"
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

      <div className="w-full bg-black flex items-center justify-center relative min-h-[240px]">
        {!codecError && !videoReady && (
          <div className="absolute inset-0 z-10 pointer-events-none flex items-center justify-center p-4 bg-zinc-950/90">
            <MediaPreviewSkeleton kind="video" className="border-zinc-800/70 shadow-none" />
          </div>
        )}
        {codecError ? (
          <div className="py-12 px-6 text-center space-y-3">
            <AlertTriangle className="w-8 h-8 text-amber-400 mx-auto" />
            <p className="text-sm font-semibold text-white">Browser Codec Unavailable for {variant.label}</p>
            <p className="text-xs text-zinc-400 max-w-md mx-auto">
              This browser cannot natively decode the audio/video tracks inside <span className="font-mono text-zinc-200">{fileName}</span>. Download it or open in a desktop player like VLC.
            </p>
            {allowDownload && (
              <div className="flex items-center justify-center gap-2 pt-1">
                {onDownload && (
                  <button
                    type="button"
                    onClick={onDownload}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-zinc-200 px-4 py-2 text-xs font-semibold text-zinc-950 transition"
                  >
                    <Download className="w-3.5 h-3.5" /> Download Video
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <video
            key={url}
            ref={videoRef}
            src={url}
            controls
            playsInline
            preload="metadata"
            controlsList={allowDownload ? undefined : "nodownload"}
            onLoadedMetadata={() => {
              if (videoRef.current) videoRef.current.playbackRate = speed;
              setVideoReady(true);
            }}
            onCanPlay={() => setVideoReady(true)}
            onError={() => {
              setVideoReady(true);
              setCodecError(true);
            }}
            onContextMenu={(e) => {
              if (!allowDownload) e.preventDefault();
            }}
            className={`w-full ${heightClassName} bg-black focus:outline-none`}
          />
        )}
      </div>
    </div>
  );
}
