export type StatusSource = "manual" | "auto_away" | "auto_call" | "auto_schedule";
export type ActiveRingStyle = "glow" | "pulse" | "solid" | "minimal";

export interface PresenceSettings {
  theme_preset: string;
  active_color: string;
  inactive_color: string;
  online_color: string;
  idle_color: string;
  dnd_color: string;
  offline_color: string;
  active_ring_style: ActiveRingStyle;
  away_timeout_minutes: number;
  away_on_tab_hidden: boolean;
  auto_dnd_in_call: boolean;
  auto_dnd_custom_text: string;
  work_hours_enabled: boolean;
  work_hours_start: string;
  work_hours_end: string;
  work_days: number[];
  work_hours_status: "online" | "dnd";
  out_of_hours_status: "idle" | "dnd" | "offline";
  out_of_hours_custom_text: string;
}

export interface UserSummary {
  id: string;
  email: string;
  username: string;
  display_name: string;
  user_tag: string;
  tag_changes_left?: number;
  tag_next_reset_at?: string | null;
  avatar_url: string;
  bio?: string;
  pronouns?: string;
  accent_color?: string;
  banner_color?: string;
  avatar_badge?: string;
  status: "online" | "idle" | "dnd" | "offline";
  custom_status: string;
  status_source?: StatusSource;
  custom_status_expires_at?: string | null;
  presence_settings?: PresenceSettings;
  is_org_owner: boolean;
  is_active: boolean;
  email_verified?: boolean;
}

export interface PermissionDef {
  bit: number;
  key: string;
  label: string;
  category: string;
  description: string;
}

export interface WorkGroupSummary {
  id: string;
  name: string;
  slug: string;
  description: string;
  visibility: "open" | "private";
  effective_permissions: number;
  is_member: boolean;
  role_name?: string;
  role_color?: string;
  role_position?: number;
}

export interface RoleDTO {
  id: string;
  work_group_id: string;
  name: string;
  color: string;
  permissions: number;
  position: number;
  is_default: boolean;
}

export interface MemberDTO {
  user_id: string;
  email: string;
  username: string;
  display_name: string;
  avatar_url: string;
  status: string;
  role_id: string;
  role_name: string;
  role_color: string;
  role_position: number;
  permissions: number;
}

export type PageAccessScope = "group" | "role_level" | "author_only";
export type PageEditScope = "group" | "roles" | "author_only";

export interface PageDTO {
  id: string;
  work_group_id: string;
  parent_id: string | null;
  title: string;
  icon: string;
  doc_type: "doc" | "sheet";
  content_json?: Record<string, unknown>;
  position: number;
  created_by?: string | null;
  author_username?: string;
  author_name?: string;
  access_scope?: PageAccessScope;
  min_role_position?: number;
  allowed_role_ids?: string[];
  edit_scope?: PageEditScope;
  edit_min_role_position?: number;
  edit_role_ids?: string[];
  can_edit?: boolean;
  is_author?: boolean;
  updated_at: string;
  deleted_at?: string | null;
}

export interface PageVersionDTO {
  id: string;
  page_id: string;
  title: string;
  icon: string;
  doc_type: "doc" | "sheet";
  content_json?: Record<string, unknown>;
  saved_by?: string | null;
  saved_by_name: string;
  reason: "manual" | "auto" | "restore" | "convert" | string;
  created_at: string;
}

export type TaskStatus = "backlog" | "todo" | "in_progress" | "in_review" | "done";
export type TaskPriority = "low" | "medium" | "high" | "urgent";
export type IssueType = "epic" | "story" | "task" | "bug" | "subtask";
export type SprintStatus = "planned" | "active" | "completed";

export interface SprintDTO {
  id: string;
  work_group_id: string;
  name: string;
  goal: string;
  status: SprintStatus;
  start_date: string | null;
  end_date: string | null;
  created_at: string;
  completed_at: string | null;
  issue_count: number;
  done_count: number;
  total_points: number;
  done_points: number;
}

export interface JiraConnectionDTO {
  connected: boolean;
  site_url?: string;
  account_email?: string;
  project_key?: string;
  jql_filter?: string;
  auto_push?: boolean;
  webhook_url?: string;
  has_token?: boolean;
  last_synced_at?: string | null;
}

export interface TaskCommentDTO {
  id: string;
  task_id: string;
  author_id: string | null;
  author_username: string;
  author_name: string;
  body: string;
  created_at: string;
}

