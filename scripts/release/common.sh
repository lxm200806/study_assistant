# 分组发布的公共步骤。由 scripts/release/publish_*.sh 调用。
# 只构建、上传、重启列出的 compose 服务，其它容器保持运行。

DEFAULT_REMOTE_HOST="tx.muxizhiyu.cn"
DEFAULT_REMOTE_USER="zhiyu"
DEFAULT_REMOTE_DIR="/opt/zhiyuguanji"

# 发布阶段开关：默认三步全做；--stage 只做一个阶段。
STAGE_BUILD=1
STAGE_UPLOAD=1
STAGE_DEPLOY=1

publish_usage() {
  cat <<'EOF'
用法：<publish 脚本> [--stage build|upload|deploy] [--help]

阶段（不加 --stage 时依次全部执行）：
  --stage build     只打包：构建镜像并导出到 logs/zhiyu-publish.tar
  --stage upload    只上传：把已打包 tar、docker-compose.prod.yml、config.json 传到服务器
  --stage deploy    只运行：在服务器上 docker load 并重启对应容器

目标可用环境变量指定（未指定时交互提示，直接回车用默认值）：
  REMOTE_HOST（tx.muxizhiyu.cn）/ REMOTE_USER（zhiyu）/ REMOTE_DIR（/opt/zhiyuguanji）/ SSH_PORT（22）
EOF
}

publish_parse_args() {
  STAGE_BUILD=1
  STAGE_UPLOAD=1
  STAGE_DEPLOY=1
  local stage=""
  while [ "$#" -gt 0 ]; do
    local arg="$1"
    case "$arg" in
      --stage=*)
        stage="${arg#--stage=}"
        ;;
      --stage)
        [ "$#" -ge 2 ] || die "--stage 需要参数：build / upload / deploy"
        stage="$2"
        shift
        ;;
      -h|--help)
        publish_usage
        exit 0
        ;;
      *)
        die "未知参数：$arg（用 --help 查看用法）"
        ;;
    esac
    if [ -n "$stage" ]; then
      case "$stage" in
        build)  STAGE_BUILD=1; STAGE_UPLOAD=0; STAGE_DEPLOY=0 ;;
        upload) STAGE_BUILD=0; STAGE_UPLOAD=1; STAGE_DEPLOY=0 ;;
        deploy) STAGE_BUILD=0; STAGE_UPLOAD=0; STAGE_DEPLOY=1 ;;
        *) die "未知阶段：$stage（可选 build / upload / deploy）" ;;
      esac
      stage=""
    fi
    shift
  done
}

# 交互式提示一项配置：直接回车（或非交互终端）使用默认值。结果写到 LAST_ANSWER。
publish_prompt_default() {
  LAST_ANSWER="$2"
  if [ -t 0 ]; then
    local input=""
    read -r -p "$1 [$2]: " input || true
    if [ -n "$input" ]; then
      LAST_ANSWER="$input"
    fi
  fi
}

publish_resolve_version() {
  if [ -n "${BUILD_VERSION:-}" ]; then
    printf '%s' "$BUILD_VERSION"
    return 0
  fi
  local sha="" stamp=""
  if command -v git >/dev/null 2>&1 && git rev-parse --short HEAD >/dev/null 2>&1; then
    sha="$(git rev-parse --short HEAD)"
    stamp="$(git log -1 --format='%cd' --date=format-local:'%Y%m%d-%H%M%S' 2>/dev/null || true)"
    if [ -n "$(git status --porcelain -- server 2>/dev/null || true)" ]; then
      sha="${sha}-dirty"
    fi
  fi
  if [ -z "$sha" ]; then
    printf '%s-local' "$(date +%Y%m%d-%H%M%S)"
    return 0
  fi
  if [ -z "$stamp" ]; then
    stamp="$(date +%Y%m%d-%H%M%S)"
  fi
  printf '%s-%s' "$stamp" "$sha"
}

