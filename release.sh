#!/usr/bin/env bash
# One-command production release:
#   backup DB -> git pull --ff-only -> build/pull images -> restart -> wait for health.
#
# Usage:
#   ./release.sh
#
# Optional environment variables:
#   ENV_FILE=.env.prod        compose env file
#   SKIP_GIT=1                skip git pull (code already updated / not a git checkout)
#   SKIP_BACKUP=1             skip pg_dump
#   RELEASE_MODE=pull         pull CI images instead of building locally (needs docker login ghcr.io)
#   HEALTH_TIMEOUT=1800       seconds to wait for API /ready (first deploy seeds books, can be slow)
#   BACKUP_DIR=./backups      backup directory
#   BACKUP_KEEP=10            number of dump files to keep
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$REPO_DIR"

ENV_FILE="${ENV_FILE:-.env.prod}"
SKIP_GIT="${SKIP_GIT:-0}"
SKIP_BACKUP="${SKIP_BACKUP:-0}"
RELEASE_MODE="${RELEASE_MODE:-build}"
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-1800}"
BACKUP_DIR="${BACKUP_DIR:-$REPO_DIR/backups}"
BACKUP_KEEP="${BACKUP_KEEP:-10}"

log() { printf '▶ %s\n' "$*"; }
warn() { printf '⚠ %s\n' "$*" >&2; }
die() { printf '✗ %s\n' "$*" >&2; exit 1; }

[ -f "$ENV_FILE" ] || die "缺少 $ENV_FILE，请先 cp .env.prod.example $ENV_FILE 并填写"
command -v docker >/dev/null 2>&1 || die "未安装 Docker：https://docs.docker.com/engine/install/"
if docker compose version >/dev/null 2>&1; then
  COMPOSE_BIN="docker compose"
elif command -v docker-compose >/dev/null 2>&1; then
  COMPOSE_BIN="docker-compose"
else
  die "缺少 docker compose"
fi
COMPOSE="$COMPOSE_BIN -f docker-compose.prod.yml --env-file $ENV_FILE"

# 从 .env.prod 读取单个键，避免 source 整个文件
read_env() {
  local key="$1" fallback="${2:-}" line value
  line="$(grep -E "^[[:space:]]*${key}[[:space:]]*=" "$ENV_FILE" 2>/dev/null | tail -n 1 || true)"
  if [ -z "$line" ]; then
    printf '%s' "$fallback"
    return 0
  fi
  value="${line#*=}"
  value="${value%$'\r'}"
  value="$(printf '%s' "$value" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
  case "$value" in
    \"*\")
      value="${value#\"}"
      value="${value%\"}"
      ;;
    \'*\')
      value="${value#\'}"
      value="${value%\'}"
      ;;
  esac
  printf '%s' "$value"
}

POSTGRES_USER="$(read_env POSTGRES_USER study)"
POSTGRES_DB="$(read_env POSTGRES_DB study_assistant)"
HTTP_PORT="$(read_env HTTP_PORT 80)"
[ -n "$POSTGRES_USER" ] || POSTGRES_USER=study
[ -n "$POSTGRES_DB" ] || POSTGRES_DB=study_assistant
[ -n "$HTTP_PORT" ] || HTTP_PORT=80
case "$BACKUP_KEEP" in ''|*[!0-9]*) BACKUP_KEEP=10 ;; esac

# 线上容器默认 prod- 前缀；测试环境默认 test-（见 docker-compose.test.yml）
if [ -z "${CONTAINER_PREFIX:-}" ]; then
  CONTAINER_PREFIX="$(read_env CONTAINER_PREFIX prod-)"
fi
[ -n "$CONTAINER_PREFIX" ] || CONTAINER_PREFIX="prod-"
export CONTAINER_PREFIX
DB_CONTAINER="${CONTAINER_PREFIX}study-assistant-db"
API_CONTAINER="${CONTAINER_PREFIX}study-assistant-api"
WEB_CONTAINER="${CONTAINER_PREFIX}study-assistant-web"
LEGACY_DB="study-assistant-db"

container_running() {
  docker inspect -f '{{.State.Running}}' "$1" 2>/dev/null | grep -q true
}

PREV_COMMIT=""
if [ "$SKIP_GIT" != "1" ]; then
  if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    if [ -n "$(git status --porcelain)" ]; then
      warn "工作区有未提交改动，git pull --ff-only 可能失败"
    fi
    PREV_COMMIT="$(git rev-parse --short HEAD)"
    log "拉取代码（当前 $PREV_COMMIT）"
    git pull --ff-only || die "git pull 失败：请先处理工作区改动，或 SKIP_GIT=1 ./release.sh"
  else
    warn "当前目录不是 git 仓库，跳过代码拉取"
  fi
fi

