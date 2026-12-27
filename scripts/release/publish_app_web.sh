#!/usr/bin/env bash
# 构建并发布学员端 Web（APPX Web 版）：
#   1. HBuilderX 生成生产 Web 包（appx/unpackage/dist/build/web）
#   2. 调用 publish_app_web_nobuild.sh 发布学员网页和学员接口
#
# 用法：
#   ./scripts/release/publish_app_web.sh                 # 构建 + 发布
#   ./scripts/release/publish_app_web.sh --build-only    # 只构建，不发布
#   ./scripts/release/publish_app_web.sh --deploy-only   # 跳过构建，发布已有产物
#   REMOTE_HOST=tx.muxizhiyu.cn ./scripts/release/publish_app_web.sh
#
# 注意：
# - HBuilderX 需要先启动，否则 CLI publish 会失败。
# - 图鉴/音频根地址：生产读服务器 config.json 的 assetBase（可发布后修改）；
#   内置默认仍在 appx/config/env.ts，仅作 config.json 缺失时的兜底。
# - 发布阶段调用 publish_app_web_nobuild.sh，只换学员网页和学员接口；不换管理接口、官网和入口。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$ROOT/../.." && pwd)"
APPX_DIR="$REPO_ROOT/appx"
WEB_DIR="${APPX_WEB_DIR:-$APPX_DIR/unpackage/dist/build/web}"
INDEX_FILE="$WEB_DIR/index.html"

DO_BUILD=1
DO_DEPLOY=1
ALLOW_STALE=0
REMOTE_HOST_ARG=""
REMOTE_USER_ARG=""
REMOTE_DIR_ARG=""
SSH_PORT_ARG=""
STAGE_ARG=""

usage() {
  cat <<'EOF'
用法：./scripts/release/publish_app_web.sh [选项]

选项：
  --build-only        只生成 Web 包，不发布
  --deploy-only       跳过 HBuilderX 构建，直接发布已有产物
  --allow-stale       允许 index.html 时间戳未更新（默认会报错）
  --host HOST         覆盖 REMOTE_HOST（默认 tx.muxizhiyu.cn）
  --user USER         覆盖 REMOTE_USER（默认 zhiyu）
  --dir DIR           覆盖 REMOTE_DIR（默认 /opt/zhiyuguanji）
  --ssh-port PORT     覆盖 SSH_PORT（默认 22）
  --stage STAGE       传给 publish_app_web_nobuild.sh：build（只打包镜像）/ upload（只上传）/ deploy（只运行）；
                      upload / deploy 阶段会跳过 HBuilderX 构建
  -h, --help          显示帮助

环境变量：
  HBUILDERX_CLI       HBuilderX CLI 路径（默认 scripts/dev/appx-hx.mjs 内置路径）
  APPX_WEB_DIR        Web 产物目录（默认 appx/unpackage/dist/build/web）
  REMOTE_HOST / REMOTE_USER / REMOTE_DIR / SSH_PORT   传给 publish_app_web_nobuild.sh

示例：
  ./scripts/release/publish_app_web.sh
  ./scripts/release/publish_app_web.sh --build-only
  ./scripts/release/publish_app_web.sh --deploy-only
  REMOTE_HOST=tx.muxizhiyu.cn ./scripts/release/publish_app_web.sh
EOF
}

log() { printf '▶ %s\n' "$*"; }
die() { printf '✗ %s\n' "$*" >&2; exit 1; }

mtime() {
  if [ ! -e "$1" ]; then
    echo 0
    return
  fi
  stat -c %Y "$1" 2>/dev/null || stat -f %m "$1" 2>/dev/null || echo 0
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --build-only|--skip-deploy)
      DO_DEPLOY=0
      ;;
    --deploy-only|--skip-build)
      DO_BUILD=0
      ;;
    --allow-stale)
      ALLOW_STALE=1
      ;;
    --host)
      [ "$#" -ge 2 ] || die "--host 需要参数"
      REMOTE_HOST_ARG="$2"
      shift
      ;;
    --user)
      [ "$#" -ge 2 ] || die "--user 需要参数"
      REMOTE_USER_ARG="$2"
      shift
      ;;
    --dir)
      [ "$#" -ge 2 ] || die "--dir 需要参数"
      REMOTE_DIR_ARG="$2"
      shift
      ;;
    --ssh-port)
      [ "$#" -ge 2 ] || die "--ssh-port 需要参数"
      SSH_PORT_ARG="$2"
      shift
      ;;
    --stage)
      [ "$#" -ge 2 ] || die "--stage 需要参数：build / upload / deploy"
      case "$2" in
        build|upload|deploy) STAGE_ARG="$2" ;;
        *) die "未知阶段：$2（可选 build / upload / deploy）" ;;
      esac
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "未知参数：$1（用 --help 查看用法）"
      ;;
  esac
  shift