publish_init() {
  publish_parse_args "$@"
  REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[1]}")/../.." && pwd)"
  cd "$REPO_DIR"
  PUBLISH_NO_DEPS=1
  SSH_PORT="${SSH_PORT:-22}"
  BUILD_VERSION="$(publish_resolve_version)"
  API_TAG="${API_TAG:-zhiyu-api:${BUILD_VERSION}}"
  ADMIN_API_TAG="${ADMIN_API_TAG:-zhiyu-admin-api:${BUILD_VERSION}}"
  WEB_TAG="${WEB_TAG:-zhiyu-web:publish}"
  ADMIN_WEB_TAG="${ADMIN_WEB_TAG:-zhiyu-admin-web:publish}"
  OPS_WEB_TAG="${OPS_WEB_TAG:-zhiyu-ops-web:publish}"
  GATEWAY_TAG="${GATEWAY_TAG:-zhiyu-gateway:publish}"
  WWW_TAG="${WWW_TAG:-zhiyu-www:publish}"
  BOT_TAG="${BOT_TAG:-zhiyu-bot:publish}"
  POSTGRES_IMAGE="${POSTGRES_IMAGE:-postgres:16-alpine}"
  REDIS_IMAGE="${REDIS_IMAGE:-redis:7-alpine}"
  WEB_DIR="appx/unpackage/dist/build/web"
  LEGACY_DB_CONTAINER="prod-study-assistant-db"
  PUBLISH_IMAGES=""
  PUBLISH_SERVICES=""
  PUBLISH_BACKUP=0
  if [ "$STAGE_BUILD" = 1 ]; then
    command -v docker >/dev/null 2>&1 || die "本机未安装 Docker"
  fi

  if [ "$STAGE_UPLOAD" = 1 ] || [ "$STAGE_DEPLOY" = 1 ]; then
    command -v ssh >/dev/null 2>&1 || die "未找到 ssh"

    # 未通过环境变量/参数指定时，逐项提示输入；直接回车走默认值。
    if [ -z "${REMOTE_HOST:-}" ]; then
      publish_prompt_default "远程主机" "$DEFAULT_REMOTE_HOST"
      REMOTE_HOST="$LAST_ANSWER"
    fi
    if [ -z "${REMOTE_USER:-}" ]; then
      publish_prompt_default "SSH 用户名" "$DEFAULT_REMOTE_USER"
      REMOTE_USER="$LAST_ANSWER"
    fi
    if [ -z "${REMOTE_DIR:-}" ]; then
      publish_prompt_default "远程目录" "$DEFAULT_REMOTE_DIR"
      REMOTE_DIR="$LAST_ANSWER"
    fi
    log "发布目标：$REMOTE_USER@$REMOTE_HOST:$REMOTE_DIR"

    SSH_OPTS=(-o StrictHostKeyChecking=accept-new -p "$SSH_PORT")
    TARGET="${REMOTE_USER}@${REMOTE_HOST}"
  else
    log "只打包镜像（不连接服务器）"
  fi
}

log() { printf '▶ %s\n' "$*"; }
die() { printf '✗ %s\n' "$*" >&2; exit 1; }