export interface TaskDTO {
  id: string;
  work_group_id: string;
  code: string;
  title: string;
  description: string;
  issue_type: IssueType;
  status: TaskStatus;
  priority: TaskPriority;
  story_points: number | null;
  sprint_id: string | null;
  position: number;
  parent_task_id: string | null;
  reporter_id: string | null;
  external_jira_key: string;
  external_jira_url: string;
  due_at: string | null;
  recurrence_rule: string;
  tags: string[];
  assignee_ids: string[];
  blocked_by_ids: string[];
  comment_count: number;
  subtask_count: number;
  subtask_done_count: number;
  created_at: string;
  updated_at: string;
}

export interface SearchResultDTO {
  kind: "user" | "work_group" | "page" | "task" | "asset" | "channel" | "message" | "git_repo";
  id: string;
  work_group_id: string;
  channel_id?: string;
  channel_kind?: string;
  title: string;
  subtitle: string;
  snippet?: string;
  score?: number;
}

export interface TrashTaskDTO {
  id: string;
  code: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  deleted_at: string;
}

export type ApprovalStatus = "draft" | "in_review" | "approved" | "changes_requested";

export interface ZipEntryDTO {
  path: string;
  size: number;
  compressed_size: number;
  is_dir: boolean;
}

export type AssetAccessScope = "group" | "channel" | "role_level";

export interface AssetDTO {
  id: string;
  work_group_id: string;
  task_id: string | null;
  page_id: string | null;
  channel_id: string | null;
  channel_name?: string;
  access_scope: AssetAccessScope;
  min_role_position: number;
  allowed_role_ids: string[];
  edit_min_role_position: number;
  can_edit?: boolean;
  version_group_id: string;
  version_number: number;
  source_type: "upload" | "gdrive";
  file_name: string;
  mime_type: string;
  size_bytes: number;
  preview_url?: string;
  drive_file_id: string;
  drive_web_url: string;
  approval_status: ApprovalStatus;
  zip_manifest: ZipEntryDTO[];
  created_by: string | null;
  author_username: string;
  annotation_count: number;
  created_at: string;
  deleted_at?: string | null;
}

export interface AnnotationDTO {
  id: string;
  asset_id: string;
  author_id: string | null;
  author_username: string;
  kind: "pin" | "timestamp" | "comment";
  x_percent: number | null;
  y_percent: number | null;
  timestamp_ms: number | null;
  body: string;
  resolved: boolean;
  created_at: string;
}

export interface AssetAccessResponse {
  source_type: "upload" | "gdrive";
  url?: string;
  expires_in?: number;
  preview_embed_url?: string;
  drive_web_url?: string;
  has_oauth_streaming?: boolean;
  stream_proxy_path?: string;
}

export interface VoiceParticipantDTO {
  user_id: string;
  username: string;
  display_name: string;
  mic_muted: boolean;
  camera_on: boolean;
  screen_on: boolean;
}

export interface ChannelReadReceiptDTO {
  user_id: string;
  last_read_at: string;
}

export interface ChannelDTO {
  id: string;
  work_group_id: string | null;
  kind: "text" | "voice" | "dm" | "git_feed";
  visibility: "open" | "private";
  name: string;
  topic: string;
  created_at: string;
  allowed_role_ids?: string[];
  voice_participants?: VoiceParticipantDTO[];
  dm_user_ids?: string[];
  last_message_body?: string;
  last_message_author?: string;
  last_message_author_id?: string | null;
  last_message_at?: string | null;
  unread_count?: number;
  read_receipts?: ChannelReadReceiptDTO[];
}

export interface UserWorkspaceStateDTO {
  last_group_id: string | null;
  last_tab: string;
  last_channel_id: string | null;
  last_page_id: string | null;
  startup_mode: "last_visited" | "public_chat";
  channel_by_group: Record<string, string>;
  updated_at?: string;
}

export interface ReactionSummaryDTO {
  emoji: string;
  count: number;
  reacted: boolean;
}

export interface MessageDTO {
  id: string;
  channel_id: string;
  author_id: string | null;
  author_username: string;
  author_name: string;
  parent_message_id: string | null;
  kind: "text" | "system" | "git_event" | "asset_share";
  body: string;
  metadata: Record<string, unknown>;
  reply_count: number;
  reactions: ReactionSummaryDTO[];
  is_pinned?: boolean;
  pinned_by?: string | null;
  pinned_by_name?: string;
  pinned_at?: string | null;
  edited_at: string | null;
  created_at: string;
}

