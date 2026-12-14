# Production Hardening & Rollout Checklist (Oracle Cloud ARM / VPS · \$0–\$5/mo)

## 1. Host & Mesh Security (Tailscale + UFW + Fail2ban)
Keep PostgreSQL (`5432`), MinIO Console (`9001`), Gitea Admin (`3001`), and SSH (`22`) closed on the public internet:
```bash
# Install Tailscale and authenticate private admin mesh
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up

# Firewall: deny inbound except Cloudflare HTTP/HTTPS, LiveKit UDP, and Tailscale interface
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow in on tailscale0
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 7881/tcp
sudo ufw allow 7882/udp
sudo ufw enable

# Enable Fail2ban for SSH brute-force protection
sudo apt-get install -y fail2ban && sudo systemctl enable --now fail2ban
```

## 2. Cloudflare Edge & R2 Bucket CORS
- Point app & API subdomains through **Cloudflare Proxy (Orange Cloud)** with Full (Strict) SSL, Rate Limiting WAF rules on `/api/v1/auth/*` and `/api/v1/guest/*`, and WebSockets enabled.
- Create a **private** Cloudflare R2 bucket and configure bucket CORS to permit direct browser presigned multipart uploads (`PUT`, `GET`, `HEAD`, exposing `ETag`) **only** from your production `FRONTEND_ORIGIN`.
- Rotate secrets in `.env`:
  - `JWT_SECRET` (64+ random bytes)
  - `ENCRYPTION_KEY` (64 hex chars / 32 bytes for Google OAuth & 2FA TOTP secrets)
  - `COOKIE_SECURE=true` (HTTPS production cookie)
  - `GITEA_WEBHOOK_SECRET` (random HMAC-SHA256 secret shared with Gitea webhooks)

## 3. Encrypted Off-Site Daily Backups (`restic`) & Restore Drill
Set `RESTIC_REPOSITORY`, `RESTIC_PASSWORD`, `B2_ACCOUNT_ID`, and `B2_ACCOUNT_KEY` in root cron or systemd env, then verify before going live:
```bash
# 1. Run an encrypted backup snapshot (PostgreSQL custom dump + Gitea zip)
./ops/backup/backup_restic.sh

# 2. Run a full non-destructive restore drill into a test database
./ops/backup/restore_restic.sh latest nexus_restore_test
```

## 4. Company Onboarding & Go-Live Verification
1. Start services: `docker compose --profile full up -d`
2. Build Go binary (`go build -o nexus-api ./cmd/api`) and deploy Next.js frontend to **Cloudflare Pages** (or Node server).
3. Register the **Organization Owner** account immediately upon first boot (subsequent public registrations are blocked; owner provisions team members in **Owner Admin & Audit**).
4. Create initial Work Groups (*Engineering*, *Creative*, *Operations*) using built-in **Starter Packs** (`engineering` / `creative`), assign Discord-style roles, and run `ops/deploy/verify_stack.sh` (or `verify_stack.ps1`).