publish_ensure_image() {
  [ "$STAGE_BUILD" = 1 ] || return 0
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

publish_build_api_image() {
  [ "$STAGE_BUILD" = 1 ] || return 0
  local tag="$1"
  log "构建接口镜像 $tag"
  docker build -f server/Dockerfile -t "$tag" .
}

publish_build_api() {
  publish_build_api_image "$API_TAG"
}

publish_build_admin_api() {
  publish_build_api_image "$ADMIN_API_TAG"
}

publish_build_web() {
  [ "$STAGE_BUILD" = 1 ] || return 0
  [ -f "$WEB_DIR/index.html" ] || die "缺少 $WEB_DIR/index.html。先执行 ./scripts/release/publish_app_web.sh --build-only"
  log "构建学员网页镜像 $WEB_TAG"
  docker build -f deploy/web/Dockerfile -t "$WEB_TAG" .
}

publish_build_admin_web() {
  [ "$STAGE_BUILD" = 1 ] || return 0
  log "构建客户端后台网页"
  npm run build:admin
  [ -f admin/dist/index.html ] || die "缺少 admin/dist/index.html"
  log "构建客户端后台镜像 $ADMIN_WEB_TAG"
  docker build -f deploy/admin/Dockerfile -t "$ADMIN_WEB_TAG" .
}

publish_build_ops() {
  [ "$STAGE_BUILD" = 1 ] || return 0
  log "构建运维后台镜像 $OPS_WEB_TAG"
  docker build -f deploy/ops/Dockerfile -t "$OPS_WEB_TAG" .
}

publish_build_www() {
  [ "$STAGE_BUILD" = 1 ] || return 0
  log "构建官网镜像 $WWW_TAG"
  docker build -f deploy/www/Dockerfile -t "$WWW_TAG" .
}

publish_build_gateway() {
  [ "$STAGE_BUILD" = 1 ] || return 0
  log "构建入口镜像 $GATEWAY_TAG"
  docker build -f deploy/gateway/Dockerfile -t "$GATEWAY_TAG" .
}

publish_build_bot() {
  [ "$STAGE_BUILD" = 1 ] || return 0
  log "构建学习机器人镜像 $BOT_TAG"
  docker build -f bot/Dockerfile -t "$BOT_TAG" bot
}

publish_prepare_api() { publish_build_api; publish_add api "$API_TAG"; }
publish_prepare_admin_api() { publish_build_admin_api; publish_add admin-api "$ADMIN_API_TAG"; }
publish_prepare_web() { publish_build_web; publish_add web "$WEB_TAG"; }
publish_prepare_admin_web() { publish_build_admin_web; publish_add admin-web "$ADMIN_WEB_TAG"; }
publish_prepare_ops() { publish_build_ops; publish_add ops-web "$OPS_WEB_TAG"; }
publish_prepare_www() { publish_build_www; publish_add www "$WWW_TAG"; }
publish_prepare_gateway() { publish_build_gateway; publish_add gateway "$GATEWAY_TAG"; }
publish_prepare_bot() { publish_build_bot; publish_add bot "$BOT_TAG"; }
publish_prepare_postgres() { publish_ensure_image "$POSTGRES_IMAGE"; publish_add postgres "$POSTGRES_IMAGE"; }
publish_prepare_redis() { publish_ensure_image "$REDIS_IMAGE"; publish_add redis "$REDIS_IMAGE"; }

publish_require_package() {
  local need_archive="${1:-1}"
  if [ "$need_archive" = "1" ]; then
    [ -f "$LOCAL_ARCHIVE" ] || die "缺少已打包镜像 $LOCAL_ARCHIVE，请先执行 --stage build"
  fi
  [ -f "$LOCAL_META" ] || die "缺少打包记录 $LOCAL_META，请先执行 --stage build"
  packed_services="$(sed -n 's/^SERVICES=//p' "$LOCAL_META" | head -n 1)"
  packed_images="$(sed -n 's/^IMAGES=//p' "$LOCAL_META" | head -n 1)"
  if [ "$packed_services" != "$PUBLISH_SERVICES" ] || [ "$packed_images" != "$PUBLISH_IMAGES" ]; then
    die "已打包的服务（$packed_services）与当前脚本（$PUBLISH_SERVICES）不一致；请用同一脚本重新执行 --stage build"
  fi
}

publish_stage_build() {
  log "打包：导出镜像 → $LOCAL_ARCHIVE"
  log "  服务：$PUBLISH_SERVICES"
  log "  镜像：$PUBLISH_IMAGES"
  mkdir -p "$REPO_DIR/logs"
  # shellcheck disable=SC2086
  docker save -o "$LOCAL_ARCHIVE" $PUBLISH_IMAGES
  printf 'SERVICES=%s\nIMAGES=%s\n' "$PUBLISH_SERVICES" "$PUBLISH_IMAGES" > "$LOCAL_META"
  log "打包完成：$LOCAL_ARCHIVE"
}

# 服务器上执行的脚本：由 publish_remote_apply 经 base64 参数传给远端 bash，
# stdin 留给上传的 tar 流（DO_UPLOAD=1 时）。
publish_remote_script() {
  cat <<'EOF'
set -euo pipefail
mkdir -p "$DIR"
cd "$DIR"
test -f .env.prod || { echo "服务器缺少 $DIR/.env.prod，先在服务器放好这个文件" >&2; exit 1; }

if [ "$DO_UPLOAD" = "1" ]; then
  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  tar -xf - -C "$TMP"
  mv "$TMP/logs/zhiyu-publish.tar" "$ARCHIVE"
  mv "$TMP/docker-compose.prod.yml" docker-compose.prod.yml
  if [ -f "$TMP/deploy/web/config.json" ]; then
    if [ -f config.json ]; then
      echo "保留服务器已有 $DIR/config.json"
    else
      cp "$TMP/deploy/web/config.json" config.json
      echo "上传默认 config.json → $DIR/config.json"
    fi
  fi
  rm -rf "$TMP"
  trap - EXIT
  echo "上传完成：$ARCHIVE"
fi

if [ "$DO_DEPLOY" = "1" ]; then
  test -f "$ARCHIVE" || { echo "服务器缺少镜像包 $ARCHIVE，请先执行 --stage upload" >&2; exit 1; }
  docker load -i "$ARCHIVE"

  # .env.prod 可能由 Windows 编辑（CRLF）：去掉行尾 \r，避免拼出的容器名带 \r 查不到
  prefix=$(sed -n 's/^CONTAINER_PREFIX=//p' .env.prod | tail -n 1 | tr -d '\r')
  prefix=${prefix//\"/}
  prefix=${prefix:-prod-}

  backup_db() {
    local container="$1"
    docker inspect "$container" >/dev/null 2>&1 || return 0
    mkdir -p backups
    user=$(sed -n 's/^POSTGRES_USER=//p' .env.prod | tail -n 1 | tr -d '\r')
    db=$(sed -n 's/^POSTGRES_DB=//p' .env.prod | tail -n 1 | tr -d '\r')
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
  API_IMAGE="$API_TAG" ADMIN_API_IMAGE="$ADMIN_API_TAG" WEB_IMAGE="$WEB_TAG" ADMIN_WEB_IMAGE="$ADMIN_WEB_TAG" OPS_WEB_IMAGE="$OPS_WEB_TAG" GATEWAY_IMAGE="$GATEWAY_TAG" WWW_IMAGE="$WWW_TAG" BOT_IMAGE="$BOT_TAG" \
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
      bot) echo "${prefix}zhiyu-bot" ;;
      postgres) echo "${prefix}zhiyu-db" ;;
      redis) echo "${prefix}zhiyu-redis" ;;
      *) echo "" ;;
    esac
  }

  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
    pending=""
    for service in $SERVICES; do
      name=$(container_for "$service")
      case "$service" in
        api|admin-api)
          # 首次启动 API 要同步词书，健康检查可能一直是 starting；容器 running 即视为就绪
          state=$(docker inspect -f '{{.State.Status}}' "$name" 2>/dev/null || echo missing)
          [ "$state" = "running" ] || pending="$pending $service"
          ;;
        *)
          health=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$name" 2>/dev/null || echo missing)
          if [ "$health" = "none" ]; then
            state=$(docker inspect -f '{{.State.Status}}' "$name" 2>/dev/null || echo missing)
            [ "$state" = "running" ] || pending="$pending $service"
          else
            [ "$health" = "healthy" ] || pending="$pending $service"
          fi
          ;;
      esac
    done
    if [ -z "$pending" ]; then
      rm -f "$ARCHIVE"
      exit 0
    fi
    sleep 3
  done
  docker compose -f docker-compose.prod.yml --env-file .env.prod ps || true
  echo "这些服务未在 60 秒内就绪：$pending" >&2
  echo "学员接口首次同步词书可能更久，容器已是 running 即可，不必等 healthy。" >&2
  exit 1
