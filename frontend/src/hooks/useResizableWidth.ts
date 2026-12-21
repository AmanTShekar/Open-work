"use client";

import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";

interface UseResizableWidthOptions {
  storageKey: string;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  edge: "left" | "right";
}

function clampWidth(val: number, minWidth: number, maxWidth: number): number {
  const viewportCap =
    typeof window !== "undefined" ? Math.max(minWidth, window.innerWidth - 160) : maxWidth;
  return Math.round(Math.max(minWidth, Math.min(Math.min(maxWidth, viewportCap), val)));
}

/**
 * Persists a drag-resizable panel width in localStorage while staying hydration-safe.
 */
export function useResizableWidth({
  storageKey,
  defaultWidth,
  minWidth,
  maxWidth,
  edge,
}: UseResizableWidthOptions) {
  const [width, setWidth] = useState<number>(defaultWidth);
  const [isResizing, setIsResizing] = useState<boolean>(false);
  const widthRef = useRef<number>(defaultWidth);

  useEffect(() => {
    widthRef.current = width;
  }, [width]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed > 0) {
          const next = clampWidth(parsed, minWidth, maxWidth);
          widthRef.current = next;
          setWidth(next);
          return;
        }
      }
    } catch {
      // ignore storage errors
    }
    setWidth(defaultWidth);
    widthRef.current = defaultWidth;
  }, [storageKey, defaultWidth, minWidth, maxWidth]);

  const persistWidth = useCallback(
    (next: number) => {
      try {
        window.localStorage.setItem(storageKey, String(next));
      } catch {
        // ignore storage errors
      }
    },
    [storageKey]
  );

  const commitWidth = useCallback(
    (rawNext: number) => {
      const clamped = clampWidth(rawNext, minWidth, maxWidth);
      widthRef.current = clamped;
      setWidth(clamped);
      persistWidth(clamped);
    },
    [minWidth, maxWidth, persistWidth]
  );

  const resetWidth = useCallback(() => {
    commitWidth(defaultWidth);
  }, [commitWidth, defaultWidth]);

  const stepWidth = useCallback(
    (deltaPx: number) => {
      const signed = edge === "right" ? deltaPx : -deltaPx;
      commitWidth(widthRef.current + signed);
    },
    [commitWidth, edge]
  );

  const startResize = useCallback(
    (e: React.PointerEvent<HTMLElement> | React.MouseEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startW = widthRef.current;
      setIsResizing(true);

      const prevCursor = document.body.style.cursor;
      const prevSelect = document.body.style.userSelect;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";

      function onMove(ev: PointerEvent | MouseEvent) {
        const delta = edge === "right" ? ev.clientX - startX : startX - ev.clientX;
        const next = clampWidth(startW + delta, minWidth, maxWidth);
        widthRef.current = next;
        setWidth(next);
      }

      function onEnd() {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onEnd);
        window.removeEventListener("pointercancel", onEnd);
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onEnd);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevSelect;
        setIsResizing(false);
        persistWidth(widthRef.current);
      }

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onEnd);
      window.addEventListener("pointercancel", onEnd);
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onEnd);
    },
    [edge, maxWidth, minWidth, persistWidth]
  );

  return {
    width,
    isResizing,
    startResize,
    resetWidth,
    stepWidth,
    setWidth: commitWidth,
  };
}
