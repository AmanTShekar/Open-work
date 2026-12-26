"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  Bell,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  Film,
  Eye,
  GitBranch,
  Globe,
  Kanban,
  ListTodo,
  Lock,
  LogOut,
  Menu,
  MessageCircle,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  X,
  Zap,
} from "lucide-react";
import { api, buildWebSocketURL, tryRefreshSession } from "@/lib/api";
import { getFastCache, getFastCacheSync, setFastCache } from "@/lib/fastCache";
import { resolveDMPreviewReceipt } from "@/lib/dmReadReceipts";
import { isNotionTaskItem } from "@/lib/notionTasks";
import { getSearchKindMeta, parseSnippetHighlights } from "@/lib/searchUtils";
import { usePresenceAutomation } from "@/hooks/usePresenceAutomation";
import { useResizableWidth } from "@/hooks/useResizableWidth";
import { SplitResizeHandle } from "./SplitResizeHandle";
import { pickCollaboratorColor, type PageEditorPresence } from "./PagePresenceBar";
import { buildGroupedMemberRoster } from "@/lib/presenceMembers";
import {
  formatStatusSourceLabel,
  getContrastTextHex,
  mergePresenceSettings,
} from "@/lib/presenceEngine";
import { ActiveMembersList } from "./ActiveMembersList";
import { AppInstallModal, AppInstallTrigger } from "./AppInstallPrompt";
import { CustomSelect } from "./CustomSelect";
import { DocCreateModal, type DocCreateRequest } from "./DocCreateModal";
import { RoleBadge, RoleIdentityIcon } from "./IdentityBadges";
import { OpenWorkLogo } from "./OpenWorkLogo";
import { OpenWorkStatusScreen } from "./OpenWorkStatusScreen";
import { PageIcon } from "./PageIcon";
import {
  PersonalizedAvatar,
  StatusIndicatorGlyph,
  UserProfileCardModal,
  formatSpecialTag,
  getStatusMeta,
} from "./UserProfileUI";
import {
  hasPerm,
  PERM,
  type ChannelDTO,
  type MemberDTO,
  type NotificationDTO,
  type OrganizationDTO,
  type PageDTO,
  type PermissionDef,
  type RoleDTO,
  type SearchResultDTO,
  type TaskDTO,
  type UserSummary,
  type UserWorkspaceStateDTO,
  type WorkGroupSummary,
} from "@/lib/types";
import { MediaGallerySkeleton, WorkspaceModuleSkeleton } from "./MediaSkeletons";

const TabLoader = () => <WorkspaceModuleSkeleton />;

const loadTaskHubMod = () => import("./TaskHub");
const loadNotionEditorMod = () => import("./NotionEditor");
const loadSpreadsheetMod = () => import("./SpreadsheetEditor");
const loadMediaHubMod = () => import("./MediaHub");
const loadChatHubMod = () => import("./ChatHub");
const loadVoiceRoomMod = () => import("./VoiceRoomPanel");
const loadGitHubPanelMod = () => import("./GitHubPanel");
const loadRoleManagerMod = () => import("./RoleManager");
const loadOrgAdminPanelMod = () => import("./OrgAdminPanel");
const loadInviteModalMod = () => import("./InviteModal");
const loadAutomationHubMod = () => import("./AutomationHub");

function prefetchWorkspaceModules() {
  if (typeof window === "undefined") return;
  const loaders = [
    loadChatHubMod,
    loadTaskHubMod,
    loadNotionEditorMod,
    loadMediaHubMod,
    loadGitHubPanelMod,
    loadSpreadsheetMod,
    loadRoleManagerMod,
    loadAutomationHubMod,
    loadVoiceRoomMod,
  ];
  let idx = 0;
  const pump = () => {
    if (idx >= loaders.length) return;
    const load = loaders[idx++];
    void load()
      .catch(() => {})
      .finally(() => {
        scheduleNext();
      });
  };
  const scheduleNext = () => {
    const ric = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
      .requestIdleCallback;
    if (ric) {
      ric(pump, { timeout: 1800 });
    } else {
      window.setTimeout(pump, 180);
    }
  };
  window.setTimeout(scheduleNext, 900);
}

const NotionEditor = dynamic(() => loadNotionEditorMod().then((m) => m.NotionEditor), { ssr: false, loading: TabLoader });
const TrashPagesView = dynamic(() => loadNotionEditorMod().then((m) => m.TrashPagesView), { ssr: false, loading: TabLoader });
const SpreadsheetEditor = dynamic(() => loadSpreadsheetMod().then((m) => m.SpreadsheetEditor), { ssr: false, loading: TabLoader });
const MediaHub = dynamic(() => loadMediaHubMod().then((m) => m.MediaHub), {
  ssr: false,
  loading: () => <MediaGallerySkeleton />,
});
const TaskHub = dynamic(() => loadTaskHubMod().then((m) => m.TaskHub), { ssr: false, loading: TabLoader });
const ChatHub = dynamic(() => loadChatHubMod().then((m) => m.ChatHub), { ssr: false, loading: TabLoader });
const VoiceRoomPanel = dynamic(() => loadVoiceRoomMod().then((m) => m.VoiceRoomPanel), { ssr: false });
const GitHubPanel = dynamic(() => loadGitHubPanelMod().then((m) => m.GitHubPanel), { ssr: false, loading: TabLoader });
const RoleManager = dynamic(() => loadRoleManagerMod().then((m) => m.RoleManager), { ssr: false, loading: TabLoader });
const OrgAdminPanel = dynamic(() => loadOrgAdminPanelMod().then((m) => m.OrgAdminPanel), { ssr: false, loading: TabLoader });
const InviteModal = dynamic(() => loadInviteModalMod().then((m) => m.InviteModal), { ssr: false });
const AutomationHub = dynamic(() => loadAutomationHubMod().then((m) => m.AutomationHub), { ssr: false, loading: TabLoader });
const SecurityModal = dynamic(() => import("./SecurityModal").then((m) => m.SecurityModal), { ssr: false });
const DMFloatPopup = dynamic(() => import("./DMFloatPopup").then((m) => m.DMFloatPopup), { ssr: false });
const WorkspaceSideChat = dynamic(() => import("./WorkspaceSideChat").then((m) => m.WorkspaceSideChat), { ssr: false });
const QuickStatusPopover = dynamic(
  () => import("./QuickStatusPopover").then((m) => m.QuickStatusPopover),
  { ssr: false }
);

interface WorkspaceShellProps {
  user: UserSummary;
  initialTwoFA: boolean;
  onLogout: () => void;
}

type MainTab = "chat" | "dm" | "doc" | "tasks" | "jira" | "media" | "git" | "automations" | "roles" | "trash" | "admin";

function readCachedLocalState(userId: string): Partial<UserWorkspaceStateDTO> | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(`nexus_ws_state_${userId}`);
    if (!raw) return null;
    return JSON.parse(raw) as Partial<UserWorkspaceStateDTO>;
  } catch {
    return null;
  }
}