fi
EOF
}

# 一次 SSH 连接完成上传和/或运行（密码只需输入一次）。
publish_remote_apply() {
  local upload="$STAGE_UPLOAD"
  local deploy="$STAGE_DEPLOY"

  if [ "$upload" = "1" ]; then
    publish_require_package 1
  else
    publish_require_package 0
  fi

  if [ "$upload" = "1" ] && [ "$deploy" = "1" ]; then
    log "上传并运行：$PUBLISH_SERVICES"
  elif [ "$upload" = "1" ]; then
    log "上传：镜像 tar、docker-compose.prod.yml"
  else
    log "运行：在服务器上只重启：$PUBLISH_SERVICES"
  fi

  local script_b64 remote_cmd
  script_b64="$(publish_remote_script | base64 | tr -d '\r\n')"
  remote_cmd="export SCRIPT_B64='$script_b64' DO_UPLOAD='$upload' DO_DEPLOY='$deploy' DIR='$REMOTE_DIR' ARCHIVE='$REMOTE_ARCHIVE' SERVICES='$PUBLISH_SERVICES' BACKUP='$PUBLISH_BACKUP' NO_DEPS='$PUBLISH_NO_DEPS' STAMP='$STAMP' API_TAG='$API_TAG' ADMIN_API_TAG='$ADMIN_API_TAG' WEB_TAG='$WEB_TAG' ADMIN_WEB_TAG='$ADMIN_WEB_TAG' OPS_WEB_TAG='$OPS_WEB_TAG' GATEWAY_TAG='$GATEWAY_TAG' WWW_TAG='$WWW_TAG' BOT_TAG='$BOT_TAG' LEGACY_DB_CONTAINER='$LEGACY_DB_CONTAINER'; bash -c \"\$(printf %s \"\$SCRIPT_B64\" | base64 -d)\""

  if [ "$upload" = "1" ]; then
    local files=(logs/zhiyu-publish.tar docker-compose.prod.yml)
    case " $PUBLISH_SERVICES " in
      *" web "*) files+=(deploy/web/config.json) ;;
    esac
    tar -cf - -C "$REPO_DIR" "${files[@]}" | ssh "${SSH_OPTS[@]}" "$TARGET" "$remote_cmd" \
      || die "服务器上传/运行失败"
  else
    ssh "${SSH_OPTS[@]}" "$TARGET" "$remote_cmd" < /dev/null \
      || die "服务器运行失败"
  fi
}

publish_ship() {
  [ -n "$PUBLISH_SERVICES" ] || die "没有要发布的服务"
  STAMP="$(date +%Y%m%d-%H%M%S)"
  ARCHIVE_NAME="zhiyu-publish.tar"
  LOCAL_ARCHIVE="$REPO_DIR/logs/$ARCHIVE_NAME"
  LOCAL_META="$REPO_DIR/logs/zhiyu-publish.meta"
  REMOTE_ARCHIVE="/tmp/$ARCHIVE_NAME"
  mkdir -p "$REPO_DIR/logs"

  if [ "$STAGE_BUILD" = 1 ]; then publish_stage_build; fi
  if [ "$STAGE_UPLOAD" = 1 ] || [ "$STAGE_DEPLOY" = 1 ]; then publish_remote_apply; fi

  if [ "$STAGE_DEPLOY" = 1 ]; then
    printf '\n✓ 已发布到 %s:%s\n' "$TARGET" "$REMOTE_DIR"
  fi
  printf '  本次容器：%s\n' "$PUBLISH_SERVICES"
}