export interface VoiceJoinResponse {
  livekit_url: string;
  room_name: string;
  token: string;
  can_video_screen: boolean;
}

export interface RepoDTO {
  id: string;
  work_group_id: string;
  name: string;
  owner_name: string;
  description: string;
  default_branch: string;
  is_private: boolean;
  protected_branches: string[];
  feed_channel_id: string | null;
  clone_http_url: string;
  my_permission: "read" | "write" | "maintain";
  created_at: string;
}

export interface RepoAccessDTO {
  user_id: string;
  username: string;
  display_name: string;
  role_name: string;
  permission: "read" | "write" | "maintain";
  source: "explicit" | "role";
  synced_at: string | null;
}

export interface GitBranchDTO {
  name: string;
  protected: boolean;
  commit?: { id: string };
}

export interface GitTreeEntryDTO {
  name: string;
  path: string;
  type: "file" | "dir";
  size: number;
  sha: string;
}

export interface GitFileContentDTO {
  name: string;
  path: string;
  sha: string;
  content: string;
  size: number;
}

export interface GitCommitDTO {
  sha: string;
  html_url: string;
  commit: {
    message: string;
    author: { name: string; email: string; date: string };
  };
}

export interface GitPullRequestDTO {
  number: number;
  title: string;
  body: string;
  state: string;
  merged: boolean;
  mergeable: boolean;
  created_at: string;
  user: { login: string };
  head: { ref: string; sha: string };
  base: { ref: string };
}

export interface CodeRemarkDTO {
  id: string;
  repo_id: string;
  author_id: string | null;
  author_username: string;
  ref_type: "commit" | "pr" | "file";
  ref_id: string;
  file_path: string;
  line_number: number;
  body: string;
  resolved: boolean;
  created_at: string;
}

export interface PushEventDTO {
  id: string;
  repo_id: string;
  repo_name: string;
  work_group_id: string;
  actor_username: string;
  event_type: string;
  branch: string;
  before_sha: string;
  after_sha: string;
  commit_count: number;
  commits: { id: string; message: string }[];
  pr_number: number | null;
  pr_title: string;
  created_at: string;
}

export interface TaskGitLinkDTO {
  id: string;
  task_id: string;
  repo_id: string;
  repo_name: string;
  commit_sha: string;
  commit_message: string;
  pr_number: number | null;
  author_username: string;
  created_at: string;
}

export interface NotificationDTO {
  id: string;
  kind: string;
  title: string;
  body: string;
  link: string;
  read_at: string | null;
  created_at: string;
}

export interface AuditLogDTO {
  id: string;
  actor: string;
  work_group_id: string | null;
  action: string;
  target_type: string;
  target_id: string;
  metadata: Record<string, unknown>;
  ip_address: string;
  created_at: string;
}

export interface SessionDTO {
  id: string;
  user_agent: string;
  ip_address: string;
  expires_at: string;
  created_at: string;
}

export interface GuestShareDTO {
  id: string;
  token: string;
  asset_id: string;
  title: string;
  has_password: boolean;
  allow_comments: boolean;
  allow_download: boolean;
  expires_at: string;
  revoked_at?: string | null;
  view_count: number;
  last_viewed_at?: string | null;
  created_at: string;
}

export interface GuestPortalResponse {
  share: {
    id: string;
    title: string;
    requires_password: boolean;
    allow_comments: boolean;
    allow_download: boolean;
    expires_at: string;
  };
  guest_token?: string;
  asset?: {
    id: string;
    source_type: "upload" | "gdrive";
    file_name: string;
    mime_type: string;
    size_bytes: number;
    approval_status: ApprovalStatus;
    version_number: number;
    zip_manifest: ZipEntryDTO[];
    url?: string;
    download_url?: string;
    preview_embed_url?: string;
    drive_web_url?: string;
    has_oauth_streaming?: boolean;
    stream_proxy_path?: string;
  };
  annotations?: AnnotationDTO[];
}

export interface AutomationRuleDTO {
  id: string;
  work_group_id: string;
  name: string;
  trigger_event: "git.pr_merged" | "git.push" | "asset.approved" | "asset.in_review" | "task.created" | "task.status_changed";
  condition: Record<string, string>;
  action_type: "post_channel_message" | "move_linked_tasks_status" | "notify_members";
  action_config: Record<string, string>;
  enabled: boolean;
  run_count: number;
  last_triggered_at: string | null;
  created_at: string;
}

