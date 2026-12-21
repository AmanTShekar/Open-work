"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Calendar,
  Check,
  CheckCheck,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileArchive,
  FileCode2,
  FileText,
  Film,
  FolderOpen,
  GitBranch,
  Globe,
  Hash,
  Heart,
  Image as ImageIcon,
  Lock,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  MoreVertical,
  Music,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  PhoneCall,
  PictureInPicture2,
  Pin,
  PinOff,
  Plus,
  Rocket,
  Search,
  Send,
  Settings,
  Shield,
  SlidersHorizontal,
  ThumbsUp,
  Trash2,
  Upload,
  Users,
  Video,
  Volume2,
  X,
} from "lucide-react";
import { api, uploadAssetFile } from "@/lib/api";
import {
  capCachedMessages,
  getFastCache,
  getFastCacheSync,
  markOptimisticMessageState,
  reconcileServerMessage,
  setFastCache,
  upsertOptimisticMessage,
} from "@/lib/fastCache";
import { useResizableWidth } from "@/hooks/useResizableWidth";
import { isNotionTaskItem } from "@/lib/notionTasks";
import { SplitResizeHandle } from "./SplitResizeHandle";
import {
  findLastOutgoingMessageIndex,
  mergeReadReceiptsIntoMap,
  resolveDMPreviewReceipt,
  resolveMessageReadReceipt,
} from "@/lib/dmReadReceipts";
import type {
  AssetAccessResponse,
  AssetAccessScope,
  AssetDTO,
  ChannelDTO,
  MemberDTO,
  MessageDTO,
  PageDTO,
  RoleDTO,
  TaskDTO,
  UserSummary,
  VoiceParticipantDTO,
} from "@/lib/types";
import { buildGroupedMemberRoster } from "@/lib/presenceMembers";
import { mergePresenceSettings, resolveActiveInactiveHex } from "@/lib/presenceEngine";
import { ActiveMembersList } from "./ActiveMembersList";
import { OpenWorkInlineLoader } from "./OpenWorkStatusScreen";
import {
  classifyAudioFile,
  classifyTextFile,
  classifyVideoFile,
  isImageAsset,
  isPdfAsset,
} from "@/lib/filePreview";
import { AssetAccessBadge, RoleBadge, RoleIdentityIcon, summarizeRoleScope } from "./IdentityBadges";
import { PageIcon } from "./PageIcon";
import { PdfPreview } from "./PdfPreview";
import { PhotoPreview } from "./PhotoPreview";
import {
  PersonalizedAvatar,
  StatusIndicatorGlyph,
  formatSpecialTag,
  getStatusMeta,
  matchesUserSearch,
  resolveEffectiveStatus,
} from "./UserProfileUI";
import { RoleAccessPicker } from "./RoleAccessControls";
import { TextCodePreview } from "./TextCodePreview";
import { VideoPreview } from "./VideoPreview";
import { VoiceSpectrum } from "./VoiceSpectrum";

