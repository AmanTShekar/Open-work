package server

import (
	"time"

	"github.com/gofiber/contrib/websocket"
	"github.com/gofiber/fiber/v2"
	"github.com/gofiber/fiber/v2/middleware/cors"
	"github.com/gofiber/fiber/v2/middleware/logger"
	"github.com/gofiber/fiber/v2/middleware/recover"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/nexus-collab/backend/internal/config"
	"github.com/nexus-collab/backend/internal/gitclient"
	"github.com/nexus-collab/backend/internal/handlers"
	"github.com/nexus-collab/backend/internal/security"
	"github.com/nexus-collab/backend/internal/storage"
	"github.com/nexus-collab/backend/internal/ws"
)

// NewApp constructs the Fiber HTTP server with security headers, rate limiting, and Phase 1-4 routes.
func NewApp(cfg *config.Config, pool *pgxpool.Pool, store *storage.Store, hub *ws.Hub, git *gitclient.Client) *fiber.App {
	app := fiber.New(fiber.Config{
		AppName:                 "Nexus Workspace API",
		BodyLimit:               24 * 1024 * 1024,
		ReadTimeout:             15 * time.Second,
		WriteTimeout:            15 * time.Second,
		ProxyHeader:             fiber.HeaderXForwardedFor,
		EnableTrustedProxyCheck: true,
		TrustedProxies:          []string{"127.0.0.1", "::1", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"},
	})

	app.Use(recover.New())
	app.Use(logger.New())
	app.Use(security.SecurityHeaders())
	app.Use(cors.New(cors.Config{
		AllowOrigins:     cfg.FrontendOrigin,
		AllowMethods:     "GET,POST,PATCH,PUT,DELETE,OPTIONS",
		AllowHeaders:     "Origin,Content-Type,Accept,Authorization,X-Guest-Token",
		ExposeHeaders:    "ETag",
		AllowCredentials: true,
	}))

	env := &handlers.Env{
		Pool:       pool,
		Config:     cfg,
		Store:      store,
		Hub:        hub,
		Blocklist:  security.NewUserBlocklist(),
		Git:        git,
		StateCache: handlers.NewUserStateCache(15 * time.Minute),
	}
	authLimiter := security.NewRateLimiter(20, time.Minute)
	apiLimiter := security.NewRateLimiter(180, time.Minute)
	guestLimiter := security.NewRateLimiter(45, time.Minute)

	app.Get("/health", func(c *fiber.Ctx) error {
		if pool == nil {
			return c.Status(fiber.StatusServiceUnavailable).JSON(fiber.Map{"status": "degraded"})
		}
		if err := pool.Ping(c.Context()); err != nil {
			return c.Status(fiber.StatusServiceUnavailable).JSON(fiber.Map{"status": "degraded"})
		}
		return c.JSON(fiber.Map{"status": "ok"})
	})

	v1 := app.Group("/api/v1")

	// Public Auth endpoints with tight per-IP rate limiting
	auth := v1.Group("/auth", authLimiter.Middleware("auth"))
	auth.Get("/bootstrap", env.GetAuthBootstrap)
	auth.Post("/check-email", env.CheckEmail)
	auth.Post("/register", env.Register)
	auth.Post("/login", env.Login)
	auth.Post("/forgot-password", env.ForgotPassword)
	auth.Post("/reset-password", env.ResetPassword)
	auth.Post("/2fa/verify", env.Verify2FALogin)
	auth.Post("/refresh", env.Refresh)
	auth.Post("/logout", env.Logout)
	v1.Get("/invites/preview/:code", authLimiter.Middleware("invite_preview"), env.PreviewInvite)
	v1.Get("/integrations/gdrive/callback", env.GoogleDriveCallback)
	v1.Get("/work-groups/:groupId/assets/:assetId/gdrive-stream", env.StreamGoogleDrive)
	v1.Post("/webhooks/gitea", env.HandleGiteaWebhook)
	v1.Post("/webhooks/jira/:groupId", env.HandleJiraWebhook)
	v1.Put("/local-storage/object", env.HandleLocalStoragePut)
	v1.Get("/local-storage/object", env.HandleLocalStorageGet)
	v1.Get("/ws", env.WebSocketAuthMiddleware(), websocket.New(env.HandleWebSocket))

	// Phase 5: Public Scoped Client Guest Portal (Strictly isolated & rate limited)
	guest := v1.Group("/guest", guestLimiter.Middleware("guest"))
	guest.Get("/:token", env.GetGuestPortal)
	guest.Post("/:token/verify", env.VerifyGuestSharePassword)
	guest.Get("/:token/stream", env.GuestStreamGoogleDrive)
	guest.Post("/:token/annotations", env.CreateGuestAnnotation)

	// Authenticated routes
	protected := v1.Group("", security.RequireAuth(cfg.JWTSecret, env.Blocklist), apiLimiter.Middleware("api"))

	protected.Get("/auth/me", env.Me)
	protected.Post("/auth/verify-email/send", env.SendVerificationEmail)
	protected.Post("/auth/verify-email/confirm", env.ConfirmVerificationEmail)
	protected.Get("/auth/state", env.GetWorkspaceState)
	protected.Put("/auth/state", env.SaveWorkspaceState)
	protected.Post("/auth/password", env.ChangePassword)
	protected.Post("/auth/2fa/setup", env.Setup2FA)
	protected.Post("/auth/2fa/enable", env.Enable2FA)
	protected.Post("/auth/2fa/disable", env.Disable2FA)
	protected.Get("/auth/sessions", env.ListSessions)
	protected.Delete("/auth/sessions/:sessionId", env.RevokeSession)

	// Global Search
	protected.Get("/search", env.GlobalSearch)

	// Organization Governance & Shareable/Email Invites
	protected.Get("/organization", env.GetOrganization)
	protected.Put("/organization", env.UpsertOrganization)
	protected.Get("/organization/mail", env.GetMailSettings)
	protected.Put("/organization/mail", env.UpsertMailSettings)
	protected.Post("/organization/mail/test", env.TestMailSettings)
	protected.Get("/invites", env.ListInvites)
	protected.Post("/invites", env.CreateInvites)
	protected.Post("/invites/accept", env.AcceptInvite)
	protected.Post("/invites/:inviteId/resend", env.ResendInvite)
	protected.Delete("/invites/:inviteId", env.RevokeInvite)

	// Users & Presence
	protected.Get("/users", env.ListUsers)
	protected.Get("/users/tag-availability", env.CheckUserTagAvailability)
	protected.Post("/users", env.CreateUser)
	protected.Post("/users/:userId/password-reset-link", env.AdminCreatePasswordResetLink)
	protected.Patch("/users/:userId/active", env.UpdateUserActive)
	protected.Patch("/users/me/presence", env.UpdateMyPresence)
	protected.Patch("/users/me/profile", env.UpdateMyProfile)

	// Work Groups & Discord-style RBAC
	protected.Get("/work-groups", env.ListWorkGroups)
	protected.Post("/work-groups", env.CreateWorkGroup)
	protected.Patch("/work-groups/:groupId", env.UpdateWorkGroup)
	protected.Get("/work-groups/:groupId/roles", env.ListRoles)
	protected.Post("/work-groups/:groupId/roles", env.CreateRole)
	protected.Patch("/work-groups/:groupId/roles/:roleId", env.UpdateRole)
	protected.Delete("/work-groups/:groupId/roles/:roleId", env.DeleteRole)
	protected.Get("/work-groups/:groupId/members", env.ListMembers)
	protected.Post("/work-groups/:groupId/members", env.AssignMember)
	protected.Delete("/work-groups/:groupId/members/:userId", env.RemoveMember)

	// Notion-style Docs & 30-day Trash Bin
	protected.Get("/work-groups/:groupId/pages", env.ListPages)
	protected.Post("/work-groups/:groupId/pages", env.CreatePage)
	protected.Get("/work-groups/:groupId/pages/trash", env.ListTrashPages)
	protected.Get("/work-groups/:groupId/pages/:pageId", env.GetPage)
	protected.Patch("/work-groups/:groupId/pages/:pageId", env.UpdatePage)
	protected.Delete("/work-groups/:groupId/pages/:pageId", env.DeletePage)
	protected.Post("/work-groups/:groupId/pages/:pageId/restore", env.RestorePage)
	protected.Get("/work-groups/:groupId/pages/:pageId/versions", env.ListPageVersions)
	protected.Get("/work-groups/:groupId/pages/:pageId/versions/:versionId", env.GetPageVersion)
	protected.Post("/work-groups/:groupId/pages/:pageId/versions/:versionId/restore", env.RestorePageVersion)

	// Tasks, Jira Sprints, Issue Comments, CSV Import, 30-Day Trash & Reminders
	protected.Get("/work-groups/:groupId/sprints", env.ListSprints)
	protected.Post("/work-groups/:groupId/sprints", env.CreateSprint)
	protected.Patch("/work-groups/:groupId/sprints/:sprintId", env.UpdateSprint)
	protected.Post("/work-groups/:groupId/sprints/:sprintId/start", env.StartSprint)
	protected.Post("/work-groups/:groupId/sprints/:sprintId/complete", env.CompleteSprint)
	protected.Delete("/work-groups/:groupId/sprints/:sprintId", env.DeleteSprint)

	protected.Get("/work-groups/:groupId/tasks", env.ListTasks)
	protected.Get("/work-groups/:groupId/tasks/trash", env.ListTrashTasks)
	protected.Post("/work-groups/:groupId/tasks/import-jira-csv", env.ImportJiraCSV)
	protected.Post("/work-groups/:groupId/tasks", env.CreateTask)
	protected.Patch("/work-groups/:groupId/tasks/:taskId", env.UpdateTask)
	protected.Delete("/work-groups/:groupId/tasks/:taskId", env.DeleteTask)
	protected.Post("/work-groups/:groupId/tasks/:taskId/restore", env.RestoreTask)
	protected.Post("/work-groups/:groupId/tasks/:taskId/reminders", env.AddReminder)
	protected.Post("/work-groups/:groupId/tasks/:taskId/push-jira", env.PushTaskToJira)
	protected.Get("/work-groups/:groupId/tasks/:taskId/comments", env.ListTaskComments)
	protected.Post("/work-groups/:groupId/tasks/:taskId/comments", env.CreateTaskComment)
	protected.Delete("/work-groups/:groupId/tasks/:taskId/comments/:commentId", env.DeleteTaskComment)

	// Atlassian Jira Cloud Encrypted Live Sync
	protected.Get("/work-groups/:groupId/jira/connection", env.GetJiraConnection)
	protected.Put("/work-groups/:groupId/jira/connection", env.UpsertJiraConnection)
	protected.Delete("/work-groups/:groupId/jira/connection", env.DeleteJiraConnection)
	protected.Post("/work-groups/:groupId/jira/test", env.TestJiraConnection)
	protected.Post("/work-groups/:groupId/jira/pull", env.PullJiraIssues)

	// Unified Notifications & Owner Audit / Backup Status
	protected.Get("/notifications", env.ListNotifications)
	protected.Post("/notifications/:notificationId/read", env.MarkNotificationRead)
	protected.Get("/audit-logs", env.ListAuditLogs)
	protected.Get("/audit-logs/system-status", env.GetSystemStatus)

	// Phase 5: Work Group Event-Driven Automations
	protected.Get("/work-groups/:groupId/automations", env.ListAutomations)
	protected.Post("/work-groups/:groupId/automations", env.CreateAutomation)
	protected.Patch("/work-groups/:groupId/automations/:ruleId/toggle", env.ToggleAutomation)
	protected.Delete("/work-groups/:groupId/automations/:ruleId", env.DeleteAutomation)

	// Phase 2: Creative Assets, S3 Multipart Uploads, Google Drive Streaming & Pin/Timestamp Remarks
	protected.Get("/integrations/gdrive/status", env.GoogleDriveStatus)
	protected.Get("/integrations/gdrive/auth-url", env.GoogleDriveAuthURL)
	protected.Delete("/integrations/gdrive", env.DisconnectGoogleDrive)

	protected.Get("/work-groups/:groupId/assets", env.ListAssets)
	protected.Get("/work-groups/:groupId/assets/trash", env.ListTrashAssets)
	protected.Post("/work-groups/:groupId/assets/upload-init", env.InitUpload)
	protected.Post("/work-groups/:groupId/assets/:assetId/upload-part", env.PresignMultipartPart)
	protected.Post("/work-groups/:groupId/assets/:assetId/upload-abort", env.AbortUpload)
	protected.Post("/work-groups/:groupId/assets/:assetId/upload-complete", env.CompleteUpload)
	protected.Post("/work-groups/:groupId/assets/gdrive", env.LinkGoogleDrive)
	protected.Get("/work-groups/:groupId/assets/:assetId/url", env.GetAssetAccess)
	protected.Patch("/work-groups/:groupId/assets/:assetId", env.UpdateAsset)
	protected.Delete("/work-groups/:groupId/assets/:assetId", env.DeleteAsset)
	protected.Post("/work-groups/:groupId/assets/:assetId/restore", env.RestoreAsset)
	protected.Get("/work-groups/:groupId/assets/:assetId/annotations", env.ListAnnotations)
	protected.Post("/work-groups/:groupId/assets/:assetId/annotations", env.CreateAnnotation)
	protected.Patch("/work-groups/:groupId/assets/:assetId/annotations/:annotationId/resolve", env.ToggleAnnotationResolve)
	protected.Get("/work-groups/:groupId/assets/:assetId/shares", env.ListGuestShares)
	protected.Post("/work-groups/:groupId/assets/:assetId/shares", env.CreateGuestShare)
	protected.Delete("/work-groups/:groupId/shares/:shareId", env.RevokeGuestShare)

	// Phase 3: Real-Time Channels, DMs, Threads, Reactions & LiveKit Voice/Video/Screen Share
	protected.Get("/work-groups/:groupId/channels", env.ListChannels)
	protected.Post("/work-groups/:groupId/channels", env.CreateChannel)
	protected.Patch("/work-groups/:groupId/channels/:channelId", env.UpdateChannel)
	protected.Delete("/work-groups/:groupId/channels/:channelId", env.DeleteChannel)
	protected.Get("/work-groups/:groupId/channels/:channelId/members", env.ListChannelMembers)
	protected.Post("/work-groups/:groupId/channels/:channelId/members", env.ManageChannelMember)

	protected.Get("/dms", env.ListDMs)
	protected.Post("/dms", env.StartDM)
	protected.Post("/channels/:channelId/read", env.MarkChannelRead)

	protected.Get("/channels/:channelId/messages", env.ListMessages)
	protected.Post("/channels/:channelId/messages", env.SendMessage)
	protected.Patch("/channels/:channelId/messages/:messageId", env.EditMessage)
	protected.Delete("/channels/:channelId/messages/:messageId", env.DeleteMessage)
	protected.Post("/channels/:channelId/messages/:messageId/reactions", env.ToggleReaction)
	protected.Post("/channels/:channelId/messages/:messageId/pin", env.ToggleMessagePin)

	protected.Post("/channels/:channelId/voice-token", env.JoinVoiceChannel)
	protected.Post("/channels/:channelId/voice-state", env.UpdateVoiceState)
	protected.Post("/channels/:channelId/voice-leave", env.LeaveVoiceChannel)

	// Phase 4: Active Git Hub (Gitea Sync, Worktrees, Diffs, Code Remarks, PRs, Auto-Access & Owner Push Audit)
	protected.Get("/git/me", env.GetMyGitProfile)
	protected.Post("/git/me/ssh-key", env.AddMySSHKey)
	protected.Get("/audit-logs/git-pushes", env.ListPushEvents)

	protected.Get("/work-groups/:groupId/tasks/:taskId/git-links", env.ListTaskGitLinks)
	protected.Get("/work-groups/:groupId/repos", env.ListRepos)
	protected.Post("/work-groups/:groupId/repos", env.CreateRepo)
	protected.Patch("/work-groups/:groupId/repos/:repoId", env.UpdateRepo)
	protected.Get("/work-groups/:groupId/repos/:repoId/access", env.ListRepoAccess)
	protected.Post("/work-groups/:groupId/repos/:repoId/access", env.SetRepoUserAccess)
	protected.Delete("/work-groups/:groupId/repos/:repoId/access/:userId", env.RemoveRepoUserAccess)
	protected.Get("/work-groups/:groupId/repos/:repoId/branches", env.GetRepoBranches)
	protected.Get("/work-groups/:groupId/repos/:repoId/tree", env.GetRepoTree)
	protected.Get("/work-groups/:groupId/repos/:repoId/file", env.GetRepoFile)
	protected.Post("/work-groups/:groupId/repos/:repoId/file", env.CommitRepoFile)
	protected.Get("/work-groups/:groupId/repos/:repoId/commits", env.GetRepoCommits)
	protected.Get("/work-groups/:groupId/repos/:repoId/commits/:sha/diff", env.GetCommitDiff)
	protected.Get("/work-groups/:groupId/repos/:repoId/pulls", env.ListPullRequests)
	protected.Post("/work-groups/:groupId/repos/:repoId/pulls", env.CreatePullRequest)
	protected.Post("/work-groups/:groupId/repos/:repoId/pulls/:prNumber/merge", env.MergePullRequest)
	protected.Get("/work-groups/:groupId/repos/:repoId/remarks", env.ListCodeRemarks)
	protected.Post("/work-groups/:groupId/repos/:repoId/remarks", env.CreateCodeRemark)
	protected.Patch("/work-groups/:groupId/repos/:repoId/remarks/:remarkId/resolve", env.ToggleCodeRemarkResolve)
	protected.Get("/work-groups/:groupId/repos/:repoId/pushes", env.ListPushEvents)

	return app
}
