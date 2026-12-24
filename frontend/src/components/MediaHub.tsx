"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Archive,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Columns2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  File as FileIcon,
  FileCode2,
  FileText,
  Image as ImageIcon,
  Link2,
  Lock,
  MapPin,
  Maximize2,
  Minimize2,
  MessageSquare,
  Music,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  Search,
  Share2,
  Shield,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { API_BASE, api, uploadAssetFile } from "@/lib/api";
import { useResizableWidth } from "@/hooks/useResizableWidth";
import { CustomSelect } from "./CustomSelect";
import { PasswordInput } from "./PasswordInput";
import { SplitResizeHandle } from "./SplitResizeHandle";
import type {
  AnnotationDTO,
  ApprovalStatus,
  AssetAccessResponse,
  AssetAccessScope,
  AssetDTO,
  ChannelDTO,
  GuestShareDTO,
  MemberDTO,
  RoleDTO,
  TaskDTO,
  UserSummary,
} from "@/lib/types";
import {
  AssetAccessBadge,
  RoleIdentityIcon,
  formatAssetScopeSummary,
  summarizeRoleScope,
} from "./IdentityBadges";
import { EditRoleSelect, RoleAccessPicker } from "./RoleAccessControls";
import { MediaCardsSkeleton, MediaPreviewSkeleton } from "./MediaSkeletons";
import {
  classifyAudioFile,
  classifyTextFile,
  classifyVideoFile,
  isImageAsset,
  isPdfAsset,
} from "@/lib/filePreview";
import { PdfPreview } from "./PdfPreview";
import { TextCodePreview } from "./TextCodePreview";
import { VideoPreview } from "./VideoPreview";

interface MediaHubProps {
  groupId: string;
  tasks: TaskDTO[];
  channels?: ChannelDTO[];
  roles?: RoleDTO[];
  members?: MemberDTO[];
  allUsers?: UserSummary[];
  canAttach: boolean;
  canEditAssets?: boolean;
  initialTaskFilter?: string;
}

const APPROVAL_STYLE: Record<ApprovalStatus, string> = {
  draft: "border-zinc-700 bg-zinc-900 text-zinc-200",
  in_review: "border-amber-500/35 bg-amber-500/15 text-amber-200",
  approved: "border-emerald-500/35 bg-emerald-500/15 text-emerald-200",
  changes_requested: "border-red-500/35 bg-red-500/15 text-red-200",
};

