# 分组发布的公共步骤。由仓库根目录的 publish_*.sh 调用。
# 只构建、上传、重启列出的 compose 服务，其它容器保持运行。

publish_init() {
  REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[1]}")" && pwd)"
  cd "$REPO_DIR"
  PUBLISH_NO_DEPS=1
  REMOTE_HOST="${REMOTE_HOST:-192.168.31.42}"
  REMOTE_USER="${REMOTE_USER:-lixm}"
  REMOTE_DIR="${REMOTE_DIR:-/home/lixm/zhiyu}"
  SSH_PORT="${SSH_PORT:-22}"
  API_TAG="${API_TAG:-zhiyu-api:publish}"
  WEB_TAG="${WEB_TAG:-zhiyu-web:publish}"
  ADMIN_WEB_TAG="${ADMIN_WEB_TAG:-zhiyu-admin-web:publish}"
  OPS_WEB_TAG="${OPS_WEB_TAG:-zhiyu-ops-web:publish}"
  GATEWAY_TAG="${GATEWAY_TAG:-zhiyu-gateway:publish}"
  WWW_TAG="${WWW_TAG:-zhiyu-www:publish}"
  POSTGRES_IMAGE="${POSTGRES_IMAGE:-postgres:16-alpine}"
  REDIS_IMAGE="${REDIS_IMAGE:-redis:7-alpine}"
  WEB_DIR="appx/unpackage/dist/build/web"
  LEGACY_DB_CONTAINER="prod-study-assistant-db"
  PUBLISH_IMAGES=""
  PUBLISH_SERVICES=""
  PUBLISH_BACKUP=0
  command -v docker >/dev/null 2>&1 || die "本机未安装 Docker"
  command -v ssh >/dev/null 2>&1 || die "未找到 ssh"
  command -v scp >/dev/null 2>&1 || die "未找到 scp"
  SSH_OPTS=(-o StrictHostKeyChecking=accept-new -p "$SSH_PORT")
  SCP_OPTS=(-o StrictHostKeyChecking=accept-new -P "$SSH_PORT")
  TARGET="${REMOTE_USER}@${REMOTE_HOST}"
}

log() { printf '▶ %s\n' "$*"; }
die() { printf '✗ %s\n' "$*" >&2; exit 1; }

publish_ensure_image() {
  local image="$1"
  if docker image inspect "$image" >/dev/null 2>&1; then
    log "本机已有 $image"
    return 0
  fi
  log "本机缺少 $image，正在拉取…"
  docker pull "$image" || die "拉取 $image 失败。开发机需要能访问镜像源。"
}

publish_add() {
  local service="$1"
  local image="$2"
  case " $PUBLISH_SERVICES " in
    *" $service "*) ;;
    *) PUBLISH_SERVICES="${PUBLISH_SERVICES:+$PUBLISH_SERVICES }$service" ;;
  esac
  case " $PUBLISH_IMAGES " in
    *" $image "*) ;;
    *) PUBLISH_IMAGES="${PUBLISH_IMAGES:+$PUBLISH_IMAGES }$image" ;;
  esac
  case "$service" in
    api|admin-api|postgres) PUBLISH_BACKUP=1 ;;
  esac
}

publish_build_api() {
  log "构建学员/管理接口镜像 $API_TAG"
  docker build -f server/Dockerfile -t "$API_TAG" .
}

publish_build_web() {
  [ -f "$WEB_DIR/index.html" ] || die "缺少 $WEB_DIR/index.html。先执行 ./publish_appx_web.sh --build-only"
  log "构建学员网页镜像 $WEB_TAG"
  docker build -f deploy/web/Dockerfile -t "$WEB_TAG" .
}

publish_build_admin_web() {
  log "构建客户端后台网页"
  npm run build:admin
  [ -f admin/dist/index.html ] || die "缺少 admin/dist/index.html"
  log "构建客户端后台镜像 $ADMIN_WEB_TAG"
  docker build -f deploy/admin/Dockerfile -t "$ADMIN_WEB_TAG" .
}

