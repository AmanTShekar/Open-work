import type {
  AnnotationDTO,
  ApprovalStatus,
  AssetAccessResponse,
  AssetAccessScope,
  AssetDTO,
  AuditLogDTO,
  AuthBootstrapResponse,
  AutomationRuleDTO,
  AutomationRunDTO,
  ChannelDTO,
  ChannelReadReceiptDTO,
  CodeRemarkDTO,
  GitBranchDTO,
  GitCommitDTO,
  GitFileContentDTO,
  GitPullRequestDTO,
  GitTreeEntryDTO,
  GuestPortalResponse,
  GuestShareDTO,
  InvitePreviewResponse,
  IssueType,
  JiraConnectionDTO,
  MailSettingsResponse,
  MemberDTO,
  MessageDTO,
  NotificationDTO,
  OrgInviteDTO,
  OrganizationDTO,
  PageDTO,
  PageVersionDTO,
  PermissionDef,
  PushEventDTO,
  RepoAccessDTO,
  RepoDTO,
  RoleDTO,
  SearchResultDTO,
  SessionDTO,
  SprintDTO,
  SystemStatusResponse,
  TaskCommentDTO,
  TaskDTO,
  TaskGitLinkDTO,
  TrashTaskDTO,
  UserSummary,
  UserWorkspaceStateDTO,
  VoiceJoinResponse,
  WorkGroupSummary,
  ZipEntryDTO,
} from "./types";

export const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8080/api/v1";

let accessTokenMemory = "";

export function setAccessToken(token: string) {
  accessTokenMemory = token;
}

export function getAccessToken(): string {
  return accessTokenMemory;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const sessionExpiredListeners = new Set<() => void>();

export function subscribeSessionExpired(listener: () => void): () => void {
  sessionExpiredListeners.add(listener);
  return () => {
    sessionExpiredListeners.delete(listener);
  };
}

function notifySessionExpired() {
  sessionExpiredListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  });
}

