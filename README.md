# Nexus Workspace

Lightweight, low-spec all-in-one company collaboration platform combining **Notion-style docs**, **Tasks & deadline reminders**, **Discord-style Work Groups & RBAC**, **Excel/Office compatibility**, **Creative media/video streaming**, **Real-time Chat/Voice/Video**, and **Active Git**.

## Current Build Status
- **Phase 0 & Phase 1 (Implemented):**
  - Docker infrastructure (`postgres:16-alpine`, `minio`, `gitea`, `livekit` profiles)
  - Go API backend (`Argon2id` auth, `AES-256-GCM` secrets, TOTP 2FA + recovery codes, revocable refresh sessions, rate limiting, Discord-style 64-bit RBAC, Work Groups, Notion Pages + 30-day Trash Bin, Tasks + background reminder worker, immutable Audit Logs)
  - Next.js 15 frontend (Auth/2FA UI, Workspace Shell, TipTap Notion-style Editor, Kanban/List/Deadlines Task Hub, Discord-style Role Matrix, Owner Admin & Audit Console, `Ctrl+K` Command Palette)
- **Phase 2 (Implemented):**
  - Excel-compatible Spreadsheets (`@fortune-sheet/react` + `exceljs` `.xlsx`/`.csv` import & `.xlsx` export)
  - S3/R2 & MinIO single + 8 MB Multipart chunked uploads with magic-byte binary blocking
  - Video Streaming (`Range` HTTP streaming + Google Drive Preview & OAuth Drive Range proxy), Timestamped Remarks, Zoomable/Pannable Image Gallery, Visual `(x%, y%)` Feedback Pins, Asset Versioning (`v1`, `v2`...), Approval Workflow, Task attachments, and bomb-safe `.zip` archive tree inspection
- **Phase 3 (Implemented):**
  - Real-time Go WebSocket Hub (chat messages, edits/deletes, threaded replies, emoji reactions, `@mention` notifications, typing indicators, live online presence, and live voice room rosters)
  - Open & Private Text/Voice Channels + 1-on-1 & Group Direct Messages
  - LiveKit WebRTC Drop-In Voice Rooms, Video Conferencing & Screen Sharing (with role-based `PermVoiceConnect` / `PermVideoStream` capability grants and persistent bottom call bar)
- **Phase 4 (Implemented):**
  - Active Gitea Hub (worktree/branch browser, syntax viewer, in-browser file editor & commits, protected branch checks, colorized commit diffs, inline line-by-line code remarks, Pull Requests & squash merge)
  - Automatic Discord-style Role-to-Gitea collaborator syncing (`read`/`write`/`maintain`) + scoped per-repo overrides & SSH key provisioning
  - HMAC-SHA256 signed Gitea webhook receiver: live Git feed cards in linked channels, automatic `#CODE-N` task-to-commit linking, and global Owner Push Audit dashboard
- **Phase 5 (Implemented):**
  - Client Guest Review Portal (`/share/<token>`): expiring, Argon2id password-optional review links scoped strictly to individual creative assets (range video streaming, zoomable image gallery & pins, `.zip` inspection, optional download toggle, and instant guest remark notifications)
  - Event-Driven Workflow Automations (`AutomationHub`): 1-click starter recipes & custom rules linking Git PR merges, Git pushes, Creative approvals, and Task events to channel broadcasts, automated `#TASK` status updates, and group notifications
  - Unified 30-Day Trash Bin recovery (`Docs & Sheets`, `Tasks`, `Media & Files`), expanded `Ctrl+K` Global Search across assets/channels/repos, Starter Document Templates, Owner System Readiness & Backup Status panel, daily encrypted `restic` backup/restore scripts (`ops/backup/`), and PWA support (`manifest.webmanifest`, `/sw.js`, Desktop Push alerts)
- **Phase 6 (Implemented):**
  - Security & RBAC Audit Test Suite (`server/security_audit_test.go`, `storage/s3_test.go`, `rbac/permissions_test.go`, `security/security_test.go`): verifies unauthenticated lockouts, JWT token-kind isolation (`access`/`pending_2fa`/`stream`/`guest`), HMAC webhook validation, CORS origin enforcement, HTTP `429` rate limiters, inline XSS/SVG attachment forcing, CRLF filename stripping, executable magic blocking, and zip bomb entry caps
  - Work Group & Task Onboarding Starter Packs (`engineering` Sprint/Bug pack, `creative` Video Shoot/Client Review pack, plus 1-click Task templates in `TaskHub`)
  - Rollout Verification & Hardening Kit: live smoke scripts (`ops/deploy/verify_stack.sh`, `ops/deploy/verify_stack.ps1`) and production deployment guide (`ops/deploy/PRODUCTION_HARDENING.md`) covering Tailscale mesh, UFW firewall, Fail2ban, Cloudflare WAF/R2 CORS, and `restic` restore drills

## Quick Start (Local Development)

1. **Copy environment variables:**
   ```powershell
   Copy-Item .env.example .env
   ```

2. **Start PostgreSQL & MinIO (requires Docker Desktop):**
   ```powershell
   docker compose up -d postgres minio
   ```

3. **Run the Go Backend (`backend/`):**
   ```powershell
   cd backend
   go run ./cmd/api
   ```
   Migrations run automatically on startup. The API listens on `http://localhost:8080`.

4. **Run the Next.js Frontend (`frontend/`):**
   ```powershell
   cd frontend
   npm run dev
   ```
   Open `http://localhost:3000`. The first user you register automatically becomes the **Organization Owner**.