function VoiceRosterParticipantRow({
  participant,
  memberInfo,
  userInfo,
  isSpeaking,
  spectraBands,
  showRoleBadgeBelow = false,
}: {
  participant: VoiceParticipantDTO;
  memberInfo?: MemberDTO;
  userInfo?: UserSummary;
  isSpeaking: boolean;
  spectraBands?: number[];
  showRoleBadgeBelow?: boolean;
}) {
  const settings = mergePresenceSettings(userInfo?.presence_settings, userInfo?.accent_color);
  const activeHex = resolveActiveInactiveHex(true, settings, userInfo?.accent_color);
  const inactiveHex = resolveActiveInactiveHex(false, settings, userInfo?.accent_color);
  const avatarActiveColor = isSpeaking ? activeHex : participant.mic_muted ? inactiveHex : settings.online_color;

  return (
    <div
      className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs transition-colors ${
        showRoleBadgeBelow ? "bg-zinc-950/60 text-zinc-200" : "bg-zinc-900/60 hover:bg-zinc-800/60"
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        <span
          style={
            isSpeaking
              ? {
                  backgroundColor: `${activeHex}28`,
                  borderColor: activeHex,
                  boxShadow: `0 0 0 1px ${activeHex}, 0 0 10px ${activeHex}44`,
                  color: "#ffffff",
                }
              : {
                  borderColor: `${avatarActiveColor}66`,
                }
          }
          className="w-6 h-6 rounded-full border flex items-center justify-center text-[10px] font-semibold shrink-0 bg-zinc-800 text-zinc-200 transition-all"
        >
          {participant.display_name.slice(0, 2).toUpperCase()}
        </span>
        {!showRoleBadgeBelow && (
          <RoleIdentityIcon
            roleName={memberInfo?.role_name}
            rolePosition={memberInfo?.role_position}
            isOrgOwner={userInfo?.is_org_owner}
            className="w-3.5 h-3.5 shrink-0"
          />
        )}
        <div className="min-w-0">
          <p
            style={{ color: isSpeaking ? activeHex : participant.mic_muted ? inactiveHex : settings.online_color }}
            className={`${showRoleBadgeBelow ? "text-[11px]" : ""} truncate transition-colors ${
              isSpeaking ? "font-semibold" : "font-medium"
            }`}
          >
            {participant.display_name}
          </p>
          {showRoleBadgeBelow && (memberInfo || userInfo?.is_org_owner) && (
            <RoleBadge
              compact
              roleName={memberInfo?.role_name}
              roleColor={memberInfo?.role_color}
              rolePosition={memberInfo?.role_position}
              isOrgOwner={userInfo?.is_org_owner}
            />
          )}
        </div>
      </div>
      <span className="inline-flex items-center gap-1.5 shrink-0">
        {isSpeaking && (
          <VoiceSpectrum bands={spectraBands} active bars={showRoleBadgeBelow ? 5 : 6} heightPx={showRoleBadgeBelow ? 12 : 13} />
        )}
        {participant.screen_on ? (
          <Monitor className="w-3.5 h-3.5 text-emerald-400" />
        ) : participant.camera_on ? (
          <Video className="w-3.5 h-3.5 text-indigo-400" />
        ) : participant.mic_muted ? (
          <MicOff className="w-3.5 h-3.5 text-red-400" />
        ) : (
          <Mic
            className="w-3.5 h-3.5"
            style={{ color: isSpeaking ? activeHex : inactiveHex }}
          />
        )}
      </span>
    </div>
  );
}

interface ChatAttachment {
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

interface ChatHubProps {
  groupId: string;
  mode?: "group" | "dm";
  selectedChannelId?: string;
  jumpToMessageRequest?: { channelId?: string; messageId: string; seq: number } | null;
  currentUser: UserSummary;
  allUsers: UserSummary[];
  tasks: TaskDTO[];
  pages?: PageDTO[];
  members?: MemberDTO[];
  roles?: RoleDTO[];
  canManageChannels: boolean;
  canSendMessages: boolean;
  canAttachFiles?: boolean;
  canEditDocs?: boolean;
  canViewTasks?: boolean;
  canViewJira?: boolean;
  canViewDocs?: boolean;
  canViewMedia?: boolean;
  canViewGit?: boolean;
  canVoiceConnect: boolean;
  activeVoiceChannelId: string | null;
  speakingUserIds?: string[];
  speakingSpectra?: Record<string, number[]>;
  onJoinVoice: (channel: ChannelDTO) => void;
  onActiveChannelChange?: (channel: ChannelDTO) => void;
  onDMsUpdated?: (dms: ChannelDTO[]) => void;
  onOpenTasks?: (target?: "notion" | "jira") => void;
  onOpenMedia?: (taskId?: string) => void;
  onOpenGit?: () => void;
  onOpenPage?: (pageId: string) => void;
  onCreatePage?: () => void;
  onOpenGlobalSearch?: () => void;
  onPopOutDM?: (channel: ChannelDTO) => void;
  onInspectProfile?: (userId: string) => void;
  wsEvents: {
    subscribe: (channelId: string) => void;
    sendTyping: (channelId: string) => void;
    stopTyping?: (channelId: string) => void;
    lastEvent: { type: string; channel_id?: string; payload?: unknown; seq: number } | null;
  };
}

interface ReactionDef {
  token: string;
  legacy?: string[];
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
  color: string;
}

const REACTION_DEFS: ReactionDef[] = [
  { token: "thumbs_up", legacy: ["👍"], label: "Approve", Icon: ThumbsUp, color: "text-sky-400" },
  { token: "heart", legacy: ["❤️", "❤"], label: "Love", Icon: Heart, color: "text-rose-400" },
  { token: "rocket", legacy: ["🚀"], label: "Ship it", Icon: Rocket, color: "text-indigo-400" },
  { token: "eye", legacy: ["👀"], label: "Looking", Icon: Eye, color: "text-amber-400" },
  { token: "check", legacy: ["✅"], label: "Done", Icon: CheckCircle2, color: "text-emerald-400" },
];

function findReactionDef(emojiKey: string): ReactionDef | undefined {
  return REACTION_DEFS.find((r) => r.token === emojiKey || r.legacy?.includes(emojiKey));
}

function renderReactionIcon(emojiKey: string) {
  const def = findReactionDef(emojiKey);
  if (!def) {
    return <span className="text-[11px] font-medium text-zinc-300">{emojiKey}</span>;
  }
  const Icon = def.Icon;
  return <Icon className={`w-3.5 h-3.5 ${def.color}`} />;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function AssetKindIcon({ mimeType, fileName }: { mimeType?: string; fileName?: string }) {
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

function extractMessageAttachments(metaRaw: Record<string, unknown> | undefined): ChatAttachment[] {
  if (!metaRaw) return [];
  const list: ChatAttachment[] = [];
  if (Array.isArray(metaRaw.attachments)) {
    for (const item of metaRaw.attachments) {
      if (item && typeof item === "object") {
        list.push(item as ChatAttachment);
      }
    }
  }
  const singleType = metaRaw.share_type as string | undefined;
  if (list.length === 0 && (singleType === "task" || singleType === "asset" || singleType === "page")) {
    list.push({
      share_type: singleType,
      task_id: metaRaw.task_id as string | undefined,
      asset_id: metaRaw.asset_id as string | undefined,
      page_id: metaRaw.page_id as string | undefined,
      code: metaRaw.code as string | undefined,
      title: metaRaw.title as string | undefined,
      status: metaRaw.status as string | undefined,
      file_name: metaRaw.file_name as string | undefined,
      mime_type: metaRaw.mime_type as string | undefined,
      size_bytes: typeof metaRaw.size_bytes === "number" ? metaRaw.size_bytes : undefined,
      doc_type: metaRaw.doc_type as string | undefined,
      icon: metaRaw.icon as string | undefined,
      access_scope: metaRaw.access_scope as AssetAccessScope | undefined,
      channel_id: metaRaw.channel_id as string | undefined,
      channel_name: metaRaw.channel_name as string | undefined,
      min_role_position:
        typeof metaRaw.min_role_position === "number" ? metaRaw.min_role_position : undefined,
      allowed_role_ids: Array.isArray(metaRaw.allowed_role_ids)
        ? (metaRaw.allowed_role_ids as string[])
        : undefined,
    });
  }
  return list;
}

interface TyperInfo {
  userId: string;
  username: string;
  displayName: string;
  expiresAt: number;
}

const SENDER_COLOR_CLASSES = [
  "text-sky-300",
  "text-amber-300",
  "text-violet-300",
  "text-emerald-300",
  "text-pink-300",
  "text-cyan-300",
];

function getSenderColorClass(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return SENDER_COLOR_CLASSES[hash % SENDER_COLOR_CLASSES.length];
}

function formatMessageTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function ChatHub({
  groupId,
  mode = "group",
  selectedChannelId = "",
  jumpToMessageRequest = null,
  currentUser,
  allUsers,
  tasks,
  pages = [],
  members = [],
  roles = [],
  canManageChannels,
  canSendMessages,
  canAttachFiles = true,
  canEditDocs = false,
  canViewTasks = true,
  canViewJira = false,
  canViewDocs = true,
  canViewMedia = true,
  canViewGit = false,
  canVoiceConnect,
  activeVoiceChannelId,
  speakingUserIds = [],
  speakingSpectra = {},
  onJoinVoice,
  onActiveChannelChange,
  onDMsUpdated,
  onOpenTasks,
  onOpenMedia,
  onOpenGit,
  onOpenPage,
  onCreatePage,
  onOpenGlobalSearch,
  onPopOutDM,
  onInspectProfile,
  wsEvents,
}: ChatHubProps) {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const feedScrollRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const draftInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const msgRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const voicePreviewCloseRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingJumpRef = useRef<{ channelId?: string; messageId: string } | null>(null);
  const channelLoadSeqRef = useRef(0);
  const activeChannelIdRef = useRef("");

  const [channels, setChannels] = useState<ChannelDTO[]>([]);
  const [dms, setDms] = useState<ChannelDTO[]>([]);
  const [dmReadReceiptsByChannel, setDmReadReceiptsByChannel] = useState<Record<string, Record<string, string>>>({});
  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(new Set());
  const [activeChannelId, setActiveChannelId] = useState<string>("");
  activeChannelIdRef.current = activeChannelId;
  const [messages, setMessages] = useState<MessageDTO[]>([]);
  const [hasMoreOlder, setHasMoreOlder] = useState(false);

  const [draft, setDraft] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [pinOnSend, setPinOnSend] = useState(false);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [uploadPct, setUploadPct] = useState(0);
  const [dragActive, setDragActive] = useState(false);

  const [mentionFilter, setMentionFilter] = useState<string | null>(null);
  const [hashTagFilter, setHashTagFilter] = useState<string | null>(null);
  const [typingByChannel, setTypingByChannel] = useState<Record<string, Record<string, TyperInfo>>>({});
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingBody, setEditingBody] = useState("");
  const [error, setError] = useState("");
  const [highlightedMsgId, setHighlightedMsgId] = useState<string>("");

  // Attach / Reference / Tag Popover
  const [showSharePicker, setShowSharePicker] = useState(false);
  const [pickerTab, setPickerTab] = useState<"tasks" | "files" | "docs">("tasks");
  const [pickerQuery, setPickerQuery] = useState("");
  const [groupAssets, setGroupAssets] = useState<AssetDTO[]>([]);

  // Right Drawer: Members | Thread | Pins | Search & Files
  const [sidePanel, setSidePanel] = useState<"none" | "members" | "thread" | "pins" | "search">("none");
  const [threadParent, setThreadParent] = useState<MessageDTO | null>(null);
  const [threadReplies, setThreadReplies] = useState<MessageDTO[]>([]);
  const [threadDraft, setThreadDraft] = useState("");

  const [pinnedMessages, setPinnedMessages] = useState<MessageDTO[]>([]);
  const [loadingPins, setLoadingPins] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchScope, setSearchScope] = useState<"all" | "files">("all");
  const [searchResults, setSearchResults] = useState<MessageDTO[]>([]);
  const [searching, setSearching] = useState(false);

  // Asset Lightbox Preview Modal
  const [previewItem, setPreviewItem] = useState<{
    assetId: string;
    fileName: string;
    mimeType: string;
    sizeBytes?: number;
    access: AssetAccessResponse;
  } | null>(null);
  const [previewSizeMode, setPreviewSizeMode] = useState<"default" | "large" | "fullscreen">("default");
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [channelRailCollapsed, setChannelRailCollapsed] = useState(false);
  const groupRailResize = useResizableWidth({
    storageKey: "ow_group_rail_w",
    defaultWidth: 252,
    minWidth: 200,
    maxWidth: 420,
    edge: "right",
  });
  const chatDrawerResize = useResizableWidth({
    storageKey: "ow_chat_drawer_w",
    defaultWidth: 360,
    minWidth: 290,
    maxWidth: 560,
    edge: "left",
  });
  const [mobileRailOpen, setMobileRailOpen] = useState(false);
  const [railSections, setRailSections] = useState<{
    channels: boolean;
    voice: boolean;
    works: boolean;
    docs: boolean;
  }>(() => {
    const defaults = { channels: false, voice: false, works: false, docs: false };
    if (typeof window === "undefined") return defaults;
    try {
      const raw = window.localStorage.getItem(`ow_group_rail_sections_${currentUser.id}`);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw) as Partial<typeof defaults>;
      return {
        channels: Boolean(parsed.channels),
        voice: Boolean(parsed.voice),
        works: Boolean(parsed.works),
        docs: Boolean(parsed.docs),
      };
    } catch {
      return defaults;
    }
  });
  function toggleRailSection(key: "channels" | "voice" | "works" | "docs") {
    setRailSections((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        window.localStorage.setItem(`ow_group_rail_sections_${currentUser.id}`, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }
  const [showRailCustomizer, setShowRailCustomizer] = useState(false);
  const [railPrefs, setRailPrefs] = useState<{
    showWorks: boolean;
    showDocs: boolean;
    showShortcuts: boolean;
    compact: boolean;
  }>(() => {
    const defaults = { showWorks: true, showDocs: true, showShortcuts: true, compact: false };
    if (typeof window === "undefined") return defaults;
    try {
      const raw = window.localStorage.getItem(`ow_group_rail_prefs_${currentUser.id}`);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw) as Partial<typeof defaults>;
      return {
        showWorks: parsed.showWorks ?? true,
        showDocs: parsed.showDocs ?? true,
        showShortcuts: parsed.showShortcuts ?? true,
        compact: parsed.compact ?? false,
      };
    } catch {
      return defaults;
    }
  });

  function updateRailPrefs(patch: Partial<typeof railPrefs>) {
    setRailPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(`ow_group_rail_prefs_${currentUser.id}`, JSON.stringify(next));
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  }

  // Create Channel modal
  const [showNewChannel, setShowNewChannel] = useState(false);
  const [newChName, setNewChName] = useState("");
  const [newChKind, setNewChKind] = useState<"text" | "voice">("text");
  const [newChVis, setNewChVis] = useState<"open" | "private">("open");
  const [newChTopic, setNewChTopic] = useState("");
  const [newChMembers, setNewChMembers] = useState<string[]>([]);
  const [newChRoles, setNewChRoles] = useState<string[]>([]);

  // Discord-style Channel / Voice Room Context Menu & Edit Modal
  const channelMenuRef = useRef<HTMLDivElement | null>(null);
  const [channelMenu, setChannelMenu] = useState<{
    channel: ChannelDTO;
    x: number;
    y: number;
    confirmDelete?: boolean;
  } | null>(null);
  const [editingChannel, setEditingChannel] = useState<ChannelDTO | null>(null);
  const [editChName, setEditChName] = useState("");
  const [editChTopic, setEditChTopic] = useState("");
  const [editChVis, setEditChVis] = useState<"open" | "private">("open");
  const [editChMembers, setEditChMembers] = useState<string[]>([]);
  const [editChRoles, setEditChRoles] = useState<string[]>([]);
  const [loadingEditMembers, setLoadingEditMembers] = useState(false);
  const [savingEditCh, setSavingEditCh] = useState(false);

  // Start DM modal & quick DM search
  const [showNewDM, setShowNewDM] = useState(false);
  const [dmUserIds, setDmUserIds] = useState<string[]>([]);
  const [dmModalSearch, setDmModalSearch] = useState("");
  const [dmSearch, setDmSearch] = useState("");
  const [startingDmUserId, setStartingDmUserId] = useState("");

  // Per-upload access scoping & Discord voice hover preview
  const [uploadScopeMode, setUploadScopeMode] = useState<"auto" | AssetAccessScope>("auto");
  const [uploadMinRolePos, setUploadMinRolePos] = useState<number>(40);
  const [uploadAllowedRoles, setUploadAllowedRoles] = useState<string[]>([]);
  const [showUploadScopeMenu, setShowUploadScopeMenu] = useState(false);
  const [voicePreview, setVoicePreview] = useState<{
    channel: ChannelDTO;
    top: number;
    left: number;
  } | null>(null);

  const userMap = new Map(allUsers.map((u) => [u.id, u]));
  const memberMap = new Map(members.map((m) => [m.user_id, m]));
  const rosterSummary = useMemo(
    () =>
      buildGroupedMemberRoster({
        allUsers,
        members: mode === "group" ? members : undefined,
        onlineUserIds,
        currentUserId: currentUser.id,
        currentUserStatus: currentUser.status,
      }),
    [allUsers, members, mode, onlineUserIds, currentUser.id, currentUser.status]
  );
  const sortedRoles = [...roles].sort((a, b) => b.position - a.position);
  const taskByCode = new Map(tasks.map((t) => [t.code.toUpperCase(), t]));

  const loadChannelsAndDMs = useCallback(async () => {
    const [chRes, dmRes] = await Promise.all([
      groupId ? api.listChannels(groupId) : Promise.resolve({ channels: [] as ChannelDTO[], online_user_ids: [] as string[] }),
      api.listDMs(),
    ]);
    setChannels(chRes.channels);
    setDms(dmRes.dms);
    setDmReadReceiptsByChannel((prev) => {
      const next = { ...prev };
      for (const dm of dmRes.dms) {
        if (dm.read_receipts && dm.read_receipts.length > 0) {
          next[dm.id] = mergeReadReceiptsIntoMap(next[dm.id], dm.read_receipts, currentUser.id);
        }
      }
      return next;
    });
    onDMsUpdated?.(dmRes.dms);
    const initialOnline =
      chRes.online_user_ids.length > 0 ? chRes.online_user_ids : dmRes.online_user_ids || [];
    if (initialOnline.length > 0) {
      setOnlineUserIds(new Set(initialOnline));
    }
    setActiveChannelId((prev) => {
      const pool = mode === "dm" ? dmRes.dms : [...chRes.channels, ...dmRes.dms];
      if (selectedChannelId) {
        const requested = pool.find((c) => c.id === selectedChannelId);
        if (requested) return requested.id;
      }
      if (prev && pool.some((c) => c.id === prev)) {
        return prev;
      }
      if (mode === "dm") {
        return dmRes.dms[0]?.id || "";
      }
      // Prefer open public #general chat first, then any open public text channel
      const publicGeneral = chRes.channels.find(
        (c) => c.kind === "text" && c.visibility === "open" && c.name.toLowerCase() === "general"
      );
      const anyPublicText = chRes.channels.find(
        (c) => c.kind === "text" && c.visibility === "open"
      );
      const firstText = chRes.channels.find((c) => c.kind === "text" || c.kind === "git_feed");
      return (publicGeneral || anyPublicText || firstText)?.id || dmRes.dms[0]?.id || "";
    });
  }, [groupId, mode, selectedChannelId, onDMsUpdated, currentUser.id]);

  useEffect(() => {
    setActiveChannelId(selectedChannelId || "");
    setThreadParent(null);
    setSidePanel("none");
    loadChannelsAndDMs().catch((e) => setError(e instanceof Error ? e.message : "Failed to load channels"));
    if (groupId) {
      api.listAssets(groupId).then((r) => setGroupAssets(r.assets)).catch(() => {});
    } else {
      setGroupAssets([]);
    }
  }, [groupId, mode, loadChannelsAndDMs, selectedChannelId]);

  useEffect(() => {
    if (!selectedChannelId) return;
    const pool = mode === "dm" ? dms : [...channels, ...dms];
    const match = pool.find((c) => c.id === selectedChannelId);
    if (match && match.id !== activeChannelId) {
      setActiveChannelId(match.id);
    }
  }, [selectedChannelId, mode, channels, dms, activeChannelId]);

  useEffect(() => {
    if (!activeChannelId) return;
    const targetChId = activeChannelId;
    const seq = ++channelLoadSeqRef.current;
    wsEvents.subscribe(targetChId);
    setThreadParent(null);
    setSidePanel((prev) => (prev === "thread" ? "none" : prev));
    const currentCh = [...channels, ...dms].find((c) => c.id === targetChId);
    if (currentCh) {
      onActiveChannelChange?.(currentCh);
    }

    type CachedChannelSnap = {
      messages: MessageDTO[];
      pinnedMessages: MessageDTO[];
    };

    const syncSnap = getFastCacheSync<CachedChannelSnap>(`ch:${currentUser.id}:${targetChId}`);
    if (syncSnap) {
      setMessages(syncSnap.messages);
      setPinnedMessages(syncSnap.pinnedMessages);
      setHasMoreOlder(syncSnap.messages.length >= 100);
      if (!pendingJumpRef.current) {
        setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "auto" }), 0);
      }
    } else {
      setMessages([]);
      setPinnedMessages([]);
      void getFastCache<CachedChannelSnap>(`ch:${currentUser.id}:${targetChId}`).then((asyncSnap) => {
        if (!asyncSnap || channelLoadSeqRef.current !== seq) return;
        setMessages(asyncSnap.messages);
        setPinnedMessages(asyncSnap.pinnedMessages);
        setHasMoreOlder(asyncSnap.messages.length >= 100);
        if (!pendingJumpRef.current) {
          setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "auto" }), 0);
        }
      });
    }

    const isTabVisible = typeof document === "undefined" || document.visibilityState === "visible";
    if (isTabVisible) {
      api.markChannelRead(targetChId).catch(() => {});
      setDms((prev) => {
        const target = prev.find((d) => d.id === targetChId);
        if (!target || !target.unread_count) return prev;
        const next = prev.map((d) => (d.id === targetChId ? { ...d, unread_count: 0 } : d));
        onDMsUpdated?.(next);
        return next;
      });
    }

    Promise.allSettled([
      api.listMessages(targetChId),
      api.listMessages(targetChId, { pinned: true }),
    ]).then(([msgRes, pinRes]) => {
      if (msgRes.status === "fulfilled") {
        const fetched = msgRes.value.messages;
        const pinned = pinRes.status === "fulfilled" ? pinRes.value.messages : (syncSnap?.pinnedMessages || []);
        setFastCache(`ch:${currentUser.id}:${targetChId}`, {
          messages: capCachedMessages(fetched),
          pinnedMessages: capCachedMessages(pinned, 50),
        });
        if (channelLoadSeqRef.current !== seq) return;
        setMessages((prev) => {
          const pendingOpts = prev.filter((m) => m.channel_id === targetChId && m.id.startsWith("__opt__"));
          return pendingOpts.reduce((acc, opt) => {
            const matched = fetched.some(
              (f) => f.metadata?.client_nonce && f.metadata.client_nonce === opt.metadata?.client_nonce
            );
            return matched ? acc : [...acc, opt];
          }, fetched);
        });
        setHasMoreOlder(fetched.length >= 100);
        if (pinRes.status === "fulfilled") {
          setPinnedMessages(pinRes.value.messages);
        }
        if (msgRes.value.read_receipts && msgRes.value.read_receipts.length > 0) {
          setDmReadReceiptsByChannel((prev) => ({
            ...prev,
            [targetChId]: mergeReadReceiptsIntoMap(prev[targetChId], msgRes.value.read_receipts, currentUser.id),
          }));
        }
        if (!pendingJumpRef.current && !syncSnap) {
          setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "auto" }), 20);
        }
      } else if (channelLoadSeqRef.current === seq) {
        setError(msgRes.reason instanceof Error ? msgRes.reason.message : "Failed to load messages");
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChannelId]);

  // Mark active DM read when user returns to a previously backgrounded browser tab
  useEffect(() => {
    if (!activeChannelId || typeof document === "undefined") return;
    const isCurrentDM = dms.some((d) => d.id === activeChannelId);
    if (!isCurrentDM) return;
    const handleReturnVisible = () => {
      if (document.visibilityState !== "visible") return;
      api.markChannelRead(activeChannelId).catch(() => {});
      setDms((prev) => {
        const target = prev.find((d) => d.id === activeChannelId);
        if (!target || !target.unread_count) return prev;
        const next = prev.map((d) => (d.id === activeChannelId ? { ...d, unread_count: 0 } : d));
        onDMsUpdated?.(next);
        return next;
      });
    };
    document.addEventListener("visibilitychange", handleReturnVisible);
    window.addEventListener("focus", handleReturnVisible);
    return () => {
      document.removeEventListener("visibilitychange", handleReturnVisible);
      window.removeEventListener("focus", handleReturnVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChannelId, dms.length]);

  useEffect(() => {
    if (!jumpToMessageRequest) return;
    pendingJumpRef.current = {
      channelId: jumpToMessageRequest.channelId,
      messageId: jumpToMessageRequest.messageId,
    };
  }, [jumpToMessageRequest]);

  useEffect(() => {
    const pending = pendingJumpRef.current;
    if (!pending) return;
    if (pending.channelId && pending.channelId !== activeChannelId) return;
    if (!messages.some((m) => m.id === pending.messageId)) return;
    pendingJumpRef.current = null;
    const t = window.setTimeout(() => {
      jumpToMessage(pending.messageId);
    }, 60);
    return () => window.clearTimeout(t);
  }, [messages, activeChannelId, jumpToMessageRequest]);

  // Ctrl+F quick channel search shortcut when in ChatHub
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f" && activeChannelId) {
        e.preventDefault();
        setSidePanel("search");
        setSearchScope("all");
        setTimeout(() => searchInputRef.current?.focus(), 40);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeChannelId]);

  // Live debounced search inside drawer
  useEffect(() => {
    if (sidePanel !== "search" || !activeChannelId) return;
    const q = searchQuery.trim();
    if (!q && searchScope === "all") {
      setSearchResults([]);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const t = setTimeout(() => {
      api
        .listMessages(activeChannelId, {
          q: q || undefined,
          kind: searchScope === "files" ? "asset_share" : undefined,
        })
        .then((res) => {
          if (!cancelled) setSearchResults(res.messages);
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [sidePanel, activeChannelId, searchQuery, searchScope]);

  useEffect(() => {
    if (!wsEvents.lastEvent) return;
    const ev = wsEvents.lastEvent;

    if (ev.type === "presence.updated" && ev.payload) {
      const p = ev.payload as { user_id: string; online: boolean };
      setOnlineUserIds((prev) => {
        const next = new Set(prev);
        if (p.online) next.add(p.user_id);
        else next.delete(p.user_id);
        return next;
      });
    } else if (ev.type === "voice.roster_updated" && ev.payload) {
      const p = ev.payload as { channel_id: string; participants: VoiceParticipantDTO[] };
      setChannels((prev) =>
        prev.map((c) => (c.id === p.channel_id ? { ...c, voice_participants: p.participants } : c))
      );
      setDms((prev) =>
        prev.map((c) => (c.id === p.channel_id ? { ...c, voice_participants: p.participants } : c))
      );
    } else if (ev.type === "channel.created" && ev.payload) {
      const ch = ev.payload as ChannelDTO;
      if (ch.work_group_id === groupId) {
        setChannels((prev) => (prev.some((c) => c.id === ch.id) ? prev : [...prev, ch]));
      }
    } else if (ev.type === "channel.updated" && ev.payload) {
      const ch = ev.payload as ChannelDTO;
      if (ch.work_group_id === groupId) {
        setChannels((prev) =>
          prev.some((c) => c.id === ch.id) ? prev.map((c) => (c.id === ch.id ? { ...c, ...ch } : c)) : [...prev, ch]
        );
      }
    } else if (ev.type === "channel.deleted" && ev.payload) {
      const p = ev.payload as { id: string };
      setChannels((prev) => {
        const remaining = prev.filter((c) => c.id !== p.id);
        if (activeChannelId === p.id) {
          const fallback = remaining.find((c) => c.kind === "text" || c.kind === "git_feed");
          setActiveChannelId(fallback?.id || "");
        }
        return remaining;
      });
    } else if (ev.type === "dm.created" && ev.payload) {
      const dm = ev.payload as ChannelDTO;
      setDms((prev) => {
        const next = prev.some((d) => d.id === dm.id) ? prev : [dm, ...prev];
        onDMsUpdated?.(next);
        return next;
      });
    } else if (ev.type === "dm.message" && ev.payload) {
      const msg = ev.payload as MessageDTO;
      const isCurrentDM = msg.channel_id === activeChannelId;
      const isFromSelf = msg.author_id === currentUser.id;
      if (msg.channel_id && msg.author_id) {
        const senderId = msg.author_id;
        setTypingByChannel((prev) => {
          const chMap = prev[msg.channel_id];
          if (!chMap || !chMap[senderId]) return prev;
          const nextCh = { ...chMap };
          delete nextCh[senderId];
          const next = { ...prev };
          if (Object.keys(nextCh).length === 0) delete next[msg.channel_id];
          else next[msg.channel_id] = nextCh;
          return next;
        });
      }
      const isVisibleNow = typeof document === "undefined" || document.visibilityState === "visible";
      if (isCurrentDM && !isFromSelf && isVisibleNow) {
        api.markChannelRead(msg.channel_id).catch(() => {});
      }
      setDms((prev) => {
        const existing = prev.find((d) => d.id === msg.channel_id);
        if (!existing) {
          api
            .listDMs()
            .then((r) => {
              setDms(r.dms);
              onDMsUpdated?.(r.dms);
            })
            .catch(() => {});
          return prev;
        }
        const updated: ChannelDTO = {
          ...existing,
          last_message_body: msg.body,
          last_message_author: msg.author_name,
          last_message_author_id: msg.author_id || null,
          last_message_at: msg.created_at,
          unread_count:
            (isCurrentDM && isVisibleNow) || isFromSelf ? 0 : (existing.unread_count || 0) + 1,
        };
        const next = [updated, ...prev.filter((d) => d.id !== msg.channel_id)];
        onDMsUpdated?.(next);
        return next;
      });
    } else if (ev.type === "dm.read" && ev.payload) {
      const p = ev.payload as { channel_id: string; user_id: string; last_read_at: string };
      if (p.channel_id && p.user_id && p.last_read_at) {
        if (p.user_id !== currentUser.id) {
          setDmReadReceiptsByChannel((prev) => ({
            ...prev,
            [p.channel_id]: {
              ...(prev[p.channel_id] || {}),
              [p.user_id]: p.last_read_at,
            },
          }));
        }
        setDms((prev) => {
          const next = prev.map((d) => {
            if (d.id !== p.channel_id) return d;
            if (p.user_id === currentUser.id) {
              return { ...d, unread_count: 0 };
            }
            const cur = d.read_receipts || [];
            const nextReceipts = cur.some((r) => r.user_id === p.user_id)
              ? cur.map((r) => (r.user_id === p.user_id ? { ...r, last_read_at: p.last_read_at } : r))
              : [...cur, { user_id: p.user_id, last_read_at: p.last_read_at }];
            return { ...d, read_receipts: nextReceipts };
          });
          onDMsUpdated?.(next);
          return next;
        });
      }
    } else if (ev.type === "dm.typing" && ev.payload) {
      const p = ev.payload as {
        channel_id?: string;
        user_id: string;
        username: string;
        display_name?: string;
        is_typing?: boolean;
      };
      const targetChId = p.channel_id || ev.channel_id || "";
      if (targetChId && p.user_id && p.user_id !== currentUser.id) {
        setTypingByChannel((prev) => {
          const chMap = prev[targetChId] || {};
          if (p.is_typing === false) {
            if (!chMap[p.user_id]) return prev;
            const nextCh = { ...chMap };
            delete nextCh[p.user_id];
            const next = { ...prev };
            if (Object.keys(nextCh).length === 0) delete next[targetChId];
            else next[targetChId] = nextCh;
            return next;
          }
          const displayName =
            p.display_name || userMap.get(p.user_id)?.display_name || p.username || "Teammate";
          return {
            ...prev,
            [targetChId]: {
              ...chMap,
              [p.user_id]: {
                userId: p.user_id,
                username: p.username,
                displayName,
                expiresAt: Date.now() + 3500,
              },
            },
          };
        });
      }
    } else if (ev.channel_id === activeChannelId) {
      if (ev.type === "message.created" && ev.payload) {
        const msg = ev.payload as MessageDTO;
        if (msg.author_id) {
          const senderId = msg.author_id;
          setTypingByChannel((prev) => {
            const chMap = prev[activeChannelId];
            if (!chMap || !chMap[senderId]) return prev;
            const nextCh = { ...chMap };
            delete nextCh[senderId];
            const next = { ...prev };
            if (Object.keys(nextCh).length === 0) delete next[activeChannelId];
            else next[activeChannelId] = nextCh;
            return next;
          });
        }
        if (msg.parent_message_id) {
          setMessages((prev) =>
            prev.map((m) => (m.id === msg.parent_message_id ? { ...m, reply_count: m.reply_count + 1 } : m))
          );
          if (threadParent?.id === msg.parent_message_id) {
            setThreadReplies((prev) => (prev.some((r) => r.id === msg.id) ? prev : [...prev, msg]));
          }
        } else {
          setMessages((prev) => {
            const next = reconcileServerMessage(prev, msg);
            setFastCache(`ch:${currentUser.id}:${activeChannelId}`, {
              messages: capCachedMessages(next),
              pinnedMessages: capCachedMessages(pinnedMessages, 50),
            });
            return next;
          });
          if (msg.is_pinned) {
            setPinnedMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [msg, ...prev]));
          }
          setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "smooth" }), 30);
        }
      } else if (ev.type === "message.updated" && ev.payload) {
        const p = ev.payload as { id: string; body: string; edited_at: string };
        setMessages((prev) => prev.map((m) => (m.id === p.id ? { ...m, body: p.body, edited_at: p.edited_at } : m)));
        setThreadReplies((prev) => prev.map((m) => (m.id === p.id ? { ...m, body: p.body, edited_at: p.edited_at } : m)));
        setPinnedMessages((prev) => prev.map((m) => (m.id === p.id ? { ...m, body: p.body, edited_at: p.edited_at } : m)));
      } else if (ev.type === "message.deleted" && ev.payload) {
        const p = ev.payload as { id: string };
        setMessages((prev) => prev.filter((m) => m.id !== p.id));
        setThreadReplies((prev) => prev.filter((m) => m.id !== p.id));
        setPinnedMessages((prev) => prev.filter((m) => m.id !== p.id));
      } else if (ev.type === "message.pinned" && ev.payload) {
        const p = ev.payload as {
          id: string;
          is_pinned: boolean;
          pinned_by: string | null;
          pinned_by_name: string;
          pinned_at: string | null;
        };
        const applyPin = (list: MessageDTO[]) =>
          list.map((m) =>
            m.id === p.id
              ? {
                  ...m,
                  is_pinned: p.is_pinned,
                  pinned_by: p.pinned_by,
                  pinned_by_name: p.pinned_by_name,
                  pinned_at: p.pinned_at,
                }
              : m
          );
        setMessages(applyPin);
        setThreadReplies(applyPin);
        setSearchResults(applyPin);
        if (p.is_pinned) {
          api
            .listMessages(activeChannelId, { pinned: true })
            .then((res) => setPinnedMessages(res.messages))
            .catch(() => {});
        } else {
          setPinnedMessages((prev) => prev.filter((m) => m.id !== p.id));
        }
      } else if (ev.type === "reaction.toggled" && ev.payload) {
        const p = ev.payload as { message_id: string; emoji: string; count: number; user_id: string; reacted: boolean };
        const patchReactions = (list: MessageDTO[]) =>
          list.map((m) => {
            if (m.id !== p.message_id) return m;
            const others = m.reactions.filter((r) => r.emoji !== p.emoji);
            if (p.count <= 0) return { ...m, reactions: others };
            const prevReacted = m.reactions.find((r) => r.emoji === p.emoji)?.reacted ?? false;
            const reacted = p.user_id === currentUser.id ? p.reacted : prevReacted;
            return { ...m, reactions: [...others, { emoji: p.emoji, count: p.count, reacted }] };
          });
        setMessages(patchReactions);
        setThreadReplies(patchReactions);
      } else if (ev.type === "typing" && ev.payload) {
        const p = ev.payload as {
          channel_id?: string;
          user_id: string;
          username: string;
          display_name?: string;
          is_typing?: boolean;
        };
        const targetChId = p.channel_id || activeChannelId;
        if (targetChId && p.user_id && p.user_id !== currentUser.id) {
          setTypingByChannel((prev) => {
            const chMap = prev[targetChId] || {};
            if (p.is_typing === false) {
              if (!chMap[p.user_id]) return prev;
              const nextCh = { ...chMap };
              delete nextCh[p.user_id];
              const next = { ...prev };
              if (Object.keys(nextCh).length === 0) delete next[targetChId];
              else next[targetChId] = nextCh;
              return next;
            }
            const displayName =
              p.display_name || userMap.get(p.user_id)?.display_name || p.username || "Teammate";
            return {
              ...prev,
              [targetChId]: {
                ...chMap,
                [p.user_id]: {
                  userId: p.user_id,
                  username: p.username,
                  displayName,
                  expiresAt: Date.now() + 3500,
                },
              },
            };
          });
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wsEvents.lastEvent]);

  useEffect(() => {
    const t = setInterval(() => {
      const now = Date.now();
      setTypingByChannel((prev) => {
        const next: Record<string, Record<string, TyperInfo>> = {};
        let changed = false;
        for (const [chId, chMap] of Object.entries(prev)) {
          const kept: Record<string, TyperInfo> = {};
          for (const [uid, info] of Object.entries(chMap)) {
            if (info.expiresAt > now) kept[uid] = info;
            else changed = true;
          }
          if (Object.keys(kept).length > 0) next[chId] = kept;
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => clearInterval(t);
  }, []);

  async function loadOlderMessages() {
    if (!activeChannelId || messages.length === 0) return;
    const oldest = messages[0].created_at;
    const res = await api.listMessages(activeChannelId, { before: oldest });
    setHasMoreOlder(res.messages.length >= 100);
    setMessages((prev) => [...res.messages, ...prev]);
  }

  function handleDraftChange(val: string) {
    setDraft(val);
    if (activeChannelId) {
      if (val.trim().length > 0) {
        wsEvents.sendTyping(activeChannelId);
      } else {
        wsEvents.stopTyping?.(activeChannelId);
      }
    }
    const mentionMatch = val.match(/(?:^|\s)@([a-zA-Z0-9_.-]*)$/);
    setMentionFilter(mentionMatch ? mentionMatch[1].toLowerCase() : null);

    const hashMatch = val.match(/(?:^|\s)#([a-zA-Z0-9_-]*)$/);
    if (hashMatch) {
      setHashTagFilter(hashMatch[1].toLowerCase());
      if (groupAssets.length === 0 && groupId) {
        api.listAssets(groupId).then((r) => setGroupAssets(r.assets)).catch(() => {});
      }
    } else {
      setHashTagFilter(null);
    }
  }

  function applyMention(username: string) {
    setDraft((prev) =>
      prev.replace(/(?:^|\s)@([a-zA-Z0-9_.-]*)$/, (m) => (m.startsWith(" ") ? ` @${username} ` : `@${username} `))
    );
    setMentionFilter(null);
    draftInputRef.current?.focus();
  }

  function addPendingAttachment(att: ChatAttachment) {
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

  function applyHashTagAttachment(att: ChatAttachment, inlineToken?: string) {
    setDraft((prev) =>
      prev.replace(/(?:^|\s)#([a-zA-Z0-9_-]*)$/, (m) => {
        const prefix = m.startsWith(" ") ? " " : "";
        return inlineToken ? `${prefix}${inlineToken} ` : prefix;
      })
    );
    addPendingAttachment(att);
    setHashTagFilter(null);
    draftInputRef.current?.focus();
  }

  function getEffectiveUploadScope(ch?: ChannelDTO): AssetAccessScope {
    if (uploadScopeMode !== "auto") return uploadScopeMode;
    return ch && (ch.visibility === "private" || ch.kind === "dm") ? "channel" : "group";
  }

  function openVoicePreviewCard(vc: ChannelDTO, targetEl: HTMLElement) {
    if (voicePreviewCloseRef.current) {
      clearTimeout(voicePreviewCloseRef.current);
      voicePreviewCloseRef.current = null;
    }
    const rect = targetEl.getBoundingClientRect();
    const viewH = typeof window !== "undefined" ? window.innerHeight : 768;
    setVoicePreview({
      channel: vc,
      top: Math.max(16, Math.min(viewH - 290, rect.top - 8)),
      left: rect.right + 10,
    });
  }

  function scheduleCloseVoicePreview() {
    if (voicePreviewCloseRef.current) clearTimeout(voicePreviewCloseRef.current);
    voicePreviewCloseRef.current = setTimeout(() => {
      setVoicePreview(null);
    }, 160);
  }

  async function handleFileUpload(fileList: FileList | null) {
    if (!fileList || fileList.length === 0 || !activeChannelId) return;
    if (!groupId) {
      setError("Join or create at least one Work Group to host uploaded file attachments.");
      return;
    }
    if (!canAttachFiles) {
      setError("You do not have permission to upload files in this Work Group.");
      return;
    }
    const targetChannel = [...channels, ...dms].find((c) => c.id === activeChannelId);
    const resolvedScope = getEffectiveUploadScope(targetChannel);
    const resolvedChLabel =
      targetChannel?.kind === "dm" ? dmLabel(targetChannel) : targetChannel?.name || "";
    setShowSharePicker(false);
    setShowUploadScopeMenu(false);
    setError("");
    const files = Array.from(fileList);
    setUploadingCount(files.length);
    setUploadPct(0);

    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const res = await uploadAssetFile(groupId, f, {
          channelId: activeChannelId,
          accessScope: resolvedScope,
          minRolePosition: resolvedScope === "role_level" ? uploadMinRolePos : 0,
          allowedRoleIds: resolvedScope === "role_level" ? uploadAllowedRoles : [],
          onProgress: (pct) => {
            const overall = Math.round(((i + pct / 100) / files.length) * 100);
            setUploadPct(overall);
          },
        });
        addPendingAttachment({
          share_type: "asset",
          asset_id: res.asset_id,
          file_name: f.name,
          mime_type: res.mime_type || f.type,
          size_bytes: res.size_bytes || f.size,
          access_scope: resolvedScope,
          channel_id: activeChannelId,
          channel_name: resolvedChLabel,
          min_role_position: resolvedScope === "role_level" ? uploadMinRolePos : 0,
          allowed_role_ids: resolvedScope === "role_level" ? uploadAllowedRoles : [],
        });
      }
      api.listAssets(groupId).then((r) => setGroupAssets(r.assets)).catch(() => {});
      draftInputRef.current?.focus();
    } catch (err) {
      setError(err instanceof Error ? err.message : "File upload failed");
    } finally {
      setUploadingCount(0);
      setUploadPct(0);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!activeChannelId) return;
    if (!draft.trim() && pendingAttachments.length === 0) return;

    const targetChannelId = activeChannelId;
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
    const isShare = attachments.length > 0;
    const primary = attachments[0];
    const clientNonce =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `n-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const meta: Record<string, unknown> = isShare
      ? {
          share_type: primary.share_type,
          task_id: primary.task_id || "",
          asset_id: primary.asset_id || "",
          page_id: primary.page_id || "",
          code: primary.code || "",
          title: primary.title || "",
          status: primary.status || "",
          file_name: primary.file_name || "",
          mime_type: primary.mime_type || "",
          size_bytes: primary.size_bytes || 0,
          doc_type: primary.doc_type || "",
          icon: primary.icon || "",
          attachments,
          client_nonce: clientNonce,
        }
      : { client_nonce: clientNonce };

    const tempId = `__opt__${clientNonce}`;
    const shouldPin = pinOnSend;
    const optimisticMsg: MessageDTO = {
      id: tempId,
      channel_id: targetChannelId,
      author_id: currentUser.id,
      author_username: currentUser.username,
      author_name: currentUser.display_name,
      parent_message_id: null,
      kind: isShare ? "asset_share" : "text",
      body,
      metadata: { ...meta, _optimistic_state: "sending" },
      reply_count: 0,
      reactions: [],
      is_pinned: shouldPin,
      edited_at: null,
      created_at: new Date().toISOString(),
    };

    setDraft("");
    setPendingAttachments([]);
    setMentionFilter(null);
    setHashTagFilter(null);
    setPinOnSend(false);
    setError("");
    wsEvents.stopTyping?.(targetChannelId);
    setMessages((prev) => upsertOptimisticMessage(prev, optimisticMsg));
    setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: "smooth" }), 10);

    try {
      const res = await api.sendMessage(targetChannelId, {
        body,
        kind: isShare ? "asset_share" : "text",
        metadata: meta,
        pin: shouldPin,
      });
      if (activeChannelIdRef.current === targetChannelId && res?.message) {
        setMessages((prev) => {
          const next = reconcileServerMessage(prev, res.message);
          setFastCache(`ch:${currentUser.id}:${targetChannelId}`, {
            messages: capCachedMessages(next),
            pinnedMessages: capCachedMessages(pinnedMessages, 50),
          });
          return next;
        });
      }
    } catch (err) {
      if (activeChannelIdRef.current === targetChannelId) {
        setMessages((prev) => markOptimisticMessageState(prev, tempId, "failed"));
      }
      setDraft((cur) => cur || body);
      setError(err instanceof Error ? err.message : "Failed to send message");
    }
  }

  function attachTaskAndClose(t: TaskDTO) {
    setShowSharePicker(false);
    addPendingAttachment({
      share_type: "task",
      task_id: t.id,
      code: t.code,
      title: t.title,
      status: t.status,
    });
    draftInputRef.current?.focus();
  }

  function attachAssetAndClose(a: AssetDTO) {
    setShowSharePicker(false);
    addPendingAttachment({
      share_type: "asset",
      asset_id: a.id,
      file_name: a.file_name,
      mime_type: a.mime_type,
      size_bytes: a.size_bytes,
      task_id: a.task_id || "",
    });
    draftInputRef.current?.focus();
  }

  function attachPageAndClose(p: PageDTO) {
    setShowSharePicker(false);
    addPendingAttachment({
      share_type: "page",
      page_id: p.id,
      title: p.title,
      doc_type: p.doc_type,
      icon: p.icon,
    });
    draftInputRef.current?.focus();
  }

  async function openShareMenu() {
    if (!showSharePicker) {
      setPickerQuery("");
      if (groupId) {
        api.listAssets(groupId).then((r) => setGroupAssets(r.assets)).catch(() => {});
      }
    }
    setShowSharePicker((v) => !v);
  }

  async function openThread(parent: MessageDTO) {
    setThreadParent(parent);
    setSidePanel("thread");
    const res = await api.listMessages(activeChannelId, { parentId: parent.id });
    setThreadReplies(res.messages);
  }

  async function togglePinsDrawer() {
    if (sidePanel === "pins") {
      setSidePanel("none");
      return;
    }
    setSidePanel("pins");
    if (!activeChannelId) return;
    setLoadingPins(true);
    try {
      const res = await api.listMessages(activeChannelId, { pinned: true });
      setPinnedMessages(res.messages);
    } finally {
      setLoadingPins(false);
    }
  }

  async function handleTogglePin(m: MessageDTO) {
    if (!activeChannelId) return;
    try {
      await api.toggleMessagePin(activeChannelId, m.id, !m.is_pinned);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update pin");
    }
  }

  async function openAssetPreview(att: ChatAttachment, download = false) {
    if (!att.asset_id) return;
    setLoadingPreview(true);
    try {
      const access = await api.getAssetAccess(groupId, att.asset_id, download);
      if (download) {
        const url = access.url || access.drive_web_url;
        if (url) window.open(url, "_blank", "noopener,noreferrer");
        return;
      }
      setPreviewSizeMode("default");
      setPreviewItem({
        assetId: att.asset_id,
        fileName: att.file_name || "Attachment",
        mimeType: att.mime_type || "",
        sizeBytes: att.size_bytes,
        access,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load file preview");
    } finally {
      setLoadingPreview(false);
    }
  }

  function jumpToMessage(messageId: string) {
    const el = msgRefs.current[messageId];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlightedMsgId(messageId);
      setTimeout(() => setHighlightedMsgId((cur) => (cur === messageId ? "" : cur)), 2200);
    }
  }

  async function handleSendThread(e: React.FormEvent) {
    e.preventDefault();
    if (!threadParent || !threadDraft.trim()) return;
    const body = threadDraft.trim();
    setThreadDraft("");
    await api.sendMessage(activeChannelId, { body, parent_message_id: threadParent.id });
  }

  async function handleSaveEdit(msgId: string) {
    if (!editingBody.trim()) return;
    await api.editMessage(activeChannelId, msgId, editingBody.trim());
    setEditingMsgId(null);
    setEditingBody("");
  }

  useEffect(() => {
    if (!channelMenu) return;
    function onDown(e: MouseEvent) {
      if (channelMenuRef.current && !channelMenuRef.current.contains(e.target as Node)) {
        setChannelMenu(null);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setChannelMenu(null);
    }
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [channelMenu]);

  function openChannelContextMenu(ch: ChannelDTO, clientX: number, clientY: number) {
    setVoicePreview(null);
    const viewW = typeof window !== "undefined" ? window.innerWidth : 1200;
    const viewH = typeof window !== "undefined" ? window.innerHeight : 800;
    setChannelMenu({
      channel: ch,
      x: Math.max(12, Math.min(viewW - 252, clientX)),
      y: Math.max(12, Math.min(viewH - 310, clientY)),
      confirmDelete: false,
    });
  }

  async function openEditChannelModal(ch: ChannelDTO) {
    setChannelMenu(null);
    setEditingChannel(ch);
    setEditChName(ch.name);
    setEditChTopic(ch.topic || "");
    setEditChVis(ch.visibility);
    setEditChMembers([]);
    setEditChRoles(ch.allowed_role_ids || []);
    if (!canManageChannels) return;
    setLoadingEditMembers(true);
    try {
      const res = await api.listChannelMembers(groupId, ch.id);
      setEditChMembers(res.member_ids || []);
      setEditChRoles(res.role_ids || ch.allowed_role_ids || []);
    } catch {
      setEditChMembers([]);
    } finally {
      setLoadingEditMembers(false);
    }
  }

  async function handleSaveEditChannel(e: React.FormEvent) {
    e.preventDefault();
    if (!editingChannel || !editChName.trim() || savingEditCh) return;
    setSavingEditCh(true);
    setError("");
    try {
      const res = await api.updateChannel(groupId, editingChannel.id, {
        name: editChName.trim(),
        topic: editChTopic.trim(),
        visibility: editChVis,
        member_ids: editChVis === "private" ? editChMembers : [],
        allowed_role_ids: editChVis === "private" ? editChRoles : [],
      });
      setChannels((prev) => prev.map((c) => (c.id === res.channel.id ? { ...c, ...res.channel } : c)));
      setEditingChannel(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update channel");
    } finally {
      setSavingEditCh(false);
    }
  }

  async function handleQuickToggleVisibility(ch: ChannelDTO) {
    setChannelMenu(null);
    const nextVis: "open" | "private" = ch.visibility === "open" ? "private" : "open";
    try {
      const res = await api.updateChannel(groupId, ch.id, { visibility: nextVis });
      setChannels((prev) => prev.map((c) => (c.id === res.channel.id ? { ...c, ...res.channel } : c)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change channel visibility");
    }
  }

  async function handleDeleteChannel(ch: ChannelDTO) {
    setChannelMenu(null);
    try {
      await api.deleteChannel(groupId, ch.id);
      setChannels((prev) => {
        const remaining = prev.filter((c) => c.id !== ch.id);
        if (activeChannelId === ch.id) {
          const fallback = remaining.find((c) => c.kind === "text" || c.kind === "git_feed");
          setActiveChannelId(fallback?.id || "");
        }
        return remaining;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete channel");
    }
  }

  async function handleCreateChannel(e: React.FormEvent) {
    e.preventDefault();
    if (!newChName.trim()) return;
    const res = await api.createChannel(groupId, {
      name: newChName.trim(),
      kind: newChKind,
      visibility: newChVis,
      topic: newChTopic.trim(),
      member_ids: newChVis === "private" ? newChMembers : [],
      allowed_role_ids: newChVis === "private" ? newChRoles : [],
    });
    setNewChName("");
    setNewChTopic("");
    setNewChMembers([]);
    setNewChRoles([]);
    setShowNewChannel(false);
    setChannels((prev) => (prev.some((c) => c.id === res.channel.id) ? prev : [...prev, res.channel]));
    if (res.channel.kind !== "voice") {
      setActiveChannelId(res.channel.id);
    }
  }

  async function handleStartDM(e: React.FormEvent) {
    e.preventDefault();
    if (dmUserIds.length === 0) return;
    const res = await api.startDM(dmUserIds);
    setDmUserIds([]);
    setShowNewDM(false);
    const dmRes = await api.listDMs();
    setDms(dmRes.dms);
    onDMsUpdated?.(dmRes.dms);
    setActiveChannelId(res.channel_id);
  }

  async function quickStartDirectMessage(targetUserId: string) {
    if (!targetUserId || targetUserId === currentUser.id) return;
    setStartingDmUserId(targetUserId);
    try {
      const res = await api.startDM([targetUserId]);
      const dmRes = await api.listDMs();
      setDms(dmRes.dms);
      onDMsUpdated?.(dmRes.dms);
      setActiveChannelId(res.channel_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open direct message");
    } finally {
      setStartingDmUserId("");
    }
  }

  function dmLabel(ch: ChannelDTO): string {
    if (ch.name && ch.name !== "Direct Message") return ch.name;
    const others = (ch.dm_user_ids || [])
      .filter((id) => id !== currentUser.id)
      .map((id) => userMap.get(id)?.display_name || "Teammate");
    return others.join(", ") || "Saved Notes";
  }

  function renderRichBody(body: string, isMine = false) {
    const tokens = body.split(/(@[a-zA-Z0-9_.-]{3,32}|#[a-zA-Z0-9]+-\d+)/g);
    return tokens.map((part, idx) => {
      if (part.startsWith("@")) {
        return (
          <span
            key={idx}
            className={`rounded px-1 py-0.5 font-medium ${
              isMine ? "bg-black/25 text-cyan-200" : "bg-indigo-500/20 text-indigo-300"
            }`}
          >
            {part}
          </span>
        );
      }
      if (/^#[a-zA-Z0-9]+-\d+$/.test(part)) {
        const codeKey = part.slice(1).toUpperCase();
        const linkedTask = taskByCode.get(codeKey);
        return (
          <button
            key={idx}
            type="button"
            onClick={() => onOpenTasks?.()}
            title={linkedTask ? linkedTask.title : `Task ${codeKey}`}
            className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-mono align-baseline ${
              isMine
                ? "bg-black/25 border-emerald-300/35 text-emerald-200 hover:bg-black/40"
                : "bg-emerald-500/15 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/25"
            }`}
          >
            {part}
          </button>
        );
      }
      return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
  }

  function renderAttachmentCards(m: MessageDTO) {
    const meta = (m.metadata || {}) as Record<string, unknown>;
    const attachments = extractMessageAttachments(meta);

    return (
      <>
        {attachments.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-2">
            {attachments.map((att, idx) => {
              if (att.share_type === "task") {
                return (
                  <button
                    key={`task-${att.task_id || idx}`}
                    type="button"
                    onClick={() => onOpenTasks?.()}
                    className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-200 hover:bg-emerald-500/20 transition"
                  >
                    <CheckSquare className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span className="font-mono font-semibold">{att.code || "TASK"}</span>
                    <span className="truncate max-w-[220px]">{att.title}</span>
                    {att.status && (
                      <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] uppercase">
                        {att.status.replace("_", " ")}
                      </span>
                    )}
                  </button>
                );
              }
              if (att.share_type === "page") {
                return (
                  <button
                    key={`page-${att.page_id || idx}`}
                    type="button"
                    onClick={() => att.page_id && onOpenPage?.(att.page_id)}
                    className="inline-flex items-center gap-2 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-xs text-sky-200 hover:bg-sky-500/20 transition"
                  >
                    <PageIcon icon={att.icon} docType={att.doc_type} className="w-3.5 h-3.5" />
                    <span className="truncate max-w-[220px] font-medium">{att.title || "Document"}</span>
                    <ExternalLink className="w-3 h-3 opacity-70" />
                  </button>
                );
              }
              return (
                <div
                  key={`asset-${att.asset_id || idx}`}
                  className="inline-flex items-center gap-2.5 rounded-xl border border-zinc-700/80 bg-zinc-900/90 px-3 py-2 text-xs text-zinc-200"
                >
                  <AssetKindIcon mimeType={att.mime_type} fileName={att.file_name} />
                  <div className="min-w-0">
                    <p className="font-medium truncate max-w-[220px]">{att.file_name || "Attachment"}</p>
                    <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                      {att.size_bytes ? (
                        <span className="text-[10px] text-zinc-400">{formatBytes(att.size_bytes)}</span>
                      ) : null}
                      {att.access_scope && (
                        <AssetAccessBadge
                          compact
                          accessScope={att.access_scope}
                          channelName={att.channel_name}
                          minRolePosition={att.min_role_position}
                          allowedRoleIds={att.allowed_role_ids}
                          allowedRoleCount={att.allowed_role_ids?.length || 0}
                          roles={roles}
                        />
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 ml-1 shrink-0">
                    {att.asset_id && (
                      <>
                        <button
                          type="button"
                          onClick={() => openAssetPreview(att, false)}
                          title="Preview file"
                          className="p-1.5 rounded-lg bg-zinc-800 hover:bg-indigo-600 text-zinc-300 hover:text-white transition"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openAssetPreview(att, true)}
                          title="Download file"
                          className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white transition"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenMedia?.(att.task_id || "")}
                      title="Open in Media Hub"
                      className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-white transition"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {m.kind === "git_event" && (
          <button
            type="button"
            onClick={() => onOpenGit?.()}
            className="mt-1.5 inline-flex items-center gap-2 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3 py-1.5 text-xs text-indigo-200 hover:bg-indigo-500/20"
          >
            <GitBranch className="w-3.5 h-3.5" />
            <span className="font-mono">
              {(meta.repo_name as string) || "repo"}
              {meta.branch ? `/${String(meta.branch)}` : ""}
            </span>
            <span className="text-[10px] uppercase rounded bg-indigo-500/20 px-1.5 py-0.5">
              {(meta.event_type as string) || "git"}
            </span>
          </button>
        )}
      </>
    );
  }

  const textChannels = channels.filter((c) => c.kind === "text" || c.kind === "git_feed");
  const voiceChannels = channels.filter((c) => c.kind === "voice");
  const activeChannel = [...channels, ...dms].find((c) => c.id === activeChannelId);
  const activeTypers = activeChannelId ? Object.values(typingByChannel[activeChannelId] || {}) : [];
  const activeTyperCount = activeTypers.length;

  useEffect(() => {
    if (activeTyperCount === 0) return;
    const el = feedScrollRef.current;
    if (!el) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 150) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [activeTyperCount]);

  const mentionSuggestions =
    mentionFilter !== null
      ? allUsers
          .filter((u) => matchesUserSearch(u, mentionFilter))
          .slice(0, 6)
      : [];

  const canShowAnyTasks = canViewTasks || canViewJira;
  const visibleTasks = useMemo(
    () => tasks.filter((t) => (isNotionTaskItem(t) ? canViewTasks : canViewJira)),
    [tasks, canViewTasks, canViewJira]
  );

  const hashTaskMatches =
    hashTagFilter !== null && canShowAnyTasks
      ? visibleTasks
          .filter(
            (t) =>
              t.code.toLowerCase().includes(hashTagFilter) ||
              t.title.toLowerCase().includes(hashTagFilter)
          )
          .slice(0, 4)
      : [];

  const hashAssetMatches =
    hashTagFilter !== null && canViewMedia
      ? groupAssets
          .filter((a) => a.file_name.toLowerCase().includes(hashTagFilter))
          .slice(0, 4)
      : [];

  const hashPageMatches =
    hashTagFilter !== null && canViewDocs
      ? pages.filter((p) => p.title.toLowerCase().includes(hashTagFilter)).slice(0, 4)
      : [];

  const pq = pickerQuery.trim().toLowerCase();
  const filteredTasks = canShowAnyTasks
    ? visibleTasks.filter(
        (t) => !pq || t.code.toLowerCase().includes(pq) || t.title.toLowerCase().includes(pq)
      )
    : [];
  const filteredAssets = canViewMedia
    ? groupAssets.filter(
        (a) => !pq || a.file_name.toLowerCase().includes(pq) || a.mime_type.toLowerCase().includes(pq)
      )
    : [];
  const filteredPages = canViewDocs
    ? pages.filter((p) => !pq || p.title.toLowerCase().includes(pq))
    : [];

  return (
    <div className="h-full flex overflow-hidden relative">
      {/* Hidden Multi-File Input */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        onChange={(e) => handleFileUpload(e.target.files)}
        className="hidden"
      />

      {mobileRailOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/65 md:hidden"
          onClick={() => setMobileRailOpen(false)}
        />
      )}

      {/* Channels & Work Rail (Group mode) OR Dedicated DM List (DM mode) */}
      <nav
        aria-label={mode === "group" ? "Group channels and rooms" : "Direct message conversations"}
        style={!channelRailCollapsed ? ({ "--ow-rail-w": `${groupRailResize.width}px` } as React.CSSProperties) : undefined}
        className={`border-zinc-800/80 bg-[#0d0d11] flex flex-col overflow-y-auto ow-scroll-gutter fixed inset-y-0 left-0 z-40 w-[290px] max-w-[85vw] shadow-2xl md:shadow-none md:static md:translate-x-0 md:shrink-0 ${
          groupRailResize.isResizing ? "" : "transition-all duration-200"
        } ${
          mobileRailOpen ? "translate-x-0 p-3.5 space-y-5 border-r" : "-translate-x-full md:translate-x-0"
        } ${
          channelRailCollapsed
            ? "md:w-0 md:p-0 md:border-r-0 md:overflow-hidden md:opacity-0 md:pointer-events-none"
            : "md:w-[var(--ow-rail-w)] md:border-r md:p-3.5 md:space-y-5"
        }`}
      >
        <div className="md:hidden flex items-center justify-between pb-2 border-b border-zinc-800/80">
          <span className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
            {mode === "dm" ? "Direct Messages" : "Channels & Rooms"}
          </span>
          <button
            type="button"
            onClick={() => setMobileRailOpen(false)}
            aria-label="Close channels menu"
            className="p-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        {mode === "group" && (
          <div className={railPrefs.compact ? "space-y-3" : "space-y-4"}>
            {/* Sleek Header + Customizable Group Rail Controls */}
            <div className="flex items-center justify-between px-2 pt-0.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Group Space
              </span>
              <button
                type="button"
                onClick={() => setShowRailCustomizer((v) => !v)}
                aria-expanded={showRailCustomizer}
                title="Customize sections & layout"
                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                  showRailCustomizer
                    ? "bg-white text-zinc-950 font-semibold"
                    : "text-zinc-400 hover:bg-zinc-800/80 hover:text-zinc-100"
                }`}
              >
                <SlidersHorizontal className="w-3 h-3" />
                <span>Customize</span>
              </button>
            </div>

            {showRailCustomizer && (
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-2.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2 px-1 pb-1 border-b border-zinc-800/80">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                    Visible Sections
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        updateRailPrefs({
                          showWorks: false,
                          showDocs: false,
                          showShortcuts: false,
                          compact: true,
                        })
                      }
                      title="Hide extra lists to focus on Channels & Voice only"
                      className="text-[10px] text-emerald-300 hover:text-white transition"
                    >
                      Minimal
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateRailPrefs({
                          showWorks: true,
                          showDocs: true,
                          showShortcuts: true,
                          compact: false,
                        })
                      }
                      className="text-[10px] text-zinc-400 hover:text-white transition"
                    >
                      Show All
                    </button>
                  </div>
                </div>
                {(
                  [
                    ...(canShowAnyTasks ? ([{ key: "showWorks", label: "Active Works & Tasks" }] as const) : []),
                    ...(canViewDocs ? ([{ key: "showDocs", label: "Docs & Sheets" }] as const) : []),
                    ...(canViewTasks || canViewMedia || canViewGit
                      ? ([{ key: "showShortcuts", label: "Quick Tools (Files / Git)" }] as const)
                      : []),
                    { key: "compact", label: "Compact spacing" },
                  ] as const
                ).map((item) => {
                  const checked = railPrefs[item.key];
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => updateRailPrefs({ [item.key]: !checked })}
                      className="w-full flex items-center justify-between rounded-lg px-2 py-1.5 text-[11.5px] text-zinc-200 hover:bg-zinc-800 transition"
                    >
                      <span>{item.label}</span>
                      <span
                        className={`w-4 h-4 rounded border flex items-center justify-center ${
                          checked
                            ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-300"
                            : "border-zinc-700 bg-zinc-950 text-transparent"
                        }`}
                      >
                        <Check className="w-3 h-3" />
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Text Channels */}
            <div>
              <div className="flex items-center justify-between px-2 mb-1.5">
                <button
                  type="button"
                  onClick={() => toggleRailSection("channels")}
                  aria-expanded={!railSections.channels}
                  className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-300 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/75 rounded-md py-0.5 px-1"
                >
                  {railSections.channels ? (
                    <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
                  )}
                  <span>Channels ({textChannels.length})</span>
                </button>
                {canManageChannels && (
                  <button
                    onClick={() => {
                      setNewChKind("text");
                      setShowNewChannel(true);
                    }}
                    aria-label="New Channel"
                    className="p-1.5 min-h-[28px] min-w-[28px] inline-flex items-center justify-center rounded-lg hover:bg-zinc-800 text-zinc-300 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/75"
                    title="New Channel"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              {!railSections.channels && (
                <div className="space-y-0.5">
                  {textChannels.map((ch) => (
                    <div
                      key={ch.id}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        openChannelContextMenu(ch, e.clientX, e.clientY);
                      }}
                      className={`group/ch flex items-center rounded-xl pr-1 transition ${
                        ch.id === activeChannelId
                          ? "bg-white/[0.09] text-white font-semibold"
                          : "text-zinc-300 hover:bg-zinc-800/65 hover:text-white"
                      }`}
                    >
                      <button
                        type="button"
                        aria-current={ch.id === activeChannelId ? "page" : undefined}
                        onClick={() => {
                          setActiveChannelId(ch.id);
                          setMobileRailOpen(false);
                        }}
                        className={`flex-1 flex items-center gap-2.5 px-3 text-[13px] min-w-0 text-left rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
                          railPrefs.compact ? "py-1.5" : "py-2"
                        }`}
                      >
                        {ch.visibility === "private" ? (
                          <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        ) : (
                          <Hash className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                        )}
                        <span className="truncate">{ch.name}</span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const r = e.currentTarget.getBoundingClientRect();
                          openChannelContextMenu(ch, r.right, r.bottom + 4);
                        }}
                        title="Channel options (or right-click)"
                        aria-label={`${ch.name} options`}
                        className="opacity-75 md:opacity-0 md:group-hover/ch:opacity-100 focus:opacity-100 p-1.5 rounded-lg hover:bg-zinc-700/70 text-zinc-400 hover:text-white transition shrink-0"
                      >
                        <MoreVertical className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Clean Drop-In Voice & Video Rooms */}
            <div>
              <div className="flex items-center justify-between px-2 mb-1.5">
                <button
                  type="button"
                  onClick={() => toggleRailSection("voice")}
                  aria-expanded={!railSections.voice}
                  className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-300 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/75 rounded-md py-0.5 px-1"
                >
                  {railSections.voice ? (
                    <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
                  )}
                  <span>Voice Rooms ({voiceChannels.length})</span>
                </button>
                {canManageChannels && (
                  <button
                    onClick={() => {
                      setNewChKind("voice");
                      setShowNewChannel(true);
                    }}
                    aria-label="New Voice Room"
                    className="p-1.5 min-h-[28px] min-w-[28px] inline-flex items-center justify-center rounded-lg hover:bg-zinc-800 text-zinc-300 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/75"
                    title="New Voice Room"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              {!railSections.voice && (
                <div className="space-y-1">
                {voiceChannels.map((vc) => {
                  const joined = activeVoiceChannelId === vc.id;
                  const roster = vc.voice_participants || [];
                  const activeSpeakingCount = roster.filter(
                    (p) => !p.mic_muted && speakingUserIds.includes(p.user_id)
                  ).length;
                  const videoActiveCount = roster.filter((p) => p.camera_on || p.screen_on).length;
                  return (
                    <div
                      key={vc.id}
                      className={roster.length > 0 || joined ? "rounded-xl bg-zinc-900/55 p-1 space-y-1" : ""}
                    >
                      <div
                        onContextMenu={(e) => {
                          e.preventDefault();
                          openChannelContextMenu(vc, e.clientX, e.clientY);
                        }}
                        className="group/vcrow flex items-center gap-0.5 pr-1 rounded-xl hover:bg-zinc-800/65 transition"
                      >
                      <button
                        type="button"
                        disabled={!canVoiceConnect}
                        onClick={() => {
                          setVoicePreview(null);
                          setMobileRailOpen(false);
                          onJoinVoice(vc);
                        }}
                        onMouseEnter={(e) => openVoicePreviewCard(vc, e.currentTarget)}
                        onMouseLeave={scheduleCloseVoicePreview}
                        onFocus={(e) => openVoicePreviewCard(vc, e.currentTarget)}
                        onBlur={scheduleCloseVoicePreview}
                        aria-label={`${vc.name} voice room, ${roster.length} active participant${roster.length === 1 ? "" : "s"}${vc.visibility === "private" ? ", private" : ""}. Right-click for room options`}
                        className={`flex-1 min-w-0 flex items-center justify-between gap-2 rounded-xl px-3 text-[13px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 disabled:opacity-50 ${
                          railPrefs.compact ? "py-1.5" : "py-2"
                        } ${joined ? "bg-white/[0.09] text-white font-semibold" : "text-zinc-300 hover:text-white"}`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <Volume2
                            className={`w-3.5 h-3.5 shrink-0 ${
                              joined || roster.length > 0 ? "text-emerald-400" : "text-zinc-400"
                            }`}
                          />
                          <span className="truncate">{vc.name}</span>
                        </span>
                        <span className="inline-flex items-center gap-1.5 shrink-0">
                          {vc.visibility === "private" && (
                            <Lock className="w-3 h-3 text-amber-400 shrink-0" aria-label="Private room" />
                          )}
                          {videoActiveCount > 0 && (
                            <Video className="w-3 h-3 text-indigo-400 shrink-0" aria-label={`${videoActiveCount} video or screen active`} />
                          )}
                          {roster.length > 0 ? (
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                                activeSpeakingCount > 0
                                  ? "bg-cyan-500/15 text-cyan-200 border border-cyan-400/40"
                                  : "bg-zinc-800 text-zinc-200 border border-zinc-700"
                              }`}
                            >
                              {activeSpeakingCount > 0 && (
                                <span className="w-1.5 h-1.5 rounded-full bg-cyan-300 animate-ping" />
                              )}
                              <span>{roster.length}</span>
                            </span>
                          ) : (
                            <span className="text-[11px] font-mono text-zinc-500">0</span>
                          )}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const r = e.currentTarget.getBoundingClientRect();
                          openChannelContextMenu(vc, r.right, r.bottom + 4);
                        }}
                        title="Voice room options (or right-click)"
                        aria-label={`${vc.name} options`}
                        className="opacity-75 md:opacity-0 md:group-hover/vcrow:opacity-100 focus:opacity-100 p-1.5 rounded-lg hover:bg-zinc-700/70 text-zinc-400 hover:text-white transition shrink-0"
                      >
                        <MoreVertical className="w-3.5 h-3.5" />
                      </button>
                      </div>
                      {roster.length > 0 && (
                        <div className="space-y-1 pt-0.5">
                          {roster.map((p) => (
                            <VoiceRosterParticipantRow
                              key={p.user_id}
                              participant={p}
                              memberInfo={memberMap.get(p.user_id)}
                              userInfo={userMap.get(p.user_id)}
                              isSpeaking={!p.mic_muted && speakingUserIds.includes(p.user_id)}
                              spectraBands={speakingSpectra[p.user_id]}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
                </div>
              )}
            </div>

            {/* Customizable Works, Docs & Workspace Quick Links */}
            {((canShowAnyTasks && railPrefs.showWorks) ||
              (canViewDocs && railPrefs.showDocs) ||
              ((canViewTasks || canViewMedia || canViewGit) && railPrefs.showShortcuts)) && (
              <div className="pt-2.5 border-t border-zinc-800/80 space-y-3.5">
                {canShowAnyTasks && railPrefs.showWorks && (
                  <div>
                    <div className="flex items-center justify-between px-2 mb-1.5">
                      <button
                        type="button"
                        onClick={() => toggleRailSection("works")}
                        aria-expanded={!railSections.works}
                        className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-300 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/75 rounded-md py-0.5 px-1"
                      >
                        {railSections.works ? (
                          <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
                        )}
                        <span>Active Works ({visibleTasks.filter((t) => t.status !== "done").length})</span>
                      </button>
                      {onOpenTasks && (
                        <div className="inline-flex items-center gap-1 text-[11px]">
                          {canViewTasks && (
                            <button
                              type="button"
                              onClick={() => onOpenTasks("notion")}
                              className="rounded-md px-1.5 py-0.5 text-emerald-300 hover:bg-emerald-500/10 transition"
                              title="Open Tasks & Deadlines"
                            >
                              Tasks
                            </button>
                          )}
                          {canViewTasks && canViewJira && <span className="text-zinc-700">/</span>}
                          {canViewJira && (
                            <button
                              type="button"
                              onClick={() => onOpenTasks("jira")}
                              className="rounded-md px-1.5 py-0.5 text-sky-300 hover:bg-sky-500/10 transition"
                              title="Open Jira Board & Sprints"
                            >
                              Jira
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    {!railSections.works && (
                      <div className="space-y-0.5">
                        {visibleTasks
                          .filter((t) => t.status !== "done")
                          .slice(0, 4)
                          .map((t) => (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() =>
                                onOpenTasks?.(
                                  !isNotionTaskItem(t) && canViewJira ? "jira" : "notion"
                                )
                              }
                              className={`w-full flex items-center justify-between gap-2 rounded-xl px-2.5 text-[12.5px] text-left text-zinc-300 hover:bg-zinc-800/65 hover:text-white transition ${
                                railPrefs.compact ? "py-1.5" : "py-2"
                              }`}
                            >
                              <span className="inline-flex items-center gap-2 min-w-0">
                                <CheckSquare className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                <span className="truncate">{t.title}</span>
                              </span>
                              <span className="font-mono text-[10px] text-zinc-400 shrink-0">
                                {t.due_at
                                  ? new Date(t.due_at).toLocaleDateString(undefined, {
                                      month: "short",
                                      day: "numeric",
                                    })
                                  : t.code}
                              </span>
                            </button>
                          ))}
                        {visibleTasks.filter((t) => t.status !== "done").length === 0 && onOpenTasks && (
                          <button
                            type="button"
                            onClick={() => onOpenTasks(canViewTasks ? "notion" : "jira")}
                            className="w-full text-left px-2.5 py-1.5 rounded-xl text-xs text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50 transition flex items-center gap-1.5"
                          >
                            <Plus className="w-3.5 h-3.5 text-emerald-400" />
                            <span>Assign task or set deadline</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {canViewDocs && railPrefs.showDocs && (
                  <div>
                    <div className="flex items-center justify-between px-2 mb-1.5">
                      <button
                        type="button"
                        onClick={() => toggleRailSection("docs")}
                        aria-expanded={!railSections.docs}
                        className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-300 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/75 rounded-md py-0.5 px-1"
                      >
                        {railSections.docs ? (
                          <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
                        )}
                        <span>Docs &amp; Sheets ({pages.length})</span>
                      </button>
                      {canEditDocs && onCreatePage && (
                        <button
                          type="button"
                          onClick={onCreatePage}
                          aria-label="Create new Document or Sheet"
                          title="Create new Document or Sheet"
                          className="p-1.5 min-h-[28px] min-w-[28px] inline-flex items-center justify-center rounded-lg hover:bg-zinc-800 text-zinc-300 hover:text-white transition"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    {!railSections.docs && (
                      <div className="space-y-0.5">
                        {pages.slice(0, 5).map((pg) => (
                          <button
                            key={pg.id}
                            type="button"
                            onClick={() => {
                              onOpenPage?.(pg.id);
                              setMobileRailOpen(false);
                            }}
                            className={`w-full flex items-center justify-between gap-2 rounded-xl px-2.5 text-[12.5px] text-left text-zinc-300 hover:bg-zinc-800/65 hover:text-white transition ${
                              railPrefs.compact ? "py-1.5" : "py-2"
                            }`}
                          >
                            <span className="inline-flex items-center gap-2 min-w-0">
                              <PageIcon icon={pg.icon} docType={pg.doc_type} className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">{pg.title}</span>
                            </span>
                            {(pg.access_scope === "author_only" || pg.edit_scope === "author_only") ? (
                              <Lock
                                className="w-3 h-3 text-amber-400 shrink-0"
                                aria-label="Author-only restriction"
                              />
                            ) : pg.access_scope === "role_level" || pg.edit_scope === "roles" ? (
                              <Shield
                                className="w-3 h-3 text-indigo-400 shrink-0"
                                aria-label="Role-scoped access"
                              />
                            ) : null}
                          </button>
                        ))}
                        {pages.length === 0 && canEditDocs && onCreatePage && (
                          <button
                            type="button"
                            onClick={onCreatePage}
                            className="w-full text-left px-2.5 py-1.5 rounded-xl text-xs text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50 transition flex items-center gap-1.5"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Create Doc or Spreadsheet</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {(canViewTasks || canViewMedia || canViewGit) && railPrefs.showShortcuts && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {onOpenTasks && canViewTasks && (
                      <button
                        type="button"
                        onClick={() => onOpenTasks("notion")}
                        className="flex-1 min-w-[72px] h-8 inline-flex items-center justify-center gap-1 rounded-xl border border-zinc-800/90 bg-zinc-900/70 hover:bg-zinc-800 px-2 text-[11px] font-medium text-zinc-200 transition"
                        title="Open Team Calendar & Deadlines"
                      >
                        <Calendar className="w-3 h-3 text-emerald-400 shrink-0" />
                        <span className="truncate">Calendar</span>
                      </button>
                    )}
                    {onOpenMedia && canViewMedia && (
                      <button
                        type="button"
                        onClick={() => onOpenMedia("")}
                        className="flex-1 min-w-[72px] h-8 inline-flex items-center justify-center gap-1 rounded-xl border border-zinc-800/90 bg-zinc-900/70 hover:bg-zinc-800 px-2 text-[11px] font-medium text-zinc-200 transition"
                        title="Open Media & Files"
                      >
                        <FolderOpen className="w-3 h-3 text-pink-400 shrink-0" />
                        <span className="truncate">Files</span>
                      </button>
                    )}
                    {onOpenGit && canViewGit && (
                      <button
                        type="button"
                        onClick={onOpenGit}
                        className="flex-1 min-w-[72px] h-8 inline-flex items-center justify-center gap-1 rounded-xl border border-zinc-800/90 bg-zinc-900/70 hover:bg-zinc-800 px-2 text-[11px] font-medium text-zinc-200 transition"
                        title="Open Git & Repos"
                      >
                        <GitBranch className="w-3 h-3 text-amber-400 shrink-0" />
                        <span className="truncate">Git</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Dedicated Direct Messages Section (only rendered in mode === "dm") */}
        {mode === "dm" && (
        <div className="space-y-4">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <h3 className="text-sm font-bold text-white">Direct Messages</h3>
                <button
                  type="button"
                  onClick={() => setShowNewDM(true)}
                  className="inline-flex items-center gap-1 rounded-lg bg-white hover:bg-zinc-200 px-2.5 py-1 text-xs font-semibold text-zinc-950 transition"
                  title="New Group or 1-on-1 DM"
                >
                  <Plus className="w-3.5 h-3.5" /> New
                </button>
              </div>
              <div className="relative">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={dmSearch}
                  onChange={(e) => setDmSearch(e.target.value)}
                  placeholder="Find name, @user, or #specialID..."
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950 pl-9 pr-3 py-2 text-[13px] text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
                />
              </div>
            </div>

          <div>
              <p className="px-1.5 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                Recent Conversations ({dms.length})
              </p>

            <div className="space-y-1">
              {dms
                .filter((dm) => {
                  const q = dmSearch.trim().toLowerCase();
                  if (!q) return true;
                  const peerHit = (dm.dm_user_ids || []).some((id) => {
                    if (id === currentUser.id) return false;
                    const u = userMap.get(id);
                    return u ? matchesUserSearch(u, dmSearch) : false;
                  });
                  return (
                    dmLabel(dm).toLowerCase().includes(q) ||
                    (dm.last_message_body || "").toLowerCase().includes(q) ||
                    peerHit
                  );
                })
                .map((dm) => {
                  const otherIds = (dm.dm_user_ids || []).filter((id) => id !== currentUser.id);
                  const isGroupDM = otherIds.length > 1;
                  const peer = !isGroupDM && otherIds[0] ? userMap.get(otherIds[0]) : undefined;
                  const isOnline = otherIds.some((id) => onlineUserIds.has(id));
                  const unread = dm.unread_count || 0;
                  const label = dmLabel(dm);
                  const dmTypers = Object.values(typingByChannel[dm.id] || {});
                  const { lastFromSelf, isLastSeen } = resolveDMPreviewReceipt(
                    dm,
                    currentUser.id,
                    dmReadReceiptsByChannel[dm.id]
                  );
                  return (
                    <button
                      key={dm.id}
                      onClick={() => {
                        setActiveChannelId(dm.id);
                        setMobileRailOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                        dm.id === activeChannelId
                          ? "bg-zinc-800 text-white font-medium"
                          : unread > 0
                            ? "bg-indigo-500/10 text-zinc-100 hover:bg-indigo-500/15"
                            : "text-zinc-300 hover:bg-zinc-800/50 hover:text-zinc-100"
                      }`}
                    >
                      <PersonalizedAvatar
                        user={peer}
                        nameFallback={label}
                        sizeClass="w-7 h-7"
                        textSizeClass="text-[10px]"
                        onlineOverride={isOnline}
                        showStatusDot
                        showBadge={false}
                      />
                      <span className="flex-1 min-w-0">
                        <span className="flex items-center justify-between gap-1.5">
                          <span className="truncate">{label}</span>
                          {unread > 0 && (
                            <span className="shrink-0 min-w-[18px] h-[18px] px-1 rounded-full bg-indigo-600 text-[10px] font-bold text-white flex items-center justify-center">
                              {unread > 99 ? "99+" : unread}
                            </span>
                          )}
                        </span>
                        {dmTypers.length > 0 ? (
                          <span className="block text-[11px] text-emerald-400 font-medium truncate mt-0.5">
                            {isGroupDM
                              ? `${dmTypers.map((t) => t.displayName.split(" ")[0]).join(", ")} typing...`
                              : "typing..."}
                          </span>
                        ) : dm.last_message_body ? (
                          <span className="flex items-center gap-1 text-[11px] text-zinc-400 truncate mt-0.5 font-normal">
                            {lastFromSelf && (
                              <span
                                title={isLastSeen ? "Seen" : "Delivered"}
                                className={`shrink-0 ${isLastSeen ? "text-sky-400" : "text-zinc-500"}`}
                              >
                                {isLastSeen ? (
                                  <CheckCheck className="w-3 h-3 inline" />
                                ) : (
                                  <Check className="w-3 h-3 inline" />
                                )}
                              </span>
                            )}
                            <span className="truncate">
                              {lastFromSelf
                                ? `You: ${dm.last_message_body}`
                                : `${dm.last_message_author ? `${dm.last_message_author}: ` : ""}${dm.last_message_body}`}
                            </span>
                          </span>
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              {dms.length === 0 && (
                <p className="px-2 py-2 text-[11px] text-zinc-500">
                  No direct messages yet.
                </p>
              )}
            </div>
          </div>

            <div className="pt-2 border-t border-zinc-800/80">
              <p className="px-1.5 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                Quick Message Teammate
              </p>
              <div className="space-y-1">
                {allUsers
                  .filter((u) => {
                    if (u.id === currentUser.id || !u.is_active) return false;
                    return matchesUserSearch(u, dmSearch);
                  })
                  .map((u) => {
                    const isOnline = onlineUserIds.has(u.id);
                    const memberInfo = memberMap.get(u.id);
                    return (
                      <div
                        key={u.id}
                        className="w-full flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800/70 transition"
                      >
                        <button
                          type="button"
                          onClick={() => onInspectProfile?.(u.id)}
                          title={`View ${u.display_name}'s profile`}
                          className="inline-flex items-center gap-2 min-w-0 text-left flex-1"
                        >
                          <PersonalizedAvatar
                            user={u}
                            sizeClass="w-6 h-6"
                            textSizeClass="text-[10px]"
                            onlineOverride={isOnline}
                            showStatusDot
                            showBadge={false}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1 min-w-0">
                              <RoleIdentityIcon
                                roleName={memberInfo?.role_name}
                                rolePosition={memberInfo?.role_position}
                                isOrgOwner={u.is_org_owner}
                                className="w-3 h-3 shrink-0"
                              />
                              <span className="truncate font-medium text-zinc-200">{u.display_name}</span>
                            </div>
                            <p className="text-[10px] font-mono text-zinc-400 truncate">
                              {formatSpecialTag(u)}
                            </p>
                          </div>
                        </button>
                        <button
                          type="button"
                          disabled={startingDmUserId === u.id}
                          onClick={() => quickStartDirectMessage(u.id)}
                          className="rounded-lg bg-zinc-800 hover:bg-white border border-zinc-700 px-2.5 py-1 text-[11px] font-semibold text-zinc-200 hover:text-zinc-950 transition shrink-0"
                        >
                          {startingDmUserId === u.id ? "..." : "DM"}
                        </button>
                      </div>
                    );
                  })}
              </div>
            </div>
        </div>
        )}
      </nav>
      {!channelRailCollapsed && (
        <SplitResizeHandle
          onPointerDown={groupRailResize.startResize}
          onDoubleClick={groupRailResize.resetWidth}
          onStep={groupRailResize.stepWidth}
          label="Resize channels and spaces rail"
        />
      )}

      {/* Main Message Feed (with Drag-and-Drop File Upload) */}
      <div
        className="flex-1 flex flex-col min-w-0 relative"
        onDragOver={(e) => {
          if (activeChannel && canSendMessages && canAttachFiles) {
            e.preventDefault();
            setDragActive(true);
          }
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          if (activeChannel && canSendMessages && canAttachFiles) {
            e.preventDefault();
            setDragActive(false);
            handleFileUpload(e.dataTransfer.files);
          }
        }}
      >
        {dragActive && (
          <div className="absolute inset-3 z-40 rounded-2xl border-2 border-dashed border-indigo-500 bg-zinc-950/90 flex flex-col items-center justify-center gap-2 pointer-events-none">
            <Upload className="w-8 h-8 text-indigo-400" />
            <p className="text-sm font-medium text-indigo-200">Drop files to attach & share in chat</p>
          </div>
        )}

        {activeChannel ? (
          <>
            <div className="px-3.5 sm:px-6 py-3 border-b border-zinc-800/80 flex flex-wrap items-center justify-between gap-2.5 bg-[#0b0b0e]">
              {(() => {
                const isDM = activeChannel.kind === "dm";
                const otherIds = isDM
                  ? (activeChannel.dm_user_ids || []).filter((id) => id !== currentUser.id)
                  : [];
                const is1on1 = isDM && otherIds.length <= 1;
                const peer = is1on1 && otherIds[0] ? userMap.get(otherIds[0]) : undefined;
                const peerOnline = is1on1 && otherIds[0] ? onlineUserIds.has(otherIds[0]) : false;
                const peerEffectiveStatus = resolveEffectiveStatus(peer?.status, peerOnline);
                const peerStatusMeta = getStatusMeta(peerEffectiveStatus, peer?.presence_settings);
                const dmOnlineCount = otherIds.filter((id) => onlineUserIds.has(id)).length;
                const label = isDM ? dmLabel(activeChannel) : activeChannel.name;
                return (
                  <div className="flex items-center gap-2.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => setMobileRailOpen((v) => !v)}
                      aria-expanded={mobileRailOpen}
                      aria-label={mode === "dm" ? "Open DM conversations" : "Open channels & voice rooms"}
                      title={mode === "dm" ? "Conversations" : "Channels & voice rooms"}
                      className="md:hidden px-2.5 py-1.5 min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-xs font-medium text-zinc-200 transition shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                    >
                      <PanelLeftOpen className="w-4 h-4" />
                      <span>{mode === "dm" ? "DMs" : "Channels"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setChannelRailCollapsed((v) => !v)}
                      aria-expanded={!channelRailCollapsed}
                      aria-label={channelRailCollapsed ? "Show channels rail" : "Hide channels rail"}
                      title={channelRailCollapsed ? "Show channels & rooms sidebar" : "Hide channels & rooms sidebar"}
                      className="hidden md:inline-flex p-2 min-h-[36px] min-w-[36px] items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white transition shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                    >
                      {channelRailCollapsed ? (
                        <PanelLeftOpen className="w-4 h-4" />
                      ) : (
                        <PanelLeftClose className="w-4 h-4" />
                      )}
                    </button>
                    {isDM ? (
                      <button
                        type="button"
                        onClick={() => is1on1 && peer && onInspectProfile?.(peer.id)}
                        title={peer ? `Inspect ${peer.display_name}'s profile (${formatSpecialTag(peer)})` : undefined}
                        className="shrink-0"
                      >
                        {peer ? (
                          <PersonalizedAvatar
                            user={peer}
                            sizeClass="w-8 h-8"
                            onlineOverride={peerOnline}
                            showStatusDot
                          />
                        ) : (
                          <span className="w-8 h-8 rounded-full bg-zinc-800 border border-zinc-700 flex items-center justify-center text-xs font-semibold text-zinc-100">
                            {label.slice(0, 2).toUpperCase()}
                          </span>
                        )}
                      </button>
                    ) : activeChannel.visibility === "private" ? (
                      <Lock className="w-4 h-4 text-amber-400 shrink-0" />
                    ) : (
                      <Hash className="w-4 h-4 text-zinc-400 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <h3 className="text-[15px] font-semibold text-white truncate leading-tight">
                        {label}
                      </h3>
                      {activeTypers.length > 0 ? (
                        <p className="text-xs text-emerald-400 font-medium inline-flex items-center gap-1 leading-tight mt-0.5">
                          <span>
                            {is1on1
                              ? "typing"
                              : activeTypers.length === 1
                                ? `${activeTypers[0].displayName} is typing`
                                : `${activeTypers.map((t) => t.displayName.split(" ")[0]).join(", ")} are typing`}
                          </span>
                          <span className="inline-flex items-center gap-0.5">
                            <span className="w-1 h-1 rounded-full bg-emerald-400 nexus-typing-dot" style={{ animationDelay: "0ms" }} />
                            <span className="w-1 h-1 rounded-full bg-emerald-400 nexus-typing-dot" style={{ animationDelay: "160ms" }} />
                            <span className="w-1 h-1 rounded-full bg-emerald-400 nexus-typing-dot" style={{ animationDelay: "320ms" }} />
                          </span>
                        </p>
                      ) : isDM ? (
                        <p
                          style={is1on1 && peer ? { color: peerStatusMeta.hexColor } : undefined}
                          className={`text-xs leading-tight mt-0.5 inline-flex items-center gap-1.5 ${
                            !is1on1 ? "text-zinc-400" : ""
                          }`}
                        >
                          {is1on1 && peer ? (
                            <>
                              <StatusIndicatorGlyph
                                status={peerEffectiveStatus}
                                settings={peer.presence_settings}
                                sizeClass="w-2.5 h-2.5"
                              />
                              <span>
                                {peerStatusMeta.label} · {formatSpecialTag(peer)}
                                {peer.custom_status ? ` · ${peer.custom_status}` : ""}
                              </span>
                            </>
                          ) : (
                            <span>
                              {otherIds.length + 1} members · {dmOnlineCount} online
                            </span>
                          )}
                        </p>
                      ) : activeChannel.topic ? (
                        <p className="text-xs text-zinc-400 truncate leading-tight mt-0.5">
                          {activeChannel.topic}
                        </p>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setSidePanel((prev) => (prev === "members" ? "none" : "members"))}
                          className="text-xs text-zinc-400 hover:text-zinc-200 leading-tight mt-0.5 transition text-left"
                        >
                          {activeChannel.visibility === "private" ? "Private channel" : "Public channel"} ·{" "}
                          <span className="text-emerald-400 font-medium">{rosterSummary.totalActiveCount} online</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}

              <div className="flex items-center gap-2">
                {activeChannel.kind === "dm" && onPopOutDM && (
                  <button
                    type="button"
                    onClick={() => onPopOutDM(activeChannel)}
                    title="Pop out as floating chat window"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 px-3 py-2 text-[13px] text-zinc-200 transition"
                  >
                    <PictureInPicture2 className="w-4 h-4 text-emerald-400" />
                    <span className="hidden lg:inline">Pop Out</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setSidePanel((prev) =>
                      prev === "search" && searchScope === "all" ? "none" : "search"
                    );
                    setSearchScope("all");
                    setTimeout(() => searchInputRef.current?.focus(), 40);
                  }}
                  title="Search Chat Messages (Ctrl+F)"
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-[13px] font-medium transition ${
                    sidePanel === "search" && searchScope === "all"
                      ? "border-white bg-white text-zinc-950"
                      : "border-zinc-800 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
                  }`}
                >
                  <Search className="w-4 h-4" />
                  <span className="hidden sm:inline">Search</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setSidePanel((prev) =>
                      prev === "search" && searchScope === "files" ? "none" : "search"
                    );
                    setSearchScope("files");
                  }}
                  title="Browse & Search Shared Files"
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-[13px] font-medium transition ${
                    sidePanel === "search" && searchScope === "files"
                      ? "border-white bg-white text-zinc-950"
                      : "border-zinc-800 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
                  }`}
                >
                  <FolderOpen className="w-4 h-4" />
                  <span className="hidden sm:inline">Files</span>
                </button>

                <button
                  type="button"
                  onClick={togglePinsDrawer}
                  title="Pinned Messages, Tasks & Files"
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-[13px] font-medium transition ${
                    sidePanel === "pins"
                      ? "border-amber-400/60 bg-amber-500/15 text-amber-200"
                      : "border-zinc-800 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
                  }`}
                >
                  <Pin className="w-4 h-4" />
                  <span className="hidden sm:inline">Pins</span>
                  {pinnedMessages.length > 0 && (
                    <span className="rounded-full bg-amber-500/20 px-1.5 text-[11px] font-semibold text-amber-300">
                      {pinnedMessages.length}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setSidePanel((prev) => (prev === "members" ? "none" : "members"))}
                  title="Show Active Members & Online Roster"
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-[13px] font-medium transition ${
                    sidePanel === "members"
                      ? "border-white bg-white text-zinc-950"
                      : "border-zinc-800 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
                  }`}
                >
                  <Users className="w-4 h-4" />
                  <span className="hidden sm:inline">Members</span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                      sidePanel === "members"
                        ? "bg-emerald-500/20 text-emerald-800"
                        : "bg-emerald-500/15 text-emerald-300"
                    }`}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    {rosterSummary.totalActiveCount}
                  </span>
                </button>

                {canVoiceConnect && (
                  <button
                    onClick={() =>
                      onJoinVoice({
                        ...activeChannel,
                        name:
                          activeChannel.kind === "dm"
                            ? dmLabel(activeChannel)
                            : `${activeChannel.name} Call`,
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-zinc-200 px-3.5 py-2 text-[13px] font-semibold text-zinc-950 transition"
                  >
                    <PhoneCall className="w-4 h-4 text-emerald-600" />
                    <span className="hidden md:inline">Start Call / Screen Share</span>
                  </button>
                )}
              </div>
            </div>

            {error && (
              <div className="mx-5 mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300 flex items-center justify-between">
                <span>{error}</span>
                <button onClick={() => setError("")} className="text-red-400 hover:text-white">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div ref={feedScrollRef} className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-1">
              {hasMoreOlder && (
                <div className="text-center pb-2">
                  <button onClick={loadOlderMessages} className="text-xs text-indigo-400 hover:underline">
                    Load older messages
                  </button>
                </div>
              )}
              {messages.length === 0 && activeTypers.length === 0 && (
                <p className="text-sm text-zinc-500 py-4 text-center">
                  No messages yet. Type `@` to mention teammates, `#` to tag tasks or files, or drop a file here to share.
                </p>
              )}
              {messages.map((m, idx) => {
                const isSystemNotice = m.kind === "system" || m.kind === "git_event";
                if (isSystemNotice) {
                  return (
                    <div
                      key={m.id}
                      ref={(el) => {
                        msgRefs.current[m.id] = el;
                      }}
                      className="flex justify-center py-2"
                    >
                      <div
                        className={`max-w-lg rounded-xl border px-3.5 py-2 text-center text-xs ${
                          highlightedMsgId === m.id
                            ? "border-indigo-500/60 bg-indigo-500/15 text-indigo-100"
                            : "border-zinc-800 bg-zinc-900/80 text-zinc-300"
                        }`}
                      >
                        <p className="whitespace-pre-wrap break-words">{renderRichBody(m.body)}</p>
                        {renderAttachmentCards(m)}
                        <span className="block text-[10px] text-zinc-500 mt-1">
                          {formatMessageTime(m.created_at)}
                        </span>
                      </div>
                    </div>
                  );
                }

                const isMine = m.author_id === currentUser.id;
                const authorMember = memberMap.get(m.author_id || "");
                const authorUser = userMap.get(m.author_id || "");
                const prevMsg = idx > 0 ? messages[idx - 1] : null;
                const prevIsSystem = prevMsg ? prevMsg.kind === "system" || prevMsg.kind === "git_event" : true;
                const withinBurst =
                  prevMsg &&
                  !prevIsSystem &&
                  !prevMsg.is_pinned &&
                  !m.is_pinned &&
                  prevMsg.author_id === m.author_id &&
                  new Date(m.created_at).getTime() - new Date(prevMsg.created_at).getTime() < 5 * 60 * 1000;
                const showHeader = !withinBurst;

                const hoverActions = (
                  <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 flex items-center gap-0.5 self-center bg-zinc-900/95 border border-zinc-800 rounded-lg px-1 py-0.5 transition shrink-0">
                    {REACTION_DEFS.map(({ token, label, Icon, color }) => (
                      <button
                        key={token}
                        type="button"
                        title={label}
                        onClick={() => api.toggleReaction(activeChannelId, m.id, token)}
                        className={`p-1 rounded hover:bg-zinc-800 ${color} transition`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => openThread(m)}
                      className="p-1 text-zinc-400 hover:text-white"
                      title="Reply in thread"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                    </button>
                    {canSendMessages && (
                      <button
                        type="button"
                        onClick={() => handleTogglePin(m)}
                        className={`p-1 transition ${
                          m.is_pinned ? "text-amber-400 hover:text-amber-300" : "text-zinc-400 hover:text-amber-300"
                        }`}
                        title={m.is_pinned ? "Unpin message" : "Pin to channel"}
                      >
                        {m.is_pinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                      </button>
                    )}
                    {isMine && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingMsgId(m.id);
                          setEditingBody(m.body);
                        }}
                        className="p-1 text-zinc-400 hover:text-white"
                        title="Edit"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {(isMine || canManageChannels) && (
                      <button
                        type="button"
                        onClick={() => api.deleteMessage(activeChannelId, m.id)}
                        className="p-1 text-zinc-400 hover:text-red-400"
                        title="Delete"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );

                return (
                  <div
                    key={m.id}
                    ref={(el) => {
                      msgRefs.current[m.id] = el;
                    }}
                    className={`ow-virtual-msg group flex flex-col ${isMine ? "items-end" : "items-start"} ${
                      showHeader ? "mt-3" : "mt-0.5"
                    }`}
                  >
                    <div
                      className={`flex items-end gap-2 max-w-[92%] sm:max-w-[78%] ${
                        isMine ? "flex-row" : "flex-row"
                      }`}
                    >
                      {!isMine && (
                        showHeader ? (
                          <button
                            type="button"
                            onClick={() => m.author_id && onInspectProfile?.(m.author_id)}
                            title={authorUser ? `View ${authorUser.display_name} (${formatSpecialTag(authorUser)})` : undefined}
                            className="shrink-0"
                          >
                            <PersonalizedAvatar
                              user={authorUser}
                              nameFallback={m.author_name}
                              sizeClass="w-7 h-7"
                              textSizeClass="text-[10px]"
                              onlineOverride={authorUser ? onlineUserIds.has(authorUser.id) : undefined}
                              showStatusDot
                              showBadge={false}
                            />
                          </button>
                        ) : (
                          <div className="w-7 shrink-0" />
                        )
                      )}

                      {isMine && !m.id.startsWith("__opt__") && hoverActions}

                      <div
                        className={`relative rounded-2xl px-3.5 py-2 border transition min-w-[110px] ${
                          highlightedMsgId === m.id
                            ? "ring-2 ring-indigo-400"
                            : m.is_pinned
                              ? "ring-1 ring-amber-400/50"
                              : ""
                        } ${
                          isMine
                            ? `bg-[#064e3b] border-emerald-500/30 text-white shadow-sm ${
                                showHeader ? "rounded-tr-sm" : ""
                              }`
                            : `bg-[#141418] border-zinc-800/90 text-zinc-100 ${
                                showHeader ? "rounded-tl-sm" : ""
                              }`
                        }`}
                      >
                        {m.is_pinned && (
                          <div className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-300 mb-1">
                            <Pin className="w-3 h-3" />
                            <span>Pinned{m.pinned_by_name ? ` by ${m.pinned_by_name}` : ""}</span>
                          </div>
                        )}

                        {!isMine && showHeader && (
                          <div className="flex flex-wrap items-center gap-1.5 mb-1">
                            <button
                              type="button"
                              onClick={() => m.author_id && onInspectProfile?.(m.author_id)}
                              className={`text-xs font-semibold hover:underline ${getSenderColorClass(m.author_id || m.author_username)}`}
                            >
                              {m.author_name}
                            </button>
                            {(authorMember || authorUser?.is_org_owner) && (
                              <RoleBadge
                                compact
                                roleName={authorMember?.role_name}
                                roleColor={authorMember?.role_color}
                                rolePosition={authorMember?.role_position}
                                isOrgOwner={authorUser?.is_org_owner}
                              />
                            )}
                            <span className="text-[10px] font-mono text-zinc-400">
                              {authorUser ? formatSpecialTag(authorUser) : `@${m.author_username}`}
                            </span>
                          </div>
                        )}

                        {editingMsgId === m.id ? (
                          <div className="flex gap-2 pt-1 min-w-[220px]">
                            <input
                              type="text"
                              value={editingBody}
                              onChange={(e) => setEditingBody(e.target.value)}
                              className="flex-1 rounded border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs text-zinc-100"
                            />
                            <button
                              onClick={() => handleSaveEdit(m.id)}
                              className="rounded bg-indigo-600 px-2.5 py-1 text-xs text-white"
                            >
                              Save
                            </button>
                            <button onClick={() => setEditingMsgId(null)} className="text-xs text-zinc-300">
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <>
                            <p className="text-[15px] whitespace-pre-wrap break-words leading-relaxed">
                              {renderRichBody(m.body, isMine)}
                            </p>
                            {renderAttachmentCards(m)}
                          </>
                        )}

                        {(() => {
                          const isDMChannel = activeChannel.kind === "dm";
                          const dmPeerIds = isDMChannel
                            ? (activeChannel.dm_user_ids || []).filter((id) => id !== currentUser.id)
                            : [];
                          const { isSeen, readers, latestSeenAt } =
                            isMine && isDMChannel
                              ? resolveMessageReadReceipt({
                                  messageCreatedAt: m.created_at,
                                  peerIds: dmPeerIds,
                                  readByUser: dmReadReceiptsByChannel[activeChannelId],
                                  fallbackReceipts: activeChannel.read_receipts,
                                  userMap,
                                })
                              : { isSeen: false, readers: [], latestSeenAt: "" };
                          const isLastOutgoingMsg =
                            isMine &&
                            isDMChannel &&
                            findLastOutgoingMessageIndex(messages, currentUser.id) === idx;

                          return (
                            <>
                              <div
                                className={`mt-1 flex items-center justify-end gap-1.5 text-[10px] ${
                                  isMine ? "text-emerald-200/80" : "text-zinc-400"
                                }`}
                                title={new Date(m.created_at).toLocaleString()}
                              >
                                {m.metadata?._optimistic_state === "sending" ? (
                                  <span className="italic opacity-75">sending...</span>
                                ) : m.metadata?._optimistic_state === "failed" ? (
                                  <span className="text-red-300 font-medium">failed to send</span>
                                ) : (
                                  <>
                                    {m.edited_at && <span>edited</span>}
                                    <span>{formatMessageTime(m.created_at)}</span>
                                  </>
                                )}
                                {isMine && isDMChannel && !m.id.startsWith("__opt__") && (
                                  <span
                                    title={
                                      isSeen
                                        ? dmPeerIds.length <= 1
                                          ? `Seen at ${formatMessageTime(latestSeenAt)}`
                                          : `Seen by ${readers.map((s) => s.displayName).join(", ")}`
                                        : "Delivered"
                                    }
                                    className={isSeen ? "text-sky-300" : "text-emerald-200/65"}
                                  >
                                    {isSeen ? (
                                      <CheckCheck className="w-3.5 h-3.5 inline" />
                                    ) : (
                                      <Check className="w-3 h-3 inline" />
                                    )}
                                  </span>
                                )}
                              </div>
                              {isLastOutgoingMsg && isSeen && (
                                <p className="mt-0.5 text-right text-[10px] font-medium text-sky-300/90">
                                  {dmPeerIds.length <= 1
                                    ? `Seen ${formatMessageTime(latestSeenAt)}`
                                    : `Seen by ${readers.map((s) => s.displayName.split(" ")[0]).join(", ")}`}
                                </p>
                              )}
                            </>
                          );
                        })()}
                      </div>

                      {!isMine && hoverActions}
                    </div>

                    {(m.reactions.length > 0 || m.reply_count > 0) && (
                      <div
                        className={`flex flex-wrap items-center gap-1.5 mt-1 ${
                          isMine ? "pr-1 justify-end" : "pl-9"
                        }`}
                      >
                        {m.reactions.map((r) => {
                          const def = findReactionDef(r.emoji);
                          return (
                            <button
                              key={r.emoji}
                              title={def?.label || r.emoji}
                              onClick={() => api.toggleReaction(activeChannelId, m.id, r.emoji)}
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] border ${
                                r.reacted
                                  ? "border-indigo-500/60 bg-indigo-500/20 text-indigo-200"
                                  : "border-zinc-800 bg-zinc-900 text-zinc-400"
                              }`}
                            >
                              {renderReactionIcon(r.emoji)}
                              <span>{r.count}</span>
                            </button>
                          );
                        })}
                        {m.reply_count > 0 && (
                          <button
                            onClick={() => openThread(m)}
                            className="text-[11px] text-indigo-400 hover:underline font-medium ml-1"
                          >
                            {m.reply_count} {m.reply_count === 1 ? "reply" : "replies"}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {/* WhatsApp-Style Live Incoming Typing Bubble */}
              {activeTypers.length > 0 && (
                <div className="flex items-end gap-2 mt-3">
                  <div className="w-7 h-7 rounded-full bg-zinc-800 border border-zinc-700 text-emerald-300 flex items-center justify-center text-[10px] font-semibold shrink-0">
                    {activeTypers[0].displayName.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="rounded-2xl rounded-tl-sm border border-zinc-800 bg-zinc-900 px-3.5 py-2.5 inline-flex items-center gap-2 shadow-sm">
                    {activeChannel.kind !== "dm" && (
                      <span className="text-[11px] font-medium text-emerald-400">
                        {activeTypers.map((t) => t.displayName.split(" ")[0]).join(", ")}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 py-0.5" aria-label="Typing indicator">
                      <span
                        className="w-2 h-2 rounded-full bg-emerald-400 nexus-typing-dot"
                        style={{ animationDelay: "0ms" }}
                      />
                      <span
                        className="w-2 h-2 rounded-full bg-emerald-400 nexus-typing-dot"
                        style={{ animationDelay: "160ms" }}
                      />
                      <span
                        className="w-2 h-2 rounded-full bg-emerald-400 nexus-typing-dot"
                        style={{ animationDelay: "320ms" }}
                      />
                    </span>
                  </div>
                </div>
              )}

              <div ref={bottomRef} />
            </div>

            {/* Pending Attachments + Upload Progress + Composer */}
            <div className="px-5 pb-4 pt-2 border-t border-zinc-800/80 space-y-2 relative">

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

              {/* Staged Attachment Chips */}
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
                        onClick={() =>
                          setPendingAttachments((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="text-zinc-400 hover:text-white ml-0.5"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* @ Mention Suggestions */}
              {mentionSuggestions.length > 0 && (
                <div className="absolute left-3 right-3 sm:left-5 sm:right-auto bottom-16 z-30 sm:w-72 max-w-[calc(100vw-1.5rem)] rounded-xl border border-zinc-700 bg-zinc-900 p-1.5 shadow-2xl space-y-0.5 text-xs">
                  <div className="px-2 py-1 text-[10px] uppercase tracking-wider text-zinc-400">
                    Mention Teammate
                  </div>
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

              {/* # Tag Tasks / Files / Docs Autocomplete */}
              {hashTagFilter !== null &&
                (hashTaskMatches.length > 0 || hashAssetMatches.length > 0 || hashPageMatches.length > 0) && (
                  <div className="absolute left-3 right-3 sm:left-5 sm:right-auto bottom-16 z-30 sm:w-80 max-w-[calc(100vw-1.5rem)] max-h-72 overflow-y-auto rounded-xl border border-zinc-700 bg-zinc-900 p-2 shadow-2xl space-y-2 text-xs">
                    {hashTaskMatches.length > 0 && (
                      <div className="space-y-0.5">
                        <div className="px-2 py-0.5 text-[10px] uppercase tracking-wider text-zinc-500">
                          Tag Task
                        </div>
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
                        <div className="px-2 py-0.5 text-[10px] uppercase tracking-wider text-zinc-500">
                          Tag File
                        </div>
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
                        <div className="px-2 py-0.5 text-[10px] uppercase tracking-wider text-zinc-500">
                          Tag Doc / Sheet
                        </div>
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

              {/* Rich Reference & Pin Picker Popover */}
              {showSharePicker && (
                <div className="absolute left-3 right-3 sm:left-5 sm:right-auto bottom-16 z-30 sm:w-96 max-w-[calc(100vw-1.5rem)] rounded-xl border border-zinc-700 bg-zinc-900 p-3 shadow-2xl space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-zinc-200">
                      Attach or Tag Task, File, or Doc
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowSharePicker(false)}
                      className="text-zinc-400 hover:text-white"
                    >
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
                        onClick={() => fileInputRef.current?.click()}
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
                          pickerTab === tabKey
                            ? "bg-zinc-800 text-white"
                            : "text-zinc-400 hover:text-zinc-200"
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
                            onClick={() => attachTaskAndClose(t)}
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
                            onClick={() => attachAssetAndClose(a)}
                            className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-zinc-800 flex items-center justify-between gap-2"
                          >
                            <span className="inline-flex items-center gap-2 min-w-0">
                              <AssetKindIcon mimeType={a.mime_type} fileName={a.file_name} />
                              <span className="truncate text-zinc-200">{a.file_name}</span>
                            </span>
                            <span className="text-[10px] text-zinc-500 shrink-0">
                              v{a.version_number}
                            </span>
                          </button>
                        ))
                      ) : (
                        <p className="py-4 text-center text-zinc-500">
                          No matching files. Click Upload above to add one.
                        </p>
                      ))}

                    {pickerTab === "docs" &&
                      (filteredPages.length > 0 ? (
                        filteredPages.slice(0, 20).map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => attachPageAndClose(p)}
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

              {/* Upload Access Policy Popover */}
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

              {canSendMessages ? (
                <form onSubmit={handleSend} className="flex items-center gap-1.5 sm:gap-2">
                  <button
                    type="button"
                    onClick={openShareMenu}
                    aria-label="Attach or Tag a Task, File, or Doc"
                    title="Attach or Tag a Task, File, or Doc"
                    className={`rounded-xl border px-3 py-2.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                      showSharePicker
                        ? "border-indigo-500 bg-indigo-500/20 text-indigo-200"
                        : "border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white"
                    }`}
                  >
                    <Paperclip className="w-4 h-4" />
                  </button>

                  {canAttachFiles && (
                    <div className="inline-flex items-center rounded-xl border border-zinc-800 bg-zinc-900 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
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
                        {getEffectiveUploadScope(activeChannel) === "channel" ? (
                          <Lock className="w-3.5 h-3.5 text-amber-400" />
                        ) : getEffectiveUploadScope(activeChannel) === "role_level" ? (
                          <Shield className="w-3.5 h-3.5 text-indigo-400" />
                        ) : (
                          <Globe className="w-3.5 h-3.5 text-zinc-400" />
                        )}
                        <span className="hidden lg:inline">
                          {getEffectiveUploadScope(activeChannel) === "channel"
                            ? "Channel"
                            : getEffectiveUploadScope(activeChannel) === "role_level"
                              ? summarizeRoleScope(roles, uploadMinRolePos, uploadAllowedRoles)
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
                    className={`rounded-xl border px-3 py-2.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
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
                    onBlur={() => {
                      if (activeChannelId) wsEvents.stopTyping?.(activeChannelId);
                    }}
                    placeholder={`Message ${
                      activeChannel.kind === "dm" ? dmLabel(activeChannel) : "#" + activeChannel.name
                    } (@ user, # task/file)...`}
                    className="flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-3 sm:px-4 py-2.5 sm:py-3 text-[15px] text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none min-w-0"
                  />

                  <button
                    type="submit"
                    aria-label="Send message"
                    disabled={!draft.trim() && pendingAttachments.length === 0}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-40 px-3 sm:px-4 py-2.5 sm:py-3 text-sm font-semibold text-zinc-950 transition shrink-0"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              ) : (
                <p className="text-[13px] text-zinc-400">You have read-only access in this channel.</p>
              )}
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-3 text-[15px] text-zinc-400">
            <p>Select a channel or Direct Message to start chatting.</p>
            <button
              type="button"
              onClick={() => setMobileRailOpen(true)}
              className="md:hidden inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-xs font-semibold text-zinc-950"
            >
              <PanelLeftOpen className="w-4 h-4" />
              <span>{mode === "dm" ? "Browse Conversations" : "Browse Channels"}</span>
            </button>
          </div>
        )}
      </div>

      {/* Right Side Drawer: Thread / Pinned Items / Search & Files */}
      {sidePanel !== "none" && (
        <>
        <div
          className="fixed inset-0 z-30 bg-black/60 lg:hidden"
          onClick={() => setSidePanel("none")}
        />
        <SplitResizeHandle
          onPointerDown={chatDrawerResize.startResize}
          onDoubleClick={chatDrawerResize.resetWidth}
          onStep={chatDrawerResize.stepWidth}
          label="Resize conversation drawer"
          className="hidden lg:flex"
        />
        <aside
          aria-label="Conversation details drawer"
          style={{ "--ow-drawer-w": `${chatDrawerResize.width}px` } as React.CSSProperties}
          className="fixed inset-y-0 right-0 z-40 w-full max-w-sm shadow-2xl lg:max-w-none lg:shadow-none lg:static lg:w-[var(--ow-drawer-w)] border-l border-zinc-800/80 bg-[#0d0d11] flex flex-col shrink-0"
        >
          {sidePanel === "members" && (
            <ActiveMembersList
              allUsers={allUsers}
              members={mode === "group" ? members : undefined}
              onlineUserIds={onlineUserIds}
              currentUser={currentUser}
              title={mode === "group" ? "Server Members" : "Active Teammates"}
              onInspectProfile={onInspectProfile}
              onStartDM={(uid) => {
                void quickStartDirectMessage(uid);
                setSidePanel("none");
              }}
              onClose={() => setSidePanel("none")}
            />
          )}

          {sidePanel === "thread" && threadParent && (
            <>
              <div className="px-4 py-3.5 border-b border-zinc-800/80 flex items-center justify-between">
                <span className="text-sm font-semibold text-white">Thread</span>
                <button
                  aria-label="Close thread drawer"
                  onClick={() => {
                    setThreadParent(null);
                    setSidePanel("none");
                  }}
                  className="p-1.5 min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg hover:bg-zinc-800 text-zinc-300 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-4 border-b border-zinc-800/70 bg-zinc-950/50 space-y-1">
                <p className="text-xs font-semibold text-zinc-200">{threadParent.author_name}</p>
                <p className="text-[13px] text-zinc-200">{renderRichBody(threadParent.body)}</p>
              </div>
              <div className="flex-1 overflow-y-auto ow-scroll-gutter p-4 space-y-3">
                {threadReplies.map((r) => (
                  <div key={r.id} className="space-y-0.5 text-[13px]">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-zinc-100">{r.author_name}</span>
                      <span className="text-[11px] text-zinc-400">
                        {new Date(r.created_at).toLocaleTimeString()}
                      </span>
                    </div>
                    <p className="text-zinc-200">{renderRichBody(r.body)}</p>
                  </div>
                ))}
              </div>
              {canSendMessages && (
                <form onSubmit={handleSendThread} className="p-3 border-t border-zinc-800 flex gap-2">
                  <input
                    type="text"
                    value={threadDraft}
                    onChange={(e) => setThreadDraft(e.target.value)}
                    placeholder="Reply in thread..."
                    className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                  />
                  <button type="submit" className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs text-white">
                    Send
                  </button>
                </form>
              )}
            </>
          )}

          {sidePanel === "pins" && (
            <>
              <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                  <Pin className="w-3.5 h-3.5 text-amber-400" /> Pinned in Channel
                </span>
                <button onClick={() => setSidePanel("none")} className="text-zinc-400 hover:text-white">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs">
                {loadingPins && <p className="text-zinc-500 py-4 text-center">Loading pins...</p>}
                {!loadingPins && pinnedMessages.length === 0 && (
                  <p className="text-zinc-500 py-6 text-center">
                    No pinned messages yet. Click the Pin icon on any message, task, or file.
                  </p>
                )}
                {pinnedMessages.map((pm) => (
                  <div
                    key={pm.id}
                    className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-zinc-200 truncate">{pm.author_name}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => jumpToMessage(pm.id)}
                          className="text-[11px] text-indigo-400 hover:underline"
                        >
                          Jump
                        </button>
                        {canSendMessages && (
                          <button
                            type="button"
                            onClick={() => handleTogglePin(pm)}
                            title="Unpin"
                            className="p-1 text-zinc-400 hover:text-amber-300"
                          >
                            <PinOff className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-zinc-300 whitespace-pre-wrap break-words">{renderRichBody(pm.body)}</p>
                    {renderAttachmentCards(pm)}
                    <p className="text-[10px] text-zinc-500">
                      {new Date(pm.created_at).toLocaleString()}
                    </p>
                  </div>
                ))}
              </div>
            </>
          )}

          {sidePanel === "search" && (
            <>
              <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                  {searchScope === "files" ? (
                    <>
                      <FolderOpen className="w-3.5 h-3.5 text-indigo-400" /> Channel Files & Shares
                    </>
                  ) : (
                    <>
                      <Search className="w-3.5 h-3.5 text-indigo-400" /> Search Messages & Files
                    </>
                  )}
                </span>
                <button onClick={() => setSidePanel("none")} className="text-zinc-400 hover:text-white">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-3 border-b border-zinc-800 space-y-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      searchScope === "files" ? "Filter shared files or tasks..." : "Search text, file name, or @user..."
                    }
                    className="w-full rounded-lg border border-zinc-800 bg-zinc-950 pl-8 pr-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div className="flex items-center justify-between gap-1 text-[11px]">
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => setSearchScope("all")}
                      className={`px-2 py-1 rounded-md ${
                        searchScope === "all" ? "bg-zinc-800 text-white" : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      All Chat
                    </button>
                    <button
                      type="button"
                      onClick={() => setSearchScope("files")}
                      className={`px-2 py-1 rounded-md ${
                        searchScope === "files" ? "bg-zinc-800 text-white" : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      Files & Tasks
                    </button>
                  </div>
                  {onOpenGlobalSearch && (
                    <button
                      type="button"
                      onClick={onOpenGlobalSearch}
                      className="text-indigo-400 hover:underline"
                    >
                      Workspace Ctrl+K
                    </button>
                  )}
                </div>
              </div>
              <div className="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs">
                {searching && <p className="text-zinc-500 text-center py-4">Searching...</p>}
                {!searching && searchQuery.trim() === "" && searchScope === "all" && (
                  <p className="text-zinc-500 text-center py-6">
                    Enter text or switch to Files & Tasks to browse shared items.
                  </p>
                )}
                {!searching &&
                  (searchQuery.trim() !== "" || searchScope === "files") &&
                  searchResults.length === 0 && (
                    <p className="text-zinc-500 text-center py-6">No matching messages or files.</p>
                  )}
                {searchResults.map((hit) => (
                  <div
                    key={hit.id}
                    className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-2.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-zinc-200 truncate">{hit.author_name}</span>
                      <button
                        type="button"
                        onClick={() => jumpToMessage(hit.id)}
                        className="text-[11px] text-indigo-400 hover:underline shrink-0"
                      >
                        Jump
                      </button>
                    </div>
                    <p className="text-zinc-300 break-words">{renderRichBody(hit.body)}</p>
                    {renderAttachmentCards(hit)}
                    <p className="text-[10px] text-zinc-500">
                      {new Date(hit.created_at).toLocaleString()}
                    </p>
                  </div>
                ))}
              </div>
            </>
          )}
        </aside>
        </>
      )}

      {/* Lightbox File Preview Modal */}
      {(previewItem || loadingPreview) && (() => {
        const isImgPreview = previewItem
          ? isImageAsset(previewItem.fileName, previewItem.mimeType)
          : false;
        const videoInfo = previewItem
          ? classifyVideoFile(previewItem.fileName, previewItem.mimeType)
          : null;
        const audioInfo = previewItem
          ? classifyAudioFile(previewItem.fileName, previewItem.mimeType)
          : null;
        const textPreviewInfo = previewItem
          ? classifyTextFile(previewItem.fileName, previewItem.mimeType)
          : null;
        const isPdfPreview = previewItem
          ? isPdfAsset(previewItem.fileName, previewItem.mimeType)
          : false;
        const isExpandedMode = previewSizeMode === "large" || previewSizeMode === "fullscreen";
        const hasStructuredViewer = Boolean(
          previewItem?.access.url &&
            previewItem.access.source_type !== "gdrive" &&
            (isImgPreview || videoInfo || isPdfPreview || textPreviewInfo)
        );

        const outerBackdropClass =
          previewSizeMode === "fullscreen"
            ? "fixed inset-0 z-50 flex bg-black"
            : "fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-3 sm:p-5";
        const modalCardClass =
          previewSizeMode === "fullscreen"
            ? "w-full h-full bg-zinc-950 p-3 sm:p-4 flex flex-col gap-3"
            : previewSizeMode === "large"
              ? "w-[95vw] max-w-[1600px] h-[92vh] rounded-2xl border border-zinc-800 bg-zinc-950 p-4 flex flex-col gap-3 shadow-2xl"
              : `w-full ${
                  textPreviewInfo || isPdfPreview || videoInfo || isImgPreview ? "max-w-5xl" : "max-w-3xl"
                } rounded-2xl border border-zinc-800 bg-zinc-950 p-4 flex flex-col gap-3 shadow-2xl`;

        return (
          <div
            className={outerBackdropClass}
            onClick={() => setPreviewItem(null)}
          >
            <div
              className={modalCardClass}
              onClick={(e) => e.stopPropagation()}
            >
              {loadingPreview && !previewItem ? (
                <OpenWorkInlineLoader
                  label="Loading file preview..."
                  sublabel="Fetching secure asset access and preparing viewer"
                  size={34}
                  className="py-10"
                />
              ) : previewItem ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-2.5 shrink-0">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <AssetKindIcon mimeType={previewItem.mimeType} fileName={previewItem.fileName} />
                      <span className="text-[14px] font-semibold text-white truncate">
                        {previewItem.fileName}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewSizeMode((m) => (m === "large" ? "default" : "large"))
                        }
                        title={previewSizeMode === "large" ? "Compact View" : "Large View"}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                          previewSizeMode === "large"
                            ? "border-white bg-white text-zinc-950"
                            : "border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-200"
                        }`}
                      >
                        {previewSizeMode === "large" ? "Standard" : "Large"}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewSizeMode((m) => (m === "fullscreen" ? "default" : "fullscreen"))
                        }
                        title={previewSizeMode === "fullscreen" ? "Exit Fullscreen" : "Fullscreen"}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                          previewSizeMode === "fullscreen"
                            ? "border-white bg-white text-zinc-950"
                            : "border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-200"
                        }`}
                      >
                        {previewSizeMode === "fullscreen" ? (
                          <Minimize2 className="w-3.5 h-3.5" />
                        ) : (
                          <Maximize2 className="w-3.5 h-3.5" />
                        )}
                        <span className="hidden sm:inline">
                          {previewSizeMode === "fullscreen" ? "Exit Full" : "Fullscreen"}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          openAssetPreview(
                            { share_type: "asset", asset_id: previewItem.assetId, file_name: previewItem.fileName },
                            true
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 px-3 py-1.5 text-xs font-medium text-zinc-100 transition"
                      >
                        <Download className="w-3.5 h-3.5" /> Download
                      </button>
                      <button
                        type="button"
                        aria-label="Close preview"
                        onClick={() => setPreviewItem(null)}
                        className="p-1.5 rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-white transition"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <div
                    className={
                      hasStructuredViewer
                        ? isExpandedMode
                          ? "flex-1 min-h-0 flex flex-col"
                          : "flex flex-col"
                        : isExpandedMode
                          ? "flex-1 min-h-0 overflow-auto flex items-center justify-center bg-black/60 rounded-xl p-3"
                          : "max-h-[75vh] overflow-auto flex items-center justify-center bg-black/50 rounded-xl p-2"
                    }
                  >
                    {previewItem.access.source_type === "gdrive" ? (
                      <iframe
                        src={previewItem.access.preview_embed_url}
                        className={`w-full rounded-lg border border-zinc-800 ${
                          isExpandedMode ? "h-full min-h-[75vh]" : "h-[65vh]"
                        }`}
                        allowFullScreen
                      />
                    ) : isImgPreview && previewItem.access.url ? (
                      <PhotoPreview
                        url={previewItem.access.url}
                        fileName={previewItem.fileName}
                        heightClassName={isExpandedMode ? "flex-1 min-h-0" : "h-[66vh]"}
                        className={isExpandedMode ? "flex-1 min-h-0" : ""}
                        onDownload={() =>
                          openAssetPreview(
                            { share_type: "asset", asset_id: previewItem.assetId, file_name: previewItem.fileName },
                            true
                          )
                        }
                      />
                    ) : videoInfo && previewItem.access.url ? (
                      <VideoPreview
                        url={previewItem.access.url}
                        fileName={previewItem.fileName}
                        mimeType={previewItem.mimeType}
                        heightClassName={
                          previewSizeMode === "fullscreen"
                            ? "max-h-[calc(100vh-145px)]"
                            : previewSizeMode === "large"
                              ? "max-h-[76vh]"
                              : "max-h-[66vh]"
                        }
                        onDownload={() =>
                          openAssetPreview(
                            { share_type: "asset", asset_id: previewItem.assetId, file_name: previewItem.fileName },
                            true
                          )
                        }
                      />
                    ) : audioInfo && previewItem.access.url ? (
                      <div className="w-full max-w-lg rounded-2xl border border-zinc-800 bg-zinc-900 p-6 space-y-3">
                        <p className="text-xs font-medium text-amber-300 text-center">{audioInfo.label}</p>
                        <audio src={previewItem.access.url} controls className="w-full" />
                      </div>
                    ) : isPdfPreview && previewItem.access.url ? (
                      <PdfPreview
                        url={previewItem.access.url}
                        fileName={previewItem.fileName}
                        sizeBytes={previewItem.sizeBytes}
                        heightClassName={isExpandedMode ? "flex-1 min-h-0" : "h-[68vh]"}
                        className={isExpandedMode ? "flex-1 min-h-0" : ""}
                        onDownload={() =>
                          openAssetPreview(
                            { share_type: "asset", asset_id: previewItem.assetId, file_name: previewItem.fileName },
                            true
                          )
                        }
                      />
                    ) : textPreviewInfo && previewItem.access.url ? (
                      <TextCodePreview
                        url={previewItem.access.url}
                        fileName={previewItem.fileName}
                        mimeType={previewItem.mimeType}
                        sizeBytes={previewItem.sizeBytes}
                        bodyHeightClassName={isExpandedMode ? "flex-1 min-h-0" : "max-h-[68vh]"}
                        className={isExpandedMode ? "flex-1 min-h-0" : ""}
                        onDownload={() =>
                          openAssetPreview(
                            { share_type: "asset", asset_id: previewItem.assetId, file_name: previewItem.fileName },
                            true
                          )
                        }
                      />
                    ) : (
                      <div className="py-10 text-center space-y-3">
                        <p className="text-xs text-zinc-400">
                          Inline preview is not available for this file type ({previewItem.mimeType || "binary"}).
                        </p>
                        <button
                          type="button"
                          onClick={() =>
                            openAssetPreview(
                              { share_type: "asset", asset_id: previewItem.assetId, file_name: previewItem.fileName },
                              true
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-zinc-200 px-4 py-2 text-xs font-semibold text-zinc-950 transition"
                        >
                          <Download className="w-3.5 h-3.5" /> Download File
                        </button>
                      </div>
                    )}
                  </div>
                </>
              ) : null}
            </div>
          </div>
        );
      })()}

      {/* Create Channel Modal (Clean Lucide Icons) */}
      {showNewChannel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={handleCreateChannel}
            className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800">
              <h3 className="text-sm font-semibold">Create Channel</h3>
              <button
                type="button"
                onClick={() => setShowNewChannel(false)}
                className="text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setNewChKind("text")}
                className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                  newChKind === "text"
                    ? "border-indigo-500 bg-indigo-500/20 text-indigo-200"
                    : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <Hash className="w-3.5 h-3.5" /> Text Channel
              </button>
              <button
                type="button"
                onClick={() => setNewChKind("voice")}
                className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                  newChKind === "voice"
                    ? "border-emerald-500 bg-emerald-500/20 text-emerald-200"
                    : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <Volume2 className="w-3.5 h-3.5" /> Voice & Video
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setNewChVis("open")}
                className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                  newChVis === "open"
                    ? "border-indigo-500 bg-indigo-500/20 text-indigo-200"
                    : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <Globe className="w-3.5 h-3.5" /> Open to Group
              </button>
              <button
                type="button"
                onClick={() => setNewChVis("private")}
                className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                  newChVis === "private"
                    ? "border-amber-500 bg-amber-500/20 text-amber-200"
                    : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <Lock className="w-3.5 h-3.5" /> Private
              </button>
            </div>
            <input
              type="text"
              required
              value={newChName}
              onChange={(e) => setNewChName(e.target.value)}
              placeholder={newChKind === "voice" ? "Design Critique Room" : "design-feedback"}
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs"
            />
            <input
              type="text"
              value={newChTopic}
              onChange={(e) => setNewChTopic(e.target.value)}
              placeholder="Optional topic..."
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs"
            />
            {newChVis === "private" && (
              <div className="space-y-3">
                {sortedRoles.length > 0 && (
                  <div>
                    <p className="text-[11px] text-zinc-400 mb-1.5">Allowed Roles</p>
                    <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                      {sortedRoles.map((r) => {
                        const sel = newChRoles.includes(r.id);
                        return (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() =>
                              setNewChRoles((prev) =>
                                sel ? prev.filter((id) => id !== r.id) : [...prev, r.id]
                              )
                            }
                            style={
                              sel
                                ? {
                                    borderColor: r.color || "#6366f1",
                                    backgroundColor: `${r.color || "#6366f1"}26`,
                                  }
                                : undefined
                            }
                            className={`rounded-full px-2.5 py-1 text-xs border inline-flex items-center gap-1.5 ${
                              sel
                                ? "text-white font-medium"
                                : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700"
                            }`}
                          >
                            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: r.color || "#6366f1" }} />
                            <span>{r.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                <div>
                  <p className="text-[11px] text-zinc-400 mb-1.5">Allowed Members</p>
                  <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                  {allUsers
                    .filter((u) => u.id !== currentUser.id)
                    .map((u) => {
                      const sel = newChMembers.includes(u.id);
                      const mInfo = memberMap.get(u.id);
                      return (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() =>
                            setNewChMembers((prev) =>
                              sel ? prev.filter((id) => id !== u.id) : [...prev, u.id]
                            )
                          }
                          className={`rounded-full px-2.5 py-1 text-xs border inline-flex items-center gap-1.5 ${
                            sel
                              ? "border-indigo-500 bg-indigo-500/20 text-indigo-100"
                              : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700"
                          }`}
                        >
                          {sel && <Check className="w-3 h-3" />}
                          <RoleIdentityIcon
                            roleName={mInfo?.role_name}
                            rolePosition={mInfo?.role_position}
                            isOrgOwner={u.is_org_owner}
                            className="w-3 h-3"
                          />
                          <span>@{u.username}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewChannel(false)}
                className="px-3 py-1.5 text-xs text-zinc-400"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-4 py-1.5 text-xs font-medium text-white"
              >
                Create
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Start DM Modal */}
      {showNewDM && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={handleStartDM}
            className="w-full max-w-sm rounded-2xl border border-zinc-800 bg-zinc-900 p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800">
              <h3 className="text-sm font-semibold">Start Direct Message</h3>
              <button
                type="button"
                onClick={() => setShowNewDM(false)}
                className="text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={dmModalSearch}
                onChange={(e) => setDmModalSearch(e.target.value)}
                placeholder="Search by name, @username, or #specialID..."
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 pl-8 pr-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-48 overflow-y-auto">
              {allUsers
                .filter((u) => u.id !== currentUser.id && u.is_active && matchesUserSearch(u, dmModalSearch))
                .map((u) => {
                  const sel = dmUserIds.includes(u.id);
                  const mInfo = memberMap.get(u.id);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() =>
                        setDmUserIds((prev) =>
                          sel ? prev.filter((id) => id !== u.id) : [...prev, u.id]
                        )
                      }
                      className={`rounded-full px-3 py-1 text-xs border inline-flex items-center gap-1.5 ${
                        sel
                          ? "border-indigo-500 bg-indigo-500/20 text-indigo-100"
                          : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700"
                      }`}
                    >
                      <RoleIdentityIcon
                        roleName={mInfo?.role_name}
                        rolePosition={mInfo?.role_position}
                        isOrgOwner={u.is_org_owner}
                        className="w-3 h-3"
                      />
                      <span>
                        {u.display_name} <span className="font-mono text-indigo-300">#{u.user_tag || "0000"}</span>
                      </span>
                    </button>
                  );
                })}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewDM(false)}
                className="px-3 py-1.5 text-xs text-zinc-400"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={dmUserIds.length === 0}
                className="rounded-lg bg-indigo-600 disabled:opacity-40 px-4 py-1.5 text-xs font-medium text-white"
              >
                Open Chat
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Discord-Style Channel & Voice Room Right-Click Context Menu */}
      {channelMenu && (() => {
        const ch = channelMenu.channel;
        const isVoice = ch.kind === "voice";
        const isLastText = ch.kind === "text" && textChannels.filter((c) => c.kind === "text").length <= 1;
        return (
          <div
            ref={channelMenuRef}
            style={{ top: channelMenu.y, left: channelMenu.x }}
            role="menu"
            aria-label={`${ch.name} actions`}
            className="fixed z-50 w-60 rounded-xl border border-zinc-700/90 bg-zinc-900/98 p-1.5 shadow-2xl shadow-black/75 backdrop-blur text-xs space-y-0.5"
          >
            <div className="px-2.5 py-1.5 border-b border-zinc-800 flex items-center justify-between gap-2 mb-1">
              <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-100 truncate">
                {isVoice ? (
                  <Volume2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                ) : ch.visibility === "private" ? (
                  <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                ) : (
                  <Hash className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                )}
                <span className="truncate">{ch.name}</span>
              </span>
              <span
                className={`text-[10px] rounded px-1.5 py-0.5 font-medium shrink-0 ${
                  ch.visibility === "private"
                    ? "bg-amber-500/15 text-amber-300"
                    : "bg-zinc-800 text-zinc-300"
                }`}
              >
                {ch.visibility === "private" ? "Private" : "Open"}
              </span>
            </div>

            {isVoice ? (
              <button
                type="button"
                disabled={!canVoiceConnect}
                onClick={() => {
                  setChannelMenu(null);
                  onJoinVoice(ch);
                }}
                className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-800 text-zinc-200 flex items-center gap-2 disabled:opacity-40"
              >
                <PhoneCall className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{activeVoiceChannelId === ch.id ? "Focus Voice Room" : "Join Voice Room"}</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setActiveChannelId(ch.id);
                    setChannelMenu(null);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-800 text-zinc-200 flex items-center gap-2"
                >
                  <MessageSquare className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                  <span>Open Channel</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveChannelId(ch.id);
                    setSidePanel("pins");
                    setChannelMenu(null);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-800 text-zinc-200 flex items-center gap-2"
                >
                  <Pin className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>View Pinned Items</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => {
                if (typeof navigator !== "undefined" && navigator.clipboard) {
                  navigator.clipboard.writeText(ch.name).catch(() => {});
                }
                setChannelMenu(null);
              }}
              className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-800 text-zinc-300 flex items-center gap-2"
            >
              <Copy className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <span>Copy {isVoice ? "Room" : "Channel"} Name</span>
            </button>

            {canManageChannels ? (
              <>
                <div className="my-1 border-t border-zinc-800" />
                <button
                  type="button"
                  onClick={() => void openEditChannelModal(ch)}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-800 text-zinc-100 flex items-center gap-2 font-medium"
                >
                  <Settings className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                  <span>Edit {isVoice ? "Room" : "Channel"} Settings...</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleQuickToggleVisibility(ch)}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-800 text-zinc-200 flex items-center gap-2"
                >
                  {ch.visibility === "open" ? (
                    <>
                      <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span>Make Private (Invite Only)</span>
                    </>
                  ) : (
                    <>
                      <Globe className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>Make Open to Group</span>
                    </>
                  )}
                </button>
                {ch.visibility === "private" && (
                  <button
                    type="button"
                    onClick={() => void openEditChannelModal(ch)}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-zinc-800 text-zinc-200 flex items-center gap-2"
                  >
                    <Users className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    <span>Manage Allowed Members...</span>
                  </button>
                )}
                {!isLastText && (
                  channelMenu.confirmDelete ? (
                    <button
                      type="button"
                      onClick={() => void handleDeleteChannel(ch)}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg bg-red-600/20 hover:bg-red-600/30 text-red-200 border border-red-500/40 flex items-center gap-2 font-semibold"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-red-400 shrink-0" />
                      <span>Confirm Delete {isVoice ? "Room" : "Channel"}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setChannelMenu((cur) => (cur ? { ...cur, confirmDelete: true } : null))}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-red-500/15 text-red-300 flex items-center gap-2"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-red-400 shrink-0" />
                      <span>Delete {isVoice ? "Room" : "Channel"}</span>
                    </button>
                  )
                )}
              </>
            ) : (
              <div className="mt-1 pt-1.5 border-t border-zinc-800 px-2.5 py-1 text-[10px] text-zinc-500 flex items-center gap-1.5">
                <Shield className="w-3 h-3 shrink-0" />
                <span>Edit & permissions require Manage Group access</span>
              </div>
            )}
          </div>
        );
      })()}

      {/* Edit Channel / Voice Room Settings Modal */}
      {editingChannel && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setEditingChannel(null)}
        >
          <form
            onSubmit={handleSaveEditChannel}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between pb-2 border-b border-zinc-800">
              <div className="flex items-center gap-2">
                {editingChannel.kind === "voice" ? (
                  <Volume2 className="w-4 h-4 text-emerald-400" />
                ) : (
                  <Hash className="w-4 h-4 text-indigo-400" />
                )}
                <h3 className="text-sm font-semibold text-zinc-100">
                  Edit {editingChannel.kind === "voice" ? "Voice Room" : "Channel"}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingChannel(null)}
                className="text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  {editingChannel.kind === "voice" ? "Room Name" : "Channel Name"}
                </label>
                <input
                  type="text"
                  required
                  value={editChName}
                  onChange={(e) => setEditChName(e.target.value)}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Topic / Description</label>
                <input
                  type="text"
                  value={editChTopic}
                  onChange={(e) => setEditChTopic(e.target.value)}
                  placeholder={editingChannel.kind === "voice" ? "Optional room purpose..." : "Optional channel topic..."}
                  className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Visibility & Access</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setEditChVis("open")}
                    className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                      editChVis === "open"
                        ? "border-indigo-500 bg-indigo-500/20 text-indigo-200"
                        : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5" /> Open to Group
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditChVis("private")}
                    className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                      editChVis === "private"
                        ? "border-amber-500 bg-amber-500/20 text-amber-200"
                        : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <Lock className="w-3.5 h-3.5" /> Private Members
                  </button>
                </div>
              </div>

              {editChVis === "private" && (
                <div className="space-y-3">
                  {sortedRoles.length > 0 && (
                    <div>
                      <p className="text-[11px] text-zinc-400 mb-1.5">Allowed Roles</p>
                      <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                        {sortedRoles.map((r) => {
                          const sel = editChRoles.includes(r.id);
                          return (
                            <button
                              key={r.id}
                              type="button"
                              onClick={() =>
                                setEditChRoles((prev) =>
                                  sel ? prev.filter((id) => id !== r.id) : [...prev, r.id]
                                )
                              }
                              style={
                                sel
                                  ? {
                                      borderColor: r.color || "#6366f1",
                                      backgroundColor: `${r.color || "#6366f1"}26`,
                                    }
                                  : undefined
                              }
                              className={`rounded-full px-2.5 py-1 text-[11px] border inline-flex items-center gap-1.5 ${
                                sel
                                  ? "text-white font-medium"
                                  : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700"
                              }`}
                            >
                              <span className="w-2 h-2 rounded-full" style={{ backgroundColor: r.color || "#6366f1" }} />
                              <span>{r.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  <div>
                    <p className="text-[11px] text-zinc-400 mb-1.5">
                      Allowed Members {loadingEditMembers ? "(loading...)" : `(${editChMembers.length} selected)`}
                    </p>
                    <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                    {allUsers
                      .filter((u) => u.id !== currentUser.id && u.is_active)
                      .map((u) => {
                        const sel = editChMembers.includes(u.id);
                        const mInfo = memberMap.get(u.id);
                        return (
                          <button
                            key={u.id}
                            type="button"
                            onClick={() =>
                              setEditChMembers((prev) =>
                                sel ? prev.filter((id) => id !== u.id) : [...prev, u.id]
                              )
                            }
                            className={`rounded-full px-2.5 py-1 text-[11px] border inline-flex items-center gap-1.5 ${
                              sel
                                ? "border-amber-500 bg-amber-500/20 text-amber-100"
                                : "border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700"
                            }`}
                          >
                            <RoleIdentityIcon
                              roleName={mInfo?.role_name}
                              rolePosition={mInfo?.role_position}
                              isOrgOwner={u.is_org_owner}
                              className="w-3 h-3"
                            />
                            <span>{u.display_name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-zinc-800">
              {!(editingChannel.kind === "text" && textChannels.filter((c) => c.kind === "text").length <= 1) ? (
                <button
                  type="button"
                  onClick={() => {
                    const ch = editingChannel;
                    setEditingChannel(null);
                    void handleDeleteChannel(ch);
                  }}
                  className="inline-flex items-center gap-1 text-xs text-red-400 hover:text-red-300"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete
                </button>
              ) : (
                <span className="text-[11px] text-zinc-500">Primary text channel</span>
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingChannel(null)}
                  className="px-3 py-1.5 text-xs text-zinc-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEditCh || !editChName.trim()}
                  className="rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-4 py-1.5 text-xs font-medium text-white"
                >
                  {savingEditCh ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Floating Discord-Style Pre-Entry Voice Room Hover Preview Card */}
      {voicePreview && (() => {
        const vc =
          voiceChannels.find((item) => item.id === voicePreview.channel.id) || voicePreview.channel;
        const roster = vc.voice_participants || [];
        const isCurrent = activeVoiceChannelId === vc.id;
        const camCount = roster.filter((p) => p.camera_on).length;
        const screenCount = roster.filter((p) => p.screen_on).length;
        const speakingCount = roster.filter((p) => !p.mic_muted && speakingUserIds.includes(p.user_id)).length;
        return (
          <div
            onMouseEnter={() => {
              if (voicePreviewCloseRef.current) {
                clearTimeout(voicePreviewCloseRef.current);
                voicePreviewCloseRef.current = null;
              }
            }}
            onMouseLeave={scheduleCloseVoicePreview}
            style={{ top: voicePreview.top, left: voicePreview.left }}
            role="dialog"
            aria-label={`Voice room ${vc.name} preview`}
            className="hidden md:flex fixed z-40 w-72 flex-col rounded-2xl border border-zinc-700/90 bg-zinc-900/95 backdrop-blur-md p-3.5 shadow-2xl shadow-black/60 space-y-3"
          >
            <div className="flex items-start justify-between gap-2 border-b border-zinc-800 pb-2.5">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <Volume2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <h4 className="text-xs font-semibold text-zinc-100 truncate">{vc.name}</h4>
                  {vc.visibility === "private" && (
                    <Lock className="w-3 h-3 text-amber-400 shrink-0" />
                  )}
                </div>
                <p className="text-[11px] text-zinc-400 mt-0.5 truncate">
                  {vc.topic || (vc.visibility === "private" ? "Private Voice & Video Room" : "Drop-in Voice & Video Room")}
                </p>
              </div>
              <span
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold shrink-0 bg-zinc-800 text-zinc-200 border border-zinc-700"
              >
                <Users className="w-3 h-3" />
                {roster.length} {roster.length === 1 ? "caller" : "callers"}
              </span>
            </div>

            {roster.length > 0 ? (
              <>
                <div className="flex flex-wrap gap-1.5 text-[10px]">
                  {speakingCount > 0 && (
                    <span className="rounded-md bg-cyan-500/15 border border-cyan-500/35 px-1.5 py-0.5 text-cyan-200">
                      {speakingCount} speaking
                    </span>
                  )}
                  {camCount > 0 && (
                    <span className="rounded-md bg-indigo-500/15 border border-indigo-500/30 px-1.5 py-0.5 text-indigo-200">
                      {camCount} camera on
                    </span>
                  )}
                  {screenCount > 0 && (
                    <span className="rounded-md bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.5 text-amber-200">
                      {screenCount} sharing screen
                    </span>
                  )}
                </div>
                <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
                  {roster.map((p) => (
                    <VoiceRosterParticipantRow
                      key={p.user_id}
                      participant={p}
                      memberInfo={memberMap.get(p.user_id)}
                      userInfo={userMap.get(p.user_id)}
                      isSpeaking={!p.mic_muted && speakingUserIds.includes(p.user_id)}
                      spectraBands={speakingSpectra[p.user_id]}
                      showRoleBadgeBelow
                    />
                  ))}
                </div>
              </>
            ) : (
              <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-950/50 px-3 py-4 text-center text-[11px] text-zinc-400">
                No one is in this room yet. Click below to start the call.
              </div>
            )}

            <button
              type="button"
              disabled={!canVoiceConnect}
              onClick={() => {
                setVoicePreview(null);
                onJoinVoice(vc);
              }}
              className={`w-full rounded-xl py-2 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                isCurrent
                  ? "bg-emerald-600/20 text-emerald-200 border border-emerald-500/40"
                  : "bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-40"
              }`}
            >
              {isCurrent ? "Currently Connected" : roster.length > 0 ? `Join ${roster.length} Caller(s)` : "Enter Voice Room"}
            </button>
          </div>
        );
      })()}
    </div>
  );
}
