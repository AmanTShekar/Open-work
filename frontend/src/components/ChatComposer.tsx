"use client";

import React, {
  forwardRef,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  CheckSquare,
  FileArchive,
  FileCode2,
  FileText,
  Film,
  Globe,
  Image as ImageIcon,
  Lock,
  Music,
  Paperclip,
  Pin,
  Plus,
  Search,
  Send,
  Shield,
  Upload,
  X,
} from "lucide-react";
import {
  type AssetAccessScope,
  type AssetDTO,
  type ChannelDTO,
  type MemberDTO,
  type PageDTO,
  type RoleDTO,
  type TaskDTO,
  type UserSummary,
} from "@/lib/types";
import { RoleIdentityIcon, summarizeRoleScope } from "./IdentityBadges";
import { PageIcon } from "./PageIcon";
import { RoleAccessPicker } from "./RoleAccessControls";
import { formatSpecialTag, matchesUserSearch } from "./UserProfileUI";
import {
  classifyAudioFile,
  classifyTextFile,
  classifyVideoFile,
  isImageAsset,
  isPdfAsset,
} from "@/lib/filePreview";

export interface ChatAttachment {
  share_type: "task" | "asset" | "page";
  task_id?: string;
  asset_id?: string;
  page_id?: string;
  code?: string;
  title?: string;
  status?: string;
  file_name?: string;
  mime_type?: string;
  size_bytes?: number;
  doc_type?: string;
  icon?: string;
  access_scope?: AssetAccessScope;
  channel_id?: string | null;
  channel_name?: string;
  min_role_position?: number;
  allowed_role_ids?: string[];
}

export function AssetKindIcon({ mimeType, fileName }: { mimeType?: string; fileName?: string }) {
  const m = (mimeType || "").toLowerCase();
  const n = (fileName || "").toLowerCase();
  if (isImageAsset(fileName, mimeType)) {
    return <ImageIcon className="w-4 h-4 text-sky-400 shrink-0" />;
  }
  if (classifyVideoFile(fileName, mimeType)) {
    return <Film className="w-4 h-4 text-pink-400 shrink-0" />;
  }
  if (classifyAudioFile(fileName, mimeType)) {
    return <Music className="w-4 h-4 text-amber-400 shrink-0" />;
  }
  if (m.includes("zip") || n.endsWith(".zip")) {
    return <FileArchive className="w-4 h-4 text-violet-400 shrink-0" />;
  }
  if (isPdfAsset(fileName, mimeType)) {
    return <FileText className="w-4 h-4 text-rose-400 shrink-0" />;
  }
  const textInfo = classifyTextFile(fileName, mimeType);
  if (textInfo && (textInfo.kind === "code" || textInfo.kind === "json")) {
    return <FileCode2 className="w-4 h-4 text-emerald-400 shrink-0" />;
  }
  if (textInfo) {
    return <FileText className="w-4 h-4 text-sky-300 shrink-0" />;
  }
  return <FileText className="w-4 h-4 text-indigo-400 shrink-0" />;
}

export interface ChatComposerHandle {
  addAttachment: (att: ChatAttachment) => void;
  closePopovers: () => void;
  focusInput: () => void;
  prefillDraft: (text: string) => void;
  getUploadPolicy: () => {
    accessScope: AssetAccessScope;
    minRolePosition: number;
    allowedRoleIds: string[];
  };
}

interface ChatComposerProps {
  activeChannel: ChannelDTO;
  channelPlaceholderLabel: string;
  canSendMessages: boolean;
  canAttachFiles: boolean;
  canShowAnyTasks: boolean;
  canViewMedia: boolean;
  canViewDocs: boolean;
  allUsers: UserSummary[];
  memberMap: Map<string, MemberDTO>;
  sortedRoles: RoleDTO[];
  visibleTasks: TaskDTO[];
  groupAssets: AssetDTO[];
  pages: PageDTO[];
  uploadingCount: number;
  uploadPct: number;
  onTriggerFilePicker: () => void;
  onRequestAssets: () => void;
  onTyping: (active: boolean) => void;
  onSendMessage: (payload: {
    body: string;
    attachments: ChatAttachment[];
    pin: boolean;
  }) => Promise<boolean>;
}