publish_build_ops() {
  log "构建运维后台镜像 $OPS_WEB_TAG"
  docker build -f deploy/ops/Dockerfile -t "$OPS_WEB_TAG" .
}

publish_build_www() {
  log "构建官网镜像 $WWW_TAG"
  docker build -f deploy/www/Dockerfile -t "$WWW_TAG" .
}

publish_build_gateway() {
  log "构建入口镜像 $GATEWAY_TAG"
  docker build -f deploy/gateway/Dockerfile -t "$GATEWAY_TAG" .
}

publish_prepare_api() { publish_build_api; publish_add api "$API_TAG"; }
publish_prepare_admin_api() { publish_build_api; publish_add admin-api "$API_TAG"; }
publish_prepare_web() { publish_build_web; publish_add web "$WEB_TAG"; }
publish_prepare_admin_web() { publish_build_admin_web; publish_add admin-web "$ADMIN_WEB_TAG"; }
publish_prepare_ops() { publish_build_ops; publish_add ops-web "$OPS_WEB_TAG"; }
publish_prepare_www() { publish_build_www; publish_add www "$WWW_TAG"; }
publish_prepare_gateway() { publish_build_gateway; publish_add gateway "$GATEWAY_TAG"; }
publish_prepare_postgres() { publish_ensure_image "$POSTGRES_IMAGE"; publish_add postgres "$POSTGRES_IMAGE"; }
publish_prepare_redis() { publish_ensure_image "$REDIS_IMAGE"; publish_add redis "$REDIS_IMAGE"; }

publish_ship() {
  [ -n "$PUBLISH_SERVICES" ] || die "没有要发布的服务"
  STAMP="$(date +%Y%m%d-%H%M%S)"
  ARCHIVE_NAME="zhiyu-${STAMP}.tar"
  LOCAL_ARCHIVE="$REPO_DIR/logs/$ARCHIVE_NAME"
  REMOTE_ARCHIVE="/tmp/$ARCHIVE_NAME"
  mkdir -p "$REPO_DIR/logs"

  log "确认服务器已有 $REMOTE_DIR/.env.prod"
  ssh "${SSH_OPTS[@]}" "$TARGET" "mkdir -p '$REMOTE_DIR' && test -f '$REMOTE_DIR/.env.prod'" \
    || die "服务器缺少 $REMOTE_DIR/.env.prod。先在服务器放好这个文件，不要从开发机覆盖。"

  log "导出镜像 → $LOCAL_ARCHIVE"
  log "  服务：$PUBLISH_SERVICES"
  log "  镜像：$PUBLISH_IMAGES"
  # shellcheck disable=SC2086
  docker save -o "$LOCAL_ARCHIVE" $PUBLISH_IMAGES

  log "上传镜像和 compose 文件"
  scp "${SCP_OPTS[@]}" "$LOCAL_ARCHIVE" "$TARGET:$REMOTE_ARCHIVE"
  scp "${SCP_OPTS[@]}" docker-compose.prod.yml "$TARGET:$REMOTE_DIR/docker-compose.prod.yml"
  case " $PUBLISH_SERVICES " in
    *" web "*)
      if ssh "${SSH_OPTS[@]}" "$TARGET" "test -f '$REMOTE_DIR/config.json'"; then
        log "保留服务器已有 $REMOTE_DIR/config.json"
      else
        log "上传默认 config.json → $REMOTE_DIR/config.json"
        scp "${SCP_OPTS[@]}" deploy/web/config.json "$TARGET:$REMOTE_DIR/config.json"
      fi
      ;;
  esac
  rm -f "$LOCAL_ARCHIVE"

  log "在服务器上只重启：$PUBLISH_SERVICES"
  ssh "${SSH_OPTS[@]}" "$TARGET" \
    "ARCHIVE='$REMOTE_ARCHIVE' DIR='$REMOTE_DIR' SERVICES='$PUBLISH_SERVICES' BACKUP='$PUBLISH_BACKUP' NO_DEPS='$PUBLISH_NO_DEPS' STAMP='$STAMP' API_TAG='$API_TAG' WEB_TAG='$WEB_TAG' ADMIN_WEB_TAG='$ADMIN_WEB_TAG' OPS_WEB_TAG='$OPS_WEB_TAG' GATEWAY_TAG='$GATEWAY_TAG' WWW_TAG='$WWW_TAG' LEGACY_DB_CONTAINER='$LEGACY_DB_CONTAINER' bash -s" <<'EOF'
