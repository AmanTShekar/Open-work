"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import {
  Archive,
  Clock,
  Download,
  ExternalLink,
  File as FileIcon,
  MapPin,
  MessageSquare,
  PanelRightClose,
  PanelRightOpen,
  RotateCcw,
  ShieldCheck,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { API_BASE, guestApi } from "@/lib/api";
import { PasswordInput } from "@/components/PasswordInput";
import {
  classifyAudioFile,
  classifyTextFile,
  classifyVideoFile,
  isImageAsset,
  isPdfAsset,
} from "@/lib/filePreview";
import { OpenWorkStatusScreen } from "@/components/OpenWorkStatusScreen";
import { PdfPreview } from "@/components/PdfPreview";
import { TextCodePreview } from "@/components/TextCodePreview";
import { VideoPreview } from "@/components/VideoPreview";
import type { AnnotationDTO, GuestPortalResponse } from "@/lib/types";

function formatMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function formatBytes(bytes: number): string {
  if (!bytes) return "External Media";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export default function GuestSharePortalPage() {
  const params = useParams<{ token: string }>();
  const token = params?.token || "";
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [portal, setPortal] = useState<GuestPortalResponse | null>(null);
  const [guestToken, setGuestToken] = useState<string>("");
  const [passwordInput, setPasswordInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Review state
  const [zoom, setZoom] = useState(1);
  const [hideSidebar, setHideSidebar] = useState(false);
  const [pinMode, setPinMode] = useState(false);
  const [pendingPin, setPendingPin] = useState<{ x: number; y: number } | null>(null);
  const [guestName, setGuestName] = useState("");
  const [commentBody, setCommentBody] = useState("");
  const [posting, setPosting] = useState(false);

  const loadPortal = useCallback(() => {
    if (!token) return;
    setLoading(true);
    setError("");
    let savedTok = "";
    try {
      savedTok = sessionStorage.getItem(`nexus_guest_${token}`) || "";
    } catch {
      savedTok = "";
    }
    guestApi
      .getPortal(token, savedTok || undefined)
      .then((res) => {
        setPortal(res);
        if (res.guest_token) {
          setGuestToken(res.guest_token);
        } else if (savedTok && res.asset) {
          setGuestToken(savedTok);
        }
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Share link unavailable"))
      .finally(() => setLoading(false));
  }, [token]);

  useEffect(() => {
    loadPortal();
  }, [loadPortal]);

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const res = await guestApi.verifyPassword(token, passwordInput);
      setPortal(res);
      if (res.guest_token) {
        setGuestToken(res.guest_token);
        try {
          sessionStorage.setItem(`nexus_guest_${token}`, res.guest_token);
        } catch {
          // ignore storage unavailability
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Incorrect password");
    }
  }

  function handleImageClick(e: React.MouseEvent<HTMLDivElement>) {
    if (!pinMode || !portal?.share.allow_comments) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.round(((e.clientX - rect.left) / rect.width) * 1000) / 10;
    const y = Math.round(((e.clientY - rect.top) / rect.height) * 1000) / 10;
    setPendingPin({ x, y });
    setPinMode(false);
  }

  async function submitFeedback(e: React.FormEvent) {
    e.preventDefault();
    if (!portal?.asset || !commentBody.trim()) return;
    setError("");
    setPosting(true);
    try {
      let kind: "pin" | "timestamp" | "comment" = "comment";
      let tsMs: number | undefined;
      if (pendingPin) {
        kind = "pin";
      } else if (portal.asset.mime_type.startsWith("video/") && videoRef.current) {
        kind = "timestamp";
        tsMs = Math.round(videoRef.current.currentTime * 1000);
      }

      const res = await guestApi.postAnnotation(token, guestToken || undefined, {
        guest_name: guestName.trim() || "Client Reviewer",
        kind,
        x_percent: pendingPin?.x,
        y_percent: pendingPin?.y,
        timestamp_ms: tsMs,
        body: commentBody.trim(),
      });
      setPortal((prev) =>
        prev
          ? { ...prev, annotations: [...(prev.annotations || []), res.annotation as AnnotationDTO] }
          : prev
      );
      setCommentBody("");
      setPendingPin(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit feedback");
    } finally {
      setPosting(false);
    }
  }

  if (loading) {
    return (
      <OpenWorkStatusScreen
        mode="loading"
        title="Opening Client Review Portal"
        description="Verifying secure share link access and preparing preview assets..."
      />
    );
  }

  if (!portal) {
    return (
      <OpenWorkStatusScreen
        mode="error"
        title="Review Link Unavailable"
        description={error || "This link may have expired or been revoked by the team."}
        actionLabel="Try Again"
        onAction={loadPortal}
        secondaryLabel="Open OpenWork"
        onSecondaryAction={() => window.location.assign("/")}
      />
    );
  }

  if (portal.share.requires_password && !portal.asset) {
    return (
      <div className="min-h-screen bg-zinc-950 text-zinc-100 flex items-center justify-center p-6">
        <form onSubmit={handleUnlock} className="max-w-sm w-full rounded-2xl border border-zinc-800 bg-zinc-900 p-6 space-y-4 shadow-2xl">
          <div className="flex items-center gap-2 text-indigo-400">
            <ShieldCheck className="w-5 h-5" />
            <span className="text-xs font-semibold uppercase tracking-wider">Client Review Access</span>
          </div>
          <div>
            <h1 className="text-base font-semibold text-zinc-100">{portal.share.title}</h1>
            <p className="text-xs text-zinc-400 mt-1">Enter the share password provided by the studio to inspect and review.</p>
          </div>
          {error && <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</div>}
          <PasswordInput
            required
            autoFocus
            value={passwordInput}
            onChange={(e) => setPasswordInput(e.target.value)}
            placeholder="Share password..."
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
          />
          <button type="submit" className="w-full rounded-lg bg-indigo-600 hover:bg-indigo-500 py-2 text-xs font-medium text-white">
            Unlock Review
          </button>
        </form>
      </div>
    );
  }

  const asset = portal.asset!;
  const annotations = portal.annotations || [];
  const isImage = isImageAsset(asset.file_name, asset.mime_type);
  const videoInfo = classifyVideoFile(asset.file_name, asset.mime_type);
  const audioInfo = classifyAudioFile(asset.file_name, asset.mime_type);
  const isVideo = Boolean(videoInfo || audioInfo);
  const isPdf = isPdfAsset(asset.file_name, asset.mime_type);
  const isZip = asset.mime_type === "application/zip" || asset.file_name.toLowerCase().endsWith(".zip");
  const textInfo = classifyTextFile(asset.file_name, asset.mime_type);

  return (
    <div className="min-h-screen flex flex-col bg-zinc-950 text-zinc-100">
      {/* Top Bar (Strictly Client Scoped — No Internal Company Navigation) */}
      <header className="px-5 py-3 border-b border-zinc-800 bg-zinc-900/60 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-indigo-600 flex items-center justify-center font-bold text-xs text-white">N</div>
          <div className="min-w-0">
            <h1 className="text-sm font-semibold truncate">{portal.share.title}</h1>
            <p className="text-[11px] text-zinc-400 truncate">
              {asset.file_name} · v{asset.version_number} · {formatBytes(asset.size_bytes)} · Expires{" "}
              {new Date(portal.share.expires_at).toLocaleDateString()}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isImage && asset.url && (
            <>
              <button onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))} className="p-1.5 rounded bg-zinc-800 hover:bg-zinc-700" title="Zoom Out">
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-xs font-mono w-10 text-center">{Math.round(zoom * 100)}%</span>
              <button onClick={() => setZoom((z) => Math.min(4, z + 0.25))} className="p-1.5 rounded bg-zinc-800 hover:bg-zinc-700" title="Zoom In">
                <ZoomIn className="w-4 h-4" />
              </button>
              <button onClick={() => setZoom(1)} className="p-1.5 rounded bg-zinc-800 hover:bg-zinc-700" title="Reset Zoom">
                <RotateCcw className="w-4 h-4" />
              </button>
              {portal.share.allow_comments && (
                <button
                  onClick={() => setPinMode((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium ${
                    pinMode ? "bg-pink-600 text-white" : "bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
                  }`}
                >
                  <MapPin className="w-3.5 h-3.5" /> {pinMode ? "Click image to pin" : "Drop Pin"}
                </button>
              )}
            </>
          )}

          {portal.share.allow_download && asset.download_url && (
            <a
              href={asset.download_url}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white"
            >
              <Download className="w-3.5 h-3.5" /> Download
            </a>
          )}
          {portal.share.allow_download && asset.drive_web_url && (
            <a
              href={asset.drive_web_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 px-3 py-1.5 text-xs text-zinc-200"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Open Drive
            </a>
          )}
          <button
            type="button"
            onClick={() => setHideSidebar((v) => !v)}
            title={hideSidebar ? "Show Feedback Sidebar" : "Expand Preview / Hide Sidebar"}
            className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 px-2.5 py-1.5 text-xs text-zinc-200"
          >
            {hideSidebar ? <PanelRightOpen className="w-3.5 h-3.5" /> : <PanelRightClose className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{hideSidebar ? "Feedback" : "Expand"}</span>
          </button>
        </div>
      </header>

      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        {/* Media Viewport */}
        <main className="flex-1 overflow-auto flex items-center justify-center p-6 bg-black/50">
          {isImage && asset.url && (
            <div
              className={`relative transition-transform duration-75 ${pinMode ? "cursor-crosshair" : "cursor-default"}`}
              style={{ transform: `scale(${zoom})` }}
              onClick={handleImageClick}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={asset.url}
                alt={asset.file_name}
                onContextMenu={(e) => {
                  if (!portal.share.allow_download) e.preventDefault();
                }}
                draggable={false}
                className="max-h-[78vh] object-contain rounded-lg select-none"
              />
              {annotations
                .filter((a) => a.kind === "pin" && a.x_percent !== null && a.y_percent !== null)
                .map((pin, idx) => (
                  <div
                    key={pin.id}
                    title={`${pin.author_username}: ${pin.body}`}
                    style={{ left: `${pin.x_percent}%`, top: `${pin.y_percent}%` }}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full border-2 border-white flex items-center justify-center text-[10px] font-bold shadow-lg ${
                      pin.resolved ? "bg-emerald-500" : "bg-pink-600"
                    }`}
                  >
                    {idx + 1}
                  </div>
                ))}
            </div>
          )}

          {videoInfo && asset.source_type === "upload" && asset.url && (
            <VideoPreview
              url={asset.url}
              fileName={asset.file_name}
              mimeType={asset.mime_type}
              externalVideoRef={videoRef}
              allowDownload={portal.share.allow_download}
              heightClassName={hideSidebar ? "max-h-[82vh]" : "max-h-[76vh]"}
              className={hideSidebar ? "max-w-[94vw] shadow-2xl" : "max-w-5xl shadow-2xl"}
            />
          )}

          {!videoInfo && audioInfo && asset.source_type === "upload" && asset.url && (
            <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-6 space-y-3">
              <p className="text-xs font-medium text-amber-300 text-center">{audioInfo.label}</p>
              <audio src={asset.url} controls className="w-full" />
            </div>
          )}

          {asset.source_type === "gdrive" && (
            asset.stream_proxy_path ? (
              <video
                ref={videoRef}
                src={`${API_BASE}${asset.stream_proxy_path}`}
                controls
                controlsList={portal.share.allow_download ? undefined : "nodownload"}
                onContextMenu={(e) => {
                  if (!portal.share.allow_download) e.preventDefault();
                }}
                className="max-h-[78vh] w-full max-w-4xl rounded-xl border border-zinc-800 bg-black"
              />
            ) : (
              asset.preview_embed_url && (
                <iframe
                  src={asset.preview_embed_url}
                  className="w-full max-w-4xl h-[75vh] rounded-xl border border-zinc-800 bg-zinc-950"
                  allow="autoplay; encrypted-media; fullscreen"
                  allowFullScreen
                />
              )
            )
          )}

          {isZip && (
            <div className="w-full max-w-2xl rounded-2xl border border-zinc-800 bg-zinc-900 p-5 space-y-3">
              <div className="flex items-center gap-2 text-amber-400">
                <Archive className="w-5 h-5" />
                <h2 className="text-sm font-semibold text-zinc-100">Archive Preview ({asset.zip_manifest.length} entries)</h2>
              </div>
              <div className="max-h-96 overflow-y-auto divide-y divide-zinc-800 font-mono text-xs">
                {asset.zip_manifest.map((entry) => (
                  <div key={entry.path} className="py-1.5 flex items-center justify-between gap-2 text-zinc-300">
                    <span className="truncate">{entry.path}</span>
                    <span className="text-zinc-500 shrink-0">{entry.is_dir ? "dir" : formatBytes(entry.size)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {isPdf && asset.source_type === "upload" && asset.url && (
            <PdfPreview
              url={asset.url}
              fileName={asset.file_name}
              sizeBytes={asset.size_bytes}
              allowDownload={portal.share.allow_download}
              heightClassName={hideSidebar ? "h-[82vh]" : "h-[74vh]"}
              className={hideSidebar ? "max-w-[94vw] shadow-2xl" : "max-w-5xl shadow-2xl"}
            />
          )}

          {textInfo && asset.source_type === "upload" && asset.url && (
            <TextCodePreview
              url={asset.url}
              fileName={asset.file_name}
              mimeType={asset.mime_type}
              sizeBytes={asset.size_bytes}
              allowCopy={portal.share.allow_download}
              bodyHeightClassName={hideSidebar ? "max-h-[82vh]" : "max-h-[72vh]"}
              className={hideSidebar ? "max-w-[94vw] shadow-2xl" : "max-w-5xl shadow-2xl"}
            />
          )}

          {!isImage && !isVideo && !isPdf && !isZip && !textInfo && asset.source_type === "upload" && (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-8 text-center space-y-3">
              <FileIcon className="w-10 h-10 text-sky-400 mx-auto" />
              <p className="text-sm font-medium">{asset.file_name}</p>
              {asset.url && portal.share.allow_download && (
                <a href={asset.url} className="inline-block rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white">
                  Open / Download File
                </a>
              )}
            </div>
          )}
        </main>

        {/* Client Feedback Sidebar */}
        {!hideSidebar && (
        <aside className="w-full lg:w-96 border-t lg:border-t-0 lg:border-l border-zinc-800 bg-zinc-950 flex flex-col">
          <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5 text-indigo-400" /> Client Feedback ({annotations.length})
            </span>
            <span className="text-[10px] font-mono rounded bg-zinc-800 px-2 py-0.5 text-zinc-300 uppercase">
              {asset.approval_status.replace("_", " ")}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
            {annotations.length === 0 && (
              <p className="text-xs text-zinc-500">No review comments yet.</p>
            )}
            {annotations.map((an, idx) => (
              <div
                key={an.id}
                className={`rounded-xl border p-3 text-xs space-y-1.5 ${
                  an.resolved ? "border-zinc-800/60 bg-zinc-900/30 opacity-60" : "border-zinc-800 bg-zinc-900/70"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-zinc-200">{an.author_username}</span>
                  {an.kind === "pin" && (
                    <span className="rounded bg-pink-500/20 text-pink-300 px-1.5 py-0.5 text-[10px]">Pin #{idx + 1}</span>
                  )}
                  {an.kind === "timestamp" && an.timestamp_ms !== null && (
                    <button
                      onClick={() => {
                        if (videoRef.current) {
                          videoRef.current.currentTime = an.timestamp_ms! / 1000;
                          void videoRef.current.play().catch(() => {});
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded bg-indigo-500/20 text-indigo-300 px-1.5 py-0.5 text-[10px] font-mono"
                    >
                      <Clock className="w-2.5 h-2.5" /> {formatMs(an.timestamp_ms)}
                    </button>
                  )}
                </div>
                <p className="text-zinc-300 leading-relaxed">{an.body}</p>
              </div>
            ))}
          </div>

          {portal.share.allow_comments && (
            <form onSubmit={submitFeedback} className="p-4 border-t border-zinc-800 space-y-2">
              {error && <p className="text-[11px] text-red-400">{error}</p>}
              {pendingPin && (
                <div className="flex items-center justify-between text-[11px] text-pink-300 bg-pink-500/10 px-2.5 py-1 rounded">
                  <span>Pinning at ({pendingPin.x}%, {pendingPin.y}%)</span>
                  <button type="button" onClick={() => setPendingPin(null)} className="underline">Clear</button>
                </div>
              )}
              <input
                type="text"
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                placeholder="Your name (e.g. Sarah · Client)"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                  placeholder={isVideo ? "Leave feedback at current timestamp..." : "Leave client review note..."}
                  className="flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={posting}
                  className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60"
                >
                  {posting ? "..." : "Send"}
                </button>
              </div>
            </form>
          )}
        </aside>
        )}
      </div>
    </div>
  );
}