done

case "$STAGE_ARG" in
  upload|deploy) DO_BUILD=0 ;;
esac

[ "$DO_BUILD" -eq 1 ] || [ "$DO_DEPLOY" -eq 1 ] || die "构建和发布不能同时跳过"
[ -d "$APPX_DIR" ] || die "找不到 APPX 项目目录：$APPX_DIR"
[ -f "$APPX_DIR/manifest.json" ] || die "找不到 appx/manifest.json，确认仓库完整且脚本位于 scripts/release/"

if [ "$DO_BUILD" -eq 1 ]; then
  command -v node >/dev/null 2>&1 || die "未找到 node，无法调用 HBuilderX CLI 包装脚本"

  log "HBuilderX 生成 Web 生产包"
  START_TS="$(date +%s)"
  if ! node "$REPO_ROOT/scripts/dev/appx-hx.mjs" publish web --project "$APPX_DIR"; then
    HX_CLI="${HBUILDERX_CLI:-D:/tool/HBuilderX/HBuilderX/cli.exe}"
    die "HBuilderX 发布失败。先启动 HBuilderX 再重试：\"$HX_CLI\" open"
  fi

  [ -f "$INDEX_FILE" ] || die "构建结束但没有产物：$INDEX_FILE"
  BUILT_AT="$(mtime "$INDEX_FILE")"
  if [ "$BUILT_AT" -lt "$START_TS" ]; then
    if [ "$ALLOW_STALE" -ne 1 ]; then
      die "index.html 时间戳没有更新，可能 HBuilderX 没有重新编译；确认后加 --allow-stale 继续"
    fi
    log "警告：index.html 时间戳未更新，按 --allow-stale 继续"
  fi
  log "Web 产物：$INDEX_FILE"
else
  if [ -z "$STAGE_ARG" ] || [ "$STAGE_ARG" = "build" ]; then
    [ -f "$INDEX_FILE" ] || die "没有已有 Web 产物：$INDEX_FILE（先执行 --build-only 或去掉 --deploy-only）"
    log "跳过构建，使用已有 Web 产物：$INDEX_FILE"
  else
    log "跳过构建（--stage $STAGE_ARG 不需要重新生成 Web 包）"
  fi
fi

if [ "$DO_DEPLOY" -eq 1 ]; then
  if [ -z "$STAGE_ARG" ] || [ "$STAGE_ARG" = "build" ]; then
    command -v docker >/dev/null 2>&1 || die "未找到 docker"
    docker info >/dev/null 2>&1 || die "Docker 未运行，请先启动 Docker Desktop"
  fi
  [ -f "$ROOT/publish_app_web_nobuild.sh" ] || die "缺少 publish_app_web_nobuild.sh"

  if [ -n "$REMOTE_HOST_ARG" ]; then export REMOTE_HOST="$REMOTE_HOST_ARG"; fi
  if [ -n "$REMOTE_USER_ARG" ]; then export REMOTE_USER="$REMOTE_USER_ARG"; fi
  if [ -n "$REMOTE_DIR_ARG" ]; then export REMOTE_DIR="$REMOTE_DIR_ARG"; fi
  if [ -n "$SSH_PORT_ARG" ]; then export SSH_PORT="$SSH_PORT_ARG"; fi

  log "发布学员网页和学员接口"
  if [ -n "$STAGE_ARG" ]; then
    ( cd "$ROOT" && bash ./publish_app_web_nobuild.sh --stage "$STAGE_ARG" )
  else
    ( cd "$ROOT" && bash ./publish_app_web_nobuild.sh )
  fi

  HOST="${REMOTE_HOST:-tx.muxizhiyu.cn}"
  log "发布完成：http://$HOST:8088/"
  log "提醒：外网/HTTPS 访问前，确认 appx/config/env.ts 的资源地址对客户端可达"
else
  log "只构建，不发布。产物目录：$WEB_DIR"
fi
