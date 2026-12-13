#!/usr/bin/env bash
# 在开发机执行：本地打好 API 与网页镜像，传到服务器后只启动容器。
# 服务器不需要源码，也不编译。
#
#   cli publish web --project appx
#   ./publish_remote.sh
#   REMOTE_HOST=192.168.31.42 ./publish_remote.sh
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$REPO_DIR"

REMOTE_HOST="${REMOTE_HOST:-192.168.31.42}"
REMOTE_USER="${REMOTE_USER:-lixm}"
REMOTE_DIR="${REMOTE_DIR:-/home/lixm/study_assistant}"
SSH_PORT="${SSH_PORT:-22}"
API_TAG="${API_TAG:-study-assistant-api:publish}"
WEB_TAG="${WEB_TAG:-study-assistant-web:publish}"
WEB_DIR="appx/unpackage/dist/build/web"

log() { printf '▶ %s\n' "$*"; }
die() { printf '✗ %s\n' "$*" >&2; exit 1; }

[ -f "$WEB_DIR/index.html" ] || die "缺少 $WEB_DIR/index.html。先在本机执行：cli publish web --project appx"
command -v docker >/dev/null 2>&1 || die "本机未安装 Docker"
command -v ssh >/dev/null 2>&1 || die "未找到 ssh"
command -v scp >/dev/null 2>&1 || die "未找到 scp"

SSH_OPTS=(-o StrictHostKeyChecking=accept-new -p "$SSH_PORT")
SCP_OPTS=(-o StrictHostKeyChecking=accept-new -P "$SSH_PORT")
TARGET="${REMOTE_USER}@${REMOTE_HOST}"
STAMP="$(date +%Y%m%d-%H%M%S)"
ARCHIVE_NAME="study-assistant-images-${STAMP}.tar"
LOCAL_ARCHIVE="$REPO_DIR/logs/$ARCHIVE_NAME"
REMOTE_ARCHIVE="/tmp/$ARCHIVE_NAME"
mkdir -p "$REPO_DIR/logs"

log "确认服务器已有 $REMOTE_DIR/.env.prod"
ssh "${SSH_OPTS[@]}" "$TARGET" "mkdir -p '$REMOTE_DIR' && test -f '$REMOTE_DIR/.env.prod'" \
  || die "服务器缺少 $REMOTE_DIR/.env.prod。先在服务器放好这个文件，不要从开发机覆盖。"

log "构建 API 镜像 $API_TAG"
docker build -f server/Dockerfile -t "$API_TAG" .

log "构建网页镜像 $WEB_TAG"
docker build -f deploy/web/Dockerfile -t "$WEB_TAG" .

log "导出镜像 → $LOCAL_ARCHIVE"
docker save -o "$LOCAL_ARCHIVE" "$API_TAG" "$WEB_TAG"

log "上传镜像和 compose 文件"
scp "${SCP_OPTS[@]}" "$LOCAL_ARCHIVE" "$TARGET:$REMOTE_ARCHIVE"
scp "${SCP_OPTS[@]}" docker-compose.prod.yml "$TARGET:$REMOTE_DIR/docker-compose.prod.yml"
rm -f "$LOCAL_ARCHIVE"

log "在服务器上加载镜像并启动（不编译）"
ssh "${SSH_OPTS[@]}" "$TARGET" "ARCHIVE='$REMOTE_ARCHIVE' DIR='$REMOTE_DIR' API_TAG='$API_TAG' WEB_TAG='$WEB_TAG' STAMP='$STAMP' bash -s" <<'EOF'
set -euo pipefail
docker load -i "$ARCHIVE"
rm -f "$ARCHIVE"
cd "$DIR"
if docker inspect prod-study-assistant-db >/dev/null 2>&1; then
  mkdir -p backups
  user=$(sed -n 's/^POSTGRES_USER=//p' .env.prod | tail -n 1)
  db=$(sed -n 's/^POSTGRES_DB=//p' .env.prod | tail -n 1)
  user=${user//\"/}
  db=${db//\"/}
  user=${user:-study}
  db=${db:-study_assistant}
  has_table=$(docker exec prod-study-assistant-db psql -U "$user" -d "$db" -tAc "SELECT to_regclass('public.zy_usr_user')" || true)
  if [ "$has_table" = "zy_usr_user" ]; then
    docker exec prod-study-assistant-db pg_dump -U "$user" -d "$db" -Fc > "backups/study-assistant-${STAMP}.dump"
  else
    echo "当前库没有 zy_usr_user，跳过备份（多半是空库或旧表结构）"
  fi
fi
API_IMAGE="$API_TAG" WEB_IMAGE="$WEB_TAG" \
  docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --no-build
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
  status=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' prod-study-assistant-web 2>/dev/null || echo missing)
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
