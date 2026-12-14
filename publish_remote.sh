#!/usr/bin/env bash
# 在开发机执行：本地打好 API、网页，并带上 Postgres、Redis 镜像，
# 传到服务器后只加载并启动。服务器不需要源码、不编译、不访问外网拉镜像。
#
#   cli publish web --project appx
#   ./publish_remote.sh
#   REMOTE_HOST=192.168.31.42 ./publish_remote.sh
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$REPO_DIR"

REMOTE_HOST="${REMOTE_HOST:-192.168.31.42}"
REMOTE_USER="${REMOTE_USER:-lixm}"
REMOTE_DIR="${REMOTE_DIR:-/home/lixm/zhiyu}"
SSH_PORT="${SSH_PORT:-22}"
API_TAG="${API_TAG:-zhiyu-api:publish}"
WEB_TAG="${WEB_TAG:-zhiyu-web:publish}"
# 与 docker-compose.prod.yml 里的 image 保持一致
POSTGRES_IMAGE="${POSTGRES_IMAGE:-postgres:16-alpine}"
REDIS_IMAGE="${REDIS_IMAGE:-redis:7-alpine}"
WEB_DIR="appx/unpackage/dist/build/web"
DB_CONTAINER="${CONTAINER_PREFIX:-prod-}zhiyu-db"
WEB_CONTAINER="${CONTAINER_PREFIX:-prod-}zhiyu-web"
# 改名前的容器，仅用于过渡期备份
LEGACY_DB_CONTAINER="prod-study-assistant-db"

log() { printf '▶ %s\n' "$*"; }
die() { printf '✗ %s\n' "$*" >&2; exit 1; }

ensure_image() {
  local image="$1"
  if docker image inspect "$image" >/dev/null 2>&1; then
    log "本机已有 $image"
    return 0
  fi
  log "本机缺少 $image，正在拉取…"
  docker pull "$image" || die "拉取 $image 失败。开发机需要能访问镜像源。"
}

[ -f "$WEB_DIR/index.html" ] || die "缺少 $WEB_DIR/index.html。先在本机执行：cli publish web --project appx"
command -v docker >/dev/null 2>&1 || die "本机未安装 Docker"
command -v ssh >/dev/null 2>&1 || die "未找到 ssh"
command -v scp >/dev/null 2>&1 || die "未找到 scp"

SSH_OPTS=(-o StrictHostKeyChecking=accept-new -p "$SSH_PORT")
SCP_OPTS=(-o StrictHostKeyChecking=accept-new -P "$SSH_PORT")
TARGET="${REMOTE_USER}@${REMOTE_HOST}"
STAMP="$(date +%Y%m%d-%H%M%S)"
ARCHIVE_NAME="zhiyu-images-${STAMP}.tar"
LOCAL_ARCHIVE="$REPO_DIR/logs/$ARCHIVE_NAME"
REMOTE_ARCHIVE="/tmp/$ARCHIVE_NAME"
mkdir -p "$REPO_DIR/logs"

log "确认服务器已有 $REMOTE_DIR/.env.prod"
ssh "${SSH_OPTS[@]}" "$TARGET" "mkdir -p '$REMOTE_DIR' && test -f '$REMOTE_DIR/.env.prod'" \
  || die "服务器缺少 $REMOTE_DIR/.env.prod。先在服务器放好这个文件，不要从开发机覆盖。"

log "准备依赖镜像（服务器不再从外网拉取）"
ensure_image "$POSTGRES_IMAGE"
ensure_image "$REDIS_IMAGE"

log "构建 API 镜像 $API_TAG"
docker build -f server/Dockerfile -t "$API_TAG" .

log "构建网页镜像 $WEB_TAG"
docker build -f deploy/web/Dockerfile -t "$WEB_TAG" .

log "导出镜像 → $LOCAL_ARCHIVE"
log "  包含：$API_TAG $WEB_TAG $POSTGRES_IMAGE $REDIS_IMAGE"
docker save -o "$LOCAL_ARCHIVE" "$API_TAG" "$WEB_TAG" "$POSTGRES_IMAGE" "$REDIS_IMAGE"