set -euo pipefail
docker load -i "$ARCHIVE"
rm -f "$ARCHIVE"
cd "$DIR"

prefix=$(sed -n 's/^CONTAINER_PREFIX=//p' .env.prod | tail -n 1)
prefix=${prefix//\"/}
prefix=${prefix:-prod-}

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
    has_old=$(docker exec "$container" psql -U "$user" -d study_assistant -tAc "SELECT to_regclass('public.zy_usr_user')" 2>/dev/null || true)
    if [ "$has_old" = "zy_usr_user" ]; then
      docker exec "$container" pg_dump -U "$user" -d study_assistant -Fc > "backups/zhiyu-${STAMP}.dump"
    else
      echo "当前库没有 zy_usr_user，跳过备份（多半是空库或旧表结构）"
    fi
  fi
}

if [ "$BACKUP" = "1" ]; then
  backup_db "${prefix}zhiyu-db"
  backup_db "$LEGACY_DB_CONTAINER"
fi

# 分组发布加 --no-deps，避免把没点名的依赖容器一起换掉。
# 全量发布不加，这样数据库会先就绪再启动接口。
deps=""
if [ "$NO_DEPS" = "1" ]; then
  deps="--no-deps"
fi
# shellcheck disable=SC2086
API_IMAGE="$API_TAG" WEB_IMAGE="$WEB_TAG" ADMIN_WEB_IMAGE="$ADMIN_WEB_TAG" OPS_WEB_IMAGE="$OPS_WEB_TAG" GATEWAY_IMAGE="$GATEWAY_TAG" WWW_IMAGE="$WWW_TAG" \
  docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --no-build --pull never $deps $SERVICES

container_for() {
  case "$1" in
    api) echo "${prefix}zhiyu-api" ;;
    admin-api) echo "${prefix}zhiyu-admin-api" ;;
    web) echo "${prefix}zhiyu-web" ;;
    admin-web) echo "${prefix}zhiyu-admin-web" ;;
    ops-web) echo "${prefix}zhiyu-ops-web" ;;
    www) echo "${prefix}zhiyu-www" ;;
    gateway) echo "${prefix}zhiyu-gateway" ;;
    postgres) echo "${prefix}zhiyu-db" ;;
    redis) echo "${prefix}zhiyu-redis" ;;
    *) echo "" ;;
  esac
}

expect_healthy() {
  case "$1" in
    api|admin-api) return 1 ;;
    *) return 0 ;;
  esac
}

for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
  pending=0
  for service in $SERVICES; do
    name=$(container_for "$service")
    status=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$name" 2>/dev/null || echo missing)
    if expect_healthy "$service"; then
      [ "$status" = "healthy" ] || pending=1
    else
      [ "$status" = "running" ] || [ "$status" = "healthy" ] || pending=1
    fi
  done
  [ "$pending" = "0" ] && exit 0
  sleep 3
done
docker compose -f docker-compose.prod.yml --env-file .env.prod ps || true
echo "这些服务未在 60 秒内就绪：$SERVICES" >&2
echo "学员接口首次同步词书可能更久，容器已是 running 即可，不必等 healthy。" >&2
exit 1
EOF

  printf '\n✓ 已发布到 %s:%s\n' "$TARGET" "$REMOTE_DIR"
  printf '  本次容器：%s\n' "$PUBLISH_SERVICES"
}