export interface AutomationRunDTO {
  id: string;
  rule_id: string;
  rule_name: string;
  trigger_event: string;
  status: "ok" | "error";
  summary: string;
  created_at: string;
}

export interface OrganizationDTO {
  id: string;
  name: string;
  slug: string;
  description: string;
  industry: string;
  team_size: string;
  accent_color: string;
  registration_mode: "invite_only" | "open";
  default_group_id?: string | null;
  owner_id?: string | null;
  created_at?: string;
}

export interface AuthBootstrapResponse {
  initialized: boolean;
  has_organization: boolean;
  registration_mode: "setup" | "invite_only" | "open";
  smtp_configured: boolean;
  require_email_verification?: boolean;
  organization: OrganizationDTO | null;
}

export interface MailSettingsResponse {
  configured: boolean;
  source: "database" | "env" | "none";
  host: string;
  port: string;
  username: string;
  from: string;
  has_password: boolean;
  require_email_verification: boolean;
}

export interface OrgInviteDTO {
  id: string;
  code: string;
  invite_url: string;
  work_group_id: string | null;
  work_group_name: string;
  role_id: string | null;
  role_name: string;
  role_color: string;
  email: string;
  note: string;
  channel_ids: string[];
  max_uses: number;
  use_count: number;
  expires_at: string | null;
  email_status: "link_only" | "sent" | "manual" | "failed";
  email_error?: string;
  created_by?: string | null;
  created_by_name: string;
  revoked_at?: string | null;
  created_at: string;
}

export interface InvitePreviewResponse {
  valid: boolean;
  reason?: string;
  code: string;
  organization_name: string;
  organization_slug: string;
  accent_color: string;
  work_group_id: string | null;
  work_group_name: string;
  role_id: string | null;
  role_name: string;
  role_color: string;
  invited_by: string;
  locked_email: string;
  expires_at: string | null;
  max_uses: number;
  use_count: number;
}

export interface SystemStatusResponse {
  subsystems: {
    database: boolean;
    object_storage: boolean;
    gitea_git: boolean;
    livekit_webrtc: boolean;
    google_drive_oauth: boolean;
    restic_backups: boolean;
  };
  metrics: {
    active_users: number;
    work_groups: number;
    active_assets: number;
    guest_shares: number;
    automation_rules: number;
  };
}

export const PERM = {
  VIEW_GROUP: 1 << 0,
  MANAGE_GROUP: 1 << 1,
  MANAGE_ROLES: 1 << 2,
  MANAGE_USERS: 1 << 3,
  VIEW_DOCS: 1 << 4,
  EDIT_DOCS: 1 << 5,
  VIEW_TASKS: 1 << 6,
  MANAGE_TASKS: 1 << 7,
  SEND_MESSAGES: 1 << 8,
  ATTACH_FILES: 1 << 9,
  VOICE_CONNECT: 1 << 10,
  VIDEO_STREAM: 1 << 11,
  GIT_READ: 1 << 12,
  GIT_WRITE: 1 << 13,
  GIT_MAINTAIN: 1 << 14,
  VIEW_AUDIT_LOG: 1 << 15,
  VIEW_ASSETS: 1 << 16,
  EDIT_ASSETS: 1 << 17,
  VIEW_JIRA: 1 << 18,
  MANAGE_JIRA: 1 << 19,
  ADMINISTRATOR: 2 ** 50,
} as const;

/** Checks a workspace permission bitmask safely in JS (handles 50-bit Admin flag via BigInt). */
export function hasPerm(bitmask: number, required: number, isOrgOwner: boolean): boolean {
  if (isOrgOwner) return true;
  const mask = BigInt(bitmask);
  const adminBit = BigInt(1) << BigInt(50);
  if ((mask & adminBit) !== BigInt(0)) return true;
  const req = BigInt(required);
  return (mask & req) === req;
}

/** Checks whether a permission bitmask satisfies any flag in candidateMask (or Admin/Owner override). */
export function hasAnyPerm(bitmask: number, candidateMask: number, isOrgOwner: boolean): boolean {
  if (isOrgOwner) return true;
  const mask = BigInt(bitmask);
  const adminBit = BigInt(1) << BigInt(50);
  if ((mask & adminBit) !== BigInt(0)) return true;
  const cand = BigInt(candidateMask);
  return (mask & cand) !== BigInt(0);
}
