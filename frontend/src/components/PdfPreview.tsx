"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, Download, ExternalLink, FileText } from "lucide-react";
import { MediaPreviewSkeleton } from "./MediaSkeletons";

interface PdfPreviewProps {
  url: string;
  fileName: string;
  sizeBytes?: number;
  allowDownload?: boolean;
  onDownload?: () => void;
  heightClassName?: string;
  className?: string;
}

const MAX_BLOB_PDF_BYTES = 25 * 1024 * 1024;

/**
 * Renders PDFs reliably inside the workspace via a same-origin typed Blob URL
 * (bypassing cross-origin X-Frame-Options/attachment issues), falling back
 * to direct iframe streaming when files exceed 25 MB or omit CORS headers.
 */
export function PdfPreview({
  url,
  fileName,
  sizeBytes,
  allowDownload = true,
  onDownload,
  heightClassName = "h-[66vh]",
  className = "",
}: PdfPreviewProps) {
  const [iframeSrc, setIframeSrc] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [directMode, setDirectMode] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let createdBlobUrl = "";
    const toolbarSuffix = allowDownload ? "" : "#toolbar=0";

    setLoading(true);
    setError("");
    setDirectMode(false);
    setIframeSrc("");

    if (typeof sizeBytes === "number" && sizeBytes > MAX_BLOB_PDF_BYTES) {
      setDirectMode(true);
      setIframeSrc(`${url}${toolbarSuffix}`);
      setLoading(false);
      return () => controller.abort();
    }

    fetch(url, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} while loading PDF`);
        }
        const buf = await res.arrayBuffer();
        if (controller.signal.aborted) return;
        const blob = new Blob([buf], { type: "application/pdf" });
        createdBlobUrl = URL.createObjectURL(blob);
        setIframeSrc(`${createdBlobUrl}${toolbarSuffix}`);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        // Network/CORS errors (TypeError) fall back to direct iframe URL when framing is permitted.
        if (err instanceof TypeError) {
          setDirectMode(true);
          setIframeSrc(`${url}${toolbarSuffix}`);
          return;
        }
        setError(err instanceof Error ? err.message : "Failed to load PDF preview");
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
      if (createdBlobUrl) {
        URL.revokeObjectURL(createdBlobUrl);
      }
    };
  }, [url, sizeBytes, allowDownload]);

  const sizeLabel =
    typeof sizeBytes === "number" && sizeBytes > 0
      ? sizeBytes < 1024 * 1024
        ? `${(sizeBytes / 1024).toFixed(1)} KB`
        : `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`
      : "";

  return (
    <div
      className={`w-full flex flex-col rounded-xl border border-zinc-800 bg-zinc-950 overflow-hidden text-zinc-100 ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-zinc-800 bg-zinc-900/80 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-200 shrink-0">
            <FileText className="w-3 h-3" /> PDF Document
          </span>
          {sizeLabel && <span className="text-[11px] text-zinc-400">{sizeLabel}</span>}
          {directMode && (
            <span className="text-[10px] text-zinc-500">Direct stream</span>
          )}
        </div>

        {allowDownload && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={!iframeSrc}
              onClick={() => {
                if (iframeSrc) window.open(iframeSrc, "_blank", "noopener,noreferrer");
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 disabled:opacity-50 px-2 py-1 text-[11px] text-zinc-200 transition"
            >
              <ExternalLink className="w-3 h-3" /> Open Tab
            </button>
            {onDownload && (
              <button
                type="button"
                onClick={onDownload}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 px-2 py-1 text-[11px] text-zinc-200 transition"
              >
                <Download className="w-3 h-3" /> Download
              </button>
            )}
          </div>
        )}
      </div>

      <div className={`w-full ${heightClassName} bg-zinc-900/60 flex items-center justify-center p-4`}>
        {loading ? (
          <MediaPreviewSkeleton kind="doc" className="max-w-4xl h-full border-zinc-800/80" />
        ) : error ? (
          <div className="py-10 px-6 text-center space-y-3">
            <AlertTriangle className="w-7 h-7 text-amber-400 mx-auto" />
            <p className="text-xs font-medium text-zinc-200">Unable to load PDF preview</p>
            <p className="text-[11px] text-zinc-400">{error}</p>
            {allowDownload && onDownload && (
              <button
                type="button"
                onClick={onDownload}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white"
              >
                <Download className="w-3.5 h-3.5" /> Download PDF
              </button>
            )}
          </div>
        ) : iframeSrc ? (
          <iframe
            src={iframeSrc}
            title={fileName}
            className="w-full h-full border-0 bg-white"
          />
        ) : null}
      </div>
    </div>
  );
}