log "上传镜像和 compose 文件"
scp "${SCP_OPTS[@]}" "$LOCAL_ARCHIVE" "$TARGET:$REMOTE_ARCHIVE"
scp "${SCP_OPTS[@]}" docker-compose.prod.yml "$TARGET:$REMOTE_DIR/docker-compose.prod.yml"
# 资源根地址：只在服务器还没有时放默认文件，已有的不覆盖（发布后可直接改这个文件）
if ssh "${SSH_OPTS[@]}" "$TARGET" "test -f '$REMOTE_DIR/config.json'"; then
  log "保留服务器已有 $REMOTE_DIR/config.json"
else
  log "上传默认 config.json → $REMOTE_DIR/config.json"
  scp "${SCP_OPTS[@]}" deploy/web/config.json "$TARGET:$REMOTE_DIR/config.json"
fi
rm -f "$LOCAL_ARCHIVE"

log "在服务器上加载镜像并启动（不编译、不拉镜像）"
ssh "${SSH_OPTS[@]}" "$TARGET" \
  "ARCHIVE='$REMOTE_ARCHIVE' DIR='$REMOTE_DIR' API_TAG='$API_TAG' WEB_TAG='$WEB_TAG' STAMP='$STAMP' DB_CONTAINER='$DB_CONTAINER' WEB_CONTAINER='$WEB_CONTAINER' LEGACY_DB_CONTAINER='$LEGACY_DB_CONTAINER' bash -s" <<'EOF'
set -euo pipefail
docker load -i "$ARCHIVE"
rm -f "$ARCHIVE"
cd "$DIR"

backup_db() {
  local container="$1"
  docker inspect "$container" >/dev/null 2>&1 || return 0
  mkdir -p backups
  user=$(sed -n 's/^POSTGRES_USER=//p' .env.prod | tail -n 1)
  db=$(sed -n 's/^POSTGRES_DB=//p' .env.prod | tail -n 1)
  user=${user//\"/}
  db=${db//\"/}
  user=${user:-study}
  db=${db:-zhiyu}
  has_table=$(docker exec "$container" psql -U "$user" -d "$db" -tAc "SELECT to_regclass('public.zy_usr_user')" || true)
  if [ "$has_table" = "zy_usr_user" ]; then
    docker exec "$container" pg_dump -U "$user" -d "$db" -Fc > "backups/zhiyu-${STAMP}.dump"
  else
    # 过渡期：旧库名 study_assistant
    has_old=$(docker exec "$container" psql -U "$user" -d study_assistant -tAc "SELECT to_regclass('public.zy_usr_user')" 2>/dev/null || true)
    if [ "$has_old" = "zy_usr_user" ]; then
      docker exec "$container" pg_dump -U "$user" -d study_assistant -Fc > "backups/zhiyu-${STAMP}.dump"
    else
      echo "当前库没有 zy_usr_user，跳过备份（多半是空库或旧表结构）"
    fi
  fi
}

backup_db "$DB_CONTAINER"
backup_db "$LEGACY_DB_CONTAINER"

# --pull never：即使本地已有镜像也不访问外网；镜像须已由上面的 docker load 装好。
API_IMAGE="$API_TAG" WEB_IMAGE="$WEB_TAG" \
  docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --no-build --pull never
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
  status=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$WEB_CONTAINER" 2>/dev/null || echo missing)
  if [ "$status" = "healthy" ]; then
    exit 0
  fi
  sleep 3
done
docker compose -f docker-compose.prod.yml --env-file .env.prod ps || true
docker compose -f docker-compose.prod.yml --env-file .env.prod logs --tail=80 web || true
echo "Web 容器未在 60 秒内变为 healthy" >&2
exit 1
EOF

printf '\n✓ 已把镜像发布到 %s:%s\n' "$TARGET" "$REMOTE_DIR"
printf '  访问: http://%s/\n' "$REMOTE_HOST"
printf '  已随包带上：API、网页、Postgres、Redis（服务器无需外网拉镜像）\n'
