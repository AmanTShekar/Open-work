package rbac

// Discord-style permission flags stored in roles.permissions (BIGINT).
// Kept within 51 bits (<= 1<<50) so every combination fits losslessly inside
// PostgreSQL BIGINT, Go int64, JSON numbers, and JS IEEE-754 safe integers (< 2^53).
const (
	PermViewGroup     int64 = 1 << 0
	PermManageGroup   int64 = 1 << 1
	PermManageRoles   int64 = 1 << 2
	PermManageUsers   int64 = 1 << 3
	PermViewDocs      int64 = 1 << 4
	PermEditDocs      int64 = 1 << 5
	PermViewTasks     int64 = 1 << 6
	PermManageTasks   int64 = 1 << 7
	PermSendMessages  int64 = 1 << 8
	PermAttachFiles   int64 = 1 << 9
	PermVoiceConnect  int64 = 1 << 10
	PermVideoStream   int64 = 1 << 11
	PermGitRead       int64 = 1 << 12
	PermGitWrite      int64 = 1 << 13
	PermGitMaintain   int64 = 1 << 14
	PermViewAuditLog  int64 = 1 << 15
	PermViewAssets    int64 = 1 << 16
	PermEditAssets    int64 = 1 << 17
	PermViewJira      int64 = 1 << 18
	PermManageJira    int64 = 1 << 19
	PermAdministrator int64 = 1 << 50

	// OpenGroupBaseline defines the permissions any company member receives in an "open" Work Group.
	OpenGroupBaseline int64 = PermViewGroup | PermViewDocs | PermViewTasks | PermSendMessages | PermVoiceConnect | PermViewAssets
)

// PermissionDef describes a single permission flag for the UI permission matrix.
type PermissionDef struct {
	Bit         int64  `json:"bit"`
	Key         string `json:"key"`
	Label       string `json:"label"`
	Category    string `json:"category"`
	Description string `json:"description"`
}

// Catalog lists all permission toggles exposed in the Role Editor UI.
var Catalog = []PermissionDef{
	{PermViewGroup, "view_group", "View Work Group", "General", "Access channels, overview, and shared workspace"},
	{PermManageGroup, "manage_group", "Manage Work Group", "General", "Edit group details, visibility, and archive state"},
	{PermManageRoles, "manage_roles", "Manage Roles & Levels", "General", "Create, edit, rank, and assign Discord-style roles"},
	{PermManageUsers, "manage_users", "Manage Members", "General", "Invite, add, or remove members in the group"},
	{PermViewDocs, "view_docs", "View Docs & Sheets", "Docs & Office", "Read Notion-style pages and spreadsheets"},
	{PermEditDocs, "edit_docs", "Edit Docs & Sheets", "Docs & Office", "Create, edit, and delete pages and spreadsheets"},
	{PermViewTasks, "view_tasks", "View Tasks & Deadlines", "Tasks & Jira", "View task tables, checklists, deadlines, and calendar"},
	{PermManageTasks, "manage_tasks", "Manage Tasks & Deadlines", "Tasks & Jira", "Create, assign, update, and set task deadlines"},
	{PermViewJira, "view_jira", "View Jira Board & Sprints", "Tasks & Jira", "Access Jira Kanban board, sprint planning, and issue backlog"},
	{PermManageJira, "manage_jira", "Manage Jira Sprints & Sync", "Tasks & Jira", "Create/start sprints, update Jira issue fields, and run Jira Cloud / CSV sync"},
	{PermViewAssets, "view_assets", "View & Download Uploads", "Uploads & Media", "View, stream, and download accessible files and media"},
	{PermAttachFiles, "attach_files", "Upload Files & Link Media", "Uploads & Media", "Upload files, .zip archives, and manage own uploads"},
	{PermEditAssets, "edit_assets", "Edit Uploads & Access Levels", "Uploads & Media", "Assign role/channel scopes to uploads, change approvals, delete & restore"},
	{PermSendMessages, "send_messages", "Send Messages", "Chat & Voice", "Post messages, replies, pins, and reactions in chat"},
	{PermVoiceConnect, "voice_connect", "Join Voice Rooms", "Chat & Voice", "Connect to drop-in audio rooms"},
	{PermVideoStream, "video_stream", "Video & Screen Share", "Chat & Voice", "Enable camera and screen sharing"},
	{PermGitRead, "git_read", "Git Read", "Developer & Git", "View repositories, worktrees, diffs, and leave remarks"},
	{PermGitWrite, "git_write", "Git Write / Push", "Developer & Git", "Push feature branches and open pull requests"},
	{PermGitMaintain, "git_maintain", "Git Maintainer", "Developer & Git", "Approve/merge pull requests and manage repo settings"},
	{PermViewAuditLog, "view_audit_log", "View Audit Logs", "Security", "Inspect push history, role changes, and activity logs"},
	{PermAdministrator, "administrator", "Administrator", "Security", "Full access to all permissions inside this group"},
}

// RolePreset defines default roles automatically provisioned when a Work Group is created.
type RolePreset struct {
	Name        string
	Color       string
	Permissions int64
	Position    int
	IsDefault   bool
}

// DefaultWorkGroupRoles returns the starter Discord-style roles for every new Work Group.
func DefaultWorkGroupRoles() []RolePreset {
	memberBase := OpenGroupBaseline | PermEditDocs | PermManageTasks | PermAttachFiles | PermVideoStream

	return []RolePreset{
		{
			Name:        "Group Admin",
			Color:       "#ef4444",
			Permissions: PermAdministrator,
			Position:    100,
		},
		{
			Name:        "Developer",
			Color:       "#3b82f6",
			Permissions: memberBase | PermEditAssets | PermGitRead | PermGitWrite | PermViewJira | PermManageJira,
			Position:    70,
		},
		{
			Name:        "Creative",
			Color:       "#ec4899",
			Permissions: memberBase | PermEditAssets,
			Position:    60,
		},
		{
			Name:        "Member",
			Color:       "#10b981",
			Permissions: memberBase,
			Position:    40,
			IsDefault:   true,
		},
		{
			Name:        "Guest",
			Color:       "#6b7280",
			Permissions: PermViewGroup | PermViewDocs | PermViewTasks | PermViewAssets,
			Position:    10,
		},
	}
}

// Has reports whether a bitmask satisfies the required permission (or Administrator/OrgOwner override).
func Has(bitmask int64, required int64, isOrgOwner bool) bool {
	if isOrgOwner {
		return true
	}
	if (bitmask & PermAdministrator) != 0 {
		return true
	}
	return (bitmask & required) == required
}

// CanGrantPermissions prevents privilege escalation: non-admin role editors can only grant flags they hold.
func CanGrantPermissions(actorPerms, targetPerms int64, isOrgOwner bool) bool {
	if isOrgOwner || (actorPerms&PermAdministrator) != 0 {
		return true
	}
	return (targetPerms &^ actorPerms) == 0
}