export async function checkApiHealth(timeoutMs = 4000): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_BASE.replace(/\/api\/v1$/, "")}/health`, {
      cache: "no-store",
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function rawFetch<T>(path: string, init: RequestInit = {}, retryOn401 = true): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  const hadToken = Boolean(accessTokenMemory);
  if (accessTokenMemory) {
    headers.set("Authorization", `Bearer ${accessTokenMemory}`);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    credentials: "include",
  });

  if (res.status === 401 && !path.startsWith("/auth/")) {
    if (retryOn401) {
      const refreshed = await tryRefreshSession();
      if (refreshed) {
        return rawFetch<T>(path, init, false);
      }
    } else {
      setAccessToken("");
    }
    if (hadToken || !retryOn401) {
      notifySessionExpired();
    }
  }

  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }

  if (!res.ok) {
    throw new ApiError(res.status, (data.error as string) || `Request failed (${res.status})`);
  }
  return data as T;
}

let refreshInFlight: Promise<boolean> | null = null;

export async function tryRefreshSession(): Promise<boolean> {
  if (refreshInFlight) {
    return refreshInFlight;
  }
  refreshInFlight = (async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) {
        setAccessToken("");
        return false;
      }
      const data = (await res.json()) as { access_token?: string };
      if (data.access_token) {
        setAccessToken(data.access_token);
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

export const api = {
  // Auth, Bootstrap, Mail Verification & Security
  bootstrapAuth: () => rawFetch<AuthBootstrapResponse>("/auth/bootstrap", {}, false),

  checkEmail: (email: string) =>
    rawFetch<{ email: string; valid_syntax: boolean; mx_valid: boolean; reason: string }>(
      "/auth/check-email",
      { method: "POST", body: JSON.stringify({ email }) },
      false
    ),

  forgotPassword: (identifier: string) =>
    rawFetch<{ ok: boolean; mail_configured: boolean; message: string }>(
      "/auth/forgot-password",
      { method: "POST", body: JSON.stringify({ identifier }) },
      false
    ),

  resetPassword: (payload: { email?: string; code?: string; token?: string; new_password: string }) =>
    rawFetch<{ reset: boolean }>(
      "/auth/reset-password",
      { method: "POST", body: JSON.stringify(payload) },
      false
    ),

  sendVerificationEmail: () =>
    rawFetch<{ sent?: boolean; already_verified?: boolean; email?: string }>("/auth/verify-email/send", {
      method: "POST",
    }),

  confirmVerificationEmail: (code: string) =>
    rawFetch<{ email_verified: boolean }>("/auth/verify-email/confirm", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),

  previewInvite: (code: string) =>
    rawFetch<InvitePreviewResponse>(`/invites/preview/${encodeURIComponent(code)}`, {}, false),

  register: (payload: {
    email: string;
    username: string;
    display_name: string;
    password: string;
    invite_code?: string;
    organization?: {
      name: string;
      slug?: string;
      description?: string;
      industry?: string;
      team_size?: string;
      accent_color?: string;
      registration_mode?: "invite_only" | "open";
    };
    initial_group?: {
      name: string;
      description?: string;
      visibility?: "open" | "private";
      starter_pack?: "" | "engineering" | "creative";
    };
    custom_roles?: {
      name: string;
      color: string;
      permissions: number;
      position: number;
    }[];
    initial_channels?: {
      name: string;
      kind: "text" | "voice" | "git_feed";
      visibility?: "open" | "private";
      topic?: string;
      allowed_role_names?: string[];
    }[];
    invites?: {
      email?: string;
      role_name?: string;
      note?: string;
      send_email?: boolean;
      expires_hours?: number;
    }[];
  }) =>
    rawFetch<{
      access_token: string;
      user: UserSummary;
      organization?: OrganizationDTO | null;
      initial_group_id?: string;
      created_invites?: OrgInviteDTO[];
    }>("/auth/register", {
      method: "POST",
      body: JSON.stringify(payload),
    }, false),

  // Organization & Team Invites
  getOrganization: () =>
    rawFetch<{
      has_organization: boolean;
      organization: OrganizationDTO | null;
      smtp_configured: boolean;
      require_email_verification?: boolean;
    }>("/organization"),

  getMailSettings: () => rawFetch<MailSettingsResponse>("/organization/mail"),

  upsertMailSettings: (payload: {
    host?: string;
    port?: string;
    username?: string;
    password?: string;
    from?: string;
    clear?: boolean;
    require_email_verification?: boolean;
  }) => rawFetch<{ ok: boolean; configured: boolean }>("/organization/mail", { method: "PUT", body: JSON.stringify(payload) }),

  testMailSettings: (to?: string) =>
    rawFetch<{ sent: boolean; to: string; mx_valid: boolean }>("/organization/mail/test", {
      method: "POST",
      body: JSON.stringify({ to: to || "" }),
    }),

  adminIssuePasswordReset: (userId: string) =>
    rawFetch<{ email: string; code: string; reset_url: string; email_sent: boolean }>(
      `/users/${userId}/password-reset-link`,
      { method: "POST" }
    ),

  upsertOrganization: (payload: {
    name: string;
    slug?: string;
    description?: string;
    industry?: string;
    team_size?: string;
    accent_color?: string;
    registration_mode?: "invite_only" | "open";
    default_group_id?: string | null;
  }) => rawFetch<{ organization: OrganizationDTO }>("/organization", { method: "PUT", body: JSON.stringify(payload) }),

  listInvites: (workGroupId?: string) =>
    rawFetch<{ invites: OrgInviteDTO[]; smtp_configured: boolean }>(
      workGroupId ? `/invites?work_group_id=${encodeURIComponent(workGroupId)}` : "/invites"
    ),

  createInvites: (payload: {
    work_group_id?: string;
    role_id?: string;
    channel_ids?: string[];
    email?: string;
    emails?: string[];
    note?: string;
    max_uses?: number;
    expires_hours?: number;
    send_email?: boolean;
  }) =>
    rawFetch<{ invites: OrgInviteDTO[]; smtp_configured: boolean }>("/invites", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  resendInvite: (inviteId: string) =>
    rawFetch<{ email_status: string; invite_url: string; smtp_configured?: boolean }>(
      `/invites/${inviteId}/resend`,
      { method: "POST" }
    ),

  revokeInvite: (inviteId: string) =>
    rawFetch<{ revoked: boolean }>(`/invites/${inviteId}`, { method: "DELETE" }),

  acceptInvite: (code: string) =>
    rawFetch<{ joined: boolean; work_group_id: string | null }>("/invites/accept", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),

  login: (payload: { identifier: string; password: string }) =>
    rawFetch<{
      requires_2fa: boolean;
      pending_2fa_token?: string;
      access_token?: string;
      user?: UserSummary;
    }>("/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
    }, false),

  verify2FA: (payload: { pending_2fa_token: string; code: string }) =>
    rawFetch<{ access_token: string; user: UserSummary }>("/auth/2fa/verify", {
      method: "POST",
      body: JSON.stringify(payload),
    }, false),

  logout: () => rawFetch<{ ok: boolean }>("/auth/logout", { method: "POST" }, false),

  me: () => rawFetch<{ user: UserSummary; two_fa: boolean }>("/auth/me"),
  getWorkspaceState: () =>
    rawFetch<{ state: UserWorkspaceStateDTO; cache: string }>("/auth/state"),
  saveWorkspaceState: (payload: Partial<UserWorkspaceStateDTO>) =>
    rawFetch<{ state: UserWorkspaceStateDTO }>("/auth/state", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  setup2FA: () => rawFetch<{ secret: string; otpauth_url: string }>("/auth/2fa/setup", { method: "POST" }),
  enable2FA: (code: string) =>
    rawFetch<{ enabled: boolean; recovery_codes: string[] }>("/auth/2fa/enable", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),
  disable2FA: (password: string) =>
    rawFetch<{ enabled: boolean }>("/auth/2fa/disable", {
      method: "POST",
      body: JSON.stringify({ password }),
    }),

  listSessions: () => rawFetch<{ sessions: SessionDTO[] }>("/auth/sessions"),
  revokeSession: (sessionId: string) =>
    rawFetch<{ revoked: boolean }>(`/auth/sessions/${sessionId}`, { method: "DELETE" }),
  changePassword: (currentPassword: string, newPassword: string) =>
    rawFetch<{ ok: boolean }>("/auth/password", {
      method: "POST",
      body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
    }),

  search: (q: string, kind?: string) =>
    rawFetch<{ results: SearchResultDTO[]; kind?: string }>(
      kind
        ? `/search?q=${encodeURIComponent(q)}&kind=${encodeURIComponent(kind)}`
        : `/search?q=${encodeURIComponent(q)}`
    ),

  // Users & Presence
  listUsers: (q?: string) =>
    rawFetch<{ users: UserSummary[] }>(q ? `/users?q=${encodeURIComponent(q)}` : "/users"),
  checkUserTagAvailability: (tag: string) =>
    rawFetch<{
      tag: string;
      valid: boolean;
      available: boolean;
      is_current: boolean;
      reason: string;
      suggestions: string[];
    }>(`/users/tag-availability?tag=${encodeURIComponent(tag)}`),
  createUser: (payload: { email: string; username: string; display_name: string; password: string }) =>
    rawFetch<{ user: UserSummary }>("/users", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  setUserActive: (userId: string, isActive: boolean) =>
    rawFetch<{ ok: boolean }>(`/users/${userId}/active`, {
      method: "PATCH",
      body: JSON.stringify({ is_active: isActive }),
    }),
  updatePresence: (
    status: UserSummary["status"],
    customStatus: string,
    opts?: { status_source?: UserSummary["status_source"]; custom_status_expires_at?: string | null }
  ) =>
    rawFetch<{ status: UserSummary["status"]; custom_status: string; user?: UserSummary }>("/users/me/presence", {
      method: "PATCH",
      body: JSON.stringify({
        status,
        custom_status: customStatus,
        ...(opts?.status_source ? { status_source: opts.status_source } : {}),
        ...(opts?.custom_status_expires_at !== undefined
          ? { custom_status_expires_at: opts.custom_status_expires_at ?? "" }
          : {}),
      }),
    }),
  updateMyProfile: (
    payload: Partial<{
      display_name: string;
      user_tag: string;
      bio: string;
      pronouns: string;
      accent_color: string;
      banner_color: string;
      avatar_badge: string;
      avatar_url: string;
      status: UserSummary["status"];
      custom_status: string;
      status_source: UserSummary["status_source"];
      custom_status_expires_at: string | null;
      presence_settings: UserSummary["presence_settings"];
    }>
  ) =>
    rawFetch<{ user: UserSummary }>("/users/me/profile", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  // Work Groups & RBAC
  listWorkGroups: () =>
    rawFetch<{ work_groups: WorkGroupSummary[]; permission_catalog: PermissionDef[] }>("/work-groups"),
  createWorkGroup: (payload: {
    name: string;
    slug?: string;
    description?: string;
    visibility: "open" | "private";
    starter_pack?: "" | "engineering" | "creative";
  }) =>
    rawFetch<{ work_group: WorkGroupSummary }>("/work-groups", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateWorkGroup: (
    groupId: string,
    payload: Partial<{ name: string; description: string; visibility: "open" | "private"; archive: boolean }>
  ) =>
    rawFetch<{ work_group: WorkGroupSummary }>(`/work-groups/${groupId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  listRoles: (groupId: string) => rawFetch<{ roles: RoleDTO[] }>(`/work-groups/${groupId}/roles`),
  createRole: (groupId: string, payload: { name: string; color: string; permissions: number; position: number }) =>
    rawFetch<{ role: RoleDTO }>(`/work-groups/${groupId}/roles`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateRole: (
    groupId: string,
    roleId: string,
    payload: Partial<{ name: string; color: string; permissions: number; position: number }>
  ) =>
    rawFetch<{ ok: boolean }>(`/work-groups/${groupId}/roles/${roleId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteRole: (groupId: string, roleId: string) =>
    rawFetch<{ deleted: boolean }>(`/work-groups/${groupId}/roles/${roleId}`, { method: "DELETE" }),
  listMembers: (groupId: string) => rawFetch<{ members: MemberDTO[] }>(`/work-groups/${groupId}/members`),
  assignMember: (groupId: string, userId: string, roleId: string) =>
    rawFetch<{ ok: boolean }>(`/work-groups/${groupId}/members`, {
      method: "POST",
      body: JSON.stringify({ user_id: userId, role_id: roleId }),
    }),
  removeMember: (groupId: string, userId: string) =>
    rawFetch<{ ok: boolean }>(`/work-groups/${groupId}/members/${userId}`, { method: "DELETE" }),

  // Pages (Docs + Trash)
  listPages: (groupId: string) => rawFetch<{ pages: PageDTO[] }>(`/work-groups/${groupId}/pages`),
  listTrashPages: (groupId: string) => rawFetch<{ pages: PageDTO[] }>(`/work-groups/${groupId}/pages/trash`),
  getPage: (groupId: string, pageId: string) => rawFetch<{ page: PageDTO }>(`/work-groups/${groupId}/pages/${pageId}`),
  createPage: (
    groupId: string,
    payload: {
      title: string;
      icon?: string;
      parent_id?: string | null;
      doc_type?: "doc" | "sheet";
      content_json?: unknown;
      access_scope?: "group" | "role_level" | "author_only";
      min_role_position?: number;
      allowed_role_ids?: string[];
      edit_scope?: "group" | "roles" | "author_only";
      edit_min_role_position?: number;
      edit_role_ids?: string[];
    }
  ) =>
    rawFetch<{ page: PageDTO }>(`/work-groups/${groupId}/pages`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updatePage: (
    groupId: string,
    pageId: string,
    payload: Partial<{
      title: string;
      icon: string;
      doc_type: "doc" | "sheet";
      parent_id: string | null;
      clear_parent: boolean;
      content_json: Record<string, unknown>;
      base_updated_at: string;
      save_reason: "manual" | "auto" | "convert";
      access_scope: "group" | "role_level" | "author_only";
      min_role_position: number;
      allowed_role_ids: string[];
      has_allowed_role_ids: boolean;
      edit_scope: "group" | "roles" | "author_only";
      edit_min_role_position: number;
      edit_role_ids: string[];
      has_edit_role_ids: boolean;
    }>
  ) =>
    rawFetch<{ page: PageDTO }>(`/work-groups/${groupId}/pages/${pageId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deletePage: (groupId: string, pageId: string) =>
    rawFetch<{ trashed: boolean }>(`/work-groups/${groupId}/pages/${pageId}`, { method: "DELETE" }),
  restorePage: (groupId: string, pageId: string) =>
    rawFetch<{ restored: boolean }>(`/work-groups/${groupId}/pages/${pageId}/restore`, { method: "POST" }),
  listPageVersions: (groupId: string, pageId: string) =>
    rawFetch<{ versions: PageVersionDTO[] }>(`/work-groups/${groupId}/pages/${pageId}/versions`),
  getPageVersion: (groupId: string, pageId: string, versionId: string) =>
    rawFetch<{ version: PageVersionDTO }>(`/work-groups/${groupId}/pages/${pageId}/versions/${versionId}`),
  restorePageVersion: (groupId: string, pageId: string, versionId: string) =>
    rawFetch<{ page: PageDTO }>(`/work-groups/${groupId}/pages/${pageId}/versions/${versionId}/restore`, {
      method: "POST",
    }),

  // Tasks, Jira Sprints, Comments, CSV Import & Reminders
  listSprints: (groupId: string) =>
    rawFetch<{ sprints: SprintDTO[] }>(`/work-groups/${groupId}/sprints`),
  createSprint: (
    groupId: string,
    payload: { name?: string; goal?: string; start_date?: string | null; end_date?: string | null }
  ) =>
    rawFetch<{ sprint: SprintDTO }>(`/work-groups/${groupId}/sprints`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateSprint: (
    groupId: string,
    sprintId: string,
    payload: Partial<{ name: string; goal: string; start_date: string | null; end_date: string | null }>
  ) =>
    rawFetch<{ sprint: SprintDTO }>(`/work-groups/${groupId}/sprints/${sprintId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  startSprint: (
    groupId: string,
    sprintId: string,
    payload?: { goal?: string; start_date?: string | null; end_date?: string | null }
  ) =>
    rawFetch<{ sprint: SprintDTO }>(`/work-groups/${groupId}/sprints/${sprintId}/start`, {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }),
  completeSprint: (groupId: string, sprintId: string, moveIncompleteTo?: string | null) =>
    rawFetch<{ sprint: SprintDTO; moved_incomplete_count: number }>(
      `/work-groups/${groupId}/sprints/${sprintId}/complete`,
      {
        method: "POST",
        body: JSON.stringify({ move_incomplete_to: moveIncompleteTo || null }),
      }
    ),
  deleteSprint: (groupId: string, sprintId: string) =>
    rawFetch<{ deleted: boolean }>(`/work-groups/${groupId}/sprints/${sprintId}`, {
      method: "DELETE",
    }),

  listTasks: (groupId: string) => rawFetch<{ tasks: TaskDTO[] }>(`/work-groups/${groupId}/tasks`),
  createTask: (
    groupId: string,
    payload: {
      title: string;
      description?: string;
      issue_type?: string;
      status?: string;
      priority?: string;
      story_points?: number | null;
      sprint_id?: string | null;
      parent_task_id?: string | null;
      external_jira_key?: string;
      external_jira_url?: string;
      due_at?: string | null;
      recurrence_rule?: string;
      tags?: string[];
      assignee_ids?: string[];
      blocked_by_ids?: string[];
    }
  ) =>
    rawFetch<{ task: TaskDTO }>(`/work-groups/${groupId}/tasks`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateTask: (
    groupId: string,
    taskId: string,
    payload: Partial<{
      title: string;
      description: string;
      issue_type: string;
      status: string;
      priority: string;
      story_points: number | null;
      clear_story_points: boolean;
      sprint_id: string | null;
      clear_sprint_id: boolean;
      parent_task_id: string | null;
      clear_parent_task_id: boolean;
      external_jira_key: string;
      external_jira_url: string;
      position: number;
      due_at: string | null;
      clear_due_at: boolean;
      recurrence_rule: string;
      tags: string[];
      has_tags: boolean;
      assignee_ids: string[];
      has_assignees: boolean;
      blocked_by_ids: string[];
      has_dependencies: boolean;
    }>
  ) =>
    rawFetch<{ task: TaskDTO; spawned_recurring_task?: TaskDTO | null }>(`/work-groups/${groupId}/tasks/${taskId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  importJiraCSV: (groupId: string, csvText: string, sprintId?: string | null) =>
    rawFetch<{ imported_count: number; tasks: TaskDTO[] }>(`/work-groups/${groupId}/tasks/import-jira-csv`, {
      method: "POST",
      body: JSON.stringify({ csv_text: csvText, sprint_id: sprintId || null }),
    }),
  getJiraConnection: (groupId: string) =>
    rawFetch<JiraConnectionDTO>(`/work-groups/${groupId}/jira/connection`),
  saveJiraConnection: (
    groupId: string,
    payload: {
      site_url: string;
      account_email: string;
      api_token?: string;
      project_key: string;
      jql_filter?: string;
      auto_push?: boolean;
      skip_verify?: boolean;
    }
  ) =>
    rawFetch<{
      connected: boolean;
      site_url: string;
      project_key: string;
      account_name?: string;
      project_name?: string;
      webhook_url?: string;
    }>(`/work-groups/${groupId}/jira/connection`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  disconnectJiraConnection: (groupId: string) =>
    rawFetch<{ disconnected: boolean }>(`/work-groups/${groupId}/jira/connection`, {
      method: "DELETE",
    }),
  testJiraConnection: (groupId: string) =>
    rawFetch<{ ok: boolean; account_name: string; project_name: string }>(`/work-groups/${groupId}/jira/test`, {
      method: "POST",
    }),
  pullJiraIssues: (
    groupId: string,
    payload?: { jql?: string; sprint_id?: string | null; max_results?: number }
  ) =>
    rawFetch<{ created_count: number; updated_count: number; tasks: TaskDTO[] }>(
      `/work-groups/${groupId}/jira/pull`,
      {
        method: "POST",
        body: JSON.stringify(payload || {}),
      }
    ),
  pushTaskToJira: (groupId: string, taskId: string) =>
    rawFetch<{ task: TaskDTO; external_jira_key: string; external_jira_url: string }>(
      `/work-groups/${groupId}/tasks/${taskId}/push-jira`,
      { method: "POST" }
    ),
  listTaskComments: (groupId: string, taskId: string) =>
    rawFetch<{ comments: TaskCommentDTO[] }>(`/work-groups/${groupId}/tasks/${taskId}/comments`),
  createTaskComment: (groupId: string, taskId: string, body: string) =>
    rawFetch<{ comment: TaskCommentDTO }>(`/work-groups/${groupId}/tasks/${taskId}/comments`, {
      method: "POST",
      body: JSON.stringify({ body }),
    }),
  deleteTaskComment: (groupId: string, taskId: string, commentId: string) =>
    rawFetch<{ deleted: boolean }>(`/work-groups/${groupId}/tasks/${taskId}/comments/${commentId}`, {
      method: "DELETE",
    }),
  deleteTask: (groupId: string, taskId: string) =>
    rawFetch<{ trashed: boolean }>(`/work-groups/${groupId}/tasks/${taskId}`, { method: "DELETE" }),
  addReminder: (groupId: string, taskId: string, remindAt: string) =>
    rawFetch<{ reminder_id: string }>(`/work-groups/${groupId}/tasks/${taskId}/reminders`, {
      method: "POST",
      body: JSON.stringify({ remind_at: remindAt, channel: "in_app" }),
    }),

  // Notifications & Audit Logs
  listNotifications: () => rawFetch<{ notifications: NotificationDTO[] }>("/notifications"),
  markNotificationRead: (id: string) => rawFetch<{ ok: boolean }>(`/notifications/${id}/read`, { method: "POST" }),
  listAuditLogs: (groupId?: string) =>
    rawFetch<{ audit_logs: AuditLogDTO[] }>(groupId ? `/audit-logs?work_group_id=${groupId}` : "/audit-logs"),

  // Phase 2: Media Assets, Chunked Uploads, Google Drive & Pin/Timestamp Remarks
  gdriveStatus: () => rawFetch<{ oauth_configured: boolean; connected: boolean }>("/integrations/gdrive/status"),
  gdriveAuthUrl: () => rawFetch<{ auth_url: string }>("/integrations/gdrive/auth-url"),
  disconnectGdrive: () => rawFetch<{ disconnected: boolean }>("/integrations/gdrive", { method: "DELETE" }),

  listAssets: (groupId: string, taskId?: string, channelId?: string) => {
    const qs = new URLSearchParams();
    if (taskId) qs.set("task_id", taskId);
    if (channelId) qs.set("channel_id", channelId);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return rawFetch<{ assets: AssetDTO[] }>(`/work-groups/${groupId}/assets${suffix}`);
  },
  listTrashAssets: (groupId: string) => rawFetch<{ assets: AssetDTO[] }>(`/work-groups/${groupId}/assets/trash`),
  restoreAsset: (groupId: string, assetId: string) =>
    rawFetch<{ restored: boolean }>(`/work-groups/${groupId}/assets/${assetId}/restore`, { method: "POST" }),
  abortUpload: (groupId: string, assetId: string, uploadId?: string) =>
    rawFetch<{ aborted: boolean }>(`/work-groups/${groupId}/assets/${assetId}/upload-abort`, {
      method: "POST",
      body: JSON.stringify({ upload_id: uploadId || "" }),
    }),
  initUpload: (
    groupId: string,
    payload: {
      file_name: string;
      mime_type: string;
      size_bytes: number;
      task_id?: string | null;
      page_id?: string | null;
      channel_id?: string | null;
      access_scope?: AssetAccessScope;
      min_role_position?: number;
      allowed_role_ids?: string[];
      edit_min_role_position?: number;
      version_group_id?: string | null;
    }
  ) =>
    rawFetch<{
      asset_id: string;
      version_group_id: string;
      version_number: number;
      mode: "single" | "multipart";
      upload_url?: string;
      upload_id?: string;
      part_size?: number;
    }>(`/work-groups/${groupId}/assets/upload-init`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  presignUploadPart: (groupId: string, assetId: string, uploadId: string, partNumber: number) =>
    rawFetch<{ upload_url: string }>(`/work-groups/${groupId}/assets/${assetId}/upload-part`, {
      method: "POST",
      body: JSON.stringify({ upload_id: uploadId, part_number: partNumber }),
    }),
  completeUpload: (
    groupId: string,
    assetId: string,
    payload?: { upload_id?: string; parts?: { part_number: number; etag: string }[] }
  ) =>
    rawFetch<{ asset_id: string; size_bytes: number; mime_type: string; zip_manifest: ZipEntryDTO[] }>(
      `/work-groups/${groupId}/assets/${assetId}/upload-complete`,
      {
        method: "POST",
        body: JSON.stringify(payload || {}),
      }
    ),
  linkGoogleDrive: (
    groupId: string,
    payload: {
      url: string;
      file_name?: string;
      mime_type?: string;
      task_id?: string | null;
      channel_id?: string | null;
      access_scope?: AssetAccessScope;
      min_role_position?: number;
      allowed_role_ids?: string[];
      edit_min_role_position?: number;
      version_group_id?: string | null;
    }
  ) =>
    rawFetch<{ asset_id: string; drive_file_id: string; preview_url: string }>(
      `/work-groups/${groupId}/assets/gdrive`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  getAssetAccess: (groupId: string, assetId: string, download = false) =>
    rawFetch<AssetAccessResponse>(`/work-groups/${groupId}/assets/${assetId}/url${download ? "?download=1" : ""}`),
  updateAsset: (
    groupId: string,
    assetId: string,
    payload: Partial<{
      approval_status: ApprovalStatus;
      task_id: string | null;
      clear_task: boolean;
      channel_id: string | null;
      clear_channel: boolean;
      access_scope: AssetAccessScope;
      min_role_position: number;
      allowed_role_ids: string[];
      has_allowed_roles: boolean;
      edit_min_role_position: number;
    }>
  ) =>
    rawFetch<{ ok: boolean }>(`/work-groups/${groupId}/assets/${assetId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteAsset: (groupId: string, assetId: string) =>
    rawFetch<{ trashed: boolean }>(`/work-groups/${groupId}/assets/${assetId}`, { method: "DELETE" }),

  listAnnotations: (groupId: string, assetId: string) =>
    rawFetch<{ annotations: AnnotationDTO[] }>(`/work-groups/${groupId}/assets/${assetId}/annotations`),
  createAnnotation: (
    groupId: string,
    assetId: string,
    payload: { kind: "pin" | "timestamp" | "comment"; x_percent?: number; y_percent?: number; timestamp_ms?: number; body: string }
  ) =>
    rawFetch<{ annotation: AnnotationDTO }>(`/work-groups/${groupId}/assets/${assetId}/annotations`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  toggleAnnotationResolve: (groupId: string, assetId: string, annotationId: string) =>
    rawFetch<{ resolved: boolean }>(
      `/work-groups/${groupId}/assets/${assetId}/annotations/${annotationId}/resolve`,
      { method: "PATCH" }
    ),

  // Phase 3: Channels, DMs, Real-Time Chat & Voice/Video/Screen Share
  listChannels: (groupId: string) =>
    rawFetch<{ channels: ChannelDTO[]; online_user_ids: string[] }>(`/work-groups/${groupId}/channels`),
  createChannel: (
    groupId: string,
    payload: {
      name: string;
      kind: "text" | "voice" | "git_feed";
      visibility: "open" | "private";
      topic?: string;
      member_ids?: string[];
      allowed_role_ids?: string[];
    }
  ) =>
    rawFetch<{ channel: ChannelDTO }>(`/work-groups/${groupId}/channels`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateChannel: (
    groupId: string,
    channelId: string,
    payload: {
      name?: string;
      topic?: string;
      visibility?: "open" | "private";
      member_ids?: string[];
      allowed_role_ids?: string[];
    }
  ) =>
    rawFetch<{ channel: ChannelDTO; member_ids: string[]; role_ids?: string[] }>(`/work-groups/${groupId}/channels/${channelId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteChannel: (groupId: string, channelId: string) =>
    rawFetch<{ deleted: boolean; id: string }>(`/work-groups/${groupId}/channels/${channelId}`, {
      method: "DELETE",
    }),
  listChannelMembers: (groupId: string, channelId: string) =>
    rawFetch<{ member_ids: string[]; role_ids?: string[] }>(`/work-groups/${groupId}/channels/${channelId}/members`),
  manageChannelMember: (groupId: string, channelId: string, userId: string, remove = false) =>
    rawFetch<{ ok: boolean }>(`/work-groups/${groupId}/channels/${channelId}/members`, {
      method: "POST",
      body: JSON.stringify({ user_id: userId, remove }),
    }),

  listDMs: () => rawFetch<{ dms: ChannelDTO[]; online_user_ids?: string[] }>("/dms"),
  startDM: (userIds: string[], name?: string) =>
    rawFetch<{ channel_id: string; existing: boolean }>("/dms", {
      method: "POST",
      body: JSON.stringify({ user_ids: userIds, name }),
    }),
  markChannelRead: (channelId: string) =>
    rawFetch<{ ok: boolean; last_read_at?: string }>(`/channels/${channelId}/read`, { method: "POST" }),

  listMessages: (
    channelId: string,
    opts?: string | { parentId?: string; before?: string; q?: string; kind?: string; pinned?: boolean },
    beforeLegacy?: string
  ) => {
    const params = new URLSearchParams();
    if (typeof opts === "string") {
      if (opts) params.set("parent_id", opts);
      if (beforeLegacy) params.set("before", beforeLegacy);
    } else if (opts) {
      if (opts.parentId) params.set("parent_id", opts.parentId);
      if (opts.before) params.set("before", opts.before);
      if (opts.q) params.set("q", opts.q);
      if (opts.kind) params.set("kind", opts.kind);
      if (opts.pinned) params.set("pinned", "1");
    } else if (beforeLegacy) {
      params.set("before", beforeLegacy);
    }
    const qs = params.toString();
    return rawFetch<{ messages: MessageDTO[]; read_receipts?: ChannelReadReceiptDTO[] }>(
      `/channels/${channelId}/messages${qs ? `?${qs}` : ""}`
    );
  },
  sendMessage: (
    channelId: string,
    payload: { body: string; parent_message_id?: string | null; kind?: string; metadata?: Record<string, unknown>; pin?: boolean }
  ) =>
    rawFetch<{ message: MessageDTO }>(`/channels/${channelId}/messages`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  editMessage: (channelId: string, messageId: string, body: string) =>
    rawFetch<{ ok: boolean; edited_at: string }>(`/channels/${channelId}/messages/${messageId}`, {
      method: "PATCH",
      body: JSON.stringify({ body }),
    }),
  deleteMessage: (channelId: string, messageId: string) =>
    rawFetch<{ deleted: boolean }>(`/channels/${channelId}/messages/${messageId}`, { method: "DELETE" }),
  toggleReaction: (channelId: string, messageId: string, emoji: string) =>
    rawFetch<{ emoji: string; count: number; reacted: boolean }>(`/channels/${channelId}/messages/${messageId}/reactions`, {
      method: "POST",
      body: JSON.stringify({ emoji }),
    }),
  toggleMessagePin: (channelId: string, messageId: string, pinned?: boolean) =>
    rawFetch<{ id: string; is_pinned: boolean; pinned_by: string | null; pinned_by_name: string; pinned_at: string | null }>(
      `/channels/${channelId}/messages/${messageId}/pin`,
      {
        method: "POST",
        body: JSON.stringify(pinned === undefined ? {} : { pinned }),
      }
    ),

  joinVoice: (channelId: string) =>
    rawFetch<VoiceJoinResponse>(`/channels/${channelId}/voice-token`, { method: "POST" }),
  updateVoiceState: (channelId: string, state: { mic_muted: boolean; camera_on: boolean; screen_on: boolean }) =>
    rawFetch<{ ok: boolean }>(`/channels/${channelId}/voice-state`, {
      method: "POST",
      body: JSON.stringify(state),
    }),
  leaveVoice: (channelId: string) =>
    rawFetch<{ left: boolean }>(`/channels/${channelId}/voice-leave`, { method: "POST" }),

  // Phase 4: Active Git Hub & Owner Push Audit
  getMyGitProfile: () =>
    rawFetch<{ gitea_username: string; ssh_public_key: string; gitea_url: string }>("/git/me"),
  addMySSHKey: (title: string, publicKey: string) =>
    rawFetch<{ ok: boolean }>("/git/me/ssh-key", {
      method: "POST",
      body: JSON.stringify({ title, public_key: publicKey }),
    }),
  listGlobalPushEvents: () => rawFetch<{ push_events: PushEventDTO[] }>("/audit-logs/git-pushes"),
  listTaskGitLinks: (groupId: string, taskId: string) =>
    rawFetch<{ git_links: TaskGitLinkDTO[] }>(`/work-groups/${groupId}/tasks/${taskId}/git-links`),

  listRepos: (groupId: string) =>
    rawFetch<{ repos: RepoDTO[]; gitea_configured: boolean }>(`/work-groups/${groupId}/repos`),
  createRepo: (
    groupId: string,
    payload: { name: string; description?: string; default_branch?: string; is_private?: boolean; feed_channel_id?: string | null }
  ) =>
    rawFetch<{ repo: RepoDTO }>(`/work-groups/${groupId}/repos`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateRepo: (
    groupId: string,
    repoId: string,
    payload: Partial<{
      description: string;
      feed_channel_id: string;
      clear_feed_channel: boolean;
      protected_branches: string[];
    }>
  ) =>
    rawFetch<{ ok: boolean }>(`/work-groups/${groupId}/repos/${repoId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  listRepoAccess: (groupId: string, repoId: string) =>
    rawFetch<{ access_list: RepoAccessDTO[] }>(`/work-groups/${groupId}/repos/${repoId}/access`),
  setRepoUserAccess: (groupId: string, repoId: string, userId: string, permission: "read" | "write" | "maintain") =>
    rawFetch<{ ok: boolean }>(`/work-groups/${groupId}/repos/${repoId}/access`, {
      method: "POST",
      body: JSON.stringify({ user_id: userId, permission }),
    }),
  removeRepoUserAccess: (groupId: string, repoId: string, userId: string) =>
    rawFetch<{ ok: boolean }>(`/work-groups/${groupId}/repos/${repoId}/access/${userId}`, { method: "DELETE" }),

  getRepoBranches: (groupId: string, repoId: string) =>
    rawFetch<{ branches: GitBranchDTO[]; offline?: boolean }>(`/work-groups/${groupId}/repos/${repoId}/branches`),
  getRepoTree: (groupId: string, repoId: string, ref: string, path = "") =>
    rawFetch<{ entries: GitTreeEntryDTO[]; offline?: boolean }>(
      `/work-groups/${groupId}/repos/${repoId}/tree?ref=${encodeURIComponent(ref)}&path=${encodeURIComponent(path)}`
    ),
  getRepoFile: (groupId: string, repoId: string, ref: string, path: string) =>
    rawFetch<{ file: GitFileContentDTO }>(
      `/work-groups/${groupId}/repos/${repoId}/file?ref=${encodeURIComponent(ref)}&path=${encodeURIComponent(path)}`
    ),
  commitRepoFile: (
    groupId: string,
    repoId: string,
    payload: { branch: string; path: string; content: string; message: string; sha: string }
  ) =>
    rawFetch<{ committed: boolean }>(`/work-groups/${groupId}/repos/${repoId}/file`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getRepoCommits: (groupId: string, repoId: string, branch: string) =>
    rawFetch<{ commits: GitCommitDTO[]; offline?: boolean }>(
      `/work-groups/${groupId}/repos/${repoId}/commits?branch=${encodeURIComponent(branch)}`
    ),
  getCommitDiff: (groupId: string, repoId: string, sha: string) =>
    rawFetch<{ diff: string }>(`/work-groups/${groupId}/repos/${repoId}/commits/${encodeURIComponent(sha)}/diff`),
  listPullRequests: (groupId: string, repoId: string, state = "open") =>
    rawFetch<{ pull_requests: GitPullRequestDTO[]; offline?: boolean }>(
      `/work-groups/${groupId}/repos/${repoId}/pulls?state=${encodeURIComponent(state)}`
    ),
  createPullRequest: (
    groupId: string,
    repoId: string,
    payload: { title: string; body?: string; head: string; base?: string }
  ) =>
    rawFetch<{ pull_request: GitPullRequestDTO }>(`/work-groups/${groupId}/repos/${repoId}/pulls`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  mergePullRequest: (groupId: string, repoId: string, prNumber: number) =>
    rawFetch<{ merged: boolean }>(`/work-groups/${groupId}/repos/${repoId}/pulls/${prNumber}/merge`, {
      method: "POST",
    }),
  listCodeRemarks: (groupId: string, repoId: string, refType?: string, refId?: string) => {
    const p = new URLSearchParams();
    if (refType) p.set("ref_type", refType);
    if (refId) p.set("ref_id", refId);
    const qs = p.toString();
    return rawFetch<{ remarks: CodeRemarkDTO[] }>(`/work-groups/${groupId}/repos/${repoId}/remarks${qs ? `?${qs}` : ""}`);
  },
  createCodeRemark: (
    groupId: string,
    repoId: string,
    payload: { ref_type: "commit" | "pr" | "file"; ref_id: string; file_path: string; line_number: number; body: string }
  ) =>
    rawFetch<{ remark: CodeRemarkDTO }>(`/work-groups/${groupId}/repos/${repoId}/remarks`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  toggleCodeRemarkResolve: (groupId: string, repoId: string, remarkId: string) =>
    rawFetch<{ resolved: boolean }>(`/work-groups/${groupId}/repos/${repoId}/remarks/${remarkId}/resolve`, {
      method: "PATCH",
    }),
  listRepoPushEvents: (groupId: string, repoId: string) =>
    rawFetch<{ push_events: PushEventDTO[] }>(`/work-groups/${groupId}/repos/${repoId}/pushes`),

  // Phase 5: Unified Trash Restore, Guest Share Management, Automations & Owner System Status
  listTrashTasks: (groupId: string) =>
    rawFetch<{ tasks: TrashTaskDTO[] }>(`/work-groups/${groupId}/tasks/trash`),
  restoreTask: (groupId: string, taskId: string) =>
    rawFetch<{ restored: boolean }>(`/work-groups/${groupId}/tasks/${taskId}/restore`, { method: "POST" }),

  listGuestShares: (groupId: string, assetId: string) =>
    rawFetch<{ shares: GuestShareDTO[] }>(`/work-groups/${groupId}/assets/${assetId}/shares`),
  createGuestShare: (
    groupId: string,
    assetId: string,
    payload: { title?: string; password?: string; expires_in_hours?: number; allow_comments?: boolean; allow_download?: boolean }
  ) =>
    rawFetch<{ share: GuestShareDTO }>(`/work-groups/${groupId}/assets/${assetId}/shares`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  revokeGuestShare: (groupId: string, shareId: string) =>
    rawFetch<{ revoked: boolean }>(`/work-groups/${groupId}/shares/${shareId}`, { method: "DELETE" }),

  listAutomations: (groupId: string) =>
    rawFetch<{ rules: AutomationRuleDTO[]; runs: AutomationRunDTO[] }>(`/work-groups/${groupId}/automations`),
  createAutomation: (
    groupId: string,
    payload: {
      name: string;
      trigger_event: AutomationRuleDTO["trigger_event"];
      condition?: Record<string, string>;
      action_type: AutomationRuleDTO["action_type"];
      action_config: Record<string, string>;
    }
  ) =>
    rawFetch<{ rule: AutomationRuleDTO }>(`/work-groups/${groupId}/automations`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  toggleAutomation: (groupId: string, ruleId: string) =>
    rawFetch<{ enabled: boolean }>(`/work-groups/${groupId}/automations/${ruleId}/toggle`, { method: "PATCH" }),
  deleteAutomation: (groupId: string, ruleId: string) =>
    rawFetch<{ deleted: boolean }>(`/work-groups/${groupId}/automations/${ruleId}`, { method: "DELETE" }),

  getSystemStatus: () => rawFetch<SystemStatusResponse>("/audit-logs/system-status"),
};

export const guestApi = {
  getPortal: async (token: string, guestToken?: string): Promise<GuestPortalResponse> => {
    const headers: Record<string, string> = {};
    if (guestToken) headers["X-Guest-Token"] = guestToken;
    const res = await fetch(`${API_BASE}/guest/${encodeURIComponent(token)}`, { headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Unable to load share portal");
    return data as GuestPortalResponse;
  },
  verifyPassword: async (token: string, password: string): Promise<GuestPortalResponse> => {
    const res = await fetch(`${API_BASE}/guest/${encodeURIComponent(token)}/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Invalid password");
    return data as GuestPortalResponse;
  },
  postAnnotation: async (
    token: string,
    guestToken: string | undefined,
    payload: {
      guest_name: string;
      kind: "pin" | "timestamp" | "comment";
      x_percent?: number;
      y_percent?: number;
      timestamp_ms?: number;
      body: string;
    }
  ): Promise<{ annotation: AnnotationDTO }> => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (guestToken) headers["X-Guest-Token"] = guestToken;
    const res = await fetch(`${API_BASE}/guest/${encodeURIComponent(token)}/annotations`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Failed to post feedback");
    return data as { annotation: AnnotationDTO };
  },
};

export function buildWebSocketURL(): string {
  if (API_BASE.startsWith("/") && typeof window !== "undefined") {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${window.location.host}${API_BASE}/ws?token=${encodeURIComponent(accessTokenMemory)}`;
  }
  const wsBase = API_BASE.replace(/^http/, "ws");
  return `${wsBase}/ws?token=${encodeURIComponent(accessTokenMemory)}`;
}

/**
 * Uploads any file directly to Cloudflare R2 / MinIO using single PUT (<=10MB)
 * or S3 Multipart chunked upload (>10MB) with live progress percentage.
 */
export async function uploadAssetFile(
  groupId: string,
  file: File,
  opts: {
    taskId?: string | null;
    channelId?: string | null;
    accessScope?: AssetAccessScope;
    minRolePosition?: number;
    allowedRoleIds?: string[];
    editMinRolePosition?: number;
    versionGroupId?: string | null;
    signal?: AbortSignal;
    onProgress?: (pct: number) => void;
  } = {}
) {
  const init = await api.initUpload(groupId, {
    file_name: file.name,
    mime_type: file.type || "application/octet-stream",
    size_bytes: file.size,
    task_id: opts.taskId ?? null,
    channel_id: opts.channelId ?? null,
    access_scope: opts.accessScope,
    min_role_position: opts.minRolePosition,
    allowed_role_ids: opts.allowedRoleIds,
    edit_min_role_position: opts.editMinRolePosition,
    version_group_id: opts.versionGroupId ?? null,
  });

  if (init.mode === "single" && init.upload_url) {
    try {
      const putRes = await fetch(init.upload_url, {
        method: "PUT",
        headers: { "Content-Type": file.type || "application/octet-stream" },
        body: file,
        signal: opts.signal,
      });
      if (!putRes.ok) {
        throw new Error(`Storage upload failed (${putRes.status})`);
      }
      opts.onProgress?.(100);
      return api.completeUpload(groupId, init.asset_id);
    } catch (err) {
      await api.abortUpload(groupId, init.asset_id).catch(() => {});
      throw err;
    }
  }

  if (init.mode === "multipart" && init.upload_id && init.part_size) {
    const partSize = init.part_size;
    const totalParts = Math.ceil(file.size / partSize);
    const completedParts: { part_number: number; etag: string }[] = [];

    try {
      for (let i = 0; i < totalParts; i++) {
        const partNumber = i + 1;
        const start = i * partSize;
        const end = Math.min(file.size, start + partSize);
        const chunk = file.slice(start, end);

        const { upload_url } = await api.presignUploadPart(groupId, init.asset_id, init.upload_id, partNumber);
        const partRes = await fetch(upload_url, { method: "PUT", body: chunk, signal: opts.signal });
        if (!partRes.ok) {
          throw new Error(`Chunk ${partNumber} upload failed (${partRes.status})`);
        }
        const etag = partRes.headers.get("ETag") || `"part-${partNumber}"`;
        completedParts.push({ part_number: partNumber, etag });
        opts.onProgress?.(Math.round((partNumber / totalParts) * 100));
      }

      return await api.completeUpload(groupId, init.asset_id, {
        upload_id: init.upload_id,
        parts: completedParts,
      });
    } catch (err) {
      await api.abortUpload(groupId, init.asset_id, init.upload_id).catch(() => {});
      throw err;
    }
  }

  throw new Error("Unsupported upload initialization mode");
}