export function WorkspaceShell({ user: initialUser, initialTwoFA, onLogout }: WorkspaceShellProps) {
  const [user, setUser] = useState<UserSummary>(initialUser);
  const [twoFA, setTwoFA] = useState<boolean>(initialTwoFA);
  const [allUsers, setAllUsers] = useState<UserSummary[]>([]);
  const [groups, setGroups] = useState<WorkGroupSummary[]>([]);
  const [permCatalog, setPermCatalog] = useState<PermissionDef[]>([]);
  const [organization, setOrganization] = useState<OrganizationDTO | null>(null);
  const [hasOrganization, setHasOrganization] = useState<boolean>(true);
  const [smtpConfigured, setSmtpConfigured] = useState<boolean>(false);
  const [showInviteModal, setShowInviteModal] = useState<boolean>(false);
  const [verifyOtpInput, setVerifyOtpInput] = useState<string>("");
  const [verifyOtpSent, setVerifyOtpSent] = useState<boolean>(false);
  const [verifyOtpBusy, setVerifyOtpBusy] = useState<boolean>(false);
  const [verifyOtpMsg, setVerifyOtpMsg] = useState<string>("");
  const [dms, setDms] = useState<ChannelDTO[]>([]);
  const [activeGroupId, setActiveGroupId] = useState<string>(() => {
    const cached = readCachedLocalState(initialUser.id);
    return cached?.last_group_id || "";
  });
  const [pages, setPages] = useState<PageDTO[]>([]);
  const [activePage, setActivePage] = useState<PageDTO | null>(null);
  const [tasks, setTasks] = useState<TaskDTO[]>([]);
  const [groupRoles, setGroupRoles] = useState<RoleDTO[]>([]);
  const [groupMembers, setGroupMembers] = useState<MemberDTO[]>([]);
  const [groupChannels, setGroupChannels] = useState<ChannelDTO[]>([]);
  const [notifications, setNotifications] = useState<NotificationDTO[]>([]);
  const [startupMode, setStartupMode] = useState<"last_visited" | "public_chat">(() => {
    const cached = readCachedLocalState(initialUser.id);
    return cached?.startup_mode === "public_chat" ? "public_chat" : "last_visited";
  });
  const [tab, setTab] = useState<MainTab>(() => {
    const cached = readCachedLocalState(initialUser.id);
    if (cached?.startup_mode === "public_chat") return "chat";
    const t = cached?.last_tab as MainTab | undefined;
    const valid: MainTab[] = ["chat", "dm", "doc", "tasks", "jira", "media", "git", "automations", "roles", "trash", "admin"];
    return t && valid.includes(t) ? t : "chat";
  });
  const [selectedChatChannelId, setSelectedChatChannelId] = useState<string>(() => {
    const cached = readCachedLocalState(initialUser.id);
    return cached?.last_channel_id || "";
  });
  const channelByGroupRef = useRef<Record<string, string>>((() => {
    const cached = readCachedLocalState(initialUser.id);
    return cached?.channel_by_group || {};
  })());
  const stateHydratedRef = useRef(false);
  const preferredPageIdRef = useRef<string>(readCachedLocalState(initialUser.id)?.last_page_id || "");
  const [mediaTaskFilter, setMediaTaskFilter] = useState<string>("");
  const [activeVoiceChannel, setActiveVoiceChannel] = useState<ChannelDTO | null>(null);
  const [voiceRetrySignal, setVoiceRetrySignal] = useState(0);
  const [speakingUserIds, setSpeakingUserIds] = useState<string[]>([]);
  const [speakingSpectra, setSpeakingSpectra] = useState<Record<string, number[]>>({});
  const activeVoiceChannelRef = useRef<ChannelDTO | null>(null);
  const voiceStatusRef = useRef<"connecting" | "connected" | "error">("connecting");
  useEffect(() => {
    activeVoiceChannelRef.current = activeVoiceChannel;
  }, [activeVoiceChannel]);
  const handleJoinVoice = useCallback((ch: ChannelDTO) => {
    if (activeVoiceChannelRef.current?.id === ch.id) {
      if (voiceStatusRef.current === "error") {
        setVoiceRetrySignal((n) => n + 1);
      }
      return;
    }
    voiceStatusRef.current = "connecting";
    setVoiceRetrySignal(0);
    setActiveVoiceChannel(ch);
  }, []);
  const handleVoiceStatusChange = useCallback((st: "connecting" | "connected" | "error") => {
    voiceStatusRef.current = st;
  }, []);
  const handleVoiceDisconnected = useCallback(() => {
    voiceStatusRef.current = "connecting";
    setSpeakingUserIds([]);
    setSpeakingSpectra({});
    setActiveVoiceChannel(null);
  }, []);
  const handleSelfUserUpdated = useCallback((updated: UserSummary) => {
    setUser(updated);
    setAllUsers((prev) =>
      prev.some((x) => x.id === updated.id)
        ? prev.map((x) => (x.id === updated.id ? updated : x))
        : [...prev, updated]
    );
  }, []);
  const wsRef = useRef<WebSocket | null>(null);
  const subscribedChannelsRef = useRef<Set<string>>(new Set());
  const lastTypingSentRef = useRef<number>(0);
  const [lastWsEvent, setLastWsEvent] = useState<{ type: string; channel_id?: string; payload?: unknown; seq: number } | null>(null);
  const lastHandledWsSeqRef = useRef<number>(0);
  const [dmTypingUsers, setDmTypingUsers] = useState<Record<string, number>>({});
  const [pagePresence, setPagePresence] = useState<Record<string, PageEditorPresence[]>>({});
  const [remotePageUpdate, setRemotePageUpdate] = useState<{
    page_id: string;
    updated_at: string;
    editor_id: string;
    editor_name: string;
    reason?: string;
    seq: number;
  } | null>(null);
  const activePresencePageRef = useRef<string>("");
  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(new Set());
  const [popupDmChannelId, setPopupDmChannelId] = useState<string>("");
  const [popupDmMinimized, setPopupDmMinimized] = useState<boolean>(false);
  const [dmToast, setDmToast] = useState<{
    channelId: string;
    authorId?: string | null;
    authorName: string;
    body: string;
    createdAt: string;
  } | null>(null);
  const [showRightSideChat, setShowRightSideChat] = useState<boolean>(false);

  const [showNewGroup, setShowNewGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupVis, setNewGroupVis] = useState<"open" | "private">("open");
  const [newGroupPack, setNewGroupPack] = useState<"" | "engineering" | "creative">("");

  const [showGroupSettings, setShowGroupSettings] = useState(false);
  const [editGroupName, setEditGroupName] = useState("");
  const [editGroupDesc, setEditGroupDesc] = useState("");
  const [editGroupVis, setEditGroupVis] = useState<"open" | "private">("open");

  const [showNotifications, setShowNotifications] = useState(false);
  const [browserPushPerm, setBrowserPushPerm] = useState<string>("default");
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [sharedDraftText, setSharedDraftText] = useState("");
  const [showSecurity, setShowSecurity] = useState(false);
  const [mobileViewportHeight, setMobileViewportHeight] = useState<number | null>(null);
  const [mobileKeyboardOpen, setMobileKeyboardOpen] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let blurTimer: number | null = null;
    const updateViewport = () => {
      if (window.innerWidth >= 768) {
        setMobileViewportHeight(null);
        setMobileKeyboardOpen(false);
        return;
      }
      const vv = window.visualViewport;
      if (!vv) {
        setMobileViewportHeight(null);
        return;
      }
      const kbOpen = vv.height < window.innerHeight * 0.78;
      setMobileKeyboardOpen(kbOpen);
      setMobileViewportHeight(kbOpen ? Math.round(vv.height) : null);
    };
    const onFocusIn = (e: FocusEvent) => {
      if (window.innerWidth >= 768) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable) &&
        (t as HTMLInputElement).type !== "checkbox" &&
        (t as HTMLInputElement).type !== "radio"
      ) {
        if (blurTimer !== null) window.clearTimeout(blurTimer);
        setMobileKeyboardOpen(true);
        window.setTimeout(updateViewport, 120);
      }
    };
    const onFocusOut = () => {
      if (window.innerWidth >= 768) return;
      if (blurTimer !== null) window.clearTimeout(blurTimer);
      blurTimer = window.setTimeout(() => {
        const ae = document.activeElement as HTMLElement | null;
        const stillInput =
          ae &&
          (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.isContentEditable);
        if (!stillInput) {
          setMobileKeyboardOpen(false);
          setMobileViewportHeight(null);
        } else {
          updateViewport();
        }
      }, 90);
    };
    updateViewport();
    const vv = window.visualViewport;
    vv?.addEventListener("resize", updateViewport);
    window.addEventListener("resize", updateViewport);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      if (blurTimer !== null) window.clearTimeout(blurTimer);
      vv?.removeEventListener("resize", updateViewport);
      window.removeEventListener("resize", updateViewport);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const viewParam = params.get("view");
    const shareParts = [params.get("share_title"), params.get("share_text"), params.get("share_url")]
      .map((s) => (s || "").trim())
      .filter(Boolean);
    let mutated = false;
    if (viewParam) {
      if (viewParam === "chat") setTab("chat");
      else if (viewParam === "tasks") setTab("tasks");
      else if (viewParam === "docs") setTab("doc");
      params.delete("view");
      mutated = true;
    }
    if (shareParts.length > 0) {
      setSharedDraftText(shareParts.join(" — "));
      setTab("chat");
      params.delete("share_title");
      params.delete("share_text");
      params.delete("share_url");
      mutated = true;
    }
    if (mutated) {
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
      window.history.replaceState({}, "", nextUrl);
    }
  }, []);

  useEffect(() => {
    if (typeof navigator === "undefined") return;
    const nav = navigator as Navigator & {
      setAppBadge?: (count?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    const totalBadge =
      dms.reduce((sum, d) => sum + (d.unread_count || 0), 0) +
      notifications.filter((n) => !n.read_at).length;
    if (totalBadge > 0 && typeof nav.setAppBadge === "function") {
      void nav.setAppBadge(totalBadge).catch(() => {});
    } else if (totalBadge === 0 && typeof nav.clearAppBadge === "function") {
      void nav.clearAppBadge().catch(() => {});
    }
  }, [dms, notifications]);
  const [securityModalTab, setSecurityModalTab] = useState<"profile" | "appearance" | "editor" | "security">("profile");
  const [showStatusPopover, setShowStatusPopover] = useState(false);
  const [showActiveRosterPopover, setShowActiveRosterPopover] = useState(false);
  const [collapsedSidebar, setCollapsedSidebar] = useState(false);
  const leftSidebarResize = useResizableWidth({
    storageKey: "ow_left_sidebar_w",
    defaultWidth: 284,
    minWidth: 220,
    maxWidth: 440,
    edge: "right",
  });
  const [collapsedSections, setCollapsedSections] = useState<{
    dm: boolean;
    groups: boolean;
    workspace: boolean;
    docs: boolean;
  }>({ dm: false, groups: false, workspace: false, docs: false });
  const [previewRoleId, setPreviewRoleId] = useState<string | null>(null);
  const statusTriggerRef = useRef<HTMLButtonElement>(null);
  const [inspectUserId, setInspectUserId] = useState<string>("");
  const [docCreateModal, setDocCreateModal] = useState<{
    open: boolean;
    parentId: string | null;
    filter: "all" | "doc" | "sheet";
    templateId: string;
  }>({ open: false, parentId: null, filter: "all", templateId: "blank-doc" });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [paletteKind, setPaletteKind] = useState<string>("");
  const [paletteSearching, setPaletteSearching] = useState(false);
  const [paletteIndex, setPaletteIndex] = useState(0);
  const [searchResults, setSearchResults] = useState<SearchResultDTO[]>([]);
  const [chatJumpRequest, setChatJumpRequest] = useState<{
    channelId?: string;
    messageId: string;
    seq: number;
  } | null>(null);
  const [taskFocusRequest, setTaskFocusRequest] = useState<{
    issueId: string;
    seq: number;
  } | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(true);
  const [workspaceError, setWorkspaceError] = useState("");
  const [isOnline, setIsOnline] = useState(true);
  const [redirectNotice, setRedirectNotice] = useState<{
    kind: "redirect" | "error";
    text: string;
  } | null>(null);
  const wsNetLoadedRef = useRef(false);
  const groupLoadSeqRef = useRef(0);
  const openPageSeqRef = useRef(0);
  const loadGroupDataRef = useRef<(groupId: string, preferredPageId?: string) => Promise<void>>(async () => {});

  async function loadWorkspace() {
    setWorkspaceError("");
    try {
      const [wgRes, uRes, nRes, dmRes, stRes, orgRes] = await Promise.all([
        api.listWorkGroups(),
        api.listUsers(),
        api.listNotifications(),
        api.listDMs().catch(() => ({ dms: [] as ChannelDTO[], online_user_ids: [] as string[] })),
        api.getWorkspaceState().catch(() => ({ state: null as UserWorkspaceStateDTO | null, cache: "err" })),
        api.getOrganization().catch(() => ({ has_organization: true, organization: null as OrganizationDTO | null, smtp_configured: false })),
      ]);
      wsNetLoadedRef.current = true;
      setGroups(wgRes.work_groups);
      setPermCatalog(wgRes.permission_catalog);
      setAllUsers(uRes.users);
      setNotifications(nRes.notifications);
      setDms(dmRes.dms);
      setOrganization(orgRes.organization);
      setHasOrganization(orgRes.has_organization);
      setSmtpConfigured(orgRes.smtp_configured);
      if (dmRes.online_user_ids && dmRes.online_user_ids.length > 0) {
        setOnlineUserIds(new Set(dmRes.online_user_ids));
      }

      setFastCache(`ws:${user.id}`, {
        groups: wgRes.work_groups,
        permCatalog: wgRes.permission_catalog,
        users: uRes.users,
        notifications: nRes.notifications,
        dms: dmRes.dms,
        organization: orgRes.organization,
        hasOrganization: orgRes.has_organization,
        smtpConfigured: orgRes.smtp_configured,
      });

      const saved = stRes.state;
      if (saved && !stateHydratedRef.current) {
        const mode = saved.startup_mode === "public_chat" ? "public_chat" : "last_visited";
        setStartupMode(mode);
        channelByGroupRef.current = saved.channel_by_group || {};
        preferredPageIdRef.current = saved.last_page_id || "";

        const validGroup =
          saved.last_group_id && wgRes.work_groups.some((g) => g.id === saved.last_group_id)
            ? saved.last_group_id
            : wgRes.work_groups[0]?.id || "";
        setActiveGroupId(validGroup);

        const validTabs: MainTab[] = ["chat", "dm", "doc", "tasks", "jira", "media", "git", "automations", "roles", "trash", "admin"];
        const resolvedTab: MainTab =
          mode === "public_chat"
            ? "chat"
            : validTabs.includes(saved.last_tab as MainTab)
              ? (saved.last_tab as MainTab)
              : "chat";
        if (resolvedTab === "admin" && !user.is_org_owner) {
          setTab("chat");
        } else {
          setTab(resolvedTab);
        }

        if (resolvedTab === "dm") {
          setSelectedChatChannelId(saved.last_channel_id || dmRes.dms[0]?.id || "");
        } else if (mode === "last_visited" && validGroup) {
          setSelectedChatChannelId(
            channelByGroupRef.current[validGroup] || saved.last_channel_id || ""
          );
        } else {
          setSelectedChatChannelId("");
        }
        stateHydratedRef.current = true;
      } else if (!activeGroupId && wgRes.work_groups.length > 0) {
        setActiveGroupId(wgRes.work_groups[0].id);
        stateHydratedRef.current = true;
      } else {
        stateHydratedRef.current = true;
      }
    } catch (err) {
      setWorkspaceError(
        err instanceof Error ? err.message : "Failed to load workspace data from server."
      );
      throw err;
    } finally {
      setWorkspaceLoading(false);
    }
  }

  async function loadGroupData(groupId: string, preferredPageId?: string) {
    if (!groupId) return;
    const seq = ++groupLoadSeqRef.current;

    type CachedGroupSnap = {
      pages: PageDTO[];
      tasks: TaskDTO[];
      roles: RoleDTO[];
      members: MemberDTO[];
      channels: ChannelDTO[];
    };

    const applyCachedSnap = (snap: CachedGroupSnap) => {
      if (groupLoadSeqRef.current !== seq) return;
      setPages(snap.pages);
      setTasks(snap.tasks);
      setGroupRoles(snap.roles);
      setGroupMembers(snap.members);
      setGroupChannels(snap.channels);
      const cachedTargetPageId =
        preferredPageId ||
        (preferredPageIdRef.current && snap.pages.some((p) => p.id === preferredPageIdRef.current)
          ? preferredPageIdRef.current
          : snap.pages[0]?.id);
      if (cachedTargetPageId) {
        const cachedPage = getFastCacheSync<PageDTO>(`page:${user.id}:${cachedTargetPageId}`);
        if (cachedPage) setActivePage(cachedPage);
      }
    };

    const syncSnap = getFastCacheSync<CachedGroupSnap>(`grp:${user.id}:${groupId}`);
    if (syncSnap) {
      applyCachedSnap(syncSnap);
    } else {
      void getFastCache<CachedGroupSnap>(`grp:${user.id}:${groupId}`).then((asyncSnap) => {
        if (asyncSnap && groupLoadSeqRef.current === seq) {
          applyCachedSnap(asyncSnap);
        }
      });
    }

    const [pRes, tRes, rRes, mRes, chRes] = await Promise.allSettled([
      api.listPages(groupId),
      api.listTasks(groupId),
      api.listRoles(groupId),
      api.listMembers(groupId),
      api.listChannels(groupId),
    ]);
    if (groupLoadSeqRef.current !== seq) return;

    const loadedPages = pRes.status === "fulfilled" ? pRes.value.pages : [];
    const loadedTasks = tRes.status === "fulfilled" ? tRes.value.tasks : [];
    const loadedRoles = rRes.status === "fulfilled" ? rRes.value.roles : [];
    const loadedMembers = mRes.status === "fulfilled" ? mRes.value.members : [];
    const loadedChannels = chRes.status === "fulfilled" ? chRes.value.channels : [];
    setPages(loadedPages);
    setTasks(loadedTasks);
    setGroupRoles(loadedRoles);
    setGroupMembers(loadedMembers);
    setGroupChannels(loadedChannels);
    if (chRes.status === "fulfilled" && chRes.value.online_user_ids?.length > 0) {
      setOnlineUserIds(new Set(chRes.value.online_user_ids));
    }

    setFastCache(`grp:${user.id}:${groupId}`, {
      pages: loadedPages,
      tasks: loadedTasks,
      roles: loadedRoles,
      members: loadedMembers,
      channels: loadedChannels,
    });

    const targetPageId =
      preferredPageId ||
      (preferredPageIdRef.current && loadedPages.some((p) => p.id === preferredPageIdRef.current)
        ? preferredPageIdRef.current
        : loadedPages[0]?.id);
    if (targetPageId) {
      const cachedPage = await getFastCache<PageDTO>(`page:${user.id}:${targetPageId}`);
      if (cachedPage && groupLoadSeqRef.current === seq) {
        setActivePage(cachedPage);
      }
      try {
        const full = await api.getPage(groupId, targetPageId);
        if (groupLoadSeqRef.current === seq) {
          setActivePage(full.page);
        }
        setFastCache(`page:${user.id}:${full.page.id}`, full.page);
      } catch {
        if (!cachedPage && groupLoadSeqRef.current === seq) setActivePage(null);
      }
    } else {
      setActivePage(null);
    }
  }
  loadGroupDataRef.current = loadGroupData;

  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        setCollapsedSidebar(window.localStorage.getItem("ow_sidebar_collapsed") === "1");
        const rawSections = window.localStorage.getItem("ow_sidebar_sections");
        if (rawSections) {
          const parsed = JSON.parse(rawSections) as Partial<typeof collapsedSections>;
          setCollapsedSections((prev) => ({
            dm: Boolean(parsed.dm ?? prev.dm),
            groups: Boolean(parsed.groups ?? prev.groups),
            workspace: Boolean(parsed.workspace ?? prev.workspace),
            docs: Boolean(parsed.docs ?? prev.docs),
          }));
        }
      } catch {
        // ignore storage errors
      }
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.register("/sw.js").catch(() => {});
      }
      if ("Notification" in window) {
        setBrowserPushPerm(Notification.permission);
      }
      setIsOnline(window.navigator.onLine);

      const url = new URL(window.location.href);
      const gdriveStatus = url.searchParams.get("gdrive");
      const redirectErr = url.searchParams.get("oauth_error") || url.searchParams.get("error");
      if (gdriveStatus === "connected") {
        setRedirectNotice({
          kind: "redirect",
          text: "Google Drive connected to OpenWork. Cloud files can now be attached in Chat & Media.",
        });
        url.searchParams.delete("gdrive");
        window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
      } else if (redirectErr) {
        setRedirectNotice({
          kind: "error",
          text: redirectErr,
        });
        url.searchParams.delete("oauth_error");
        url.searchParams.delete("error");
        window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
      }
    }
    const handleOnline = () => {
      setIsOnline(true);
      loadWorkspace().catch(() => {});
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    if (typeof window !== "undefined") {
      window.addEventListener("online", handleOnline);
      window.addEventListener("offline", handleOffline);
    }

    type CachedWorkspaceSnap = {
      groups: WorkGroupSummary[];
      permCatalog: PermissionDef[];
      users: UserSummary[];
      notifications: NotificationDTO[];
      dms: ChannelDTO[];
      organization: OrganizationDTO | null;
      hasOrganization: boolean;
      smtpConfigured: boolean;
    };

    void getFastCache<CachedWorkspaceSnap>(`ws:${user.id}`).then((cached) => {
      if (!cached || wsNetLoadedRef.current) return;
      setGroups(cached.groups);
      setPermCatalog(cached.permCatalog);
      setAllUsers(cached.users);
      setNotifications(cached.notifications);
      setDms(cached.dms);
      setOrganization(cached.organization);
      setHasOrganization(cached.hasOrganization);
      setSmtpConfigured(cached.smtpConfigured);
      if (cached.groups.length > 0) {
        setWorkspaceLoading(false);
      }
    });

    loadWorkspace().catch(() => {});
    prefetchWorkspaceModules();
    // Fallback poll every 2 minutes; real-time reminders & mentions arrive immediately via WebSocket.
    const timer = setInterval(() => {
      api.listNotifications().then((r) => setNotifications(r.notifications)).catch(() => {});
    }, 120000);
    return () => {
      clearInterval(timer);
      if (typeof window !== "undefined") {
        window.removeEventListener("online", handleOnline);
        window.removeEventListener("offline", handleOffline);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep DM unread badges and previews synchronized across the entire workspace
  useEffect(() => {
    if (!lastWsEvent || lastWsEvent.seq === lastHandledWsSeqRef.current) return;
    lastHandledWsSeqRef.current = lastWsEvent.seq;
    if (lastWsEvent.type === "presence.updated" && lastWsEvent.payload) {
      const p = lastWsEvent.payload as { user_id: string; online: boolean };
      setOnlineUserIds((prev) => {
        const next = new Set(prev);
        if (p.online) next.add(p.user_id);
        else next.delete(p.user_id);
        return next;
      });
    } else if (lastWsEvent.type === "channel.created" && lastWsEvent.payload) {
      const ch = lastWsEvent.payload as ChannelDTO;
      if (ch.work_group_id === activeGroupId) {
        setGroupChannels((prev) => (prev.some((c) => c.id === ch.id) ? prev : [...prev, ch]));
      }
    } else if (lastWsEvent.type === "channel.updated" && lastWsEvent.payload) {
      const ch = lastWsEvent.payload as ChannelDTO;
      if (ch.work_group_id === activeGroupId) {
        setGroupChannels((prev) =>
          prev.some((c) => c.id === ch.id) ? prev.map((c) => (c.id === ch.id ? { ...c, ...ch } : c)) : [...prev, ch]
        );
      }
      setActiveVoiceChannel((cur) => (cur && cur.id === ch.id ? { ...cur, ...ch } : cur));
    } else if (lastWsEvent.type === "user.profile_updated" && lastWsEvent.payload) {
      const updatedUser = lastWsEvent.payload as UserSummary;
      setAllUsers((prev) =>
        prev.some((u) => u.id === updatedUser.id)
          ? prev.map((u) => (u.id === updatedUser.id ? updatedUser : u))
          : [...prev, updatedUser]
      );
      if (updatedUser.id === user.id) {
        setUser(updatedUser);
      }
    } else if (lastWsEvent.type === "channel.deleted" && lastWsEvent.payload) {
      const p = lastWsEvent.payload as { id: string; work_group_id?: string };
      setGroupChannels((prev) => prev.filter((c) => c.id !== p.id));
      if (selectedChatChannelId === p.id) {
        setSelectedChatChannelId("");
      }
      if (activeVoiceChannel?.id === p.id) {
        handleVoiceDisconnected();
      }
    } else if (lastWsEvent.type === "dm.created" && lastWsEvent.payload) {
      const dm = lastWsEvent.payload as ChannelDTO;
      setDms((prev) => (prev.some((d) => d.id === dm.id) ? prev : [dm, ...prev]));
    } else if (lastWsEvent.type === "dm.message" && lastWsEvent.payload) {
      const msg = lastWsEvent.payload as {
        channel_id: string;
        author_id: string | null;
        author_name: string;
        body: string;
        created_at: string;
      };
      const isViewingFullDM = tab === "dm" && selectedChatChannelId === msg.channel_id;
      const isViewingPopupDM = popupDmChannelId === msg.channel_id && !popupDmMinimized;
      const isViewingThisDM = isViewingFullDM || isViewingPopupDM;
      const fromSelf = msg.author_id === user.id;
      if (!isViewingThisDM && !fromSelf) {
        setDmToast({
          channelId: msg.channel_id,
          authorId: msg.author_id,
          authorName: msg.author_name || "Teammate",
          body: msg.body,
          createdAt: msg.created_at,
        });
      }
      if (msg.channel_id && msg.author_id) {
        const key = `${msg.channel_id}:${msg.author_id}`;
        setDmTypingUsers((prev) => {
          if (!prev[key]) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        });
      }
      setDms((prev) => {
        const hit = prev.find((d) => d.id === msg.channel_id);
        if (!hit) {
          api.listDMs().then((r) => setDms(r.dms)).catch(() => {});
          return prev;
        }
        const updated: ChannelDTO = {
          ...hit,
          last_message_body: msg.body,
          last_message_author: msg.author_name,
          last_message_author_id: msg.author_id || null,
          last_message_at: msg.created_at,
          unread_count: isViewingThisDM || fromSelf ? 0 : (hit.unread_count || 0) + 1,
        };
        return [updated, ...prev.filter((d) => d.id !== msg.channel_id)];
      });
    } else if (lastWsEvent.type === "dm.read" && lastWsEvent.payload) {
      const p = lastWsEvent.payload as { channel_id: string; user_id: string; last_read_at: string };
      if (p.channel_id && p.user_id && p.last_read_at) {
        setDms((prev) =>
          prev.map((d) => {
            if (d.id !== p.channel_id) return d;
            if (p.user_id === user.id) {
              return { ...d, unread_count: 0 };
            }
            const existing = d.read_receipts || [];
            const nextReceipts = existing.some((r) => r.user_id === p.user_id)
              ? existing.map((r) => (r.user_id === p.user_id ? { ...r, last_read_at: p.last_read_at } : r))
              : [...existing, { user_id: p.user_id, last_read_at: p.last_read_at }];
            return { ...d, read_receipts: nextReceipts };
          })
        );
      }
    } else if (lastWsEvent.type === "page.presence" && lastWsEvent.payload) {
      const p = lastWsEvent.payload as { page_id?: string; editors?: PageEditorPresence[] };
      if (p.page_id && Array.isArray(p.editors)) {
        setPagePresence((prev) => ({ ...prev, [p.page_id!]: p.editors! }));
      }
    } else if (lastWsEvent.type === "page.updated" && lastWsEvent.payload) {
      const p = lastWsEvent.payload as {
        page_id?: string;
        updated_at?: string;
        editor_id?: string;
        editor_name?: string;
        title?: string;
        icon?: string;
        doc_type?: "doc" | "sheet";
        reason?: string;
      };
      if (p.page_id && p.updated_at && p.editor_id && p.editor_id !== user.id) {
        setRemotePageUpdate({
          page_id: p.page_id,
          updated_at: p.updated_at,
          editor_id: p.editor_id,
          editor_name: p.editor_name || "A teammate",
          reason: p.reason,
          seq: lastWsEvent.seq,
        });
        setPages((prev) =>
          prev.map((pg) =>
            pg.id === p.page_id
              ? {
                  ...pg,
                  ...(p.title ? { title: p.title } : {}),
                  ...(p.icon ? { icon: p.icon } : {}),
                  ...(p.doc_type ? { doc_type: p.doc_type } : {}),
                  updated_at: p.updated_at!,
                }
              : pg
          )
        );
      }
    } else if (lastWsEvent.type === "dm.typing" && lastWsEvent.payload) {
      const p = lastWsEvent.payload as { channel_id: string; user_id: string; is_typing?: boolean };
      if (p.channel_id && p.user_id && p.user_id !== user.id) {
        const key = `${p.channel_id}:${p.user_id}`;
        setDmTypingUsers((prev) => {
          if (p.is_typing === false) {
            if (!prev[key]) return prev;
            const next = { ...prev };
            delete next[key];
            return next;
          }
          return { ...prev, [key]: Date.now() + 3500 };
        });
      }
    }
  }, [
    lastWsEvent,
    tab,
    selectedChatChannelId,
    popupDmChannelId,
    popupDmMinimized,
    user.id,
    activeGroupId,
    activeVoiceChannel?.id,
    handleVoiceDisconnected,
  ]);

  useEffect(() => {
    if (!dmToast) return;
    const t = setTimeout(() => setDmToast(null), 8000);
    return () => clearTimeout(t);
  }, [dmToast]);

  useEffect(() => {
    if (Object.keys(dmTypingUsers).length === 0) return;
    const timer = setInterval(() => {
      const now = Date.now();
      setDmTypingUsers((prev) => {
        const next: Record<string, number> = {};
        let changed = false;
        for (const [k, exp] of Object.entries(prev)) {
          if (exp > now) next[k] = exp;
          else changed = true;
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [dmTypingUsers]);

  // Persist user's last visited view to fast server cache + Postgres + localStorage
  useEffect(() => {
    if (!stateHydratedRef.current) return;
    const payload: UserWorkspaceStateDTO = {
      last_group_id: activeGroupId || null,
      last_tab: tab,
      last_channel_id: selectedChatChannelId || null,
      last_page_id: activePage?.id || preferredPageIdRef.current || null,
      startup_mode: startupMode,
      channel_by_group: channelByGroupRef.current,
    };
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(`nexus_ws_state_${user.id}`, JSON.stringify(payload));
      } catch {
        // ignore storage quota
      }
    }
    const timer = setTimeout(() => {
      api.saveWorkspaceState(payload).catch(() => {});
    }, 280);
    return () => clearTimeout(timer);
  }, [user.id, activeGroupId, tab, selectedChatChannelId, activePage?.id, startupMode]);

  // Push incoming WebSocket notification.created events straight into the Inbox badge & optional Desktop Push
  useEffect(() => {
    if (lastWsEvent?.type === "notification.created" && lastWsEvent.payload) {
      const notif = lastWsEvent.payload as NotificationDTO;
      setNotifications((prev) => (prev.some((n) => n.id === notif.id) ? prev : [notif, ...prev]));
      if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted" && document.hidden) {
        if ("serviceWorker" in navigator) {
          navigator.serviceWorker.ready
            .then((reg) => reg.showNotification(notif.title, { body: notif.body, icon: "/icon.svg" }))
            .catch(() => new Notification(notif.title, { body: notif.body }));
        } else {
          new Notification(notif.title, { body: notif.body });
        }
      }
    }
  }, [lastWsEvent]);

  // Persistent WebSocket connection with automatic reconnect for chat, typing, presence & voice rosters
  useEffect(() => {
    let closed = false;
    let seq = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    function connectWS() {
      if (closed) return;
      const ws = new WebSocket(buildWebSocketURL());
      wsRef.current = ws;
      ws.onopen = () => {
        subscribedChannelsRef.current.forEach((chId) => {
          ws.send(JSON.stringify({ action: "subscribe", channel_id: chId }));
        });
        if (activePresencePageRef.current) {
          ws.send(
            JSON.stringify({
              action: "page_join",
              page_id: activePresencePageRef.current,
              editing: false,
              color: pickCollaboratorColor(user.id),
            })
          );
        }
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data) as { type: string; channel_id?: string; payload?: unknown };
          seq += 1;
          setLastWsEvent({ ...msg, seq });
        } catch {
          // ignore malformed packet
        }
      };
      ws.onclose = () => {
        if (!closed) {
          retryTimer = setTimeout(async () => {
            await tryRefreshSession().catch(() => {});
            connectWS();
          }, 3000);
        }
      };
    }

    connectWS();
    return () => {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      wsRef.current?.close();
    };
  }, [user.id]);

  const sendPagePresenceWS = useCallback(
    (
      action: "page_join" | "page_update" | "page_leave",
      pageId: string,
      opts?: { editing?: boolean; section?: string }
    ) => {
      if (!pageId) return;
      if (action === "page_join") activePresencePageRef.current = pageId;
      else if (action === "page_leave" && activePresencePageRef.current === pageId) {
        activePresencePageRef.current = "";
      }
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            action,
            page_id: pageId,
            editing: Boolean(opts?.editing),
            section: opts?.section || "",
            color: pickCollaboratorColor(user.id),
          })
        );
      }
    },
    [user.id]
  );

  const subscribeChannelWS = useCallback((channelId: string) => {
    if (!channelId) return;
    subscribedChannelsRef.current.add(channelId);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ action: "subscribe", channel_id: channelId }));
    }
  }, []);

  const lastTypingChannelRef = useRef<string>("");

  const sendTypingWS = useCallback((channelId: string) => {
    if (!channelId) return;
    const now = Date.now();
    if (lastTypingChannelRef.current === channelId && now - lastTypingSentRef.current < 1400) return;
    lastTypingChannelRef.current = channelId;
    lastTypingSentRef.current = now;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ action: "typing", channel_id: channelId }));
    }
  }, []);

  const stopTypingWS = useCallback((channelId: string) => {
    if (!channelId) return;
    if (lastTypingChannelRef.current === channelId) {
      lastTypingSentRef.current = 0;
    }
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ action: "stop_typing", channel_id: channelId }));
    }
  }, []);

  useEffect(() => {
    if (activeGroupId) {
      setMediaTaskFilter("");
      setPreviewRoleId(null);
      setDocCreateModal((prev) => (prev.open ? { ...prev, open: false } : prev));
      loadGroupDataRef.current(activeGroupId).catch(() => {});
    }
  }, [activeGroupId]);

  function toggleSidebarCollapsed() {
    setCollapsedSidebar((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("ow_sidebar_collapsed", next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }

  function toggleSidebarSection(key: "dm" | "groups" | "workspace" | "docs") {
    setCollapsedSections((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        window.localStorage.setItem("ow_sidebar_sections", JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShowPalette((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        toggleSidebarCollapsed();
      } else if (e.key === "Escape") {
        setShowPalette(false);
        setShowNotifications(false);
        setShowActiveRosterPopover(false);
        setMobileMenuOpen(false);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Debounced global Ctrl+K full-text search across messages, docs, spreadsheets, issues, files, people, and repos
  useEffect(() => {
    if (!showPalette) return;
    const q = paletteQuery.trim();
    if (!q) {
      setSearchResults([]);
      setPaletteSearching(false);
      setPaletteIndex(0);
      return;
    }
    let cancelled = false;
    setPaletteSearching(true);
    const t = setTimeout(() => {
      api
        .search(q, paletteKind || undefined)
        .then((r) => {
          if (!cancelled) {
            setSearchResults(r.results);
            setPaletteIndex(0);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setPaletteSearching(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [paletteQuery, paletteKind, showPalette]);

  const activeGroup = groups.find((g) => g.id === activeGroupId);
  const perms = activeGroup?.effective_permissions ?? 0;
  const realCanManageRoles = hasPerm(perms, PERM.MANAGE_ROLES, user.is_org_owner);
  const realCanAdminGroup = hasPerm(perms, PERM.ADMINISTRATOR, user.is_org_owner);
  const previewRole =
    previewRoleId && (realCanManageRoles || realCanAdminGroup || user.is_org_owner)
      ? groupRoles.find((r) => r.id === previewRoleId) || null
      : null;
  const effectivePerms = previewRole ? previewRole.permissions : perms;
  const effectiveIsOwner = previewRole ? false : user.is_org_owner;

  const canViewGroup = hasPerm(effectivePerms, PERM.VIEW_GROUP, effectiveIsOwner);
  const canManageGroup = hasPerm(effectivePerms, PERM.MANAGE_GROUP, effectiveIsOwner);
  const canAdminGroup = hasPerm(effectivePerms, PERM.ADMINISTRATOR, effectiveIsOwner);
  const canViewDocs = hasPerm(effectivePerms, PERM.VIEW_DOCS, effectiveIsOwner);
  const canEditDocs = canViewDocs && hasPerm(effectivePerms, PERM.EDIT_DOCS, effectiveIsOwner);
  const canViewTasks = hasPerm(effectivePerms, PERM.VIEW_TASKS, effectiveIsOwner);
  const canManageTasks = canViewTasks && hasPerm(effectivePerms, PERM.MANAGE_TASKS, effectiveIsOwner);
  const canViewJira = hasPerm(effectivePerms, PERM.VIEW_JIRA, effectiveIsOwner);
  const canManageJira = canViewJira && hasPerm(effectivePerms, PERM.MANAGE_JIRA, effectiveIsOwner);
  const canViewAssets = hasPerm(effectivePerms, PERM.VIEW_ASSETS, effectiveIsOwner);
  const canAttachFiles = hasPerm(effectivePerms, PERM.ATTACH_FILES, effectiveIsOwner);
  const canEditAssets = hasPerm(effectivePerms, PERM.EDIT_ASSETS, effectiveIsOwner);
  const canViewMedia = canViewAssets || canAttachFiles || canEditAssets;
  const canSendMessages = hasPerm(effectivePerms, PERM.SEND_MESSAGES, effectiveIsOwner);
  const myGroupMember = groupMembers.find((m) => m.user_id === user.id);
  const myRoleName = previewRole?.name || activeGroup?.role_name || myGroupMember?.role_name || "";
  const myRoleColor = previewRole?.color || activeGroup?.role_color || myGroupMember?.role_color || "#6366f1";
  const myRolePosition = previewRole?.position ?? activeGroup?.role_position ?? myGroupMember?.role_position ?? 0;
  const canVoiceConnect = hasPerm(effectivePerms, PERM.VOICE_CONNECT, effectiveIsOwner);
  const canGitRead = hasPerm(effectivePerms, PERM.GIT_READ, effectiveIsOwner);
  const canGitMaintain = canGitRead && hasPerm(effectivePerms, PERM.GIT_MAINTAIN, effectiveIsOwner);
  const canManageRoles = hasPerm(effectivePerms, PERM.MANAGE_ROLES, effectiveIsOwner);
  const canManageUsers = hasPerm(effectivePerms, PERM.MANAGE_USERS, effectiveIsOwner);
  const canViewAutomations = canManageGroup || canAdminGroup || effectiveIsOwner;
  const canViewTrash = canViewDocs || canViewTasks || canViewJira || canViewAssets || canAdminGroup;

  // Automatically leave restricted views when group role permissions or Role Preview change
  useEffect(() => {
    if (workspaceLoading || !activeGroup) return;
    if (tab === "admin" && !user.is_org_owner) {
      setTab(canViewGroup ? "chat" : "dm");
      return;
    }
    const disallowed =
      (tab === "chat" && !canViewGroup) ||
      (tab === "tasks" && !canViewTasks) ||
      (tab === "jira" && !canViewJira) ||
      (tab === "doc" && !canViewDocs) ||
      (tab === "media" && !canViewMedia) ||
      (tab === "git" && !canGitRead) ||
      (tab === "automations" && !canViewAutomations) ||
      (tab === "trash" && !canViewTrash);
    if (!disallowed) return;
    if (tab === "jira" && canViewTasks) {
      setTab("tasks");
    } else if (tab === "tasks" && canViewJira) {
      setTab("jira");
    } else if (canViewGroup) {
      setTab("chat");
    } else if (canViewTasks) {
      setTab("tasks");
    } else if (canViewJira) {
      setTab("jira");
    } else if (canViewDocs) {
      setTab("doc");
    } else {
      setTab("dm");
    }
  }, [
    workspaceLoading,
    activeGroup,
    tab,
    user.is_org_owner,
    canViewGroup,
    canViewTasks,
    canViewJira,
    canViewDocs,
    canViewMedia,
    canGitRead,
    canViewAutomations,
    canViewTrash,
  ]);

  const visibleSearchResults = useMemo(
    () =>
      searchResults.filter((hit) => {
        if (hit.kind === "page") return canViewDocs;
        if (hit.kind === "asset") return canViewMedia;
        if (hit.kind === "git_repo") return canGitRead;
        if (hit.kind === "task") {
          const matched = tasks.find((t) => t.id === hit.id);
          if (matched) return isNotionTaskItem(matched) ? canViewTasks : canViewJira;
          return canViewTasks || canViewJira;
        }
        return true;
      }),
    [searchResults, tasks, canViewDocs, canViewMedia, canGitRead, canViewTasks, canViewJira]
  );

  const { resetAutoStatus } = usePresenceAutomation({
    user,
    inCall: Boolean(activeVoiceChannel),
    callRoomName: activeVoiceChannel?.name,
    onUserUpdated: handleSelfUserUpdated,
  });

  const presencePrefs = mergePresenceSettings(user.presence_settings, user.accent_color);
  const selfStatusMeta = getStatusMeta(user.status, presencePrefs);
  const selfAutoLabel = formatStatusSourceLabel(user.status_source);
  const activeBadgeStyle: React.CSSProperties = {
    backgroundColor: presencePrefs.active_color,
    color: getContrastTextHex(presencePrefs.active_color),
  };
  const navHighlightStyle = (isActive: boolean): React.CSSProperties =>
    isActive
      ? {
          backgroundColor: `${presencePrefs.active_color}22`,
          borderColor: `${presencePrefs.active_color}55`,
          color: "#ffffff",
        }
      : {
          color: presencePrefs.inactive_color,
        };

  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement.style;
    root.setProperty("--ow-active", presencePrefs.active_color);
    root.setProperty("--ow-inactive", presencePrefs.inactive_color);
    root.setProperty("--ow-accent", user.accent_color || "#6366f1");
    root.setProperty("--ow-banner", user.banner_color || "#18181b");
  }, [
    presencePrefs.active_color,
    presencePrefs.inactive_color,
    user.accent_color,
    user.banner_color,
  ]);

  async function handleStartDMWithUser(targetUserIds: string[], openAsPopup = true) {
    if (targetUserIds.length === 0) return;
    try {
      const res = await api.startDM(targetUserIds);
      const dmRes = await api.listDMs();
      setDms(dmRes.dms);
      setMobileMenuOpen(false);
      if (openAsPopup && tab !== "dm") {
        setPopupDmChannelId(res.channel_id);
        setPopupDmMinimized(false);
      } else {
        setSelectedChatChannelId(res.channel_id);
        setTab("dm");
      }
    } catch {
      setTab("dm");
    }
  }

  function dmDisplayName(dm: ChannelDTO): string {
    if (dm.name && dm.name !== "Direct Message") return dm.name;
    const others = (dm.dm_user_ids || [])
      .filter((id) => id !== user.id)
      .map((id) => allUsers.find((u) => u.id === id)?.display_name || "Teammate");
    return others.join(", ") || "Saved Notes";
  }

  const totalUnreadDMs = dms.reduce((sum, d) => sum + (d.unread_count || 0), 0);

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    const res = await api.createWorkGroup({
      name: newGroupName.trim(),
      visibility: newGroupVis,
      starter_pack: newGroupPack,
    });
    setNewGroupName("");
    setNewGroupPack("");
    setShowNewGroup(false);
    await loadWorkspace();
    setActiveGroupId(res.work_group.id);
    setSelectedChatChannelId("");
    setTab("chat");
  }

  function openGroupSettingsModal() {
    if (!activeGroup) return;
    setEditGroupName(activeGroup.name);
    setEditGroupDesc(activeGroup.description);
    setEditGroupVis(activeGroup.visibility);
    setShowGroupSettings(true);
  }

  async function handleSaveGroupSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!activeGroup) return;
    await api.updateWorkGroup(activeGroup.id, {
      name: editGroupName.trim(),
      description: editGroupDesc,
      visibility: editGroupVis,
    });
    setShowGroupSettings(false);
    await loadWorkspace();
  }

  async function handleArchiveGroup() {
    if (!activeGroup) return;
    await api.updateWorkGroup(activeGroup.id, { archive: true });
    setShowGroupSettings(false);
    const remaining = groups.filter((g) => g.id !== activeGroup.id);
    setGroups(remaining);
    setActiveGroupId(remaining[0]?.id || "");
  }

  async function openPage(pageId: string) {
    if (!activeGroupId) return;
    const seq = ++openPageSeqRef.current;
    setTab("doc");
    setMobileMenuOpen(false);
    const syncCached = getFastCacheSync<PageDTO>(`page:${user.id}:${pageId}`);
    if (syncCached) {
      setActivePage(syncCached);
    } else {
      void getFastCache<PageDTO>(`page:${user.id}:${pageId}`).then((asyncCached) => {
        if (asyncCached && openPageSeqRef.current === seq) {
          setActivePage(asyncCached);
        }
      });
    }
    try {
      const res = await api.getPage(activeGroupId, pageId);
      setFastCache(`page:${user.id}:${res.page.id}`, res.page);
      if (openPageSeqRef.current === seq) {
        setActivePage(res.page);
      }
    } catch {
      // keep cached copy if offline
    }
  }

  function openDocCreateModal(
    parentId: string | null = null,
    filter: "all" | "doc" | "sheet" = "all",
    templateId = filter === "sheet" ? "blank-sheet" : "blank-doc"
  ) {
    setDocCreateModal({ open: true, parentId, filter, templateId });
  }

  async function handleCreateDocOrSheet(payload: DocCreateRequest) {
    if (!activeGroupId) return;
    const res = await api.createPage(activeGroupId, {
      title: payload.title,
      icon: payload.icon,
      parent_id: payload.parentId,
      doc_type: payload.docType,
      content_json: payload.contentJson,
      access_scope: payload.accessScope,
      min_role_position: payload.minRolePosition,
      allowed_role_ids: payload.allowedRoleIDs,
      edit_scope: payload.editScope,
      edit_min_role_position: payload.editMinRolePosition,
      edit_role_ids: payload.editRoleIDs,
    });
    setPages((prev) => [res.page, ...prev]);
    setActivePage(res.page);
    setFastCache(`page:${user.id}:${res.page.id}`, res.page);
    setTab("doc");
    setMobileMenuOpen(false);
  }

  async function requestDesktopPush() {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    const perm = await Notification.requestPermission();
    setBrowserPushPerm(perm);
  }

  async function markAllRead() {
    await api.markNotificationRead("all");
    setNotifications((prev) => prev.map((n) => ({ ...n, read_at: new Date().toISOString() })));
  }

  async function handleNotificationClick(n: NotificationDTO) {
    if (!n.read_at) {
      await api.markNotificationRead(n.id).catch(() => {});
      setNotifications((prev) => prev.map((item) => (item.id === n.id ? { ...item, read_at: new Date().toISOString() } : item)));
    }
    const groupMatch = n.link.match(/\/groups\/([^/]+)\/(tasks|media|git)/);
    const channelMatch = n.link.match(/^\/channels\/([^/]+)/);
    if (groupMatch?.[1]) {
      setActiveGroupId(groupMatch[1]);
      setTab(groupMatch[2] === "media" ? "media" : groupMatch[2] === "git" ? "git" : "tasks");
    } else if (channelMatch?.[1]) {
      const chId = channelMatch[1];
      setSelectedChatChannelId(chId);
      setTab(dms.some((d) => d.id === chId) ? "dm" : "chat");
    } else if (n.link.startsWith("/channels/")) {
      setTab("chat");
    }
    setShowNotifications(false);
  }

  async function handlePaletteSelect(hit: SearchResultDTO) {
    setShowPalette(false);
    setPaletteQuery("");
    setMobileMenuOpen(false);
    setMediaTaskFilter("");
    if (hit.kind === "user") {
      await handleStartDMWithUser([hit.id], true);
      return;
    }
    if (hit.kind === "message") {
      if (hit.channel_kind === "dm") {
        if (hit.channel_id) setSelectedChatChannelId(hit.channel_id);
        setChatJumpRequest({ channelId: hit.channel_id, messageId: hit.id, seq: Date.now() });
        setTab("dm");
        return;
      }
      if (hit.work_group_id && hit.channel_id) {
        channelByGroupRef.current = {
          ...channelByGroupRef.current,
          [hit.work_group_id]: hit.channel_id,
        };
        setSelectedChatChannelId(hit.channel_id);
      }
      if (hit.work_group_id && hit.work_group_id !== activeGroupId) {
        setActiveGroupId(hit.work_group_id);
      }
      setChatJumpRequest({ channelId: hit.channel_id, messageId: hit.id, seq: Date.now() });
      setTab("chat");
      return;
    }
    if (hit.kind === "channel") {
      const targetChannelId = hit.channel_id || hit.id;
      if (hit.work_group_id) {
        channelByGroupRef.current = {
          ...channelByGroupRef.current,
          [hit.work_group_id]: targetChannelId,
        };
      }
      setSelectedChatChannelId(targetChannelId);
      if (hit.work_group_id && hit.work_group_id !== activeGroupId) {
        setActiveGroupId(hit.work_group_id);
      }
      setTab("chat");
      return;
    }
    if (hit.kind === "task") {
      if (hit.work_group_id && hit.work_group_id !== activeGroupId) {
        setActiveGroupId(hit.work_group_id);
      }
      const matched = tasks.find((t) => t.id === hit.id);
      const isJiraHeavy = matched ? !isNotionTaskItem(matched) : false;
      if (isJiraHeavy && !canViewJira && !canViewTasks) return;
      if (!isJiraHeavy && !canViewTasks && !canViewJira) return;
      setTaskFocusRequest({ issueId: hit.id, seq: Date.now() });
      setTab(isJiraHeavy && canViewJira ? "jira" : canViewTasks ? "tasks" : "jira");
      return;
    }
    if (hit.work_group_id && hit.work_group_id !== activeGroupId) {
      setActiveGroupId(hit.work_group_id);
      if (hit.kind === "page") {
        if (!canViewDocs) return;
        await loadGroupData(hit.work_group_id, hit.id);
        setTab("doc");
        return;
      }
    }
    if (hit.kind === "page") {
      if (!canViewDocs) return;
      await openPage(hit.id);
    } else if (hit.kind === "asset") {
      if (!canViewMedia) return;
      setTab("media");
    } else if (hit.kind === "git_repo") {
      if (!canGitRead) return;
      setTab("git");
    } else if (canViewDocs) {
      setTab("doc");
    }
  }

  // Recursive page tree renderer
  function renderPageTree(parentId: string | null, depth: number, visited = new Set<string>()): React.ReactNode {
    const children = pages.filter((p) => (p.parent_id || null) === parentId);
    return children.map((p) => {
      if (visited.has(p.id)) return null;
      const nextVisited = new Set(visited);
      nextVisited.add(p.id);
      const hasKids = pages.some((c) => c.parent_id === p.id);
      return (
        <div key={p.id}>
            <div
              className={`group flex items-center justify-between rounded-xl pr-1.5 transition ${
                tab === "doc" && activePage?.id === p.id
                  ? "bg-white/[0.09] text-white font-semibold"
                  : "text-zinc-300 hover:bg-zinc-800/60 hover:text-white"
              }`}
              style={{ paddingLeft: `${10 + depth * 12}px` }}
            >
              <button onClick={() => openPage(p.id)} className="flex-1 flex items-center gap-2 py-2 text-[13px] text-left min-w-0">
                {hasKids && <ChevronRight className="w-3.5 h-3.5 shrink-0 text-zinc-400 rotate-90" />}
                <PageIcon icon={p.icon} docType={p.doc_type} className="w-4 h-4 shrink-0" />
                <span className="truncate">{p.title}</span>
                {(p.access_scope === "author_only" || p.edit_scope === "author_only") ? (
                  <Lock className="w-3 h-3 text-amber-400 shrink-0" aria-label="Author-only access" />
                ) : p.access_scope === "role_level" || p.edit_scope === "roles" ? (
                  <Shield className="w-3 h-3 text-indigo-400 shrink-0" aria-label="Role-restricted access" />
                ) : null}
              </button>
              {canEditDocs && depth < 3 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openDocCreateModal(p.id, "all");
                  }}
                  aria-label={`New sub-page, sheet, or template under ${p.title}`}
                  title="New sub-page, sheet, or template"
                  className="opacity-75 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 p-1.5 rounded-lg hover:bg-zinc-700 text-zinc-400 hover:text-white transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          {renderPageTree(p.id, depth + 1, nextVisited)}
        </div>
      );
    });
  }

  const unreadCount = notifications.filter((n) => !n.read_at).length;
  const sidebarRoster = useMemo(
    () =>
      buildGroupedMemberRoster({
        allUsers,
        members: activeGroup ? groupMembers : undefined,
        onlineUserIds,
        currentUserId: user.id,
        currentUserStatus: user.status,
      }),
    [allUsers, activeGroup, groupMembers, onlineUserIds, user.id, user.status]
  );
  const activePreviewUsers = useMemo(
    () => [...sidebarRoster.online, ...sidebarRoster.awayBusy].slice(0, 4),
    [sidebarRoster]
  );
  const mobileTabTitle: Record<MainTab, string> = {
    chat: activeGroup?.name || "Group Chat",
    dm: "Direct Messages",
    doc: activePage?.title || "Docs & Sheets",
    tasks: "Tasks & Deadlines",
    jira: "Jira Board & Sprints",
    media: "Media & Files",
    git: "Git Code Hub",
    automations: "Automations",
    roles: "Roles & Members",
    trash: "Trash & Archive",
    admin: "Owner Admin",
  };

  return (
    <div
      style={mobileViewportHeight ? { height: `${mobileViewportHeight}px`, bottom: "auto" } : undefined}
      className="fixed inset-0 flex bg-zinc-950 text-zinc-100 overflow-hidden ow-safe-x"
    >
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/60 md:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}
      {/* Left Sidebar (Notion + Discord Hybrid, collapsible & adjustable desktop rail + responsive drawer on mobile PWA) */}
      <aside
        aria-label="OpenWork Workspace Sidebar"
        style={!collapsedSidebar ? ({ "--ow-sidebar-w": `${leftSidebarResize.width}px` } as React.CSSProperties) : undefined}
        className={`fixed inset-y-0 left-0 z-40 shrink-0 border-r border-zinc-800/85 bg-[#0b0b0e] md:bg-[#0d0d11]/95 backdrop-blur-md flex flex-col ow-safe-top ow-safe-bottom md:pt-0 md:pb-0 md:static md:translate-x-0 ${
          leftSidebarResize.isResizing ? "" : "transition-all duration-200"
        } ${
          collapsedSidebar ? "w-[280px] md:w-[76px]" : "w-[280px] md:w-[var(--ow-sidebar-w)]"
        } ${mobileMenuOpen ? "translate-x-0" : "-translate-x-full"}`}
      >
        {/* Workspace Header */}
        <div
          className={`border-b border-zinc-800/80 flex items-center ${
            collapsedSidebar ? "md:flex-col md:gap-2 px-4 md:px-2 py-3.5 justify-between" : "px-4 py-3.5 justify-between gap-2"
          }`}
        >
          <div className={`flex items-center gap-3 min-w-0 ${collapsedSidebar ? "md:justify-center" : ""}`}>
            <OpenWorkLogo size={32} />
            <div className={collapsedSidebar ? "md:hidden min-w-0" : "min-w-0"}>
              <p className="text-[15px] font-bold tracking-tight leading-none text-white truncate max-w-[130px]">
                {organization?.name || "OpenWork"}
              </p>
              <p className="text-xs text-zinc-300 mt-1 truncate max-w-[125px]">
                {activeGroup?.name || "Workspace"}
              </p>
            </div>
          </div>

          <div
            className={`flex items-center gap-1 relative ${
              collapsedSidebar ? "md:flex-col md:w-full md:items-center" : ""
            }`}
          >
            {(user.is_org_owner || canManageUsers) && (
              <button
                type="button"
                onClick={() => setShowInviteModal(true)}
                title="Invite Teammates (Link & Email)"
                aria-label="Invite Teammates"
                className="p-2 min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl hover:bg-indigo-500/20 text-indigo-300 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
              >
                <UserPlus className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowPalette(true)}
              title="Quick Search (Ctrl+K)"
              aria-label="Quick Search (Ctrl+K)"
              className="p-2 min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl hover:bg-zinc-800/85 text-zinc-300 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
            >
              <Search className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setShowNotifications((v) => !v)}
              title="Notifications & Reminders"
              aria-label={`Notifications and reminders${unreadCount > 0 ? `, ${unreadCount} unread` : ""}`}
              aria-expanded={showNotifications}
              className="relative p-2 min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl hover:bg-zinc-800/85 text-zinc-300 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span
                  style={activeBadgeStyle}
                  className="absolute -top-0.5 -right-0.5 min-w-[17px] h-[17px] rounded-full text-[10px] font-bold flex items-center justify-center px-1 shadow"
                >
                  {unreadCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              title={collapsedSidebar ? "Expand Sidebar (Ctrl+B)" : "Collapse Sidebar (Ctrl+B)"}
              aria-label={collapsedSidebar ? "Expand Sidebar" : "Collapse Sidebar"}
              aria-expanded={!collapsedSidebar}
              className="hidden md:inline-flex p-2 min-h-[36px] min-w-[36px] items-center justify-center rounded-xl hover:bg-zinc-800/85 text-zinc-300 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
            >
              {collapsedSidebar ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close Sidebar"
              className="md:hidden p-2 min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl hover:bg-zinc-800/85 text-zinc-300 hover:text-white transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Navigation */}
        <nav
          aria-label="Workspace Navigation"
          className={`flex-1 overflow-y-auto ow-scroll-gutter ${
            collapsedSidebar ? "px-3.5 md:px-2 py-4 space-y-5" : "px-3.5 py-4 space-y-5"
          }`}
        >
          {collapsedSidebar ? (
            <div className="hidden md:flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  if (!dms.some((d) => d.id === selectedChatChannelId)) {
                    setSelectedChatChannelId(dms[0]?.id || "");
                  }
                  setTab("dm");
                }}
                aria-current={tab === "dm" ? "page" : undefined}
                aria-label={`Direct Messages (${totalUnreadDMs} unread)`}
                title={`Direct Messages (${dms.length})`}
                style={navHighlightStyle(tab === "dm")}
                className="relative w-12 h-11 rounded-xl border border-transparent flex items-center justify-center transition hover:bg-zinc-800/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
              >
                <MessageCircle className="w-5 h-5 text-sky-400" />
                {totalUnreadDMs > 0 && (
                  <span
                    style={activeBadgeStyle}
                    className="absolute -top-1 -right-1 min-w-[18px] h-[18px] rounded-full text-[10px] font-bold flex items-center justify-center px-1"
                  >
                    {totalUnreadDMs > 9 ? "9+" : totalUnreadDMs}
                  </span>
                )}
              </button>

              <div className="w-8 h-px bg-zinc-800 my-1" />

              {groups.map((g) => {
                const isActive = g.id === activeGroupId;
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => {
                      setActiveGroupId(g.id);
                      setSelectedChatChannelId(channelByGroupRef.current[g.id] || "");
                      setTab("chat");
                    }}
                    title={`${g.name}${g.visibility === "private" ? " (Private)" : ""}`}
                    aria-label={`Switch to ${g.name}`}
                    style={navHighlightStyle(isActive)}
                    className={`w-12 h-11 rounded-xl border text-xs font-bold flex items-center justify-center transition hover:bg-zinc-800/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
                      isActive ? "border-white/25 text-white" : "border-zinc-800/80 text-zinc-300"
                    }`}
                  >
                    {g.name.slice(0, 2).toUpperCase()}
                  </button>
                );
              })}

              {activeGroup && (
                <>
                  <div className="w-8 h-px bg-zinc-800 my-1" />
                  {canViewGroup && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedChatChannelId(channelByGroupRef.current[activeGroup.id] || "");
                        setTab("chat");
                      }}
                      aria-current={tab === "chat" ? "page" : undefined}
                      title="Channels & Voice"
                      aria-label="Channels & Voice"
                      style={navHighlightStyle(tab === "chat")}
                      className="w-12 h-11 rounded-xl border border-transparent flex items-center justify-center transition hover:bg-zinc-800/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                    >
                      <MessageSquare className="w-5 h-5" />
                    </button>
                  )}
                  {canViewTasks && (
                    <button
                      type="button"
                      onClick={() => setTab("tasks")}
                      aria-current={tab === "tasks" ? "page" : undefined}
                      title={`Tasks & Deadlines (${tasks.filter((t) => isNotionTaskItem(t) && t.status !== "done").length})`}
                      aria-label="Tasks & Deadlines"
                      style={navHighlightStyle(tab === "tasks")}
                      className="w-12 h-11 rounded-xl border border-transparent flex items-center justify-center transition hover:bg-zinc-800/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                    >
                      <ListTodo className="w-5 h-5 text-emerald-400" />
                    </button>
                  )}
                  {canViewJira && (
                    <button
                      type="button"
                      onClick={() => setTab("jira")}
                      aria-current={tab === "jira" ? "page" : undefined}
                      title="Jira Board & Sprints"
                      aria-label="Jira Board & Sprints"
                      style={navHighlightStyle(tab === "jira")}
                      className="w-12 h-11 rounded-xl border border-transparent flex items-center justify-center transition hover:bg-zinc-800/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                    >
                      <Kanban className="w-5 h-5 text-sky-400" />
                    </button>
                  )}
                  {canViewMedia && (
                    <button
                      type="button"
                      onClick={() => {
                        setMediaTaskFilter("");
                        setTab("media");
                      }}
                      aria-current={tab === "media" ? "page" : undefined}
                      title="Media, Video & Files"
                      aria-label="Media, Video & Files"
                      style={navHighlightStyle(tab === "media")}
                      className="w-12 h-11 rounded-xl border border-transparent flex items-center justify-center transition hover:bg-zinc-800/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                    >
                      <Film className="w-5 h-5 text-pink-400" />
                    </button>
                  )}
                  {canGitRead && (
                    <button
                      type="button"
                      onClick={() => setTab("git")}
                      aria-current={tab === "git" ? "page" : undefined}
                      title="Git & Repos"
                      aria-label="Git & Repos"
                      style={navHighlightStyle(tab === "git")}
                      className="w-12 h-11 rounded-xl border border-transparent flex items-center justify-center transition hover:bg-zinc-800/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                    >
                      <GitBranch className="w-5 h-5 text-amber-400" />
                    </button>
                  )}
                  {(canManageRoles || canManageUsers || canViewGroup || realCanManageRoles) && (
                    <button
                      type="button"
                      onClick={() => setTab("roles")}
                      aria-current={tab === "roles" ? "page" : undefined}
                      title="Roles & Members"
                      aria-label="Roles & Members"
                      style={navHighlightStyle(tab === "roles")}
                      className="w-12 h-11 rounded-xl border border-transparent flex items-center justify-center transition hover:bg-zinc-800/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                    >
                      <Users className="w-5 h-5 text-sky-400" />
                    </button>
                  )}
                  {canViewTrash && (
                    <button
                      type="button"
                      onClick={() => setTab("trash")}
                      aria-current={tab === "trash" ? "page" : undefined}
                      title="30-Day Trash"
                      aria-label="30-Day Trash"
                      style={navHighlightStyle(tab === "trash")}
                      className="w-12 h-11 rounded-xl border border-transparent flex items-center justify-center transition hover:bg-zinc-800/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                    >
                      <Trash2 className="w-5 h-5 text-zinc-300" />
                    </button>
                  )}
                </>
              )}

              {user.is_org_owner && (
                <button
                  type="button"
                  onClick={() => setTab("admin")}
                  aria-current={tab === "admin" ? "page" : undefined}
                  title="Owner Admin & Audit"
                  aria-label="Owner Admin & Audit"
                  className={`w-12 h-11 rounded-xl border flex items-center justify-center transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                    tab === "admin"
                      ? "border-amber-500/50 bg-amber-500/20 text-amber-200"
                      : "border-transparent text-zinc-300 hover:bg-zinc-800/80"
                  }`}
                >
                  <ShieldAlert className="w-5 h-5 text-amber-400" />
                </button>
              )}
            </div>
          ) : null}

          <div className={collapsedSidebar ? "md:hidden space-y-5" : "space-y-5"}>
          {/* Direct Messages (Company-wide 1-on-1 & Group DMs) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between px-2 mb-1">
              <button
                type="button"
                onClick={() => toggleSidebarSection("dm")}
                aria-expanded={!collapsedSections.dm}
                className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-300 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/75 rounded-md py-0.5 px-1"
              >
                {collapsedSections.dm ? (
                  <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
                )}
                <span>Direct Messages</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab("dm");
                  setMobileMenuOpen(false);
                }}
                className="p-1.5 min-h-[28px] min-w-[28px] inline-flex items-center justify-center rounded-lg hover:bg-zinc-800 text-zinc-300 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/75"
                aria-label="Open Direct Messages"
                title="Open or start a Direct Message"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
            {!collapsedSections.dm && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (!dms.some((d) => d.id === selectedChatChannelId)) {
                      setSelectedChatChannelId(dms[0]?.id || "");
                    }
                    setTab("dm");
                    setMobileMenuOpen(false);
                  }}
                  aria-current={tab === "dm" ? "page" : undefined}
                  style={navHighlightStyle(tab === "dm")}
                  className="w-full min-h-[38px] flex items-center justify-between gap-2.5 rounded-xl border border-transparent px-3 py-2 text-[13.5px] font-medium transition hover:bg-zinc-800/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                >
                  <span className="inline-flex items-center gap-2.5 min-w-0">
                    <MessageCircle className="w-4 h-4 text-sky-400 shrink-0" />
                    <span className="truncate">All Direct Messages</span>
                    {Object.keys(dmTypingUsers).length > 0 && (
                      <span className="text-[11px] font-medium text-emerald-400 shrink-0">
                        typing...
                      </span>
                    )}
                  </span>
                  {totalUnreadDMs > 0 ? (
                    <span
                      style={activeBadgeStyle}
                      className="min-w-[20px] h-[20px] rounded-full text-[11px] font-bold flex items-center justify-center px-1.5"
                    >
                      {totalUnreadDMs > 99 ? "99+" : totalUnreadDMs}
                    </span>
                  ) : (
                    <span className="text-xs font-mono text-zinc-400">{dms.length}</span>
                  )}
                </button>
                {dms.slice(0, 5).map((dm) => {
                  const unread = dm.unread_count || 0;
                  const isPopupOpen = popupDmChannelId === dm.id && !popupDmMinimized;
                  const isTypingHere = Object.keys(dmTypingUsers).some((k) => k.startsWith(`${dm.id}:`));
                  const otherIds = (dm.dm_user_ids || []).filter((id) => id !== user.id);
                  const is1on1 = otherIds.length === 1;
                  const peer = is1on1 ? allUsers.find((u) => u.id === otherIds[0]) : undefined;
                  const peerOnline = otherIds.some((id) => onlineUserIds.has(id));
                  const { lastFromSelf, isLastSeen } = resolveDMPreviewReceipt(dm, user.id);
                  return (
                    <button
                      key={dm.id}
                      type="button"
                      onClick={() => {
                        if (tab === "dm") {
                          setSelectedChatChannelId(dm.id);
                        } else {
                          setPopupDmChannelId(dm.id);
                          setPopupDmMinimized(false);
                          setDmToast(null);
                        }
                        setMobileMenuOpen(false);
                      }}
                      title="Open Direct Message popup"
                      className={`w-full min-h-[36px] flex items-center justify-between gap-2 rounded-xl pl-2.5 pr-2.5 py-1.5 text-[13px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
                        (tab === "dm" && selectedChatChannelId === dm.id) || isPopupOpen
                          ? "bg-white/[0.1] text-white font-semibold"
                          : unread > 0
                            ? "text-sky-200 hover:bg-zinc-800/65"
                            : "text-zinc-300 hover:bg-zinc-800/65 hover:text-white"
                      }`}
                    >
                      <span className="truncate flex items-center gap-2 min-w-0">
                        <PersonalizedAvatar
                          user={peer}
                          nameFallback={dmDisplayName(dm)}
                          sizeClass="w-6 h-6"
                          textSizeClass="text-[9px]"
                          onlineOverride={peerOnline}
                          showStatusDot
                          showBadge={false}
                        />
                        <span className="truncate">{dmDisplayName(dm)}</span>
                        {isTypingHere && (
                          <span className="text-[11px] text-emerald-400 font-medium shrink-0">typing...</span>
                        )}
                      </span>
                      <span className="inline-flex items-center gap-1 shrink-0">
                        {lastFromSelf && unread === 0 && (
                          <span
                            title={isLastSeen ? "Seen" : "Delivered"}
                            className={isLastSeen ? "text-sky-400" : "text-zinc-500"}
                          >
                            {isLastSeen ? <CheckCheck className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
                          </span>
                        )}
                        {unread > 0 && (
                          <span
                            style={activeBadgeStyle}
                            className="min-w-[18px] h-[18px] rounded-full text-[10px] font-bold flex items-center justify-center px-1"
                          >
                            {unread}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </>
            )}
          </div>

          {/* Work Groups */}
          <div>
            <div className="flex items-center justify-between px-2 mb-1.5">
              <button
                type="button"
                onClick={() => toggleSidebarSection("groups")}
                aria-expanded={!collapsedSections.groups}
                className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-300 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/75 rounded-md py-0.5 px-1"
              >
                {collapsedSections.groups ? (
                  <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
                )}
                <span>Work Groups ({groups.length})</span>
              </button>
              <button
                onClick={() => setShowNewGroup((v) => !v)}
                aria-label="Create Work Group"
                className="p-1.5 min-h-[28px] min-w-[28px] inline-flex items-center justify-center rounded-lg hover:bg-zinc-800 text-zinc-300 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/75"
                title="Create Work Group"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            {!collapsedSections.groups && (
              <>
                {showNewGroup && (
                  <form onSubmit={handleCreateGroup} className="mb-2.5 rounded-xl border border-zinc-800 bg-zinc-950 p-3 space-y-2.5">
                    <input
                      type="text"
                      required
                      value={newGroupName}
                      onChange={(e) => setNewGroupName(e.target.value)}
                      placeholder="Group name (e.g. Creative)"
                      className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-[13px] text-zinc-100 placeholder:text-zinc-500"
                    />
                    <CustomSelect
                      size="sm"
                      ariaLabel="Group visibility"
                      value={newGroupVis}
                      onChange={(val) => setNewGroupVis(val as "open" | "private")}
                      options={[
                        { value: "open", label: "Open (All company)" },
                        { value: "private", label: "Private (Invite only)" },
                      ]}
                    />
                    <CustomSelect
                      size="sm"
                      ariaLabel="Group starter pack"
                      value={newGroupPack}
                      onChange={(val) => setNewGroupPack(val as "" | "engineering" | "creative")}
                      options={[
                        { value: "", label: "Starter Pack: Basic" },
                        { value: "engineering", label: "Pack: Engineering Sprint & Bug Docs" },
                        { value: "creative", label: "Pack: Creative Video & Shoot Checklist" },
                      ]}
                    />
                    <button type="submit" className="w-full rounded-lg bg-white hover:bg-zinc-200 py-1.5 text-[13px] font-semibold text-zinc-950 transition">
                      Create Group
                    </button>
                  </form>
                )}

                <div className="space-y-1">
                  {groups.map((g) => (
                    <div
                      key={g.id}
                      style={navHighlightStyle(g.id === activeGroupId)}
                      className="flex items-center justify-between rounded-xl border border-transparent pr-1.5 transition hover:bg-zinc-800/75"
                    >
                      <button
                        onClick={() => {
                          setActiveGroupId(g.id);
                          setSelectedChatChannelId(channelByGroupRef.current[g.id] || "");
                          setTab("chat");
                          setMobileMenuOpen(false);
                        }}
                        className="flex-1 min-h-[38px] flex items-center gap-2.5 px-3 py-2 text-[13.5px] font-medium truncate text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 rounded-xl"
                      >
                        {g.visibility === "private" ? <Lock className="w-4 h-4 shrink-0 text-amber-400" /> : <Globe className="w-4 h-4 shrink-0 text-zinc-300" />}
                        <span className="truncate flex-1">{g.name}</span>
                        {(g.role_name || user.is_org_owner) && (
                          <RoleIdentityIcon
                            roleName={g.role_name}
                            rolePosition={g.role_position}
                            isOrgOwner={user.is_org_owner}
                            className="w-3.5 h-3.5"
                          />
                        )}
                      </button>
                      {g.id === activeGroupId && canManageGroup && (
                        <button
                          onClick={openGroupSettingsModal}
                          aria-label="Work Group Settings"
                          title="Work Group Settings"
                          className="p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-300 hover:text-white transition"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                  {groups.length === 0 && (
                    <p className="px-2.5 text-xs text-zinc-400">Click + above to create your first Work Group.</p>
                  )}
                </div>
              </>
            )}

            {collapsedSections.groups && groups.length > 0 && (
              <div className="flex items-center gap-1.5 px-1">
                <CustomSelect
                  size="xs"
                  ariaLabel="Switch active work group"
                  value={activeGroupId}
                  onChange={(nextId) => {
                    setActiveGroupId(nextId);
                    setSelectedChatChannelId(channelByGroupRef.current[nextId] || "");
                    setTab("chat");
                    setMobileMenuOpen(false);
                  }}
                  options={groups.map((g) => ({
                    value: g.id,
                    label: g.name,
                    badge: g.visibility === "private" ? "Private" : undefined,
                    dotColor: g.role_color || undefined,
                  }))}
                  className="flex-1 min-w-0"
                />
                {activeGroup && canManageGroup && (
                  <button
                    type="button"
                    onClick={openGroupSettingsModal}
                    aria-label="Work Group Settings"
                    title="Work Group Settings"
                    className="p-1.5 min-h-[28px] min-w-[28px] inline-flex items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white transition shrink-0"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Active Group Navigation */}
          {activeGroup && (
            <>
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => toggleSidebarSection("workspace")}
                  aria-expanded={!collapsedSections.workspace}
                  className="px-3 mb-1 inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-300 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/75 rounded-md py-0.5"
                >
                  {collapsedSections.workspace ? (
                    <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
                  )}
                  <span>Workspace</span>
                </button>
                {!collapsedSections.workspace && (
                  <>
                    {canViewGroup && (
                      <>
                        <button
                          onClick={() => {
                            if (activeGroup) {
                              setSelectedChatChannelId(channelByGroupRef.current[activeGroup.id] || "");
                            }
                            setTab("chat");
                            setMobileMenuOpen(false);
                          }}
                          aria-current={tab === "chat" ? "page" : undefined}
                          style={navHighlightStyle(tab === "chat")}
                          className="w-full min-h-[38px] flex items-center gap-2.5 rounded-xl border border-transparent px-3 py-2 text-[13.5px] font-medium transition hover:bg-zinc-800/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                        >
                          <MessageSquare className="w-4 h-4 shrink-0" style={{ color: tab === "chat" ? presencePrefs.active_color : undefined }} /> Channels &amp; Voice
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowRightSideChat((v) => !v)}
                          aria-pressed={showRightSideChat}
                          style={navHighlightStyle(showRightSideChat)}
                          className="w-full min-h-[38px] flex items-center justify-between gap-2.5 rounded-xl border border-transparent px-3 py-2 text-[13.5px] font-medium transition hover:bg-zinc-800/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                          title="Show channel messages on the right side while working"
                        >
                          <span className="inline-flex items-center gap-2.5">
                            <MessageCircle className="w-4 h-4 text-emerald-400" /> Side Chat Panel
                          </span>
                          <span
                            style={
                              showRightSideChat
                                ? { backgroundColor: `${presencePrefs.active_color}2e`, color: presencePrefs.active_color }
                                : undefined
                            }
                            className={`text-[11px] font-medium px-2 py-0.5 rounded-md ${showRightSideChat ? "" : "text-zinc-300 bg-zinc-900"}`}
                          >
                            {showRightSideChat ? "On" : "Off"}
                          </span>
                        </button>
                      </>
                    )}
                    {canViewTasks && (
                      <button
                        onClick={() => {
                          setTab("tasks");
                          setMobileMenuOpen(false);
                        }}
                        aria-current={tab === "tasks" ? "page" : undefined}
                        style={navHighlightStyle(tab === "tasks")}
                        className="w-full min-h-[38px] flex items-center gap-2.5 rounded-xl border border-transparent px-3 py-2 text-[13.5px] font-medium transition hover:bg-zinc-800/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                      >
                        <ListTodo className="w-4 h-4 text-emerald-400" /> Tasks &amp; Deadlines
                        <span className="ml-auto text-xs font-mono text-zinc-300">
                          {tasks.filter((t) => isNotionTaskItem(t) && t.status !== "done").length}
                        </span>
                      </button>
                    )}
                    {canViewJira && (
                      <button
                        onClick={() => {
                          setTab("jira");
                          setMobileMenuOpen(false);
                        }}
                        aria-current={tab === "jira" ? "page" : undefined}
                        style={navHighlightStyle(tab === "jira")}
                        className="w-full min-h-[38px] flex items-center gap-2.5 rounded-xl border border-transparent px-3 py-2 text-[13.5px] font-medium transition hover:bg-zinc-800/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                      >
                        <Kanban className="w-4 h-4 text-sky-400" /> Jira Board &amp; Sprints
                      </button>
                    )}
                    {canViewMedia && (
                      <button
                        onClick={() => {
                          setMediaTaskFilter("");
                          setTab("media");
                          setMobileMenuOpen(false);
                        }}
                        aria-current={tab === "media" ? "page" : undefined}
                        style={navHighlightStyle(tab === "media")}
                        className="w-full min-h-[38px] flex items-center gap-2.5 rounded-xl border border-transparent px-3 py-2 text-[13.5px] font-medium transition hover:bg-zinc-800/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                      >
                        <Film className="w-4 h-4 text-pink-400" /> Media, Video &amp; Files
                      </button>
                    )}
                    {canGitRead && (
                      <button
                        onClick={() => {
                          setTab("git");
                          setMobileMenuOpen(false);
                        }}
                        aria-current={tab === "git" ? "page" : undefined}
                        style={navHighlightStyle(tab === "git")}
                        className="w-full min-h-[38px] flex items-center gap-2.5 rounded-xl border border-transparent px-3 py-2 text-[13.5px] font-medium transition hover:bg-zinc-800/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                      >
                        <GitBranch className="w-4 h-4 text-amber-400" /> Git &amp; Repos
                      </button>
                    )}
                    {canViewAutomations && (
                      <button
                        onClick={() => {
                          setTab("automations");
                          setMobileMenuOpen(false);
                        }}
                        aria-current={tab === "automations" ? "page" : undefined}
                        style={navHighlightStyle(tab === "automations")}
                        className="w-full min-h-[38px] flex items-center gap-2.5 rounded-xl border border-transparent px-3 py-2 text-[13.5px] font-medium transition hover:bg-zinc-800/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                      >
                        <Zap className="w-4 h-4 text-amber-300" /> Automations
                      </button>
                    )}
                    {(canManageRoles || canManageUsers || canViewGroup || realCanManageRoles) && (
                      <button
                        onClick={() => {
                          setTab("roles");
                          setMobileMenuOpen(false);
                        }}
                        aria-current={tab === "roles" ? "page" : undefined}
                        style={navHighlightStyle(tab === "roles")}
                        className="w-full min-h-[38px] flex items-center gap-2.5 rounded-xl border border-transparent px-3 py-2 text-[13.5px] font-medium transition hover:bg-zinc-800/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                      >
                        <Users className="w-4 h-4 text-sky-400" /> Roles &amp; Members
                      </button>
                    )}
                    {canViewTrash && (
                      <button
                        onClick={() => {
                          setTab("trash");
                          setMobileMenuOpen(false);
                        }}
                        aria-current={tab === "trash" ? "page" : undefined}
                        style={navHighlightStyle(tab === "trash")}
                        className="w-full min-h-[38px] flex items-center gap-2.5 rounded-xl border border-transparent px-3 py-2 text-[13.5px] font-medium transition hover:bg-zinc-800/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                      >
                        <Trash2 className="w-4 h-4 text-zinc-300" /> 30-Day Trash
                      </button>
                    )}
                  </>
                )}
              </div>

              {/* Docs & Sheets Tree */}
              {canViewDocs && (
              <div>
                <div className="flex items-center justify-between px-2 mb-2">
                  <button
                    type="button"
                    onClick={() => toggleSidebarSection("docs")}
                    aria-expanded={!collapsedSections.docs}
                    className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-300 hover:text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/75 rounded-md py-0.5 px-1"
                  >
                    {collapsedSections.docs ? (
                      <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
                    )}
                    <span>Docs &amp; Sheets ({pages.length})</span>
                  </button>
                  {canEditDocs && (
                    <button
                      type="button"
                      onClick={() => openDocCreateModal(null, "all")}
                      aria-label="New Document, Spreadsheet, or Template"
                      className="p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-300 hover:text-white transition"
                      title="New Document, Spreadsheet, or Template"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                {!collapsedSections.docs && (
                  <div className="space-y-1.5">
                    {canEditDocs && (
                      <div className="grid grid-cols-3 gap-1 px-1">
                        <button
                          type="button"
                          onClick={() => openDocCreateModal(null, "doc", "blank-doc")}
                          title="Name & create a new Document"
                          className="h-8 rounded-lg border border-zinc-800/90 bg-zinc-900/70 hover:bg-zinc-800 hover:border-zinc-700 px-1.5 text-[11px] font-medium text-zinc-200 hover:text-white flex items-center justify-center gap-1 transition"
                        >
                          <FileText className="w-3 h-3 shrink-0 text-zinc-300" />
                          <span className="truncate">+ Doc</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openDocCreateModal(null, "sheet", "blank-sheet")}
                          title="Name & create a new Spreadsheet"
                          className="h-8 rounded-lg border border-emerald-500/25 bg-emerald-500/[0.06] hover:bg-emerald-500/15 hover:border-emerald-500/40 px-1.5 text-[11px] font-medium text-emerald-300 flex items-center justify-center gap-1 transition"
                        >
                          <FileSpreadsheet className="w-3 h-3 shrink-0" />
                          <span className="truncate">+ Sheet</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openDocCreateModal(null, "all", "browse")}
                          title="Pick from Doc & Sheet Starter Templates"
                          className="h-8 rounded-lg border border-zinc-800/90 bg-zinc-900/70 hover:bg-zinc-800 hover:border-zinc-700 px-1.5 text-[11px] font-medium text-zinc-200 hover:text-white flex items-center justify-center gap-1 transition"
                        >
                          <Sparkles className="w-3 h-3 shrink-0 text-amber-300" />
                          <span className="truncate">Template</span>
                        </button>
                      </div>
                    )}
                    <div className="space-y-0.5">
                      {renderPageTree(null, 0)}
                      {pages.length === 0 && (
                        <p className="px-2.5 py-1 text-xs text-zinc-400">
                          No pages yet — pick Page, Sheet, or Template above.
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>
              )}
            </>
          )}

          {user.is_org_owner && (
            <div className="pt-2.5 border-t border-zinc-800/80">
              <button
                onClick={() => {
                  setTab("admin");
                  setMobileMenuOpen(false);
                }}
                aria-current={tab === "admin" ? "page" : undefined}
                className={`w-full min-h-[40px] flex items-center gap-2.5 rounded-xl border px-3 py-2 text-[13.5px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                  tab === "admin"
                    ? "border-amber-500/45 bg-amber-500/15 text-amber-200 font-semibold"
                    : "border-transparent text-zinc-200 hover:bg-zinc-800/75"
                }`}
              >
                <ShieldAlert className="w-4 h-4 text-amber-400" /> Owner Admin &amp; Audit
              </button>
            </div>
          )}
          </div>
        </nav>

        {/* Landing Preference, Active Members Trigger & User Identity Footer */}
        <div className="relative border-t border-zinc-800/80 bg-zinc-950/90">
          <div className="px-3 pt-2 pb-0.5">
            <button
              type="button"
              onClick={() => {
                setShowStatusPopover(false);
                setShowActiveRosterPopover((v) => !v);
              }}
              aria-expanded={showActiveRosterPopover}
              title="View active, away, busy & offline members"
              className={`w-full rounded-xl border px-2.5 py-1.5 flex items-center transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
                showActiveRosterPopover
                  ? "border-emerald-500/45 bg-emerald-500/10 text-white"
                  : "border-zinc-800/80 bg-zinc-900/65 hover:border-zinc-700 hover:bg-zinc-900 text-zinc-200"
              } ${collapsedSidebar ? "md:justify-center md:px-1.5" : "justify-between gap-2"}`}
            >
              {collapsedSidebar ? (
                <span className="hidden md:inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-300">
                  <Users className="w-3.5 h-3.5" />
                  <span>{sidebarRoster.totalActiveCount}</span>
                </span>
              ) : null}
              <span className={`flex items-center gap-2 min-w-0 ${collapsedSidebar ? "md:hidden" : ""}`}>
                <span className="flex -space-x-1.5 shrink-0">
                  {activePreviewUsers.map((entry) => (
                    <span key={entry.user.id} className="ring-2 ring-zinc-950 rounded-full">
                      <PersonalizedAvatar
                        user={entry.user}
                        sizeClass="w-5 h-5"
                        textSizeClass="text-[8px]"
                        onlineOverride={entry.isConnected}
                        showStatusDot={false}
                        showBadge={false}
                      />
                    </span>
                  ))}
                  {activePreviewUsers.length === 0 && (
                    <Users className="w-3.5 h-3.5 text-zinc-400" />
                  )}
                </span>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium truncate">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                  <span className="truncate">
                    {sidebarRoster.totalActiveCount} Online · {sidebarRoster.offline.length} Offline
                  </span>
                </span>
              </span>
              <ChevronRight
                className={`w-3.5 h-3.5 text-zinc-400 shrink-0 transition-transform ${
                  showActiveRosterPopover ? "-rotate-90 text-emerald-300" : ""
                } ${collapsedSidebar ? "md:hidden" : ""}`}
              />
            </button>
          </div>
          <div className={`px-3 pt-1.5 ${collapsedSidebar ? "md:hidden" : ""}`}>
            <AppInstallTrigger variant="row" onOpenGuide={() => setShowInstallModal(true)} />
          </div>
          {collapsedSidebar && (
            <div className="hidden md:flex justify-center px-2 pt-1.5">
              <AppInstallTrigger variant="icon" onOpenGuide={() => setShowInstallModal(true)} />
            </div>
          )}
          {showStatusPopover && (
            <QuickStatusPopover
              user={user}
              myRoleName={myRoleName}
              myRoleColor={myRoleColor}
              myRolePosition={myRolePosition}
              anchorRef={statusTriggerRef}
              onUserUpdated={handleSelfUserUpdated}
              onOpenProfileEditor={() => {
                setSecurityModalTab("profile");
                setShowSecurity(true);
              }}
              onOpenCustomization={() => {
                setSecurityModalTab("appearance");
                setShowSecurity(true);
              }}
              onResetAutoStatus={resetAutoStatus}
              onClose={() => setShowStatusPopover(false)}
            />
          )}
          <div className={`${collapsedSidebar ? "md:hidden" : ""} px-3.5 pt-2.5 pb-1 flex items-center justify-between gap-2 text-[11px] text-zinc-300`}>
            <span>On Start</span>
            <div role="group" aria-label="Startup view preference" className="inline-flex rounded-lg border border-zinc-800 bg-zinc-900 p-0.5">
              {(
                [
                  ["last_visited", "Last Visited"],
                  ["public_chat", "Public Chat"],
                ] as const
              ).map(([modeKey, label]) => (
                <button
                  key={modeKey}
                  type="button"
                  onClick={() => setStartupMode(modeKey)}
                  style={startupMode === modeKey ? activeBadgeStyle : undefined}
                  className={`rounded-md px-2 py-0.5 text-[11px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/75 ${
                    startupMode === modeKey
                      ? "font-semibold shadow-sm"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div
            className={`px-3 py-2.5 flex items-center gap-2 ${
              collapsedSidebar ? "md:flex-col md:justify-center" : "justify-between"
            }`}
          >
          <button
            ref={statusTriggerRef}
            type="button"
            aria-expanded={showStatusPopover}
            aria-haspopup="dialog"
            onClick={() => setShowStatusPopover((prev) => !prev)}
            title="Set availability, custom status or edit profile"
            className={`flex items-center gap-2.5 min-w-0 text-left rounded-xl p-1.5 hover:bg-zinc-900/95 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
              collapsedSidebar ? "md:justify-center md:w-12" : "flex-1 -m-1"
            }`}
          >
            <PersonalizedAvatar
              user={user}
              sizeClass="w-9 h-9"
              onlineOverride={user.status !== "offline"}
              showStatusDot
            />
            <div className={`min-w-0 space-y-0.5 ${collapsedSidebar ? "md:hidden" : ""}`}>
              <div className="flex items-center gap-1.5">
                <p className="text-[13px] font-semibold text-zinc-100 truncate">{user.display_name}</p>
                <RoleIdentityIcon
                  roleName={myRoleName}
                  rolePosition={myRolePosition}
                  isOrgOwner={user.is_org_owner}
                  className="w-3.5 h-3.5"
                />
              </div>
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[11px] font-mono text-indigo-300 truncate">
                  {formatSpecialTag(user)}
                </span>
                {(myRoleName || user.is_org_owner) && (
                  <RoleBadge
                    compact
                    roleName={myRoleName}
                    roleColor={myRoleColor}
                    rolePosition={myRolePosition}
                    isOrgOwner={user.is_org_owner}
                  />
                )}
              </div>
              <div className="flex items-center gap-1.5 min-w-0">
                <StatusIndicatorGlyph
                  status={user.status}
                  settings={presencePrefs}
                  sizeClass="w-2.5 h-2.5"
                />
                <span className="text-[11px] text-zinc-300 truncate">
                  {user.custom_status || selfStatusMeta.label}
                </span>
                {selfAutoLabel && (
                  <span className="shrink-0 rounded bg-zinc-800/90 px-1 py-0 text-[9px] text-zinc-300">
                    Auto
                  </span>
                )}
              </div>
            </div>
          </button>

          <div className={`flex items-center gap-1 shrink-0 ${collapsedSidebar ? "md:flex-col" : ""}`}>
            <button
              type="button"
              onClick={() => {
                setSecurityModalTab("profile");
                setShowSecurity(true);
              }}
              aria-label="Open User Settings"
              title="User Settings (Profile, Colors & Security)"
              className="p-2 min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl hover:bg-zinc-800 text-zinc-300 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 transition"
            >
              {twoFA ? <Shield className="w-4 h-4 text-emerald-400" /> : <Settings className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onLogout}
              aria-label="Sign Out"
              title="Sign Out"
              className="p-2 min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl hover:bg-zinc-800 text-zinc-300 hover:text-red-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400 transition"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
        </div>
      </aside>
      {!collapsedSidebar && (
        <SplitResizeHandle
          onPointerDown={leftSidebarResize.startResize}
          onDoubleClick={leftSidebarResize.resetWidth}
          onStep={leftSidebarResize.stepWidth}
          label="Resize workspace sidebar"
        />
      )}

      {/* Main Content Area + Persistent Discord Voice Bar */}
      <div className="flex-1 flex flex-col min-w-0 bg-zinc-950 overflow-hidden">
        {/* Mobile PWA Top Header (pinned above alerts so notch safe-area applies cleanly) */}
        <div className="md:hidden px-3 pb-2 ow-safe-bar-top border-b border-zinc-800/80 bg-[#0d0d11] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="p-2 min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl hover:bg-zinc-800 text-zinc-200 shrink-0"
              aria-label="Open Workspace Menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <OpenWorkLogo size={22} />
              <div className="min-w-0">
                <p className="text-[13px] font-semibold text-white truncate leading-tight">
                  {mobileTabTitle[tab] || activeGroup?.name || "OpenWork"}
                </p>
                {activeGroup && tab !== "admin" && tab !== "dm" && (
                  <p className="text-[10px] text-zinc-400 truncate leading-tight">{activeGroup.name}</p>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (!selectedChatChannelId && dms.length > 0) setSelectedChatChannelId(dms[0].id);
                setTab("dm");
              }}
              aria-label="Direct Messages"
              title="Direct Messages"
              className={`relative p-2 min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl transition ${
                tab === "dm" ? "bg-white text-zinc-950" : "hover:bg-zinc-800 text-zinc-300"
              }`}
            >
              <MessageCircle className="w-4 h-4" />
              {totalUnreadDMs > 0 && (
                <span className="absolute top-1 right-1 min-w-[15px] h-[15px] px-1 rounded-full bg-indigo-500 text-[9px] font-bold text-white flex items-center justify-center">
                  {totalUnreadDMs > 9 ? "9+" : totalUnreadDMs}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setShowNotifications((v) => !v)}
              aria-label="Notifications"
              title="Notifications"
              className="relative p-2 min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl hover:bg-zinc-800 text-zinc-300"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute top-1 right-1 min-w-[15px] h-[15px] px-1 rounded-full bg-amber-500 text-[9px] font-bold text-zinc-950 flex items-center justify-center">
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </button>
            {user.is_org_owner && (
              <button
                type="button"
                onClick={() => setTab("admin")}
                aria-label="Owner Admin"
                title="Owner Admin"
                className={`p-2 min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl transition ${
                  tab === "admin"
                    ? "bg-amber-400 text-zinc-950"
                    : "hover:bg-zinc-800 text-amber-300"
                }`}
              >
                <ShieldAlert className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowPalette(true)}
              className="p-2 min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl hover:bg-zinc-800 text-zinc-300"
              aria-label="Search"
            >
              <Search className="w-4 h-4" />
            </button>
            <AppInstallTrigger
              variant="icon"
              onOpenGuide={() => setShowInstallModal(true)}
              className="border-0 bg-transparent min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl hover:bg-zinc-800"
            />
          </div>
        </div>
        {!isOnline && (
          <div
            role="status"
            className="px-4 py-2 border-b border-amber-500/30 bg-amber-500/10 flex items-center justify-between gap-3 text-xs text-amber-200 shrink-0"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <OpenWorkLogo size={20} variant="warning" />
              <span className="font-medium truncate">
                Connection offline — OpenWork will automatically resync when network returns.
              </span>
            </div>
            <button
              type="button"
              onClick={() => loadWorkspace().catch(() => {})}
              className="rounded-lg border border-amber-400/30 bg-amber-500/15 hover:bg-amber-500/25 px-2.5 py-1 text-[11px] font-medium text-amber-100 shrink-0 transition"
            >
              Retry Sync
            </button>
          </div>
        )}
        {redirectNotice && (
          <div
            role="status"
            className={`px-4 py-2 border-b flex items-center justify-between gap-3 text-xs shrink-0 ${
              redirectNotice.kind === "error"
                ? "border-red-500/30 bg-red-500/10 text-red-200"
                : "border-zinc-700/70 bg-zinc-900/90 text-zinc-100"
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <OpenWorkLogo
                size={20}
                variant={redirectNotice.kind === "error" ? "error" : "redirect"}
              />
              <span className="truncate">{redirectNotice.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setRedirectNotice(null)}
              aria-label="Dismiss redirect notice"
              className="p-1 rounded-md hover:bg-white/10 text-zinc-400 hover:text-white shrink-0 transition"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {user.is_org_owner && !hasOrganization && tab !== "admin" && (
          <div
            role="status"
            className="px-4 py-2 border-b border-indigo-500/35 bg-indigo-500/12 flex items-center justify-between gap-3 text-xs text-indigo-100 shrink-0"
          >
            <span className="truncate">
              <strong>Finish Organization Setup:</strong> Name your organization, set invite policy, and invite teammates by link or email.
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowInviteModal(true)}
                className="rounded-lg border border-indigo-400/40 bg-indigo-500/20 hover:bg-indigo-500/30 px-2.5 py-1 text-[11px] font-medium text-white transition"
              >
                Invite People
              </button>
              <button
                type="button"
                onClick={() => setTab("admin")}
                className="rounded-lg bg-white hover:bg-zinc-200 px-2.5 py-1 text-[11px] font-semibold text-zinc-950 transition"
              >
                Setup Org
              </button>
            </div>
          </div>
        )}
        {smtpConfigured && user.email_verified === false && (
          <div
            role="status"
            className="px-4 py-2 border-b border-amber-500/35 bg-amber-500/12 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100 shrink-0"
          >
            <span>
              <strong>Verify your email ({user.email})</strong>
              {verifyOtpMsg ? ` — ${verifyOtpMsg}` : " to enable self-service password recovery."}
            </span>
            <div className="flex items-center gap-2 shrink-0">
              {verifyOtpSent && (
                <>
                  <input
                    type="text"
                    value={verifyOtpInput}
                    onChange={(e) => setVerifyOtpInput(e.target.value)}
                    placeholder="6-digit code"
                    className="w-28 rounded-lg border border-amber-400/40 bg-zinc-950 px-2.5 py-1 font-mono text-xs text-white"
                  />
                  <button
                    type="button"
                    disabled={verifyOtpBusy || verifyOtpInput.trim().length < 6}
                    onClick={async () => {
                      setVerifyOtpBusy(true);
                      try {
                        await api.confirmVerificationEmail(verifyOtpInput.trim());
                        handleSelfUserUpdated({ ...user, email_verified: true });
                        setVerifyOtpMsg("");
                      } catch (err) {
                        setVerifyOtpMsg(err instanceof Error ? err.message : "Invalid code");
                      } finally {
                        setVerifyOtpBusy(false);
                      }
                    }}
                    className="rounded-lg bg-white hover:bg-zinc-200 disabled:opacity-45 px-2.5 py-1 text-[11px] font-semibold text-zinc-950 transition"
                  >
                    Confirm
                  </button>
                </>
              )}
              <button
                type="button"
                disabled={verifyOtpBusy}
                onClick={async () => {
                  setVerifyOtpBusy(true);
                  try {
                    await api.sendVerificationEmail();
                    setVerifyOtpSent(true);
                    setVerifyOtpMsg("6-digit OTP sent to your inbox.");
                  } catch (err) {
                    setVerifyOtpMsg(err instanceof Error ? err.message : "Failed to send email");
                  } finally {
                    setVerifyOtpBusy(false);
                  }
                }}
                className="rounded-lg border border-amber-400/40 bg-amber-500/20 hover:bg-amber-500/30 px-2.5 py-1 text-[11px] font-medium text-white transition"
              >
                {verifyOtpSent ? "Resend Code" : "Send Verification Code"}
              </button>
            </div>
          </div>
        )}
        <div className="flex-1 flex min-h-0 min-w-0 overflow-hidden">
        <main
          className={`flex-1 overflow-x-hidden min-w-0 flex flex-col ${
            tab === "chat" || tab === "dm" ? "overflow-hidden" : "overflow-y-auto"
          }`}
        >
        {previewRole && activeGroup && (
          <div
            role="status"
            className="px-4 py-2 border-b border-indigo-500/35 bg-indigo-500/12 flex flex-wrap items-center justify-between gap-2 text-xs text-indigo-100 shrink-0"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Eye className="w-4 h-4 text-indigo-300 shrink-0" />
              <span className="truncate">
                Viewing <strong className="text-white">{activeGroup.name}</strong> as role{" "}
                <span className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 font-semibold text-white mx-0.5">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: previewRole.color || "#6366f1" }}
                  />
                  {previewRole.name}
                </span>
                — hidden sections reflect what members in this role can access.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setTab("roles")}
                className="rounded-lg border border-indigo-400/35 bg-indigo-500/15 hover:bg-indigo-500/25 px-2.5 py-1 text-[11px] font-medium text-indigo-100 transition"
              >
                Roles &amp; Access
              </button>
              <button
                type="button"
                onClick={() => setPreviewRoleId(null)}
                className="rounded-lg bg-white hover:bg-zinc-200 px-2.5 py-1 text-[11px] font-semibold text-zinc-950 transition"
              >
                Exit Role Preview
              </button>
            </div>
          </div>
        )}
        {workspaceLoading && groups.length === 0 ? (
          <OpenWorkStatusScreen
            fullScreen={false}
            mode="loading"
            title="Loading OpenWork Workspace"
            description="Syncing work groups, channels, direct messages, docs, and permissions..."
          />
        ) : workspaceError && groups.length === 0 ? (
          <OpenWorkStatusScreen
            fullScreen={false}
            mode={isOnline ? "error" : "offline"}
            title={isOnline ? "Unable to Load Workspace" : "Connection Lost"}
            description={workspaceError}
            actionLabel="Retry Workspace"
            onAction={() => {
              setWorkspaceLoading(true);
              loadWorkspace().catch(() => {});
            }}
          />
        ) : !activeGroup && tab !== "admin" && tab !== "dm" ? (
          <div className="h-full flex flex-col items-center justify-center p-8 text-center space-y-5">
            <div className="w-14 h-14 rounded-2xl border border-zinc-800 bg-zinc-900 flex items-center justify-center">
              <FileText className="w-7 h-7 text-zinc-100" />
            </div>
            <div className="max-w-md space-y-2">
              <h2 className="text-2xl font-bold tracking-tight text-white">Welcome, {user.display_name}</h2>
              <p className="text-sm text-zinc-400 leading-relaxed">
                Create your first Work Group (e.g. Engineering, Creative, Marketing) in the sidebar to open public channels, docs, tasks, and roles — or open Direct Messages anytime.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-3">
              <button
                onClick={() => setShowNewGroup(true)}
                className="rounded-xl bg-white hover:bg-zinc-200 px-5 py-2.5 text-[13px] font-semibold text-zinc-950 transition"
              >
                + Create First Work Group
              </button>
              <button
                onClick={() => setTab("dm")}
                className="rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-5 py-2.5 text-[13px] font-medium text-zinc-100 transition"
              >
                Open Direct Messages
              </button>
            </div>
          </div>
        ) : (
          <>
            {((tab === "chat" && activeGroup && canViewGroup) || tab === "dm") && (
              <ChatHub
                groupId={activeGroup?.id || groups[0]?.id || ""}
                mode={tab === "dm" ? "dm" : "group"}
                selectedChannelId={selectedChatChannelId}
                jumpToMessageRequest={chatJumpRequest}
                initialDraftText={sharedDraftText}
                onConsumedSharedText={() => setSharedDraftText("")}
                currentUser={user}
                allUsers={allUsers}
                tasks={tasks.filter((t) => (isNotionTaskItem(t) ? canViewTasks : canViewJira))}
                pages={canViewDocs ? pages : []}
                members={groupMembers}
                roles={groupRoles}
                canManageChannels={canManageGroup}
                canSendMessages={tab === "dm" ? true : canSendMessages}
                canAttachFiles={tab === "dm" ? Boolean(activeGroup || groups[0]) : canAttachFiles}
                canEditDocs={canEditDocs}
                canViewTasks={canViewTasks}
                canViewJira={canViewJira}
                canViewDocs={canViewDocs}
                canViewMedia={canViewMedia}
                canViewGit={canGitRead}
                canVoiceConnect={tab === "dm" ? true : canVoiceConnect}
                activeVoiceChannelId={activeVoiceChannel?.id || null}
                speakingUserIds={speakingUserIds}
                speakingSpectra={speakingSpectra}
                onJoinVoice={handleJoinVoice}
                onActiveChannelChange={(ch) => {
                  setSelectedChatChannelId(ch.id);
                  if (ch.kind !== "dm" && ch.work_group_id) {
                    channelByGroupRef.current = {
                      ...channelByGroupRef.current,
                      [ch.work_group_id]: ch.id,
                    };
                  }
                }}
                onDMsUpdated={setDms}
                onOpenTasks={(target) => {
                  if (target === "jira" && canViewJira) setTab("jira");
                  else if (canViewTasks) setTab("tasks");
                  else if (canViewJira) setTab("jira");
                }}
                onOpenMedia={
                  canViewMedia
                    ? (taskId) => {
                        setMediaTaskFilter(taskId || "");
                        setTab("media");
                      }
                    : undefined
                }
                onOpenGit={canGitRead ? () => setTab("git") : undefined}
                onOpenPage={canViewDocs ? (pageId) => openPage(pageId) : undefined}
                onCreatePage={canEditDocs ? () => openDocCreateModal(null, "all", "blank-doc") : undefined}
                onOpenGlobalSearch={() => setShowPalette(true)}
                onPopOutDM={(ch) => {
                  setPopupDmChannelId(ch.id);
                  setPopupDmMinimized(false);
                }}
                onInspectProfile={(uid) => setInspectUserId(uid)}
                wsEvents={{
                  subscribe: subscribeChannelWS,
                  sendTyping: sendTypingWS,
                  stopTyping: stopTypingWS,
                  lastEvent: lastWsEvent,
                }}
              />
            )}

            {tab === "doc" && activeGroup && canViewDocs && (
              activePage ? (
                activePage.doc_type === "sheet" ? (
                  <SpreadsheetEditor
                    groupId={activeGroup.id}
                    userId={user.id}
                    page={activePage}
                    pages={pages}
                    roles={groupRoles}
                    canEdit={canEditDocs && activePage.can_edit !== false}
                    canConfigureAccess={Boolean((activePage.is_author || canAdminGroup || effectiveIsOwner) && !previewRole)}
                    presenceEditors={pagePresence[activePage.id] || []}
                    onPresenceUpdate={sendPagePresenceWS}
                    remoteUpdate={remotePageUpdate?.page_id === activePage.id ? remotePageUpdate : null}
                    onOpenCreate={canEditDocs ? () => openDocCreateModal(null, "sheet", "blank-sheet") : undefined}
                    onOpenEditorSettings={() => {
                      setSecurityModalTab("editor");
                      setShowSecurity(true);
                    }}
                    onUpdated={(updated) => {
                      setActivePage(updated);
                      setFastCache(`page:${user.id}:${updated.id}`, updated);
                      setPages((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
                    }}
                    onTrashed={(trashedId) => {
                      const remaining = pages.filter((p) => p.id !== trashedId);
                      setPages(remaining);
                      if (remaining.length > 0) {
                        openPage(remaining[0].id);
                      } else {
                        setActivePage(null);
                      }
                    }}
                  />
                ) : (
                  <NotionEditor
                    groupId={activeGroup.id}
                    userId={user.id}
                    page={activePage}
                    pages={pages}
                    roles={groupRoles}
                    canEdit={canEditDocs && activePage.can_edit !== false}
                    canConfigureAccess={Boolean((activePage.is_author || canAdminGroup || effectiveIsOwner) && !previewRole)}
                    presenceEditors={pagePresence[activePage.id] || []}
                    onPresenceUpdate={sendPagePresenceWS}
                    remoteUpdate={remotePageUpdate?.page_id === activePage.id ? remotePageUpdate : null}
                    users={allUsers}
                    pageTasks={tasks.filter((t) => (isNotionTaskItem(t) ? canViewTasks : canViewJira))}
                    canManageTasks={canManageTasks}
                    onOpenCreate={canEditDocs ? () => openDocCreateModal(null, "doc", "blank-doc") : undefined}
                    onOpenEditorSettings={() => {
                      setSecurityModalTab("editor");
                      setShowSecurity(true);
                    }}
                    onTasksChanged={() => api.listTasks(activeGroup.id).then((r) => setTasks(r.tasks))}
                    onOpenTask={(issueId) => {
                      setTaskFocusRequest({ issueId, seq: Date.now() });
                      setTab("tasks");
                    }}
                    onUpdated={(updated) => {
                      setActivePage(updated);
                      setFastCache(`page:${user.id}:${updated.id}`, updated);
                      setPages((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
                    }}
                    onTrashed={(trashedId) => {
                      const remaining = pages.filter((p) => p.id !== trashedId);
                      setPages(remaining);
                      if (remaining.length > 0) {
                        openPage(remaining[0].id);
                      } else {
                        setActivePage(null);
                      }
                    }}
                  />
                )
              ) : (
                <div className="max-w-lg mx-auto my-12 rounded-2xl border border-zinc-800/80 bg-zinc-900/35 p-8 text-center space-y-5">
                  <div className="w-11 h-11 rounded-2xl border border-zinc-700/80 bg-zinc-900 flex items-center justify-center mx-auto text-zinc-200">
                    <FileText className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-[16px] font-semibold text-white">
                      No docs or sheets in {activeGroup.name} yet
                    </h3>
                    <p className="text-[13px] text-zinc-400">
                      Create a named Document, Spreadsheet, or start from a template with custom access rights.
                    </p>
                  </div>
                  {canEditDocs && (
                    <div className="flex flex-wrap justify-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => openDocCreateModal(null, "doc", "blank-doc")}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-zinc-200 px-4 py-2 text-[13px] font-semibold text-zinc-950 transition"
                      >
                        <Plus className="w-4 h-4" /> New Doc
                      </button>
                      <button
                        type="button"
                        onClick={() => openDocCreateModal(null, "sheet", "blank-sheet")}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 px-4 py-2 text-[13px] font-medium text-emerald-300 transition"
                      >
                        <FileSpreadsheet className="w-4 h-4" /> New Spreadsheet
                      </button>
                      <button
                        type="button"
                        onClick={() => openDocCreateModal(null, "all", "browse")}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-4 py-2 text-[13px] font-medium text-zinc-200 transition"
                      >
                        <Sparkles className="w-4 h-4 text-amber-300" /> Browse Templates
                      </button>
                    </div>
                  )}
                </div>
              )
            )}

            {((tab === "tasks" && canViewTasks) || (tab === "jira" && canViewJira)) && activeGroup && (
              <TaskHub
                groupId={activeGroup.id}
                currentUserId={user.id}
                mode={tab === "jira" ? "jira" : "notion"}
                tasks={tasks}
                users={allUsers}
                canManage={tab === "jira" ? canManageJira : canManageTasks}
                focusIssueRequest={taskFocusRequest}
                onTasksChanged={() => api.listTasks(activeGroup.id).then((r) => setTasks(r.tasks))}
                onSwitchMode={
                  (tab === "jira" ? canViewTasks : canViewJira)
                    ? (nextMode) => setTab(nextMode === "jira" ? "jira" : "tasks")
                    : undefined
                }
                onOpenDoc={canViewDocs ? (pageId) => openPage(pageId) : undefined}
                onOpenTaskMedia={
                  canViewMedia
                    ? (taskId) => {
                        setMediaTaskFilter(taskId);
                        setTab("media");
                      }
                    : undefined
                }
              />
            )}

            {tab === "media" && activeGroup && canViewMedia && (
              <MediaHub
                key={`${activeGroup.id}-${mediaTaskFilter}`}
                groupId={activeGroup.id}
                tasks={tasks.filter((t) => (isNotionTaskItem(t) ? canViewTasks : canViewJira))}
                channels={groupChannels}
                roles={groupRoles}
                members={groupMembers}
                allUsers={allUsers}
                canAttach={canAttachFiles}
                canEditAssets={canEditAssets}
                initialTaskFilter={mediaTaskFilter}
              />
            )}

            {tab === "git" && activeGroup && canGitRead && (
              <GitHubPanel
                groupId={activeGroup.id}
                allUsers={allUsers}
                canMaintain={canGitMaintain}
                lastWsEvent={lastWsEvent}
              />
            )}

            {tab === "automations" && activeGroup && canViewAutomations && (
              <AutomationHub groupId={activeGroup.id} canManage={canManageGroup} />
            )}

            {tab === "roles" && activeGroup && (
              <RoleManager
                groupId={activeGroup.id}
                permissionCatalog={permCatalog}
                allUsers={allUsers}
                currentUserId={user.id}
                canManageRoles={realCanManageRoles}
                canManageUsers={canManageUsers}
                previewRoleId={previewRoleId}
                onPreviewRole={(rid) => setPreviewRoleId(rid)}
                onStartDM={(uid) => handleStartDMWithUser([uid])}
                onChanged={() => loadWorkspace().then(() => loadGroupData(activeGroup.id))}
              />
            )}

            {tab === "trash" && activeGroup && canViewTrash && (
              <TrashPagesView
                groupId={activeGroup.id}
                onRestored={() => loadGroupData(activeGroup.id)}
              />
            )}

            {tab === "admin" && user.is_org_owner && (
              <OrgAdminPanel
                users={allUsers}
                onUsersChanged={() => api.listUsers().then((r) => setAllUsers(r.users))}
                groups={groups}
                activeGroupId={activeGroupId}
                organization={organization}
                smtpConfigured={smtpConfigured}
                onOrganizationChanged={() => void loadWorkspace()}
                onWorkspaceRefresh={() =>
                  void loadWorkspace().then(() => {
                    if (activeGroupId) void loadGroupData(activeGroupId);
                  })
                }
                onOpenInviteModal={() => setShowInviteModal(true)}
                onOpenRolesTab={(gid) => {
                  setActiveGroupId(gid);
                  setTab("roles");
                }}
              />
            )}
          </>
        )}
        </main>
        {showRightSideChat && activeGroup && canViewGroup && groupChannels.length > 0 && (
          <WorkspaceSideChat
            channels={groupChannels}
            initialChannelId={channelByGroupRef.current[activeGroup.id] || ""}
            currentUser={user}
            canSendMessages={canSendMessages}
            onClose={() => setShowRightSideChat(false)}
            wsEvents={{
              subscribe: subscribeChannelWS,
              sendTyping: sendTypingWS,
              stopTyping: stopTypingWS,
              lastEvent: lastWsEvent,
            }}
            title={`${activeGroup.name} Chat`}
          />
        )}
        </div>

        {/* Native Mobile App Bottom Navigation Bar (auto-hides while virtual keyboard is open) */}
        {!mobileKeyboardOpen && (
        <nav
          aria-label="Mobile Navigation"
          className="md:hidden shrink-0 border-t border-zinc-800/90 bg-[#09090c] ow-safe-bar-bottom px-1.5 pt-1.5 grid grid-cols-5 gap-1"
        >
          <button
            type="button"
            disabled={!activeGroup || !canViewGroup}
            onClick={() => setTab("chat")}
            className={`flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[10px] font-medium transition disabled:opacity-35 ${
              tab === "chat" ? "bg-zinc-800/90 text-white" : "text-zinc-400 active:bg-zinc-900"
            }`}
          >
            <MessageSquare className="w-4 h-4" />
            <span>Chat</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (!selectedChatChannelId && dms.length > 0) setSelectedChatChannelId(dms[0].id);
              setTab("dm");
            }}
            className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[10px] font-medium transition ${
              tab === "dm" ? "bg-zinc-800/90 text-white" : "text-zinc-400 active:bg-zinc-900"
            }`}
          >
            <span className="relative">
              <MessageCircle className="w-4 h-4" />
              {totalUnreadDMs > 0 && (
                <span className="absolute -top-1.5 -right-2 min-w-[14px] h-[14px] px-0.5 rounded-full bg-indigo-500 text-[9px] font-bold text-white flex items-center justify-center">
                  {totalUnreadDMs > 9 ? "9+" : totalUnreadDMs}
                </span>
              )}
            </span>
            <span>DMs</span>
          </button>
          <button
            type="button"
            disabled={!activeGroup || (!canViewJira && !canViewTasks)}
            onClick={() => setTab(canViewJira ? "jira" : "tasks")}
            className={`flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[10px] font-medium transition disabled:opacity-35 ${
              tab === "jira" || tab === "tasks" ? "bg-zinc-800/90 text-white" : "text-zinc-400 active:bg-zinc-900"
            }`}
          >
            <Kanban className="w-4 h-4" />
            <span>{canViewJira ? "Board" : "Tasks"}</span>
          </button>
          <button
            type="button"
            disabled={!activeGroup || !canViewDocs}
            onClick={() => setTab("doc")}
            className={`flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[10px] font-medium transition disabled:opacity-35 ${
              tab === "doc" ? "bg-zinc-800/90 text-white" : "text-zinc-400 active:bg-zinc-900"
            }`}
          >
            <FileText className="w-4 h-4" />
            <span>Docs</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className={`flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[10px] font-medium transition ${
              mobileMenuOpen || ["media", "git", "automations", "roles", "trash", "admin"].includes(tab)
                ? "text-white bg-zinc-900"
                : "text-zinc-400 active:bg-zinc-900"
            }`}
          >
            <Menu className="w-4 h-4" />
            <span>More</span>
          </button>
        </nav>
        )}

        {showNotifications && (
          <div
            className="fixed inset-0 z-[140]"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setShowNotifications(false);
            }}
          >
            <div className="fixed inset-x-3 top-[calc(3.5rem+env(safe-area-inset-top,0px))] md:inset-x-auto md:left-4 md:top-14 md:w-80 rounded-2xl border border-zinc-700/90 bg-zinc-900 shadow-2xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between border-b border-zinc-800 pb-2 gap-2">
                <span className="text-xs font-semibold text-white">Inbox &amp; Reminders</span>
                <div className="flex items-center gap-2">
                  {browserPushPerm === "default" && (
                    <button onClick={requestDesktopPush} className="text-[11px] text-amber-300 hover:underline">
                      Enable Alerts
                    </button>
                  )}
                  {unreadCount > 0 && (
                    <button onClick={markAllRead} className="text-[11px] text-indigo-300 hover:underline">
                      Mark all read
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowNotifications(false)}
                    aria-label="Close notifications"
                    className="p-1 rounded-lg hover:bg-zinc-800 text-zinc-400 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="max-h-72 overflow-y-auto ow-scroll-gutter space-y-1.5">
                {notifications.length === 0 && <p className="text-xs text-zinc-400 py-4 text-center">No notifications yet.</p>}
                {notifications.map((n) => (
                  <button
                    key={n.id}
                    onClick={() => handleNotificationClick(n)}
                    className={`w-full text-left rounded-xl p-2.5 text-xs border transition ${
                      n.read_at
                        ? "border-zinc-800/70 bg-zinc-950/50 text-zinc-300 hover:bg-zinc-900"
                        : "border-indigo-500/35 bg-indigo-500/10 text-zinc-100 hover:bg-indigo-500/20"
                    }`}
                  >
                    <p className="font-semibold">{n.title}</p>
                    <p className="text-[11px] text-zinc-300/85 mt-0.5">{n.body}</p>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        <AppInstallModal open={showInstallModal} onClose={() => setShowInstallModal(false)} />

        {activeVoiceChannel && (
          <VoiceRoomPanel
            key={activeVoiceChannel.id}
            channel={activeVoiceChannel}
            retrySignal={voiceRetrySignal}
            sideChatChannels={groupChannels}
            currentUser={user}
            canSendMessages={canSendMessages}
            workspaceSideChatOpen={showRightSideChat}
            onToggleWorkspaceSideChat={() => setShowRightSideChat((v) => !v)}
            wsEvents={{
              subscribe: subscribeChannelWS,
              sendTyping: sendTypingWS,
              stopTyping: stopTypingWS,
              lastEvent: lastWsEvent,
            }}
            onStatusChange={handleVoiceStatusChange}
            onSpeakingUsersChange={setSpeakingUserIds}
            onSpeakingSpectraChange={setSpeakingSpectra}
            onDisconnected={handleVoiceDisconnected}
          />
        )}
      </div>

      {/* WhatsApp-Desktop-Style Live Incoming DM Toast Popup */}
      {dmToast && (
        <div
          className={`fixed right-4 ${
            popupDmChannelId
              ? "bottom-[490px]"
              : activeVoiceChannel
                ? "bottom-24"
                : "bottom-4"
          } z-50 w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-emerald-500/40 bg-zinc-900/98 p-3 shadow-2xl shadow-black/70 backdrop-blur space-y-2`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <PersonalizedAvatar
                user={dmToast.authorId ? allUsers.find((u) => u.id === dmToast.authorId) : undefined}
                nameFallback={dmToast.authorName}
                sizeClass="w-8 h-8"
                textSizeClass="text-xs"
                onlineOverride={dmToast.authorId ? onlineUserIds.has(dmToast.authorId) : true}
                showStatusDot
                showBadge={false}
              />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-zinc-100 truncate">{dmToast.authorName}</p>
                <p className="text-[10px] text-emerald-400">New Direct Message</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDmToast(null)}
              className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-white"
              title="Dismiss"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-xs text-zinc-200 line-clamp-2 break-words">{dmToast.body}</p>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setPopupDmChannelId(dmToast.channelId);
                setPopupDmMinimized(false);
                setDmToast(null);
              }}
              className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1 text-[11px] font-semibold text-white transition"
            >
              Reply in Popup
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedChatChannelId(dmToast.channelId);
                setTab("dm");
                setDmToast(null);
              }}
              className="rounded-lg border border-zinc-700 bg-zinc-800 hover:bg-zinc-700 px-2.5 py-1 text-[11px] text-zinc-200 transition"
            >
              Open DMs
            </button>
          </div>
        </div>
      )}

      {/* Floating WhatsApp-Desktop-Style DM Chat Window */}
      {(() => {
        const popupDm = popupDmChannelId ? dms.find((d) => d.id === popupDmChannelId) : undefined;
        if (!popupDm) return null;
        return (
          <DMFloatPopup
            channel={popupDm}
            currentUser={user}
            allUsers={allUsers}
            onlineUserIds={onlineUserIds}
            bottomOffsetClass={activeVoiceChannel ? "bottom-20" : "bottom-4"}
            minimized={popupDmMinimized}
            onToggleMinimize={() => setPopupDmMinimized((v) => !v)}
            onExpandFull={() => {
              setSelectedChatChannelId(popupDm.id);
              setPopupDmChannelId("");
              setTab("dm");
            }}
            onStartCall={(ch) => handleJoinVoice(ch)}
            onClose={() => {
              setPopupDmChannelId("");
              setPopupDmMinimized(false);
            }}
            onDMRead={(chId) => {
              setDms((prev) => prev.map((d) => (d.id === chId ? { ...d, unread_count: 0 } : d)));
            }}
            wsEvents={{
              subscribe: subscribeChannelWS,
              sendTyping: sendTypingWS,
              stopTyping: stopTypingWS,
              lastEvent: lastWsEvent,
            }}
          />
        );
      })()}

      <InviteModal
        open={showInviteModal}
        onClose={() => setShowInviteModal(false)}
        orgName={organization?.name || "OpenWork"}
        groups={groups}
        defaultGroupId={activeGroupId || organization?.default_group_id || groups[0]?.id}
        channelsByGroup={activeGroupId ? { [activeGroupId]: groupChannels } : {}}
        rolesByGroup={activeGroupId ? { [activeGroupId]: groupRoles } : {}}
      />

      {/* Work Group Settings Modal */}
      {showGroupSettings && activeGroup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form onSubmit={handleSaveGroupSettings} className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-zinc-800">
              <h3 className="text-sm font-semibold">Work Group Settings</h3>
              <button type="button" onClick={() => setShowGroupSettings(false)} className="p-1 text-zinc-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Name</label>
              <input
                type="text"
                required
                value={editGroupName}
                onChange={(e) => setEditGroupName(e.target.value)}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Description</label>
              <textarea
                rows={2}
                value={editGroupDesc}
                onChange={(e) => setEditGroupDesc(e.target.value)}
                className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Visibility</label>
              <CustomSelect
                size="sm"
                ariaLabel="Edit group visibility"
                value={editGroupVis}
                onChange={(val) => setEditGroupVis(val as "open" | "private")}
                options={[
                  { value: "open", label: "Open (All company members)" },
                  { value: "private", label: "Private (Invite only)" },
                ]}
              />
            </div>
            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={handleArchiveGroup}
                className="text-xs text-red-400 hover:underline"
              >
                Archive Group
              </button>
              <div className="flex gap-2.5">
                <button type="button" onClick={() => setShowGroupSettings(false)} className="px-4 py-2 rounded-xl border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 text-[13px] text-zinc-300 transition">
                  Cancel
                </button>
                <button type="submit" className="rounded-xl bg-white hover:bg-zinc-200 px-4 py-2 text-[13px] font-semibold text-zinc-950 transition">
                  Save Changes
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Profile Personalisation, Special ID & Security Modal */}
      {showSecurity && (
        <SecurityModal
          user={user}
          twoFAEnabled={twoFA}
          initialTab={securityModalTab}
          onTwoFAChanged={(enabled) => setTwoFA(enabled)}
          onUserUpdated={handleSelfUserUpdated}
          onClose={() => setShowSecurity(false)}
        />
      )}

      {/* Discord-Style Teammate Profile Inspection Card */}
      {inspectUserId && (() => {
        const target = inspectUserId === user.id ? user : allUsers.find((u) => u.id === inspectUserId);
        if (!target) return null;
        const memberInfo = groupMembers.find((m) => m.user_id === target.id);
        return (
          <UserProfileCardModal
            targetUser={target}
            member={memberInfo}
            isSelf={target.id === user.id}
            isOnline={target.id === user.id ? target.status !== "offline" : onlineUserIds.has(target.id)}
            onStartDM={(uid) => void handleStartDMWithUser([uid], true)}
            onEditOwnProfile={() => {
              setSecurityModalTab("profile");
              setShowSecurity(true);
            }}
            onClose={() => setInspectUserId("")}
          />
        );
      })()}

      {/* Ctrl+K Server-Backed Full-Text Global Command Palette */}
      {showPalette && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Global workspace search"
          className="fixed inset-0 z-50 flex items-start justify-center pt-16 sm:pt-20 bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setShowPalette(false)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 border-b border-zinc-800/80 px-5 py-3.5">
              <Search className="w-4 h-4 text-zinc-400 shrink-0" />
              <input
                type="text"
                autoFocus
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setPaletteIndex((i) => Math.min(Math.max(0, visibleSearchResults.length - 1), i + 1));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setPaletteIndex((i) => Math.max(0, i - 1));
                  } else if (e.key === "Enter" && visibleSearchResults[paletteIndex]) {
                    e.preventDefault();
                    void handlePaletteSelect(visibleSearchResults[paletteIndex]);
                  }
                }}
                aria-label="Search across docs, messages, issues, files, people, and repos"
                placeholder="Search docs, chat messages, issues, files, #specialID... (try msg: or doc:)"
                className="flex-1 bg-transparent text-[15px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
              />
              {paletteSearching && (
                <span className="text-[11px] font-mono text-zinc-400 shrink-0">Searching...</span>
              )}
              <kbd className="rounded border border-zinc-700 bg-zinc-900 px-2 py-0.5 font-mono text-[11px] text-zinc-400">
                ESC
              </kbd>
            </div>

            {/* Category Filter Chips */}
            <div role="tablist" aria-label="Filter search results by type" className="px-4 py-2.5 border-b border-zinc-800/80 bg-[#0d0d11] flex flex-wrap gap-1.5">
              {(
                [
                  ["", "All"],
                  ["message", "Messages"],
                  ...(canViewDocs ? ([["page", "Docs & Sheets"]] as const) : []),
                  ...(canViewTasks || canViewJira ? ([["task", "Issues"]] as const) : []),
                  ...(canViewMedia ? ([["asset", "Media & Files"]] as const) : []),
                  ["user", "People"],
                  ["channel", "Channels"],
                  ...(canGitRead ? ([["git_repo", "Git Repos"]] as const) : []),
                ] as const
              ).map(([kindKey, label]) => (
                <button
                  key={kindKey || "all"}
                  type="button"
                  role="tab"
                  aria-selected={paletteKind === kindKey}
                  onClick={() => setPaletteKind(kindKey)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
                    paletteKind === kindKey
                      ? "bg-white text-zinc-950 font-semibold"
                      : "text-zinc-300 bg-zinc-900 hover:bg-zinc-800 hover:text-white"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="max-h-[420px] overflow-y-auto ow-scroll-gutter p-2.5 space-y-1 text-[13px]">
              {paletteQuery.trim() === "" && groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => {
                    setActiveGroupId(g.id);
                    setShowPalette(false);
                  }}
                  className="w-full text-left px-3.5 py-2.5 rounded-xl hover:bg-zinc-900 text-zinc-100 flex items-center justify-between transition"
                >
                  <span className="font-medium">Group: {g.name}</span>
                  <span className="text-zinc-400 capitalize text-xs">{g.visibility}</span>
                </button>
              ))}
              {visibleSearchResults.map((hit, idx) => {
                const meta = getSearchKindMeta(hit.kind);
                const snippetParts = parseSnippetHighlights(hit.snippet);
                const isSelected = idx === paletteIndex;
                return (
                  <button
                    key={`${hit.kind}-${hit.id}`}
                    type="button"
                    onMouseEnter={() => setPaletteIndex(idx)}
                    onClick={() => void handlePaletteSelect(hit)}
                    className={`w-full text-left px-3.5 py-2.5 rounded-xl flex flex-col gap-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 ${
                      isSelected ? "bg-zinc-900 border border-zinc-700/80" : "border border-transparent hover:bg-zinc-900/75"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 w-full">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${meta.badgeClass}`}>
                          {meta.label}
                        </span>
                        <span className="truncate font-semibold text-white">{hit.title}</span>
                      </div>
                      <span className="shrink-0 text-zinc-400 text-xs">{hit.subtitle}</span>
                    </div>
                    {snippetParts.length > 0 && (
                      <p className="text-xs text-zinc-300 line-clamp-2 pl-1">
                        {snippetParts.map((part, pIdx) =>
                          part.highlight ? (
                            <mark key={pIdx} className="rounded bg-amber-400/25 text-amber-200 px-1 font-medium">
                              {part.text}
                            </mark>
                          ) : (
                            <React.Fragment key={pIdx}>{part.text}</React.Fragment>
                          )
                        )}
                      </p>
                    )}
                  </button>
                );
              })}
              {paletteQuery.trim() !== "" && !paletteSearching && visibleSearchResults.length === 0 && (
                <p className="px-3 py-8 text-center text-zinc-400">
                  No full-text matches found for &ldquo;{paletteQuery}&rdquo;.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      <DocCreateModal
        open={docCreateModal.open}
        pages={pages}
        roles={groupRoles}
        authorHandle={user.username}
        initialParentId={docCreateModal.parentId}
        initialFilter={docCreateModal.filter}
        initialTemplateId={docCreateModal.templateId}
        onClose={() => setDocCreateModal((prev) => ({ ...prev, open: false }))}
        onCreate={handleCreateDocOrSheet}
      />

      {/* Members Roster Overlay rendered at root level so it never clips under sidebars */}
      {showActiveRosterPopover && (
        <>
          <div
            className="fixed inset-0 z-[65] bg-black/55 md:bg-black/20 backdrop-blur-[1px]"
            onClick={() => setShowActiveRosterPopover(false)}
          />
          <div
            role="dialog"
            aria-label="Active workspace members"
            className={`fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom,0px))] max-h-[78dvh] h-[460px] z-[70] md:inset-x-auto md:bottom-4 md:w-[348px] md:h-[500px] md:max-h-[calc(100dvh-2rem)] rounded-2xl border border-zinc-700/80 bg-[#0d0d12]/98 backdrop-blur-xl shadow-2xl overflow-hidden flex flex-col ${
              collapsedSidebar ? "md:left-[88px]" : "md:left-[288px] lg:left-[304px]"
            }`}
          >
            <ActiveMembersList
              allUsers={allUsers}
              members={activeGroup ? groupMembers : undefined}
              onlineUserIds={onlineUserIds}
              currentUser={user}
              title={activeGroup ? `${activeGroup.name} Members` : "Workspace Members"}
              onInspectProfile={(uid) => {
                setShowActiveRosterPopover(false);
                setInspectUserId(uid);
              }}
              onStartDM={(uid) => {
                setShowActiveRosterPopover(false);
                setMobileMenuOpen(false);
                void handleStartDMWithUser([uid], true);
              }}
              onClose={() => setShowActiveRosterPopover(false)}
            />
          </div>
        </>
      )}
    </div>
  );
}