BACKUP_FILE=""
BACKUP_DB=""
if [ "$SKIP_BACKUP" != "1" ]; then
  if container_running "$DB_CONTAINER"; then
    BACKUP_DB="$DB_CONTAINER"
  elif container_running "$LEGACY_DB"; then
    BACKUP_DB="$LEGACY_DB"
    warn "使用旧版容器 $LEGACY_DB 备份，备份后会迁移到 ${CONTAINER_PREFIX} 前缀"
  fi
  if [ -n "$BACKUP_DB" ]; then
    mkdir -p "$BACKUP_DIR"
    BACKUP_FILE="$BACKUP_DIR/study-assistant-$(date +%Y%m%d-%H%M%S).dump"
    log "备份数据库 → $BACKUP_FILE"
    if ! docker exec "$BACKUP_DB" pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc > "$BACKUP_FILE"; then
      rm -f "$BACKUP_FILE"
      die "数据库备份失败；确认 POSTGRES_USER/POSTGRES_DB，或 SKIP_BACKUP=1 ./release.sh"
    fi
    chmod 600 "$BACKUP_FILE" 2>/dev/null || true
    if [ "$BACKUP_KEEP" -gt 0 ]; then
      ls -1t "$BACKUP_DIR"/study-assistant-*.dump 2>/dev/null \
        | tail -n +$((BACKUP_KEEP + 1)) \
        | xargs -r rm -f
    fi
  else
    warn "数据库容器未运行，跳过备份（首次部署）"
  fi
fi

# 旧版无前缀容器一次性迁移：先备份，再移除以释放名称/端口；数据卷不变
LEGACY_CONTAINERS=(study-assistant-db study-assistant-redis study-assistant-api study-assistant-web study-assistant-tts)
legacy_found=0
for container in "${LEGACY_CONTAINERS[@]}"; do
  if docker inspect "$container" >/dev/null 2>&1; then
    legacy_found=1
    break
  fi
done
if [ "$legacy_found" = "1" ]; then
  warn "检测到旧版无前缀容器，迁移到 ${CONTAINER_PREFIX} 前缀（不删除数据卷）"
  for container in "${LEGACY_CONTAINERS[@]}"; do
    if docker inspect "$container" >/dev/null 2>&1; then
      log "停止并移除旧容器 $container"
      docker stop "$container" >/dev/null 2>&1 || true
      docker rm "$container" >/dev/null 2>&1 || true
    fi
  done
fi

if [ "$RELEASE_MODE" = "pull" ]; then
  log "拉取预构建镜像"
  $COMPOSE pull || die "镜像拉取失败（私有镜像需要先 docker login ghcr.io）"
  log "启动生产栈（不重新构建）"
  $COMPOSE up -d --no-build
else
  log "构建并启动生产栈"
  $COMPOSE up -d --build
fi

CURR_COMMIT=""
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  CURR_COMMIT="$(git rev-parse --short HEAD)"
fi

wait_healthy() {
  local name="$1" timeout="$2" start=$SECONDS status last=""
  while [ $((SECONDS - start)) -lt "$timeout" ]; do
    status="$(
      docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' \
        "$name" 2>/dev/null || echo missing
    )"
    case "$status" in
      healthy|running) return 0 ;;
    esac
    if [ "$status" != "$last" ]; then
      printf '  … %s: %s\n' "$name" "$status"
      last="$status"
    fi
    sleep 3
  done
  return 1
}

log "等待 API 健康（最长 ${HEALTH_TIMEOUT}s；首次部署要初始化词书，可能较久）"
if ! wait_healthy "$API_CONTAINER" "$HEALTH_TIMEOUT"; then
  $COMPOSE ps || true
  $COMPOSE logs --tail=80 api || true
  die "API 健康检查超时。备份：${BACKUP_FILE:-未创建}；上次提交：${PREV_COMMIT:-未知}"
fi

log "等待 Web 健康"
if ! wait_healthy "$WEB_CONTAINER" 120; then
  $COMPOSE ps || true
  $COMPOSE logs --tail=80 web || true
  die "Web 健康检查超时。备份：${BACKUP_FILE:-未创建}"
fi

SERVER_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
[ -n "$SERVER_IP" ] || SERVER_IP="服务器IP"
printf '\n✓ 发布完成\n'
printf '  提交: %s → %s\n' "${PREV_COMMIT:-?}" "${CURR_COMMIT:-?}"
printf '  备份: %s\n' "${BACKUP_FILE:-无}"
printf '  访问: http://%s:%s/  （HTTPS 域名以你的反向代理为准）\n' "${SERVER_IP:-服务器IP}" "$HTTP_PORT"
printf '  日志: %s logs -f\n' "$COMPOSE"
printf '  回滚: git checkout %s && SKIP_GIT=1 ./release.sh（先确认数据库迁移可逆）\n' "${PREV_COMMIT:-<上一提交>}"