function formatBytes(bytes: number): string {
  if (!bytes) return "Drive Link";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function MediaHub({
  groupId,
  tasks,
  channels = [],
  roles = [],
  members = [],
  allUsers = [],
  canAttach,
  canEditAssets = false,
  initialTaskFilter = "",
}: MediaHubProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const versionInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);

  const [assets, setAssets] = useState<AssetDTO[]>([]);
  const [loadingAssets, setLoadingAssets] = useState(true);
  const [loadedThumbIds, setLoadedThumbIds] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState<"all" | "docs" | "image" | "video" | "zip" | "gdrive">("all");
  const [fileSearch, setFileSearch] = useState("");
  const [taskFilter, setTaskFilter] = useState(initialTaskFilter);
  const [channelFilter, setChannelFilter] = useState("");
  const [scopeFilter, setScopeFilter] = useState<"" | AssetAccessScope>("");
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadTargetVersionGroup, setUploadTargetVersionGroup] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState("");

  // Per-upload granular access controls
  const [showUploadRules, setShowUploadRules] = useState(false);
  const [uploadScope, setUploadScope] = useState<AssetAccessScope>("group");
  const [uploadChannelId, setUploadChannelId] = useState("");
  const [uploadMinRolePos, setUploadMinRolePos] = useState(40);
  const [uploadAllowedRoles, setUploadAllowedRoles] = useState<string[]>([]);
  const [uploadEditMinRolePos, setUploadEditMinRolePos] = useState(0);
  const [savingAccess, setSavingAccess] = useState(false);
  const [accessSaveError, setAccessSaveError] = useState("");

  const uploadableChannels = channels.filter((c) => c.kind !== "dm");
  const sortedRoles = [...roles].sort((a, b) => b.position - a.position);
  const memberByUsername = new Map(members.map((m) => [m.username, m]));
  const userByUsername = new Map(allUsers.map((u) => [u.username, u]));

  // Google Drive modal
  const [showDriveModal, setShowDriveModal] = useState(false);
  const [driveUrl, setDriveUrl] = useState("");
  const [driveName, setDriveName] = useState("");
  const [driveMime, setDriveMime] = useState("video/mp4");
  const [driveTaskId, setDriveTaskId] = useState("");
  const [gdriveOAuth, setGdriveOAuth] = useState<{ oauth_configured: boolean; connected: boolean }>({
    oauth_configured: false,
    connected: false,
  });

  // Lightbox / Creative Reviewer modal
  const [activeAsset, setActiveAsset] = useState<AssetDTO | null>(null);
  const [assetAccess, setAssetAccess] = useState<AssetAccessResponse | null>(null);
  const [driveMode, setDriveMode] = useState<"embed" | "native">("embed");
  const [compareMode, setCompareMode] = useState(false);
  const [compareAccess, setCompareAccess] = useState<AssetAccessResponse | null>(null);
  const [compareVersion, setCompareVersion] = useState<AssetDTO | null>(null);

  const [annotations, setAnnotations] = useState<AnnotationDTO[]>([]);
  const [remarkBody, setRemarkBody] = useState("");
  const [pinMode, setPinMode] = useState(false);
  const [pendingPin, setPendingPin] = useState<{ x: number; y: number } | null>(null);
  const [manualTimeStr, setManualTimeStr] = useState("");

  // Zoom & Pan state for image gallery lightbox
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [imgRotation, setImgRotation] = useState(0);
  const [hideReviewerSidebar, setHideReviewerSidebar] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const mediaReviewResize = useResizableWidth({
    storageKey: "ow_media_review_w",
    defaultWidth: 384,
    minWidth: 300,
    maxWidth: 560,
    edge: "left",
  });
  const reviewerRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef({ x: 0, y: 0 });

  // Client Guest Share modal state
  const [shareAsset, setShareAsset] = useState<AssetDTO | null>(null);
  const [shares, setShares] = useState<GuestShareDTO[]>([]);
  const [shareTitle, setShareTitle] = useState("");
  const [sharePassword, setSharePassword] = useState("");
  const [shareHours, setShareHours] = useState(168);
  const [shareAllowComments, setShareAllowComments] = useState(true);
  const [shareAllowDownload, setShareAllowDownload] = useState(false);
  const [copiedShareId, setCopiedShareId] = useState("");
  const [shareError, setShareError] = useState("");

  async function loadAssets() {
    setLoadingAssets(true);
    try {
      const res = await api.listAssets(groupId, taskFilter || undefined);
      setAssets(res.assets);
    } finally {
      setLoadingAssets(false);
    }
  }

  useEffect(() => {
    if (!isFullscreen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !activeAsset && !shareAsset && !showDriveModal) {
        setIsFullscreen(false);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isFullscreen, activeAsset, shareAsset, showDriveModal]);

  useEffect(() => {
    setError("");
    loadAssets().catch((e) => setError(e instanceof Error ? e.message : "Failed to load media"));
    api.gdriveStatus().then(setGdriveOAuth).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId, taskFilter]);

  async function openReviewer(asset: AssetDTO) {
    setActiveAsset(asset);
    setAssetAccess(null);
    setCompareMode(false);
    setCompareAccess(null);
    setCompareVersion(null);
    setDriveMode("embed");
    setAnnotations([]);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setImgRotation(0);
    setPinMode(false);
    setPendingPin(null);
    setError("");
    setAccessSaveError("");

    try {
      const [acc, ann] = await Promise.all([
        api.getAssetAccess(groupId, asset.id, false),
        api.listAnnotations(groupId, asset.id),
      ]);
      setAssetAccess(acc);
      if (acc.has_oauth_streaming && acc.stream_proxy_path && classifyVideoFile(asset.file_name, asset.mime_type)) {
        setDriveMode("native");
      }
      setAnnotations(ann.annotations);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load asset preview");
    }
  }

  async function toggleCompare(versions: AssetDTO[]) {
    if (!activeAsset || versions.length < 2) return;
    if (compareMode) {
      setCompareMode(false);
      return;
    }
    const other = versions.find((v) => v.id !== activeAsset.id) || versions[1];
    setCompareVersion(other);
    setCompareAccess(null);
    setCompareMode(true);
    try {
      const acc = await api.getAssetAccess(groupId, other.id, false);
      setCompareAccess(acc);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load comparison version");
    }
  }

  async function startFileUpload(file: File, versionGroupId: string | null = null) {
    setError("");
    setUploadProgress(1);
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    try {
      await uploadAssetFile(groupId, file, {
        taskId: taskFilter || null,
        channelId: uploadChannelId || null,
        accessScope: uploadScope,
        minRolePosition: uploadScope === "role_level" ? uploadMinRolePos : 0,
        allowedRoleIds: uploadScope === "role_level" ? uploadAllowedRoles : [],
        editMinRolePosition: uploadEditMinRolePos,
        versionGroupId,
        signal: controller.signal,
        onProgress: (pct) => setUploadProgress(pct),
      });
      await loadAssets();
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") {
        setError(err instanceof Error ? err.message : "Upload failed");
      }
    } finally {
      uploadAbortRef.current = null;
      setUploadProgress(null);
      setUploadTargetVersionGroup(null);
    }
  }

  async function handleFileInput(e: React.ChangeEvent<HTMLInputElement>, versionGroupId: string | null = null) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) {
      await startFileUpload(file, versionGroupId);
    }
  }

  async function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragActive(false);
    if (!canAttach) return;
    const file = e.dataTransfer.files?.[0];
    if (file) {
      await startFileUpload(file, null);
    }
  }

  async function handleLinkDrive(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api.linkGoogleDrive(groupId, {
        url: driveUrl,
        file_name: driveName,
        mime_type: driveMime,
        task_id: driveTaskId || taskFilter || null,
        channel_id: uploadChannelId || null,
        access_scope: uploadScope,
        min_role_position: uploadScope === "role_level" ? uploadMinRolePos : 0,
        allowed_role_ids: uploadScope === "role_level" ? uploadAllowedRoles : [],
        edit_min_role_position: uploadEditMinRolePos,
      });
      setDriveUrl("");
      setDriveName("");
      setShowDriveModal(false);
      await loadAssets();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not link Drive file");
    }
  }

  async function handleDownload(asset: AssetDTO) {
    if (asset.source_type === "gdrive") {
      window.open(asset.drive_web_url, "_blank", "noopener,noreferrer");
      return;
    }
    const res = await api.getAssetAccess(groupId, asset.id, true);
    if (res.url) {
      window.open(res.url, "_blank", "noopener,noreferrer");
    }
  }

  async function handleApprovalChange(asset: AssetDTO, status: ApprovalStatus) {
    await api.updateAsset(groupId, asset.id, { approval_status: status });
    setAssets((prev) => prev.map((a) => (a.id === asset.id ? { ...a, approval_status: status } : a)));
    if (activeAsset?.id === asset.id) {
      setActiveAsset({ ...activeAsset, approval_status: status });
    }
  }

  async function handleSaveAssetAccess(
    asset: AssetDTO,
    patch: {
      access_scope: AssetAccessScope;
      channel_id: string | null;
      min_role_position: number;
      allowed_role_ids: string[];
      edit_min_role_position: number;
    }
  ) {
    setAccessSaveError("");
    setSavingAccess(true);
    try {
      await api.updateAsset(groupId, asset.id, {
        access_scope: patch.access_scope,
        channel_id: patch.channel_id || null,
        clear_channel: !patch.channel_id,
        min_role_position: patch.min_role_position,
        allowed_role_ids: patch.allowed_role_ids,
        has_allowed_roles: true,
        edit_min_role_position: patch.edit_min_role_position,
      });
      const chName = channels.find((c) => c.id === patch.channel_id)?.name || "";
      const updater = (item: AssetDTO): AssetDTO =>
        item.id === asset.id
          ? {
              ...item,
              access_scope: patch.access_scope,
              channel_id: patch.channel_id,
              channel_name: chName || undefined,
              min_role_position: patch.min_role_position,
              allowed_role_ids: patch.allowed_role_ids,
              edit_min_role_position: patch.edit_min_role_position,
            }
          : item;
      setAssets((prev) => prev.map(updater));
      setActiveAsset((prev) => (prev ? updater(prev) : null));
    } catch (err) {
      setAccessSaveError(err instanceof Error ? err.message : "Could not update asset access rules");
    } finally {
      setSavingAccess(false);
    }
  }

  async function handleAssignTask(asset: AssetDTO, taskId: string) {
    await api.updateAsset(groupId, asset.id, taskId ? { task_id: taskId } : { clear_task: true });
    setAssets((prev) => prev.map((a) => (a.id === asset.id ? { ...a, task_id: taskId || null } : a)));
    if (activeAsset?.id === asset.id) {
      setActiveAsset({ ...activeAsset, task_id: taskId || null });
    }
  }

  async function handleTrashAsset(assetId: string) {
    await api.deleteAsset(groupId, assetId);
    setAssets((prev) => prev.filter((a) => a.id !== assetId));
    if (activeAsset?.id === assetId) {
      setActiveAsset(null);
    }
  }

  async function handleSubmitRemark(e: React.FormEvent) {
    e.preventDefault();
    if (!activeAsset || !remarkBody.trim()) return;

    let kind: "pin" | "timestamp" | "comment" = "comment";
    let timestampMs: number | undefined;
    if (pendingPin) {
      kind = "pin";
    } else if (activeAsset.mime_type.startsWith("video/") || activeAsset.mime_type.startsWith("audio/")) {
      if (videoRef.current && videoRef.current.currentTime > 0) {
        kind = "timestamp";
        timestampMs = Math.floor(videoRef.current.currentTime * 1000);
      } else if (manualTimeStr.trim()) {
        const parts = manualTimeStr.trim().split(":").map(Number);
        if (parts.length === 2 && !Number.isNaN(parts[0]) && !Number.isNaN(parts[1])) {
          kind = "timestamp";
          timestampMs = (parts[0] * 60 + parts[1]) * 1000;
        }
      }
    }

    const res = await api.createAnnotation(groupId, activeAsset.id, {
      kind,
      x_percent: pendingPin?.x,
      y_percent: pendingPin?.y,
      timestamp_ms: timestampMs,
      body: remarkBody.trim(),
    });
    setAnnotations((prev) => [...prev, res.annotation]);
    setRemarkBody("");
    setPendingPin(null);
    setPinMode(false);
    setManualTimeStr("");
    setAssets((prev) =>
      prev.map((a) => (a.id === activeAsset.id ? { ...a, annotation_count: a.annotation_count + 1 } : a))
    );
  }

  async function toggleResolve(annId: string) {
    if (!activeAsset) return;
    const res = await api.toggleAnnotationResolve(groupId, activeAsset.id, annId);
    setAnnotations((prev) => prev.map((a) => (a.id === annId ? { ...a, resolved: res.resolved } : a)));
  }

  function handleImageClick(e: React.MouseEvent<HTMLDivElement>) {
    if (!pinMode) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.min(100, Math.max(0, ((e.clientX - rect.left) / rect.width) * 100));
    const y = Math.min(100, Math.max(0, ((e.clientY - rect.top) / rect.height) * 100));
    setPendingPin({ x: Number(x.toFixed(2)), y: Number(y.toFixed(2)) });
  }

  function jumpToTimestamp(ms: number) {
    if (videoRef.current) {
      videoRef.current.currentTime = ms / 1000;
      videoRef.current.play().catch(() => {});
    }
  }

  async function openShareModal(asset: AssetDTO) {
    setShareAsset(asset);
    setShareTitle(`Client Review: ${asset.file_name}`);
    setSharePassword("");
    setShareHours(168);
    setShareAllowComments(true);
    setShareAllowDownload(false);
    setCopiedShareId("");
    setShareError("");
    try {
      const res = await api.listGuestShares(groupId, asset.id);
      setShares(res.shares);
    } catch (e) {
      setShareError(e instanceof Error ? e.message : "Failed to load guest shares");
      setShares([]);
    }
  }

  async function handleCreateShare(e: React.FormEvent) {
    e.preventDefault();
    if (!shareAsset) return;
    setShareError("");
    if (sharePassword && sharePassword.length < 8) {
      setShareError("Optional password must be at least 8 characters.");
      return;
    }
    try {
      const res = await api.createGuestShare(groupId, shareAsset.id, {
        title: shareTitle.trim(),
        password: sharePassword || undefined,
        expires_in_hours: shareHours,
        allow_comments: shareAllowComments,
        allow_download: shareAllowDownload,
      });
      setShares((prev) => [res.share, ...prev]);
      setSharePassword("");
    } catch (err) {
      setShareError(err instanceof Error ? err.message : "Could not create client share link");
    }
  }

  async function handleRevokeShare(shareId: string) {
    setShareError("");
    try {
      await api.revokeGuestShare(groupId, shareId);
      setShares((prev) => prev.map((s) => (s.id === shareId ? { ...s, revoked_at: new Date().toISOString() } : s)));
    } catch (err) {
      setShareError(err instanceof Error ? err.message : "Failed to revoke share link");
    }
  }

  const filteredAssets = assets.filter((a) => {
    if (channelFilter && a.channel_id !== channelFilter) return false;
    if (scopeFilter && a.access_scope !== scopeFilter) return false;
    const q = fileSearch.trim().toLowerCase();
    if (q) {
      const linked = tasks.find((t) => t.id === a.task_id);
      const hit =
        a.file_name.toLowerCase().includes(q) ||
        a.author_username.toLowerCase().includes(q) ||
        a.mime_type.toLowerCase().includes(q) ||
        Boolean(linked && (linked.code.toLowerCase().includes(q) || linked.title.toLowerCase().includes(q)));
      if (!hit) return false;
    }
    if (filter === "docs") {
      return isPdfAsset(a.file_name, a.mime_type) || Boolean(classifyTextFile(a.file_name, a.mime_type));
    }
    if (filter === "image") return isImageAsset(a.file_name, a.mime_type);
    if (filter === "video") return Boolean(classifyVideoFile(a.file_name, a.mime_type) || classifyAudioFile(a.file_name, a.mime_type));
    if (filter === "zip") return a.mime_type === "application/zip" || a.file_name.toLowerCase().endsWith(".zip");
    if (filter === "gdrive") return a.source_type === "gdrive";
    return true;
  });

  const activeIndex = activeAsset ? filteredAssets.findIndex((a) => a.id === activeAsset.id) : -1;
  const versionsForActive = activeAsset
    ? assets.filter((a) => a.version_group_id === activeAsset.version_group_id).sort((a, b) => b.version_number - a.version_number)
    : [];

  return (
    <div
      className={`${
        isFullscreen
          ? "fixed inset-0 z-40 bg-[#09090b] overflow-y-auto ow-scroll-gutter px-4 sm:p-6 pt-[calc(1rem+env(safe-area-inset-top,0px))] pb-[calc(1rem+env(safe-area-inset-bottom,0px))] ow-safe-x space-y-5"
          : "p-4 sm:p-6 space-y-5 min-h-full w-full max-w-none"
      } transition ${dragActive ? "ring-2 ring-inset ring-indigo-500 bg-indigo-500/5" : ""}`}
      onDragOver={(e) => {
        if (canAttach) {
          e.preventDefault();
          setDragActive(true);
        }
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={handleDrop}
    >
      {error && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      )}

      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-zinc-800/80">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-2xl font-bold tracking-tight text-white">Creative Gallery, Video &amp; Files</h2>
            {!loadingAssets && (
              <span className="rounded-full border border-zinc-800 bg-zinc-900/90 px-2.5 py-0.5 text-xs font-medium text-zinc-300 tabular-nums">
                {filteredAssets.length === assets.length
                  ? `${assets.length} ${assets.length === 1 ? "file" : "files"}`
                  : `${filteredAssets.length} of ${assets.length}`}
              </span>
            )}
          </div>
          <p className="text-sm text-zinc-400 mt-1">
            Drag &amp; drop files, zoom gallery photos, stream R2/Google Drive videos, inspect PDFs/code/text, pin feedback, and browse `.zip` archives.
          </p>
        </div>

        <div className="flex-1 flex flex-wrap items-center justify-start xl:justify-end gap-2 w-full sm:w-auto sm:min-w-[240px]">
          <button
            type="button"
            onClick={() => setIsFullscreen((v) => !v)}
            aria-pressed={isFullscreen}
            title={isFullscreen ? "Exit Fullscreen (Esc)" : "Fullscreen Gallery"}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-[13px] font-medium transition ${
              isFullscreen
                ? "border-indigo-400/60 bg-indigo-500/20 text-white"
                : "border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-100"
            }`}
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            <span className="hidden sm:inline">{isFullscreen ? "Exit Fullscreen" : "Fullscreen"}</span>
          </button>
          {canAttach && (
            <>
              <input ref={fileInputRef} type="file" onChange={(e) => handleFileInput(e, null)} className="hidden" />
            <input
              ref={versionInputRef}
              type="file"
              onChange={(e) => handleFileInput(e, uploadTargetVersionGroup)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => setShowUploadRules((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-[13px] font-medium transition ${
                showUploadRules || uploadScope !== "group"
                  ? "border-sky-500/50 bg-sky-500/15 text-sky-100"
                  : "border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-100"
              }`}
            >
              <Shield className="w-4 h-4 text-sky-400" />
              Access:{" "}
              {uploadScope === "channel"
                ? "Channel Only"
                : uploadScope === "role_level"
                  ? summarizeRoleScope(roles, uploadMinRolePos, uploadAllowedRoles)
                  : "Group"}
            </button>
            <button
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-zinc-200 px-4 py-2 text-[13px] font-semibold text-zinc-950 transition"
            >
              <Upload className="w-4 h-4" /> Upload File / Video / .zip
            </button>
            <button
              onClick={() => setShowDriveModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-3.5 py-2 text-[13px] font-medium text-zinc-100 transition"
            >
              <Link2 className="w-4 h-4 text-sky-400" /> Link Google Drive
            </button>
            </>
          )}
        </div>
      </div>

      {/* Pre-Upload Access Rule Builder */}
      {canAttach && showUploadRules && (
        <div className="rounded-xl border border-indigo-500/30 bg-zinc-900/80 p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-zinc-100 flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-indigo-400" /> Default Access Rule for New Uploads
              </h3>
              <p className="text-[11px] text-zinc-400 mt-0.5">
                Control whether newly uploaded files go to the whole Work Group, a specific Channel Only, or selected Roles.
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-950 p-0.5">
              {(
                [
                  ["group", "Work Group"],
                  ["channel", "Channel Only"],
                  ["role_level", "Role-Based"],
                ] as const
              ).map(([sc, lbl]) => (
                <button
                  key={sc}
                  type="button"
                  onClick={() => setUploadScope(sc)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                    uploadScope === sc ? "bg-indigo-600 text-white" : "text-zinc-300 hover:text-white"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-zinc-300 mb-1">
                {uploadScope === "channel" ? "Required Channel Membership" : "Linked Channel (optional)"}
              </label>
              <CustomSelect
                ariaLabel="Upload linked channel"
                size="xs"
                value={uploadChannelId}
                onChange={setUploadChannelId}
                options={[
                  { value: "", label: "No channel bound" },
                  ...uploadableChannels.map((ch) => ({
                    value: ch.id,
                    label: `${ch.visibility === "private" ? "[Private] " : "#"}${ch.name}`,
                  })),
                ]}
              />
            </div>

            <EditRoleSelect
              roles={sortedRoles}
              value={uploadEditMinRolePos}
              onChange={setUploadEditMinRolePos}
            />
          </div>

          {uploadScope === "role_level" && (
            <div className="pt-2 border-t border-zinc-800">
              <RoleAccessPicker
                roles={sortedRoles}
                minRolePosition={uploadMinRolePos}
                allowedRoleIds={uploadAllowedRoles}
                onChange={({ min_role_position, allowed_role_ids }) => {
                  setUploadMinRolePos(min_role_position);
                  setUploadAllowedRoles(allowed_role_ids);
                }}
              />
            </div>
          )}
        </div>
      )}

      {/* Upload Progress with Cancel */}
      {uploadProgress !== null && (
        <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3 space-y-1.5">
          <div className="flex items-center justify-between text-xs text-indigo-200">
            <span>Uploading directly to private object storage... ({uploadProgress}%)</span>
            <button
              onClick={() => uploadAbortRef.current?.abort()}
              className="text-red-300 hover:underline font-medium"
            >
              Cancel Upload
            </button>
          </div>
          <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
            <div className="h-full bg-indigo-500 transition-all" style={{ width: `${uploadProgress}%` }} />
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-800/85 bg-[#0d0d11] p-3">
        <div role="tablist" aria-label="Filter media and files by format" className="inline-flex flex-wrap rounded-xl border border-zinc-800 bg-zinc-950 p-1 text-xs gap-1">
          {(["all", "docs", "image", "video", "zip", "gdrive"] as const).map((f) => (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={filter === f}
              onClick={() => setFilter(f)}
              className={`rounded-lg px-3 py-1.5 capitalize text-[13px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
                filter === f ? "bg-white text-zinc-950 font-semibold shadow-sm" : "text-zinc-300 hover:text-white hover:bg-zinc-900"
              }`}
            >
              {f === "docs" ? "Docs & Code" : f === "zip" ? ".zip Archives" : f === "gdrive" ? "Google Drive" : f}
            </button>
          ))}
        </div>

        <div className="flex-1 flex flex-wrap items-center justify-start xl:justify-end gap-2 w-full sm:w-auto sm:min-w-[260px]">
          <div className="relative">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={fileSearch}
              onChange={(e) => setFileSearch(e.target.value)}
              aria-label="Search files by name, author, or issue code"
              placeholder="Search files..."
              className="w-48 sm:w-56 rounded-xl border border-zinc-800 bg-zinc-950 pl-9 pr-3 py-2 text-[13px] text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
            />
          </div>
          <CustomSelect
            ariaLabel="Filter by upload access scope"
            size="sm"
            value={scopeFilter}
            onChange={(val) => setScopeFilter(val as "" | AssetAccessScope)}
            options={[
              { value: "", label: "All Access Scopes" },
              { value: "group", label: "Work Group Wide" },
              { value: "channel", label: "Channel Members Only" },
              { value: "role_level", label: "Role-Based Access" },
            ]}
            className="min-w-[155px]"
          />

          {uploadableChannels.length > 0 && (
            <CustomSelect
              ariaLabel="Filter by channel"
              size="sm"
              searchable="auto"
              value={channelFilter}
              onChange={setChannelFilter}
              options={[
                { value: "", label: "All Channels" },
                ...uploadableChannels.map((ch) => ({
                  value: ch.id,
                  label: `#${ch.name}`,
                })),
              ]}
              className="min-w-[140px]"
            />
          )}

          <CustomSelect
            ariaLabel="Filter by task"
            size="sm"
            searchable="auto"
            value={taskFilter}
            onChange={setTaskFilter}
            options={[
              { value: "", label: "All Tasks / General Files" },
              ...tasks.map((t) => ({
                value: t.id,
                label: t.title,
                badge: t.code,
              })),
            ]}
            className="min-w-[180px]"
          />
        </div>
      </div>

      {/* Asset Gallery Grid */}
      {loadingAssets && assets.length === 0 ? (
        <MediaCardsSkeleton count={8} />
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(285px,100%),1fr))] gap-4 sm:gap-5">
          {filteredAssets.map((a) => {
            const isImg = isImageAsset(a.file_name, a.mime_type);
            const videoInfo = classifyVideoFile(a.file_name, a.mime_type);
            const audioInfo = classifyAudioFile(a.file_name, a.mime_type);
            const isPdf = isPdfAsset(a.file_name, a.mime_type);
            const isZip = a.mime_type === "application/zip" || a.file_name.toLowerCase().endsWith(".zip");
            const textInfo = classifyTextFile(a.file_name, a.mime_type);
            const linkedTask = tasks.find((t) => t.id === a.task_id);
            const canModifyAsset = Boolean(a.can_edit ?? (canEditAssets || canAttach));
            const authorMember = memberByUsername.get(a.author_username);
            const authorUser = userByUsername.get(a.author_username);
            const thumbLoaded = Boolean(loadedThumbIds[a.id]);
            const extBadge =
              a.source_type === "gdrive"
                ? "Drive"
                : (a.file_name.includes(".") ? a.file_name.split(".").pop()?.toUpperCase() : "") || "FILE";
            const openLabel = isPdf
              ? "PDF Document"
              : videoInfo
                ? videoInfo.label
                : audioInfo
                  ? audioInfo.label
                  : textInfo
                    ? textInfo.label
                    : isZip
                      ? "Archive Bundle"
                      : "Preview & Review";

            return (
              <article
                key={a.id}
                className="ow-virtual-card group/card rounded-2xl border border-zinc-800/90 bg-[#0d0d11] overflow-hidden flex flex-col hover:border-zinc-600/90 shadow-lg shadow-black/25 transition"
              >
                <button
                  type="button"
                  onClick={() => openReviewer(a)}
                  aria-label={`Open ${a.file_name} version ${a.version_number} (${openLabel})`}
                  className="aspect-[16/10] w-full bg-[#101016] flex items-center justify-center text-zinc-200 transition relative overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/85 border-b border-zinc-800/80"
                >
                  {isImg && a.preview_url ? (
                    <>
                      {!thumbLoaded && <div className="absolute inset-0 ow-skeleton" aria-hidden="true" />}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={a.preview_url}
                        alt={a.file_name}
                        loading="lazy"
                        decoding="async"
                        onLoad={() => setLoadedThumbIds((prev) => (prev[a.id] ? prev : { ...prev, [a.id]: true }))}
                        onError={() => setLoadedThumbIds((prev) => (prev[a.id] ? prev : { ...prev, [a.id]: true }))}
                        className={`w-full h-full object-cover group-hover/card:scale-[1.03] transition-all duration-300 ${
                          thumbLoaded ? "opacity-100" : "opacity-0"
                        }`}
                      />
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/65 via-transparent to-black/30 opacity-75 group-hover/card:opacity-90 transition-opacity" />
                    </>
                  ) : videoInfo ? (
                    <div className="w-full h-full flex flex-col items-center justify-center gap-2 relative px-4 bg-[radial-gradient(ellipse_at_center,rgba(236,72,153,0.18),rgba(13,13,18,0.98)_72%)]">
                      {/* Decorative 16:10 frame bars filling card corners */}
                      <div className="pointer-events-none absolute inset-x-3 bottom-3 flex items-center gap-2 opacity-60">
                        <span className="h-1 flex-1 rounded-full bg-zinc-700/70 overflow-hidden">
                          <span className="block h-full w-1/3 rounded-full bg-pink-400/80" />
                        </span>
                        <span className="text-[10px] font-mono text-zinc-300">{extBadge.slice(0, 6)}</span>
                      </div>
                      <span className="w-12 h-12 rounded-full border border-pink-400/40 bg-black/75 shadow-lg shadow-pink-950/30 flex items-center justify-center group-hover/card:scale-110 group-hover/card:border-pink-300/70 transition-all">
                        <Play className="w-5 h-5 ml-0.5 text-pink-300 fill-pink-300/80" />
                      </span>
                      <span className="text-xs font-medium text-zinc-200 truncate max-w-[85%]">{openLabel}</span>
                    </div>
                  ) : audioInfo ? (
                    <div className="w-full h-full flex flex-col items-center justify-center gap-2.5 px-6 bg-[radial-gradient(ellipse_at_center,rgba(245,158,11,0.14),rgba(13,13,18,0.98)_72%)]">
                      <div className="flex items-end justify-center gap-1 h-10 w-full max-w-[180px]" aria-hidden="true">
                        {[36, 70, 48, 92, 62, 100, 54, 84, 42, 76, 58, 38].map((pct, i) => (
                          <span
                            key={i}
                            className="flex-1 rounded-full bg-amber-400/55 group-hover/card:bg-amber-300/80 transition-colors"
                            style={{ height: `${pct}%` }}
                          />
                        ))}
                      </div>
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-100">
                        <Music className="w-3.5 h-3.5 text-amber-300" /> {openLabel}
                      </span>
                    </div>
                  ) : isPdf || textInfo ? (
                    <div className="w-full h-full p-3.5 pt-9 flex items-end justify-center bg-[radial-gradient(ellipse_at_top,rgba(56,189,248,0.12),rgba(12,12,17,0.98)_75%)]">
                      <div className="w-full h-full rounded-xl border border-zinc-800/90 bg-zinc-950/90 p-3 flex flex-col justify-between text-left shadow-inner group-hover/card:border-zinc-700 transition-colors">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-200 truncate">
                            {isPdf ? (
                              <FileText className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                            ) : textInfo && (textInfo.kind === "code" || textInfo.kind === "json") ? (
                              <FileCode2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            ) : (
                              <FileText className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                            )}
                            <span className="truncate">{openLabel}</span>
                          </span>
                        </div>
                        <div className="space-y-1.5" aria-hidden="true">
                          <div className="h-2 w-4/5 rounded bg-zinc-800/90" />
                          <div className="h-2 w-full rounded bg-zinc-800/65" />
                          <div className="h-2 w-2/3 rounded bg-zinc-800/50" />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="w-full h-full p-3.5 pt-9 flex items-center justify-center bg-[radial-gradient(ellipse_at_center,rgba(99,102,241,0.14),rgba(13,13,18,0.98)_75%)]">
                      <div className="w-full h-full rounded-xl border border-zinc-800/80 bg-zinc-950/80 flex flex-col items-center justify-center gap-2 group-hover/card:border-zinc-700 transition-colors">
                        {isImg ? (
                          <ImageIcon className="w-7 h-7 text-indigo-400" />
                        ) : isZip ? (
                          <Archive className="w-7 h-7 text-amber-400" />
                        ) : (
                          <FileIcon className="w-7 h-7 text-sky-400" />
                        )}
                        <span className="text-xs font-medium text-zinc-300 px-3 truncate max-w-full">
                          {openLabel}
                        </span>
                      </div>
                    </div>
                  )}

                  <span className="absolute top-2.5 left-2.5 rounded-lg border border-white/15 bg-black/75 backdrop-blur px-2 py-0.5 text-[11px] font-mono font-semibold text-zinc-100">
                    v{a.version_number}
                  </span>
                  <span
                    className={`absolute top-2.5 right-2.5 rounded-lg border px-2 py-0.5 text-[10px] font-mono font-semibold uppercase tracking-wide backdrop-blur ${
                      a.source_type === "gdrive"
                        ? "border-sky-400/35 bg-sky-500/25 text-sky-100"
                        : "border-zinc-700/80 bg-zinc-900/85 text-zinc-200"
                    }`}
                  >
                    {extBadge.slice(0, 8)}
                  </span>
                  <span className="pointer-events-none opacity-0 group-hover/card:opacity-100 transition-opacity absolute bottom-2.5 right-2.5 rounded-lg border border-white/15 bg-black/85 px-2 py-0.5 text-[11px] font-medium text-white">
                    Inspect &amp; Review
                  </span>
                </button>

                <div className="p-4 flex-1 flex flex-col gap-3">
                  <div className="space-y-1.5">
                    <button
                      type="button"
                      onClick={() => openReviewer(a)}
                      title={a.file_name}
                      className="block w-full text-left text-[14.5px] font-semibold text-white hover:text-zinc-200 line-clamp-2 break-words leading-snug min-h-[2.5rem] focus-visible:outline-none focus-visible:underline"
                    >
                      {a.file_name}
                    </button>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-300">
                      <span className="font-mono text-[11px] text-zinc-300">{formatBytes(a.size_bytes)}</span>
                      <span aria-hidden="true" className="text-zinc-600">·</span>
                      <span className="inline-flex items-center gap-1 min-w-0 truncate">
                        <RoleIdentityIcon
                          roleName={authorMember?.role_name}
                          rolePosition={authorMember?.role_position}
                          isOrgOwner={authorUser?.is_org_owner}
                          className="w-3.5 h-3.5 shrink-0"
                        />
                        <span className="truncate text-zinc-200">@{a.author_username}</span>
                      </span>
                    </div>
                  </div>

                  <div className="mt-auto space-y-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`text-[11px] border px-2.5 py-0.5 rounded-full capitalize font-medium ${APPROVAL_STYLE[a.approval_status]}`}>
                        {a.approval_status.replace("_", " ")}
                      </span>
                      <AssetAccessBadge
                        compact
                        accessScope={a.access_scope}
                        channelName={a.channel_name}
                        minRolePosition={a.min_role_position}
                        allowedRoleIds={a.allowed_role_ids}
                        allowedRoleCount={a.allowed_role_ids?.length || 0}
                        roles={roles}
                      />
                      {linkedTask && (
                        <span className="text-[11px] font-mono rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-zinc-200">
                          {linkedTask.code}
                        </span>
                      )}
                      {a.annotation_count > 0 && (
                        <span
                          aria-label={`${a.annotation_count} review notes`}
                          className="ml-auto inline-flex items-center gap-1 rounded-md bg-zinc-900 border border-zinc-800 px-2 py-0.5 text-[11px] text-zinc-200"
                        >
                          <MessageSquare className="w-3 h-3 text-sky-400" /> {a.annotation_count}
                        </span>
                      )}
                    </div>

                    <div className="pt-3 border-t border-zinc-800/80 flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openReviewer(a)}
                        aria-label={`Open ${a.file_name}`}
                        className="h-9 flex-1 min-w-0 inline-flex items-center justify-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-3 text-xs font-medium text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                      >
                        <Eye className="w-3.5 h-3.5 text-zinc-200 shrink-0" />
                        <span className="truncate">Open</span>
                      </button>

                      {canModifyAsset ? (
                        <>
                          <button
                            type="button"
                            onClick={() => handleDownload(a)}
                            aria-label={`${a.source_type === "gdrive" ? "Open in Google Drive" : "Download"} ${a.file_name}`}
                            title={a.source_type === "gdrive" ? "Open in Google Drive" : "Download"}
                            className="h-9 w-9 shrink-0 inline-flex items-center justify-center rounded-xl border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 text-zinc-200 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openShareModal(a)}
                            aria-label={`Share ${a.file_name} with external client`}
                            title="Share with External Client"
                            className="h-9 w-9 shrink-0 inline-flex items-center justify-center rounded-xl border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 text-zinc-300 hover:text-sky-300 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                          </button>
                          {canAttach && (
                            <button
                              type="button"
                              onClick={() => {
                                setUploadTargetVersionGroup(a.version_group_id);
                                versionInputRef.current?.click();
                              }}
                              aria-label={`Upload version ${a.version_number + 1} for ${a.file_name}`}
                              title={`Upload new version (v${a.version_number + 1})`}
                              className="h-9 shrink-0 inline-flex items-center justify-center rounded-xl border border-zinc-800 bg-zinc-950 hover:border-indigo-400/50 hover:bg-indigo-500/15 px-2.5 text-xs font-mono font-semibold text-zinc-200 hover:text-indigo-200 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                            >
                              +v{a.version_number + 1}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleTrashAsset(a.id)}
                            aria-label={`Move ${a.file_name} to Trash`}
                            title="Move to 30-Day Trash"
                            className="h-9 w-9 shrink-0 inline-flex items-center justify-center rounded-xl border border-zinc-800 bg-zinc-950 hover:border-red-500/45 hover:bg-red-500/15 text-zinc-300 hover:text-red-300 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleDownload(a)}
                          aria-label={`${a.source_type === "gdrive" ? "Open in Google Drive" : "Download"} ${a.file_name}`}
                          className="h-9 flex-1 min-w-0 inline-flex items-center justify-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 px-3 text-xs font-medium text-zinc-200 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                        >
                          <Download className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{a.source_type === "gdrive" ? "Drive" : "Download"}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
          {filteredAssets.length === 0 && (
            <div className="col-span-full rounded-2xl border border-dashed border-zinc-800 bg-[#0d0d11] p-10 text-center space-y-2 text-sm text-zinc-300">
              <p>
                {assets.length === 0
                  ? "Drop files here or click Upload to share gallery photos, stream videos, attach .zip archives, or link Google Drive media."
                  : "No files match your active filters."}
              </p>
              {assets.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setFilter("all");
                    setFileSearch("");
                    setScopeFilter("");
                    setChannelFilter("");
                    setTaskFilter("");
                  }}
                  className="inline-flex items-center rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-100 transition"
                >
                  Reset File Filters
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Google Drive Link Modal */}
      {showDriveModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form onSubmit={handleLinkDrive} className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800">
              <h3 className="text-sm font-semibold">Link Google Drive Video / File</h3>
              <button type="button" onClick={() => setShowDriveModal(false)} className="text-zinc-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Google Drive Share URL or File ID</label>
              <input
                type="text"
                required
                value={driveUrl}
                onChange={(e) => setDriveUrl(e.target.value)}
                placeholder="https://drive.google.com/file/d/.../view"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Display Title</label>
                <input
                  type="text"
                  value={driveName}
                  onChange={(e) => setDriveName(e.target.value)}
                  placeholder="Product Cut v3.mp4"
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Media Type</label>
                <CustomSelect
                  ariaLabel="Drive media type"
                  size="sm"
                  value={driveMime}
                  onChange={setDriveMime}
                  options={[
                    { value: "video/mp4", label: "Video Stream" },
                    { value: "image/png", label: "Image / Design" },
                    { value: "application/pdf", label: "PDF Document" },
                    { value: "application/octet-stream", label: "Other Drive File" },
                  ]}
                />
              </div>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Attach to Task (optional)</label>
              <CustomSelect
                ariaLabel="Attach Drive file to task"
                size="sm"
                searchable="auto"
                value={driveTaskId}
                onChange={setDriveTaskId}
                options={[
                  { value: "", label: "None" },
                  ...tasks.map((t) => ({ value: t.id, label: t.title, badge: t.code })),
                ]}
              />
            </div>
            {gdriveOAuth.oauth_configured && (
              <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-3 flex items-center justify-between text-xs">
                <span className="text-zinc-400">
                  Drive OAuth: {gdriveOAuth.connected ? "Connected" : "Not connected"}
                </span>
                {!gdriveOAuth.connected && (
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await api.gdriveAuthUrl();
                      window.location.href = res.auth_url;
                    }}
                    className="text-indigo-400 hover:underline"
                  >
                    Connect Drive Account
                  </button>
                )}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowDriveModal(false)} className="px-3 py-1.5 text-xs text-zinc-400">Cancel</button>
              <button type="submit" className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-4 py-1.5 text-xs font-medium text-white">Attach Drive Link</button>
            </div>
          </form>
        </div>
      )}

      {/* Full-Screen Zoomable Lightbox + Video Streamer + Version Compare + Pin/Timestamp Reviewer */}
      {activeAsset && (
        <div ref={reviewerRef} className="fixed inset-0 z-50 flex flex-col lg:flex-row bg-black/95 text-zinc-100 ow-safe-top ow-safe-bottom ow-safe-x">
          <div className="flex-1 flex flex-col min-w-0 relative">
            <div className="px-4 py-3 border-b border-zinc-800 flex flex-wrap items-center justify-between gap-3 bg-zinc-950/95">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  disabled={activeIndex <= 0}
                  onClick={() => activeIndex > 0 && openReviewer(filteredAssets[activeIndex - 1])}
                  className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-30"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  disabled={activeIndex < 0 || activeIndex >= filteredAssets.length - 1}
                  onClick={() => activeIndex < filteredAssets.length - 1 && openReviewer(filteredAssets[activeIndex + 1])}
                  className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-30"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <span className="text-sm font-medium truncate">{activeAsset.file_name}</span>
                <span className="text-xs font-mono rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300">
                  v{activeAsset.version_number}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {versionsForActive.length >= 2 && (
                  <button
                    onClick={() => toggleCompare(versionsForActive)}
                    className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium ${
                      compareMode ? "bg-indigo-600 text-white" : "bg-zinc-900 text-zinc-300 hover:bg-zinc-800"
                    }`}
                  >
                    <Columns2 className="w-3.5 h-3.5" /> {compareMode ? "Exit Compare" : "Compare Versions"}
                  </button>
                )}

                {isImageAsset(activeAsset.file_name, activeAsset.mime_type) && assetAccess?.url && !compareMode && (
                  <>
                    <button onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))} className="p-1.5 rounded bg-zinc-900 hover:bg-zinc-800" title="Zoom Out">
                      <ZoomOut className="w-4 h-4" />
                    </button>
                    <span className="text-xs font-mono w-12 text-center">{Math.round(zoom * 100)}%</span>
                    <button onClick={() => setZoom((z) => Math.min(4, z + 0.25))} className="p-1.5 rounded bg-zinc-900 hover:bg-zinc-800" title="Zoom In">
                      <ZoomIn className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => setImgRotation((r) => (r + 90) % 360)}
                      className="p-1.5 rounded bg-zinc-900 hover:bg-zinc-800"
                      title="Rotate 90°"
                    >
                      <RotateCw className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => {
                        setZoom(1);
                        setPan({ x: 0, y: 0 });
                        setImgRotation(0);
                      }}
                      className="p-1.5 rounded bg-zinc-900 hover:bg-zinc-800"
                      title="Reset Zoom & Rotation"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => setPinMode((v) => !v)}
                      className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium ${
                        pinMode ? "bg-pink-600 text-white" : "bg-zinc-900 text-zinc-300 hover:bg-zinc-800"
                      }`}
                    >
                      <MapPin className="w-3.5 h-3.5" /> {pinMode ? "Click image to pin" : "Drop Pin"}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setHideReviewerSidebar((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 px-2.5 py-1.5 text-xs text-zinc-200"
                  title={hideReviewerSidebar ? "Show Review Sidebar" : "Expand Stage / Hide Sidebar"}
                >
                  {hideReviewerSidebar ? <PanelRightOpen className="w-3.5 h-3.5" /> : <PanelRightClose className="w-3.5 h-3.5" />}
                  <span className="hidden xl:inline">{hideReviewerSidebar ? "Sidebar" : "Expand"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => reviewerRef.current?.requestFullscreen?.().catch(() => {})}
                  className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-200"
                  title="Browser Fullscreen"
                  aria-label="Browser Fullscreen"
                >
                  <Maximize2 className="w-4 h-4" />
                </button>
                {Boolean(activeAsset.can_edit ?? (canEditAssets || canAttach)) && (
                  <button
                    onClick={() => openShareModal(activeAsset)}
                    className="inline-flex items-center gap-1 rounded bg-sky-600/20 hover:bg-sky-600/40 px-2.5 py-1 text-xs font-medium text-sky-300"
                    title="Share with External Client"
                  >
                    <Share2 className="w-3.5 h-3.5" /> Share
                  </button>
                )}
                <button onClick={() => handleDownload(activeAsset)} className="p-1.5 rounded bg-zinc-900 hover:bg-zinc-800" title="Download">
                  <Download className="w-4 h-4" />
                </button>
                <button onClick={() => setActiveAsset(null)} className="p-1.5 rounded bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-white">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div
              className="flex-1 overflow-hidden flex items-center justify-center p-4 select-none relative"
              onWheel={(e) => {
                if (!compareMode && isImageAsset(activeAsset.file_name, activeAsset.mime_type)) {
                  setZoom((z) => Math.min(4, Math.max(0.5, Number((z + (e.deltaY < 0 ? 0.15 : -0.15)).toFixed(2)))));
                }
              }}
            >
              {!assetAccess && (
                <MediaPreviewSkeleton
                  kind={
                    classifyVideoFile(activeAsset.file_name, activeAsset.mime_type)
                      ? "video"
                      : isPdfAsset(activeAsset.file_name, activeAsset.mime_type) ||
                          classifyTextFile(activeAsset.file_name, activeAsset.mime_type)
                        ? "doc"
                        : isImageAsset(activeAsset.file_name, activeAsset.mime_type)
                          ? "image"
                          : "generic"
                  }
                />
              )}

              {/* Side-by-Side Version Comparison */}
              {compareMode && compareVersion && assetAccess && (
                <div className="w-full h-full grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
                  <div className="h-full flex flex-col items-center justify-center gap-2 border border-zinc-800 rounded-xl p-3 bg-zinc-950/60">
                    <span className="text-xs font-mono text-zinc-400">Baseline: v{compareVersion.version_number}</span>
                    {compareAccess?.url && compareVersion.mime_type.startsWith("image/") && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={compareAccess.url} alt={compareVersion.file_name} className="max-h-[70vh] object-contain rounded" />
                    )}
                    {compareAccess?.url && compareVersion.mime_type.startsWith("video/") && (
                      <video src={compareAccess.url} controls className="max-h-[70vh] w-full rounded bg-black" />
                    )}
                    {!compareAccess && (
                      <MediaPreviewSkeleton
                        kind={compareVersion.mime_type.startsWith("video/") ? "video" : "image"}
                        className="max-h-[50vh]"
                      />
                    )}
                  </div>
                  <div className="h-full flex flex-col items-center justify-center gap-2 border border-indigo-500/40 rounded-xl p-3 bg-zinc-950/60">
                    <span className="text-xs font-mono text-indigo-300">Current: v{activeAsset.version_number}</span>
                    {assetAccess.url && isImageAsset(activeAsset.file_name, activeAsset.mime_type) && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={assetAccess.url} alt={activeAsset.file_name} className="max-h-[70vh] object-contain rounded" />
                    )}
                    {assetAccess.url && classifyVideoFile(activeAsset.file_name, activeAsset.mime_type) && (
                      <video src={assetAccess.url} controls className="max-h-[70vh] w-full rounded bg-black" />
                    )}
                  </div>
                </div>
              )}

              {/* Google Drive Adaptive Video / File Preview & Native Stream Switcher */}
              {!compareMode && assetAccess?.source_type === "gdrive" && (
                <div className="w-full h-full flex flex-col gap-2">
                  {driveMode === "native" && assetAccess.stream_proxy_path ? (
                    <video
                      ref={videoRef}
                      src={`${API_BASE}${assetAccess.stream_proxy_path}`}
                      controls
                      className="w-full flex-1 max-h-[78vh] rounded-xl border border-zinc-800 bg-black"
                    />
                  ) : (
                    assetAccess.preview_embed_url && (
                      <iframe
                        src={assetAccess.preview_embed_url}
                        className="w-full flex-1 rounded-xl border border-zinc-800 bg-zinc-950"
                        allow="autoplay; encrypted-media; fullscreen"
                        allowFullScreen
                      />
                    )
                  )}
                  <div className="flex items-center justify-between text-xs text-zinc-400 px-1">
                    <div className="flex items-center gap-3">
                      <span>Google Drive Stream</span>
                      {assetAccess.has_oauth_streaming && assetAccess.stream_proxy_path && (
                        <button
                          onClick={() => setDriveMode((m) => (m === "native" ? "embed" : "native"))}
                          className="text-indigo-400 hover:underline"
                        >
                          Switch to {driveMode === "native" ? "Drive Embed Player" : "Native HTML5 Stream"}
                        </button>
                      )}
                    </div>
                    <a
                      href={assetAccess.drive_web_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-sky-400 hover:underline"
                    >
                      Open in Google Drive <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              )}

              {/* S3 / R2 Image Gallery with Zoom, Pan & Visual Pins */}
              {!compareMode && assetAccess?.source_type === "upload" && assetAccess.url && isImageAsset(activeAsset.file_name, activeAsset.mime_type) && (
                <div
                  className={`relative transition-transform duration-75 ${pinMode ? "cursor-crosshair" : "cursor-grab active:cursor-grabbing"}`}
                  style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${imgRotation}deg)` }}
                  onMouseDown={(e) => {
                    if (pinMode) return;
                    setDragging(true);
                    dragStartRef.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
                  }}
                  onMouseMove={(e) => {
                    if (!dragging) return;
                    setPan({ x: e.clientX - dragStartRef.current.x, y: e.clientY - dragStartRef.current.y });
                  }}
                  onMouseUp={() => setDragging(false)}
                  onMouseLeave={() => setDragging(false)}
                  onClick={handleImageClick}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={assetAccess.url}
                    alt={activeAsset.file_name}
                    draggable={false}
                    className="max-h-[80vh] max-w-[85vw] rounded-lg shadow-2xl object-contain"
                  />
                  {annotations
                    .filter((an) => an.kind === "pin" && an.x_percent !== null && an.y_percent !== null)
                    .map((an, idx) => (
                      <div
                        key={an.id}
                        title={`@${an.author_username}: ${an.body}`}
                        style={{ left: `${an.x_percent}%`, top: `${an.y_percent}%` }}
                        className={`absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full border-2 border-white text-[11px] font-bold flex items-center justify-center shadow-lg ${
                          an.resolved ? "bg-emerald-600" : "bg-pink-600"
                        }`}
                      >
                        {idx + 1}
                      </div>
                    ))}
                  {pendingPin && (
                    <div
                      style={{ left: `${pendingPin.x}%`, top: `${pendingPin.y}%` }}
                      className="absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full border-2 border-white bg-indigo-500 animate-pulse"
                    />
                  )}
                </div>
              )}

              {/* S3 / R2 HTTP Range Video Streamer (All Video Variants) */}
              {!compareMode && assetAccess?.source_type === "upload" && assetAccess.url && classifyVideoFile(activeAsset.file_name, activeAsset.mime_type) && (
                <VideoPreview
                  url={assetAccess.url}
                  fileName={activeAsset.file_name}
                  mimeType={activeAsset.mime_type}
                  externalVideoRef={videoRef}
                  onDownload={() => handleDownload(activeAsset)}
                  heightClassName={hideReviewerSidebar ? "max-h-[82vh]" : "max-h-[76vh]"}
                  className={hideReviewerSidebar ? "max-w-[92vw] shadow-2xl" : "max-w-5xl shadow-2xl"}
                />
              )}

              {/* S3 / R2 Audio Streamer */}
              {!compareMode && assetAccess?.source_type === "upload" && assetAccess.url && classifyAudioFile(activeAsset.file_name, activeAsset.mime_type) && (
                <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-6 space-y-4">
                  <p className="text-sm font-medium text-center">{activeAsset.file_name}</p>
                  <audio ref={videoRef as unknown as React.RefObject<HTMLAudioElement>} src={assetAccess.url} controls className="w-full" />
                </div>
              )}

              {/* Inline PDF Viewer */}
              {!compareMode &&
                assetAccess?.source_type === "upload" &&
                assetAccess.url &&
                isPdfAsset(activeAsset.file_name, activeAsset.mime_type) && (
                  <PdfPreview
                    url={assetAccess.url}
                    fileName={activeAsset.file_name}
                    sizeBytes={activeAsset.size_bytes}
                    onDownload={() => handleDownload(activeAsset)}
                    heightClassName={hideReviewerSidebar ? "h-[82vh]" : "h-[76vh]"}
                    className={hideReviewerSidebar ? "max-w-[92vw] shadow-2xl" : "max-w-5xl shadow-2xl"}
                  />
                )}

              {/* .zip Archive Tree Preview */}
              {!compareMode && (activeAsset.mime_type === "application/zip" || activeAsset.file_name.toLowerCase().endsWith(".zip")) && (
                <div className="w-full max-w-2xl max-h-[75vh] overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-900 p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Archive className="w-5 h-5 text-amber-400" />
                      <h4 className="text-sm font-semibold">Archive Contents ({activeAsset.zip_manifest.length} entries)</h4>
                    </div>
                    <button
                      onClick={() => handleDownload(activeAsset)}
                      className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white"
                    >
                      Download .zip
                    </button>
                  </div>
                  <div className="divide-y divide-zinc-800 text-xs">
                    {activeAsset.zip_manifest.map((entry, idx) => (
                      <div key={`${entry.path}-${idx}`} className="py-1.5 flex items-center justify-between gap-4">
                        <span className="font-mono text-zinc-200 truncate">{entry.path}</span>
                        <span className="text-zinc-500 shrink-0">{entry.is_dir ? "dir" : formatBytes(entry.size)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Inline Text, Markdown, JSON, CSV & Source Code Viewer */}
              {!compareMode &&
                assetAccess?.source_type === "upload" &&
                assetAccess.url &&
                classifyTextFile(activeAsset.file_name, activeAsset.mime_type) && (
                  <TextCodePreview
                    url={assetAccess.url}
                    fileName={activeAsset.file_name}
                    mimeType={activeAsset.mime_type}
                    sizeBytes={activeAsset.size_bytes}
                    onDownload={() => handleDownload(activeAsset)}
                    bodyHeightClassName={hideReviewerSidebar ? "max-h-[82vh]" : "max-h-[76vh]"}
                    className={hideReviewerSidebar ? "max-w-[92vw] shadow-2xl" : "max-w-5xl shadow-2xl"}
                  />
                )}

              {/* Generic Binary Fallback */}
              {!compareMode &&
                assetAccess?.source_type === "upload" &&
                !isImageAsset(activeAsset.file_name, activeAsset.mime_type) &&
                !classifyVideoFile(activeAsset.file_name, activeAsset.mime_type) &&
                !classifyAudioFile(activeAsset.file_name, activeAsset.mime_type) &&
                !isPdfAsset(activeAsset.file_name, activeAsset.mime_type) &&
                activeAsset.mime_type !== "application/zip" &&
                !activeAsset.file_name.toLowerCase().endsWith(".zip") &&
                !classifyTextFile(activeAsset.file_name, activeAsset.mime_type) && (
                  <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-8 text-center space-y-3">
                    <FileIcon className="w-10 h-10 text-sky-400 mx-auto" />
                    <p className="text-sm font-medium text-zinc-100">{activeAsset.file_name}</p>
                    <p className="text-xs text-zinc-400">
                      Preview unavailable for binary type ({activeAsset.mime_type || "unknown"}).
                    </p>
                    <button
                      onClick={() => handleDownload(activeAsset)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-xs font-medium text-white"
                    >
                      <Download className="w-3.5 h-3.5" /> Download File
                    </button>
                  </div>
                )}
            </div>
          </div>

          {/* Right Creative Review Sidebar */}
          {!hideReviewerSidebar && (
          <>
          <SplitResizeHandle
            onPointerDown={mediaReviewResize.startResize}
            onDoubleClick={mediaReviewResize.resetWidth}
            onStep={mediaReviewResize.stepWidth}
            label="Resize creative review panel"
            className="hidden lg:flex"
          />
          <aside
            style={{ "--ow-review-w": `${mediaReviewResize.width}px` } as React.CSSProperties}
            className="w-full lg:w-[var(--ow-review-w)] shrink-0 border-t lg:border-t-0 lg:border-l border-zinc-800 bg-zinc-950 flex flex-col max-h-[45vh] lg:max-h-full"
          >
            <div className="p-4 border-b border-zinc-800 space-y-3 overflow-y-auto max-h-[52vh]">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs text-zinc-300 shrink-0">Approval Status</label>
                <CustomSelect
                  disabled={!(activeAsset.can_edit ?? (canEditAssets || canAttach))}
                  ariaLabel="Asset approval status"
                  size="xs"
                  align="right"
                  value={activeAsset.approval_status}
                  onChange={(val) => handleApprovalChange(activeAsset, val as ApprovalStatus)}
                  options={[
                    { value: "draft", label: "Draft", dotClass: "bg-zinc-400" },
                    { value: "in_review", label: "In Review", dotClass: "bg-sky-400" },
                    { value: "approved", label: "Approved", dotClass: "bg-emerald-400" },
                    { value: "changes_requested", label: "Changes Requested", dotClass: "bg-amber-400" },
                  ]}
                  minMenuWidth={180}
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <label className="text-xs text-zinc-300 shrink-0">Linked Task</label>
                <CustomSelect
                  disabled={!(activeAsset.can_edit ?? (canEditAssets || canAttach))}
                  ariaLabel="Asset linked task"
                  size="xs"
                  align="right"
                  searchable="auto"
                  value={activeAsset.task_id || ""}
                  onChange={(val) => handleAssignTask(activeAsset, val)}
                  options={[
                    { value: "", label: "None" },
                    ...tasks.map((t) => ({ value: t.id, label: t.title, badge: t.code })),
                  ]}
                  className="max-w-[200px] min-w-[140px]"
                />
              </div>

              {versionsForActive.length > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-zinc-300">Versions</span>
                  <div className="flex flex-wrap gap-1">
                    {versionsForActive.map((v) => (
                      <button
                        key={v.id}
                        onClick={() => openReviewer(v)}
                        className={`rounded px-2 py-0.5 text-[11px] font-mono ${
                          v.id === activeAsset.id ? "bg-indigo-600 text-white" : "bg-zinc-900 text-zinc-300 hover:bg-zinc-800"
                        }`}
                      >
                        v{v.version_number}
                      </button>
                    ))}
                    {canAttach && Boolean(activeAsset.can_edit ?? (canEditAssets || canAttach)) && activeAsset.source_type === "upload" && (
                      <button
                        onClick={() => {
                          setUploadTargetVersionGroup(activeAsset.version_group_id);
                          versionInputRef.current?.click();
                        }}
                        className="rounded bg-zinc-800 hover:bg-zinc-700 px-2 py-0.5 text-[11px] text-zinc-200"
                      >
                        <Plus className="w-3 h-3 inline" /> New
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Per-Upload Role-Based Access Controls */}
              <div className="pt-2 border-t border-zinc-800/80 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-200">
                    <Shield className="w-3.5 h-3.5 text-indigo-400" /> Role-Based Access
                  </span>
                  <AssetAccessBadge
                    compact
                    accessScope={activeAsset.access_scope}
                    channelName={activeAsset.channel_name}
                    minRolePosition={activeAsset.min_role_position}
                    allowedRoleIds={activeAsset.allowed_role_ids}
                    allowedRoleCount={activeAsset.allowed_role_ids?.length || 0}
                    roles={roles}
                  />
                </div>

                {accessSaveError && (
                  <p className="text-[11px] text-red-300 bg-red-500/10 border border-red-500/30 rounded px-2 py-1">
                    {accessSaveError}
                  </p>
                )}

                {Boolean(activeAsset.can_edit ?? canEditAssets) ? (
                  <div className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-900/50 p-2.5">
                    <div className="grid grid-cols-3 gap-1">
                      {(
                        [
                          ["group", "Group"],
                          ["channel", "Channel"],
                          ["role_level", "By Role"],
                        ] as const
                      ).map(([sc, lbl]) => (
                        <button
                          key={sc}
                          type="button"
                          disabled={savingAccess}
                          onClick={() =>
                            handleSaveAssetAccess(activeAsset, {
                              access_scope: sc,
                              channel_id:
                                sc === "channel"
                                  ? activeAsset.channel_id || uploadableChannels[0]?.id || null
                                  : activeAsset.channel_id,
                              min_role_position: activeAsset.min_role_position || 0,
                              allowed_role_ids: activeAsset.allowed_role_ids || [],
                              edit_min_role_position: activeAsset.edit_min_role_position || 0,
                            })
                          }
                          className={`rounded px-2 py-1 text-[11px] font-medium transition ${
                            (activeAsset.access_scope || "group") === sc
                              ? "bg-indigo-600 text-white"
                              : "bg-zinc-950 text-zinc-300 hover:bg-zinc-800"
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>

                    {uploadableChannels.length > 0 && (
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-[11px] text-zinc-400 shrink-0">Channel</label>
                        <CustomSelect
                          disabled={savingAccess}
                          ariaLabel="Asset bound channel"
                          size="xs"
                          align="right"
                          value={activeAsset.channel_id || ""}
                          onChange={(val) =>
                            handleSaveAssetAccess(activeAsset, {
                              access_scope: activeAsset.access_scope || "group",
                              channel_id: val || null,
                              min_role_position: activeAsset.min_role_position || 0,
                              allowed_role_ids: activeAsset.allowed_role_ids || [],
                              edit_min_role_position: activeAsset.edit_min_role_position || 0,
                            })
                          }
                          options={[
                            { value: "", label: "None" },
                            ...uploadableChannels.map((ch) => ({
                              value: ch.id,
                              label: `${ch.visibility === "private" ? "[Private] " : "#"}${ch.name}`,
                            })),
                          ]}
                          className="max-w-[185px] flex-1"
                        />
                      </div>
                    )}

                    {(activeAsset.access_scope || "group") === "role_level" && (
                      <RoleAccessPicker
                        compact
                        disabled={savingAccess}
                        roles={sortedRoles}
                        minRolePosition={activeAsset.min_role_position || 0}
                        allowedRoleIds={activeAsset.allowed_role_ids || []}
                        onChange={({ min_role_position, allowed_role_ids }) =>
                          handleSaveAssetAccess(activeAsset, {
                            access_scope: "role_level",
                            channel_id: activeAsset.channel_id,
                            min_role_position,
                            allowed_role_ids,
                            edit_min_role_position: activeAsset.edit_min_role_position || 0,
                          })
                        }
                      />
                    )}

                    <EditRoleSelect
                      compact
                      disabled={savingAccess}
                      roles={sortedRoles}
                      value={activeAsset.edit_min_role_position || 0}
                      onChange={(editPos) =>
                        handleSaveAssetAccess(activeAsset, {
                          access_scope: activeAsset.access_scope || "group",
                          channel_id: activeAsset.channel_id,
                          min_role_position: activeAsset.min_role_position || 0,
                          allowed_role_ids: activeAsset.allowed_role_ids || [],
                          edit_min_role_position: editPos,
                        })
                      }
                    />
                  </div>
                ) : (
                  <p className="text-[11px] text-zinc-400">{formatAssetScopeSummary(activeAsset, roles)}</p>
                )}
              </div>
            </div>

            {/* Remarks Feed */}
            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Remarks & Feedback ({annotations.length})
              </p>
              {annotations.length === 0 && (
                <p className="text-xs text-zinc-500">No feedback yet. Drop an image pin or leave a timestamped remark below.</p>
              )}
              {annotations.map((an, idx) => (
                <div
                  key={an.id}
                  className={`rounded-xl border p-3 text-xs space-y-1.5 ${
                    an.resolved ? "border-zinc-800/60 bg-zinc-900/30 opacity-60" : "border-zinc-800 bg-zinc-900/80"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-zinc-200">@{an.author_username}</span>
                      {an.kind === "pin" && (
                        <span className="rounded bg-pink-500/20 text-pink-300 px-1.5 py-0.5 text-[10px]">
                          Pin #{idx + 1}
                        </span>
                      )}
                      {an.kind === "timestamp" && an.timestamp_ms !== null && (
                        <button
                          onClick={() => jumpToTimestamp(an.timestamp_ms!)}
                          className="inline-flex items-center gap-1 rounded bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/30 px-1.5 py-0.5 text-[10px] font-mono"
                        >
                          <Clock className="w-2.5 h-2.5" /> {formatMs(an.timestamp_ms)}
                        </button>
                      )}
                    </div>
                    <button
                      onClick={() => toggleResolve(an.id)}
                      title={an.resolved ? "Reopen" : "Mark resolved"}
                      className={`p-0.5 rounded ${an.resolved ? "text-emerald-400" : "text-zinc-500 hover:text-emerald-400"}`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="text-zinc-300 leading-relaxed">{an.body}</p>
                </div>
              ))}
            </div>

            {/* Add Remark Form */}
            <form onSubmit={handleSubmitRemark} className="p-4 border-t border-zinc-800 space-y-2">
              {pendingPin && (
                <div className="flex items-center justify-between text-[11px] text-pink-300 bg-pink-500/10 px-2.5 py-1 rounded">
                  <span>Pinning at ({pendingPin.x}%, {pendingPin.y}%)</span>
                  <button type="button" onClick={() => setPendingPin(null)} className="underline">Clear</button>
                </div>
              )}
              {activeAsset.source_type === "gdrive" && activeAsset.mime_type.startsWith("video/") && driveMode === "embed" && (
                <input
                  type="text"
                  value={manualTimeStr}
                  onChange={(e) => setManualTimeStr(e.target.value)}
                  placeholder="Optional timestamp mm:ss (e.g. 01:24)"
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs font-mono"
                />
              )}
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  value={remarkBody}
                  onChange={(e) => setRemarkBody(e.target.value)}
                  placeholder={
                    activeAsset.mime_type.startsWith("video/") && (activeAsset.source_type === "upload" || driveMode === "native")
                      ? "Add remark at current video time..."
                      : "Write a review remark..."
                  }
                  className="flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                />
                <button type="submit" className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white">
                  Post
                </button>
              </div>
            </form>
          </aside>
          </>
          )}
        </div>
      )}

      {/* Client Guest Share Modal */}
      {shareAsset && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-zinc-800 bg-zinc-900 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800">
              <div>
                <h3 className="text-sm font-semibold text-zinc-100">External Client Review Links</h3>
                <p className="text-[11px] text-zinc-400">
                  Clients can stream and drop feedback on <span className="font-mono text-zinc-200">{shareAsset.file_name}</span> without seeing internal workspace chat or tasks.
                </p>
              </div>
              <button type="button" onClick={() => setShareAsset(null)} className="text-zinc-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateShare} className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-950/60 p-3.5">
              {shareError && (
                <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-xs text-red-300">
                  {shareError}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={shareTitle}
                  onChange={(e) => setShareTitle(e.target.value)}
                  placeholder="Share portal title"
                  className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs"
                />
                <CustomSelect
                  ariaLabel="Share link expiration"
                  size="xs"
                  value={String(shareHours)}
                  onChange={(val) => setShareHours(Number(val))}
                  options={[
                    { value: "24", label: "Expires in 24 Hours" },
                    { value: "72", label: "Expires in 3 Days" },
                    { value: "168", label: "Expires in 7 Days" },
                    { value: "720", label: "Expires in 30 Days" },
                  ]}
                />
              </div>

              <PasswordInput
                value={sharePassword}
                onChange={(e) => setSharePassword(e.target.value)}
                placeholder="Optional password (8+ chars, leave blank for open link)"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs"
              />

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-300">
                <div className="flex items-center gap-4">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={shareAllowComments}
                      onChange={(e) => setShareAllowComments(e.target.checked)}
                      className="rounded border-zinc-700"
                    />
                    Allow Pins & Feedback
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={shareAllowDownload}
                      onChange={(e) => setShareAllowDownload(e.target.checked)}
                      className="rounded border-zinc-700"
                    />
                    Allow Download
                  </label>
                </div>
                <button type="submit" className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white">
                  Create Review Link
                </button>
              </div>
            </form>

            <div className="space-y-2 max-h-56 overflow-y-auto">
              {shares.map((s) => {
                const isRevoked = Boolean(s.revoked_at) || new Date(s.expires_at).getTime() < Date.now();
                const fullUrl = typeof window !== "undefined" ? `${window.location.origin}/share/${s.token}` : `/share/${s.token}`;
                return (
                  <div key={s.id} className={`rounded-xl border p-3 text-xs flex items-center justify-between gap-2 ${isRevoked ? "border-zinc-800/50 opacity-55" : "border-zinc-800 bg-zinc-950/60"}`}>
                    <div className="min-w-0">
                      <p className="font-medium text-zinc-100 truncate flex items-center gap-1.5">
                        <span className="truncate">{s.title}</span>
                        {s.has_password && <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                      </p>
                      <p className="text-[11px] text-zinc-400">
                        Views: {s.view_count} · {s.revoked_at ? "Revoked" : `Expires ${new Date(s.expires_at).toLocaleDateString()}`}
                      </p>
                    </div>
                    {!isRevoked && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => {
                            navigator.clipboard.writeText(fullUrl);
                            setCopiedShareId(s.id);
                          }}
                          className="inline-flex items-center gap-1 rounded bg-zinc-800 hover:bg-indigo-600 px-2.5 py-1 text-[11px] text-zinc-200 hover:text-white"
                        >
                          <Copy className="w-3 h-3" /> {copiedShareId === s.id ? "Copied!" : "Copy URL"}
                        </button>
                        <button
                          onClick={() => handleRevokeShare(s.id)}
                          className="rounded bg-zinc-800 hover:bg-red-600/30 px-2 py-1 text-[11px] text-red-400"
                        >
                          Revoke
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
              {shares.length === 0 && <p className="text-xs text-zinc-500 text-center py-2">No review links generated yet.</p>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