export const ChatComposer = forwardRef<ChatComposerHandle, ChatComposerProps>(function ChatComposer(
  {
    activeChannel,
    channelPlaceholderLabel,
    canSendMessages,
    canAttachFiles,
    canShowAnyTasks,
    canViewMedia,
    canViewDocs,
    allUsers,
    memberMap,
    sortedRoles,
    visibleTasks,
    groupAssets,
    pages,
    uploadingCount,
    uploadPct,
    onTriggerFilePicker,
    onRequestAssets,
    onTyping,
    onSendMessage,
  },
  ref
) {
  const draftInputRef = useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [pinOnSend, setPinOnSend] = useState(false);

  const [mentionFilter, setMentionFilter] = useState<string | null>(null);
  const [hashTagFilter, setHashTagFilter] = useState<string | null>(null);

  const [showSharePicker, setShowSharePicker] = useState(false);
  const [pickerTab, setPickerTab] = useState<"tasks" | "files" | "docs">("tasks");
  const [pickerQuery, setPickerQuery] = useState("");

  const [uploadScopeMode, setUploadScopeMode] = useState<"auto" | AssetAccessScope>("auto");
  const [uploadMinRolePos, setUploadMinRolePos] = useState<number>(40);
  const [uploadAllowedRoles, setUploadAllowedRoles] = useState<string[]>([]);
  const [showUploadScopeMenu, setShowUploadScopeMenu] = useState(false);
  const [showMobileTools, setShowMobileTools] = useState(false);

  const effectiveUploadScope: AssetAccessScope =
    uploadScopeMode !== "auto"
      ? uploadScopeMode
      : activeChannel.visibility === "private" || activeChannel.kind === "dm"
        ? "channel"
        : "group";

  function addAttachmentUnique(att: ChatAttachment) {
    setPendingAttachments((prev) => {
      const dup = prev.some(
        (x) =>
          x.share_type === att.share_type &&
          ((att.task_id && x.task_id === att.task_id) ||
            (att.asset_id && x.asset_id === att.asset_id) ||
            (att.page_id && x.page_id === att.page_id))
      );
      return dup ? prev : [...prev, att];
    });
  }

  useImperativeHandle(ref, () => ({
    addAttachment: addAttachmentUnique,
    closePopovers: () => {
      setShowSharePicker(false);
      setShowUploadScopeMenu(false);
      setShowMobileTools(false);
    },
    focusInput: () => {
      draftInputRef.current?.focus();
    },
    prefillDraft: (text: string) => {
      if (!text.trim()) return;
      setDraft((prev) => (prev.trim() ? prev : text));
      setTimeout(() => draftInputRef.current?.focus(), 40);
    },
    getUploadPolicy: () => ({
      accessScope: effectiveUploadScope,
      minRolePosition: effectiveUploadScope === "role_level" ? uploadMinRolePos : 0,
      allowedRoleIds: effectiveUploadScope === "role_level" ? uploadAllowedRoles : [],
    }),
  }));

  function handleDraftChange(val: string) {
    setDraft(val);
    onTyping(val.trim().length > 0);
    const mentionMatch = val.match(/(?:^|\s)@([a-zA-Z0-9_.-]*)$/);
    setMentionFilter(mentionMatch ? mentionMatch[1].toLowerCase() : null);

    const hashMatch = val.match(/(?:^|\s)#([a-zA-Z0-9_-]*)$/);
    if (hashMatch) {
      setHashTagFilter(hashMatch[1].toLowerCase());
      onRequestAssets();
    } else {
      setHashTagFilter(null);
    }
  }

  function applyMention(username: string) {
    setDraft((prev) =>
      prev.replace(/(?:^|\s)@([a-zA-Z0-9_.-]*)$/, (m) =>
        m.startsWith(" ") ? ` @${username} ` : `@${username} `
      )
    );
    setMentionFilter(null);
    draftInputRef.current?.focus();
  }

  function applyHashTagAttachment(att: ChatAttachment, inlineToken?: string) {
    setDraft((prev) =>
      prev.replace(/(?:^|\s)#([a-zA-Z0-9_-]*)$/, (m) => {
        const prefix = m.startsWith(" ") ? " " : "";
        return inlineToken ? `${prefix}${inlineToken} ` : prefix;
      })
    );
    addAttachmentUnique(att);
    setHashTagFilter(null);
    draftInputRef.current?.focus();
  }

  function openShareMenu() {
    if (!showSharePicker) {
      setPickerQuery("");
      onRequestAssets();
    }
    setShowSharePicker((v) => !v);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!draft.trim() && pendingAttachments.length === 0) return;
    const attachments = [...pendingAttachments];
    const summaryFallback = attachments
      .map((a) =>
        a.share_type === "task"
          ? `[${a.code}] ${a.title}`
          : a.share_type === "asset"
            ? `Shared file: ${a.file_name}`
            : `Shared doc: ${a.title}`
      )
      .join(" · ");

    const body = draft.trim() || summaryFallback;
    const shouldPin = pinOnSend;

    setDraft("");
    setPendingAttachments([]);
    setMentionFilter(null);
    setHashTagFilter(null);
    setPinOnSend(false);
    onTyping(false);

    const ok = await onSendMessage({ body, attachments, pin: shouldPin });
    if (!ok) {
      setDraft((cur) => cur || body);
      setPendingAttachments((cur) => (cur.length > 0 ? cur : attachments));
      if (shouldPin) setPinOnSend(true);
    }
  }

  const mentionSuggestions = useMemo(
    () =>
      mentionFilter !== null
        ? allUsers.filter((u) => matchesUserSearch(u, mentionFilter)).slice(0, 6)
        : [],
    [mentionFilter, allUsers]
  );

  const hashTaskMatches = useMemo(
    () =>
      hashTagFilter !== null && canShowAnyTasks
        ? visibleTasks
            .filter(
              (t) =>
                t.code.toLowerCase().includes(hashTagFilter) ||
                t.title.toLowerCase().includes(hashTagFilter)
            )
            .slice(0, 4)
        : [],
    [hashTagFilter, canShowAnyTasks, visibleTasks]
  );

  const hashAssetMatches = useMemo(
    () =>
      hashTagFilter !== null && canViewMedia
        ? groupAssets.filter((a) => a.file_name.toLowerCase().includes(hashTagFilter)).slice(0, 4)
        : [],
    [hashTagFilter, canViewMedia, groupAssets]
  );

  const hashPageMatches = useMemo(
    () =>
      hashTagFilter !== null && canViewDocs
        ? pages.filter((p) => p.title.toLowerCase().includes(hashTagFilter)).slice(0, 4)
        : [],
    [hashTagFilter, canViewDocs, pages]
  );

  const pq = pickerQuery.trim().toLowerCase();
  const filteredTasks = useMemo(
    () =>
      canShowAnyTasks
        ? visibleTasks.filter(
            (t) => !pq || t.code.toLowerCase().includes(pq) || t.title.toLowerCase().includes(pq)
          )
        : [],
    [canShowAnyTasks, visibleTasks, pq]
  );
  const filteredAssets = useMemo(
    () =>
      canViewMedia
        ? groupAssets.filter(
            (a) => !pq || a.file_name.toLowerCase().includes(pq) || a.mime_type.toLowerCase().includes(pq)
          )
        : [],
    [canViewMedia, groupAssets, pq]
  );
  const filteredPages = useMemo(
    () => (canViewDocs ? pages.filter((p) => !pq || p.title.toLowerCase().includes(pq)) : []),
    [canViewDocs, pages, pq]
  );

  return (
    <div className="px-3 sm:px-5 pb-2.5 sm:pb-4 pt-2 border-t border-zinc-800/80 space-y-2 relative">
      {uploadingCount > 0 && (
        <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200 flex items-center justify-between gap-3">
          <span>
            Uploading {uploadingCount} {uploadingCount === 1 ? "file" : "files"}... {uploadPct}%
          </span>
          <div className="w-32 h-1.5 rounded-full bg-zinc-800 overflow-hidden">
            <div className="h-full bg-indigo-500 transition-all" style={{ width: `${uploadPct}%` }} />
          </div>
        </div>
      )}

      {pendingAttachments.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {pendingAttachments.map((att, idx) => (
            <div
              key={`${att.share_type}-${att.task_id || att.asset_id || att.page_id || idx}`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-200"
            >
              {att.share_type === "task" ? (
                <>
                  <CheckSquare className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="font-mono text-emerald-300">{att.code}</span>
                  <span className="truncate max-w-[160px]">{att.title}</span>
                </>
              ) : att.share_type === "page" ? (
                <>
                  <PageIcon icon={att.icon} docType={att.doc_type} className="w-3.5 h-3.5" />
                  <span className="truncate max-w-[160px]">{att.title}</span>
                </>
              ) : (
                <>
                  <AssetKindIcon mimeType={att.mime_type} fileName={att.file_name} />
                  <span className="truncate max-w-[160px]">{att.file_name}</span>
                </>
              )}
              <button
                type="button"
                onClick={() => setPendingAttachments((prev) => prev.filter((_, i) => i !== idx))}
                className="text-zinc-400 hover:text-white ml-0.5"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {mentionSuggestions.length > 0 && (
        <div className="absolute left-3 right-3 sm:left-5 sm:right-auto bottom-16 z-30 sm:w-72 max-w-[calc(100vw-1.5rem)] rounded-xl border border-zinc-700 bg-zinc-900 p-1.5 shadow-2xl space-y-0.5 text-xs">
          <div className="px-2 py-1 text-[10px] uppercase tracking-wider text-zinc-400">Mention Teammate</div>
          {mentionSuggestions.map((u) => {
            const mInfo = memberMap.get(u.id);
            return (
              <button
                key={u.id}
                type="button"
                onClick={() => applyMention(u.username)}
                className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-800 flex items-center justify-between gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
              >
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <RoleIdentityIcon
                    roleName={mInfo?.role_name}
                    rolePosition={mInfo?.role_position}
                    isOrgOwner={u.is_org_owner}
                    className="w-3.5 h-3.5"
                  />
                  <span className="font-medium text-zinc-100 truncate">{u.display_name}</span>
                </span>
                <span className="text-indigo-300 font-mono shrink-0">{formatSpecialTag(u)}</span>
              </button>
            );
          })}
        </div>
      )}

      {hashTagFilter !== null &&
        (hashTaskMatches.length > 0 || hashAssetMatches.length > 0 || hashPageMatches.length > 0) && (
          <div className="absolute left-3 right-3 sm:left-5 sm:right-auto bottom-16 z-30 sm:w-80 max-w-[calc(100vw-1.5rem)] max-h-72 overflow-y-auto rounded-xl border border-zinc-700 bg-zinc-900 p-2 shadow-2xl space-y-2 text-xs">
            {hashTaskMatches.length > 0 && (
              <div className="space-y-0.5">
                <div className="px-2 py-0.5 text-[10px] uppercase tracking-wider text-zinc-500">Tag Task</div>
                {hashTaskMatches.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() =>
                      applyHashTagAttachment(
                        {
                          share_type: "task",
                          task_id: t.id,
                          code: t.code,
                          title: t.title,
                          status: t.status,
                        },
                        `#${t.code}`
                      )
                    }
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-800 flex items-center gap-2"
                  >
                    <CheckSquare className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span className="font-mono text-emerald-300 shrink-0">{t.code}</span>
                    <span className="truncate text-zinc-200">{t.title}</span>
                  </button>
                ))}
              </div>
            )}
            {hashAssetMatches.length > 0 && (
              <div className="space-y-0.5">
                <div className="px-2 py-0.5 text-[10px] uppercase tracking-wider text-zinc-500">Tag File</div>
                {hashAssetMatches.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() =>
                      applyHashTagAttachment({
                        share_type: "asset",
                        asset_id: a.id,
                        file_name: a.file_name,
                        mime_type: a.mime_type,
                        size_bytes: a.size_bytes,
                        task_id: a.task_id || "",
                      })
                    }
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-800 flex items-center gap-2"
                  >
                    <AssetKindIcon mimeType={a.mime_type} fileName={a.file_name} />
                    <span className="truncate text-zinc-200">{a.file_name}</span>
                  </button>
                ))}
              </div>
            )}
            {hashPageMatches.length > 0 && (
              <div className="space-y-0.5">
                <div className="px-2 py-0.5 text-[10px] uppercase tracking-wider text-zinc-500">Tag Doc / Sheet</div>
                {hashPageMatches.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() =>
                      applyHashTagAttachment({
                        share_type: "page",
                        page_id: p.id,
                        title: p.title,
                        doc_type: p.doc_type,
                        icon: p.icon,
                      })
                    }
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-800 flex items-center gap-2"
                  >
                    <PageIcon icon={p.icon} docType={p.doc_type} className="w-3.5 h-3.5" />
                    <span className="truncate text-zinc-200">{p.title}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

      {showSharePicker && (
        <div className="absolute left-3 right-3 sm:left-5 sm:right-auto bottom-16 z-30 sm:w-96 max-w-[calc(100vw-1.5rem)] rounded-xl border border-zinc-700 bg-zinc-900 p-3 shadow-2xl space-y-2.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-zinc-200">Attach or Tag Task, File, or Doc</span>
            <button type="button" onClick={() => setShowSharePicker(false)} className="text-zinc-400 hover:text-white">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
                placeholder="Search tasks, files, or docs..."
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 pl-8 pr-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
              />
            </div>
            {canAttachFiles && (
              <button
                type="button"
                onClick={onTriggerFilePicker}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-2.5 py-1.5 text-xs font-medium text-white shrink-0"
              >
                <Upload className="w-3.5 h-3.5" /> Upload
              </button>
            )}
          </div>

          <div className="flex gap-1 border-b border-zinc-800 pb-1.5">
            {(
              [
                ...(canShowAnyTasks ? ([["tasks", `Tasks (${filteredTasks.length})`]] as const) : []),
                ...(canViewMedia ? ([["files", `Files (${filteredAssets.length})`]] as const) : []),
                ...(canViewDocs ? ([["docs", `Docs (${filteredPages.length})`]] as const) : []),
              ] as const
            ).map(([tabKey, label]) => (
              <button
                key={tabKey}
                type="button"
                onClick={() => setPickerTab(tabKey)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                  pickerTab === tabKey ? "bg-zinc-800 text-white" : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="max-h-56 overflow-y-auto space-y-1">
            {pickerTab === "tasks" &&
              (filteredTasks.length > 0 ? (
                filteredTasks.slice(0, 20).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setShowSharePicker(false);
                      addAttachmentUnique({
                        share_type: "task",
                        task_id: t.id,
                        code: t.code,
                        title: t.title,
                        status: t.status,
                      });
                      draftInputRef.current?.focus();
                    }}
                    className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-zinc-800 flex items-center justify-between gap-2"
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <span className="font-mono text-emerald-400 shrink-0">{t.code}</span>
                      <span className="truncate text-zinc-200">{t.title}</span>
                    </span>
                    <span className="text-[10px] text-zinc-500 shrink-0">{t.status}</span>
                  </button>
                ))
              ) : (
                <p className="py-4 text-center text-zinc-500">No matching tasks.</p>
              ))}

            {pickerTab === "files" &&
              (filteredAssets.length > 0 ? (
                filteredAssets.slice(0, 20).map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => {
                      setShowSharePicker(false);
                      addAttachmentUnique({
                        share_type: "asset",
                        asset_id: a.id,
                        file_name: a.file_name,
                        mime_type: a.mime_type,
                        size_bytes: a.size_bytes,
                        task_id: a.task_id || "",
                      });
                      draftInputRef.current?.focus();
                    }}
                    className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-zinc-800 flex items-center justify-between gap-2"
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <AssetKindIcon mimeType={a.mime_type} fileName={a.file_name} />
                      <span className="truncate text-zinc-200">{a.file_name}</span>
                    </span>
                    <span className="text-[10px] text-zinc-500 shrink-0">v{a.version_number}</span>
                  </button>
                ))
              ) : (
                <p className="py-4 text-center text-zinc-500">No matching files. Click Upload above to add one.</p>
              ))}

            {pickerTab === "docs" &&
              (filteredPages.length > 0 ? (
                filteredPages.slice(0, 20).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setShowSharePicker(false);
                      addAttachmentUnique({
                        share_type: "page",
                        page_id: p.id,
                        title: p.title,
                        doc_type: p.doc_type,
                        icon: p.icon,
                      });
                      draftInputRef.current?.focus();
                    }}
                    className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-zinc-800 flex items-center gap-2"
                  >
                    <PageIcon icon={p.icon} docType={p.doc_type} className="w-3.5 h-3.5" />
                    <span className="truncate text-zinc-200">{p.title}</span>
                  </button>
                ))
              ) : (
                <p className="py-4 text-center text-zinc-500">No matching pages.</p>
              ))}
          </div>
        </div>
      )}

      {showUploadScopeMenu && canAttachFiles && (
        <div className="absolute left-3 right-3 sm:left-5 sm:right-auto bottom-16 z-30 sm:w-80 max-w-[calc(100vw-1.5rem)] rounded-xl border border-zinc-700 bg-zinc-900 p-3 shadow-2xl space-y-2.5 text-xs">
          <div className="flex items-center justify-between border-b border-zinc-800 pb-1.5">
            <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-100">
              <Shield className="w-3.5 h-3.5 text-indigo-400" /> Who Can Access Chat Uploads
            </span>
            <button
              type="button"
              aria-label="Close upload access menu"
              onClick={() => setShowUploadScopeMenu(false)}
              className="text-zinc-400 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {(
              [
                ["auto", "Smart Default"],
                ["channel", "This Channel Only"],
                ["group", "Entire Group"],
                ["role_level", "Role-Based"],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                onClick={() => setUploadScopeMode(mode)}
                className={`rounded-lg border px-2.5 py-1.5 text-left text-[11px] font-medium transition ${
                  uploadScopeMode === mode
                    ? "border-indigo-500 bg-indigo-500/20 text-indigo-100"
                    : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {uploadScopeMode === "auto" && (
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              {activeChannel.visibility === "private" || activeChannel.kind === "dm"
                ? "Auto resolves to Channel Members Only because this conversation is private."
                : "Auto resolves to Work Group members with View Uploads permission."}
            </p>
          )}

          {uploadScopeMode === "role_level" && (
            <div className="pt-1.5 border-t border-zinc-800">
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

      {showMobileTools && (
        <div className="md:hidden absolute left-3 right-3 bottom-16 z-30 rounded-2xl border border-zinc-700/90 bg-zinc-900/98 p-3 shadow-2xl space-y-2 text-xs">
          <div className="flex items-center justify-between border-b border-zinc-800 pb-2">
            <span className="font-semibold text-zinc-100">Message Actions</span>
            <button
              type="button"
              onClick={() => setShowMobileTools(false)}
              aria-label="Close message actions"
              className="p-1 text-zinc-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {canAttachFiles && (
              <button
                type="button"
                onClick={() => {
                  setShowMobileTools(false);
                  onTriggerFilePicker();
                }}
                className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-left font-medium text-zinc-100 active:bg-zinc-800"
              >
                <Upload className="w-4 h-4 text-sky-400 shrink-0" />
                <span>Upload File</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setShowMobileTools(false);
                openShareMenu();
              }}
              className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2.5 text-left font-medium text-zinc-100 active:bg-zinc-800"
            >
              <Paperclip className="w-4 h-4 text-indigo-400 shrink-0" />
              <span>Attach / Tag</span>
            </button>
            <button
              type="button"
              onClick={() => setPinOnSend((v) => !v)}
              className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left font-medium transition ${
                pinOnSend
                  ? "border-amber-500/60 bg-amber-500/15 text-amber-200"
                  : "border-zinc-800 bg-zinc-950 text-zinc-200"
              }`}
            >
              <Pin className="w-4 h-4 shrink-0" />
              <span>{pinOnSend ? "Pinned: On" : "Pin Message"}</span>
            </button>
            {canAttachFiles && (
              <button
                type="button"
                onClick={() => {
                  setShowMobileTools(false);
                  setShowUploadScopeMenu(true);
                }}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left font-medium transition ${
                  uploadScopeMode !== "auto"
                    ? "border-indigo-500/60 bg-indigo-500/15 text-indigo-200"
                    : "border-zinc-800 bg-zinc-950 text-zinc-200"
                }`}
              >
                <Shield className="w-4 h-4 shrink-0" />
                <span>Upload Scope</span>
              </button>
            )}
          </div>
        </div>
      )}

      {canSendMessages ? (
        <form onSubmit={handleSubmit} className="flex items-center gap-1.5 sm:gap-2">
          {/* Mobile Compact Single Trigger */}
          <button
            type="button"
            onClick={() => {
              setShowSharePicker(false);
              setShowUploadScopeMenu(false);
              setShowMobileTools((v) => !v);
            }}
            aria-label="Attachments, Upload & Message Options"
            className={`md:hidden relative rounded-xl border min-h-[42px] min-w-[42px] inline-flex items-center justify-center transition shrink-0 ${
              showMobileTools || pinOnSend || uploadScopeMode !== "auto"
                ? "border-indigo-500/60 bg-indigo-500/20 text-indigo-100"
                : "border-zinc-800 bg-zinc-900 text-zinc-200 active:bg-zinc-800"
            }`}
          >
            <Plus className={`w-4 h-4 transition-transform ${showMobileTools ? "rotate-45" : ""}`} />
            {(pinOnSend || uploadScopeMode !== "auto") && (
              <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-amber-400" />
            )}
          </button>

          {/* Desktop / Tablet Full Inline Composer Controls */}
          <button
            type="button"
            onClick={openShareMenu}
            aria-label="Attach or Tag a Task, File, or Doc"
            title="Attach or Tag a Task, File, or Doc"
            className={`hidden md:inline-flex rounded-xl border px-3 py-2.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
              showSharePicker
                ? "border-indigo-500 bg-indigo-500/20 text-indigo-200"
                : "border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white"
            }`}
          >
            <Paperclip className="w-4 h-4" />
          </button>

          {canAttachFiles && (
            <div className="hidden md:inline-flex items-center rounded-xl border border-zinc-800 bg-zinc-900 overflow-hidden">
              <button
                type="button"
                onClick={onTriggerFilePicker}
                aria-label="Upload File directly to Chat"
                title="Upload File directly to Chat"
                className="px-3 py-2.5 text-zinc-300 hover:bg-zinc-800 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
              >
                <Upload className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setShowUploadScopeMenu((v) => !v)}
                aria-label="Configure upload access scope"
                title="Set who can view uploaded files"
                className={`px-2 py-2.5 border-l border-zinc-800 text-[11px] font-medium inline-flex items-center gap-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                  showUploadScopeMenu || uploadScopeMode !== "auto"
                    ? "bg-indigo-500/20 text-indigo-200"
                    : "text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                }`}
              >
                {effectiveUploadScope === "channel" ? (
                  <Lock className="w-3.5 h-3.5 text-amber-400" />
                ) : effectiveUploadScope === "role_level" ? (
                  <Shield className="w-3.5 h-3.5 text-indigo-400" />
                ) : (
                  <Globe className="w-3.5 h-3.5 text-zinc-400" />
                )}
                <span className="hidden lg:inline">
                  {effectiveUploadScope === "channel"
                    ? "Channel"
                    : effectiveUploadScope === "role_level"
                      ? summarizeRoleScope(sortedRoles, uploadMinRolePos, uploadAllowedRoles)
                      : "Group"}
                </span>
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setPinOnSend((v) => !v)}
            aria-label={pinOnSend ? "Will pin this message or file to channel" : "Pin message on send"}
            title={pinOnSend ? "Will pin this message/file to channel" : "Pin message on send"}
            className={`hidden md:inline-flex rounded-xl border px-3 py-2.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
              pinOnSend
                ? "border-amber-500/60 bg-amber-500/15 text-amber-300"
                : "border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white"
            }`}
          >
            <Pin className="w-4 h-4" />
          </button>

          <input
            ref={draftInputRef}
            type="text"
            value={draft}
            onChange={(e) => handleDraftChange(e.target.value)}
            onBlur={() => onTyping(false)}
            placeholder={`Message ${channelPlaceholderLabel} (@ user, # task/file)...`}
            className="flex-1 rounded-2xl md:rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 sm:px-4 min-h-[42px] py-2 sm:py-3 text-[15px] text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none min-w-0"
          />

          <button
            type="submit"
            aria-label="Send message"
            disabled={!draft.trim() && pendingAttachments.length === 0}
            className="inline-flex items-center justify-center gap-1.5 rounded-2xl md:rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-40 min-h-[42px] min-w-[42px] sm:px-4 py-2 sm:py-3 text-sm font-semibold text-zinc-950 transition shrink-0"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      ) : (
        <p className="text-[13px] text-zinc-400">You have read-only access in this channel.</p>
      )}
    </div>
  );
});
