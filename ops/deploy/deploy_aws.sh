#!/usr/bin/env bash
# Idempotent production bootstrap & update script for Ubuntu 24.04 (Arm64 / x86_64).
# Works identically on AWS EC2 (IAM role S3) and Oracle Cloud (OCI Object Storage S3 compat).

set -euo pipefail

APP_DIR="${APP_DIR:-/opt/openwork}"
REPO_URL="${REPO_URL:-https://github.com/AmanTShekar/Open-work.git}"
APP_DOMAIN="${APP_DOMAIN:-openwork.aanandham.in}"
S3_REGION="${S3_REGION:-ap-south-1}"
S3_BUCKET="${S3_BUCKET:-}"
S3_USE_IAM="${S3_USE_IAM:-true}"
S3_ENDPOINT="${S3_ENDPOINT:-}"
S3_PUBLIC_ENDPOINT="${S3_PUBLIC_ENDPOINT:-}"
S3_ACCESS_KEY="${S3_ACCESS_KEY:-}"
S3_SECRET_KEY="${S3_SECRET_KEY:-}"
S3_PATH_STYLE="${S3_PATH_STYLE:-false}"

log() {
  echo "[openwork-deploy] $*"
}

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run as root (sudo)." >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive

# 1. Configure 2 GB swap + zram on small-RAM instances so builds and WebRTC never OOM.
if [[ ! -f /swapfile ]]; then
  log "Configuring 2G /swapfile..."
  fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  if ! grep -q '^/swapfile ' /etc/fstab; then
    echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi
fi

# 2. Install base utilities & official Docker Engine + Compose plugin if missing.
if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  log "Installing Docker Engine and Compose plugin..."
  apt-get update -y
  apt-get install -y ca-certificates curl git openssl zram-tools
  install -m 0755 -d /etc/apt/keyrings
  if [[ ! -f /etc/apt/keyrings/docker.asc ]]; then
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
    chmod a+r /etc/apt/keyrings/docker.asc
  fi
  ARCH="$(dpkg --print-architecture)"
  CODENAME="$(. /etc/os-release && echo "${VERSION_CODENAME}")"
  echo "deb [arch=${ARCH} signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${CODENAME} stable" > /etc/apt/sources.list.d/docker.list
  apt-get update -y
  apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  systemctl enable --now docker
fi

# 3. Clone or update OpenWork repository.
if [[ ! -d "${APP_DIR}/.git" ]]; then
  log "Cloning ${REPO_URL} into ${APP_DIR}..."
  mkdir -p "$(dirname "${APP_DIR}")"
  git clone --branch main "${REPO_URL}" "${APP_DIR}"
else
  log "Updating ${APP_DIR} from GitHub main..."
  git -C "${APP_DIR}" fetch origin main
  git -C "${APP_DIR}" reset --hard origin/main
fi

cd "${APP_DIR}"

# 4. Create or update production .env while preserving generated secrets across updates.
ENV_FILE="${APP_DIR}/.env"
if [[ ! -f "${ENV_FILE}" ]]; then
  log "Generating cryptographic secrets in ${ENV_FILE}..."
  if [[ -z "${S3_BUCKET}" ]]; then
    echo "S3_BUCKET is required on first install." >&2
    exit 1
  fi
  cat > "${ENV_FILE}" <<EOF
APP_DOMAIN=${APP_DOMAIN}
POSTGRES_USER=openwork
POSTGRES_DB=openwork
POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$(openssl rand -hex 32)
ENCRYPTION_KEY=$(openssl rand -hex 32)
S3_USE_IAM=${S3_USE_IAM}
S3_REGION=${S3_REGION}
S3_BUCKET=${S3_BUCKET}
S3_ENDPOINT=${S3_ENDPOINT}
S3_PUBLIC_ENDPOINT=${S3_PUBLIC_ENDPOINT}
S3_ACCESS_KEY=${S3_ACCESS_KEY}
S3_SECRET_KEY=${S3_SECRET_KEY}
S3_PATH_STYLE=${S3_PATH_STYLE}
LIVEKIT_API_KEY=lk_$(openssl rand -hex 12)
LIVEKIT_API_SECRET=$(openssl rand -hex 32)
GITEA_ADMIN_TOKEN=
GITEA_WEBHOOK_SECRET=$(openssl rand -hex 24)
EOF
  chmod 600 "${ENV_FILE}"
fi

set -a
# shellcheck disable=SC1090
source "${ENV_FILE}"
set +a

# 5. Render LiveKit configuration using generated production API key/secret.
cat > "${APP_DIR}/ops/deploy/livekit.prod.yaml" <<EOF
port: 7880
rtc:
  tcp_port: 7881
  udp_port: 7882
  use_external_ip: true
keys:
  ${LIVEKIT_API_KEY}: ${LIVEKIT_API_SECRET}
logging:
  level: info
EOF
chmod 600 "${APP_DIR}/ops/deploy/livekit.prod.yaml"

# 6. Build and start services sequentially enough to keep t4g.small CPU/RAM happy.
log "Building Docker images (backend + frontend)..."
docker compose -f docker-compose.prod.yml build api
docker compose -f docker-compose.prod.yml build frontend

log "Starting PostgreSQL, Gitea, LiveKit, API, Frontend, and Caddy..."
docker compose -f docker-compose.prod.yml up -d

# 7. Auto-bootstrap internal Gitea admin user & token once if missing.
if [[ -z "${GITEA_ADMIN_TOKEN:-}" ]]; then
  log "Waiting for Gitea container to initialize..."
  for _ in $(seq 1 30); do
    if docker compose -f docker-compose.prod.yml exec -T api wget -qO- http://gitea:3000/api/v1/version >/dev/null 2>&1; then
      break
    fi
    sleep 2
  done

  GITEA_PASS="$(openssl rand -hex 20)"
  docker compose -f docker-compose.prod.yml exec -T gitea gitea admin user create \
    --admin --username openwork-admin --password "${GITEA_PASS}" --email "git@${APP_DOMAIN}" --must-change-password=false >/dev/null 2>&1 || true

  RAW_TOKEN="$(docker compose -f docker-compose.prod.yml exec -T gitea gitea admin user generate-access-token \
    --username openwork-admin --token-name "openwork-$(date +%s)" --scopes all --raw 2>/dev/null | tail -n 1 | tr -d '\r\n')"

  if [[ -n "${RAW_TOKEN}" ]]; then
    sed -i "s|^GITEA_ADMIN_TOKEN=.*|GITEA_ADMIN_TOKEN=${RAW_TOKEN}|" "${ENV_FILE}"
    log "Configured GITEA_ADMIN_TOKEN and reloading api..."
    docker compose -f docker-compose.prod.yml up -d api
  else
    log "Warning: could not auto-generate GITEA_ADMIN_TOKEN yet; re-run script after Gitea finishes booting."
  fi
fi

# 8. Local health check verification.
log "Waiting for API /health..."
for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:8080/health >/dev/null 2>&1; then
    break
  fi
  sleep 2
done
curl -fsS http://127.0.0.1:8080/health
echo ""
log "OpenWork deploy complete for https://${APP_DOMAIN}."
