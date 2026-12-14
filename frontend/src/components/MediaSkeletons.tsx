"use client";

import React from "react";

interface MediaCardsSkeletonProps {
  count?: number;
}

/** Skeleton card grid matching the exact spacing, aspect-[16/10] card fill, and footer layout of MediaHub. */
export function MediaCardsSkeleton({ count = 8 }: MediaCardsSkeletonProps) {
  return (
    <div
      role="status"
      aria-label="Loading media files"
      className="grid grid-cols-[repeat(auto-fill,minmax(285px,1fr))] gap-5"
    >
      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          className="rounded-2xl border border-zinc-800/85 bg-[#0d0d11] overflow-hidden flex flex-col shadow-lg shadow-black/25"
        >
          {/* Edge-to-edge 16:10 thumbnail shimmer */}
          <div className="aspect-[16/10] w-full relative ow-skeleton border-b border-zinc-800/80">
            <div className="absolute top-3 left-3 h-5 w-9 rounded-lg bg-zinc-900/90 border border-zinc-800/80" />
            <div className="absolute top-3 right-3 h-5 w-12 rounded-lg bg-zinc-900/90 border border-zinc-800/80" />
          </div>

          {/* Card body skeleton */}
          <div className="p-4 flex-1 flex flex-col gap-3">
            <div className="space-y-2">
              <div className="h-4 w-4/5 rounded-md ow-skeleton" />
              <div className="h-3.5 w-1/2 rounded-md ow-skeleton" />
              <div className="flex items-center gap-2 pt-0.5">
                <div className="h-3 w-12 rounded ow-skeleton" />
                <div className="h-3.5 w-3.5 rounded-full ow-skeleton" />
                <div className="h-3 w-20 rounded ow-skeleton" />
              </div>
            </div>

            <div className="mt-auto space-y-3">
              <div className="flex items-center gap-1.5">
                <div className="h-5 w-16 rounded-full ow-skeleton" />
                <div className="h-5 w-14 rounded-full ow-skeleton" />
                <div className="h-5 w-14 rounded-md ow-skeleton" />
              </div>

              <div className="pt-3 border-t border-zinc-800/80 flex items-center gap-1.5">
                <div className="h-9 flex-1 rounded-xl ow-skeleton" />
                <div className="h-9 w-9 rounded-xl ow-skeleton" />
                <div className="h-9 w-9 rounded-xl ow-skeleton" />
                <div className="h-9 w-11 rounded-xl ow-skeleton" />
                <div className="h-9 w-9 rounded-xl ow-skeleton" />
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Full-tab skeleton loader shown while Creative Gallery, Video & Files hydrates or switches workspaces. */
export function MediaGallerySkeleton() {
  return (
    <div role="status" aria-label="Loading Creative Gallery, Video and Files" className="p-6 space-y-5 min-h-full">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-zinc-800/80">
        <div className="space-y-2">
          <div className="h-7 w-72 max-w-[80vw] rounded-lg ow-skeleton" />
          <div className="h-4 w-96 max-w-[85vw] rounded-md ow-skeleton" />
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="h-10 w-32 rounded-xl ow-skeleton" />
          <div className="h-10 w-44 rounded-xl ow-skeleton" />
          <div className="h-10 w-36 rounded-xl ow-skeleton" />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-800/85 bg-[#0d0d11] p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[52, 92, 68, 66, 98, 96].map((w, i) => (
            <div key={i} className="h-8 rounded-lg ow-skeleton" style={{ width: w }} />
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="h-9 w-48 rounded-xl ow-skeleton" />
          <div className="h-9 w-36 rounded-xl ow-skeleton" />
          <div className="h-9 w-36 rounded-xl ow-skeleton" />
        </div>
      </div>

      <MediaCardsSkeleton count={8} />
    </div>
  );
}

interface MediaPreviewSkeletonProps {
  kind: "video" | "doc" | "image" | "generic";
  className?: string;
}

/** Content-aware skeleton placeholder used inside lightbox, video, PDF, code, and comparison viewers. */
export function MediaPreviewSkeleton({ kind, className = "" }: MediaPreviewSkeletonProps) {
  if (kind === "video") {
    return (
      <div
        role="status"
        aria-label="Loading video stream"
        className={`w-full max-w-4xl rounded-xl border border-zinc-800 bg-zinc-950 overflow-hidden ${className}`}
      >
        <div className="aspect-video w-full ow-skeleton flex flex-col items-center justify-center gap-3 relative">
          <div className="w-16 h-16 rounded-full border border-zinc-700/80 bg-zinc-900/90 flex items-center justify-center">
            <div className="w-0 h-0 ml-1 border-y-[9px] border-y-transparent border-l-[15px] border-l-zinc-400/80" />
          </div>
          <span className="text-xs font-medium text-zinc-400">Buffering stream preview...</span>
        </div>
        <div className="px-4 py-3 border-t border-zinc-800/80 flex items-center gap-3">
          <div className="h-3.5 w-3.5 rounded ow-skeleton" />
          <div className="h-2 flex-1 rounded-full ow-skeleton" />
          <div className="h-3.5 w-16 rounded ow-skeleton" />
        </div>
      </div>
    );
  }

  if (kind === "doc") {
    return (
      <div
        role="status"
        aria-label="Loading document preview"
        className={`w-full max-w-3xl h-full min-h-[380px] rounded-xl border border-zinc-800 bg-zinc-950 p-6 flex flex-col gap-4 ${className}`}
      >
        <div className="flex items-center justify-between gap-3 pb-3 border-b border-zinc-800/80">
          <div className="h-5 w-48 rounded ow-skeleton" />
          <div className="h-5 w-20 rounded ow-skeleton" />
        </div>
        <div className="space-y-3 flex-1">
          <div className="h-6 w-2/3 rounded ow-skeleton" />
          <div className="h-3.5 w-full rounded ow-skeleton" />
          <div className="h-3.5 w-11/12 rounded ow-skeleton" />
          <div className="h-3.5 w-4/5 rounded ow-skeleton" />
          <div className="pt-3 space-y-2.5">
            <div className="h-3.5 w-full rounded ow-skeleton" />
            <div className="h-3.5 w-5/6 rounded ow-skeleton" />
            <div className="h-3.5 w-3/4 rounded ow-skeleton" />
          </div>
          <div className="pt-3 space-y-2.5">
            <div className="h-28 w-full rounded-xl ow-skeleton" />
            <div className="h-3.5 w-2/3 rounded ow-skeleton" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-label="Loading preview"
      className={`w-full max-w-3xl aspect-[16/10] max-h-[68vh] rounded-2xl border border-zinc-800/80 ow-skeleton flex flex-col items-center justify-center gap-3 ${className}`}
    >
      <div className="w-12 h-12 rounded-2xl border border-zinc-700/70 bg-zinc-900/80" />
      <div className="h-3.5 w-40 rounded bg-zinc-900/80" />
    </div>
  );
}

/** Generic sleek workspace module skeleton for dynamic code-split tabs. */
export function WorkspaceModuleSkeleton() {
  return (
    <div role="status" aria-label="Loading workspace module" className="p-6 space-y-5">
      <div className="flex items-center justify-between gap-4 pb-4 border-b border-zinc-800/80">
        <div className="space-y-2">
          <div className="h-6 w-56 rounded-lg ow-skeleton" />
          <div className="h-3.5 w-80 max-w-[75vw] rounded ow-skeleton" />
        </div>
        <div className="h-9 w-28 rounded-xl ow-skeleton" />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-32 rounded-2xl border border-zinc-800/80 ow-skeleton" />
        ))}
      </div>
      <div className="h-64 rounded-2xl border border-zinc-800/80 ow-skeleton" />
    </div>
  );
}
