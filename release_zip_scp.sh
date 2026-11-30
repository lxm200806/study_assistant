#!/usr/bin/env bash
# 本地打包并上传到服务器（适用于服务器上的无 git 代码快照）。
# 默认目标就是当前部署服务器，可直接改下面 4 个变量，或运行时用环境变量覆盖。
#
#   ./release_zip_scp.sh                 # 打包 + 上传 + 解压（不自动发布）
#   RUN_RELEASE=1 ./release_zip_scp.sh   # 解压后继续执行 release_skip_git.sh
#   PACKAGE_ONLY=1 ./release_zip_scp.sh  # 只打包，不上传
#
# 密码不会写入脚本；scp/ssh 会提示输入服务器密码。
set -euo pipefail

REMOTE_HOST="${REMOTE_HOST:-192.168.31.42}"
REMOTE_USER="${REMOTE_USER:-lixm}"
REMOTE_DIR="${REMOTE_DIR:-/home/lixm/study_assistant}"
REMOTE_TMP="${REMOTE_TMP:-/home/lixm}"
SSH_PORT="${SSH_PORT:-22}"

RUN_RELEASE="${RUN_RELEASE:-0}"
PACKAGE_ONLY="${PACKAGE_ONLY:-0}"
KEEP_LOCAL_ARCHIVE="${KEEP_LOCAL_ARCHIVE:-0}"
KEEP_REMOTE_ARCHIVE="${KEEP_REMOTE_ARCHIVE:-0}"

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$REPO_DIR"

STAMP="$(date +%Y%m%d-%H%M%S)"
ARCHIVE_NAME="study-assistant-${STAMP}.tar.gz"
LOCAL_ARCHIVE="$REPO_DIR/logs/$ARCHIVE_NAME"
mkdir -p "$REPO_DIR/logs"

log() { printf '▶ %s\n' "$*"; }
die() { printf '✗ %s\n' "$*" >&2; exit 1; }

SSH_OPTS=(-o StrictHostKeyChecking=accept-new -p "$SSH_PORT")
SCP_OPTS=(-o StrictHostKeyChecking=accept-new -P "$SSH_PORT")
REMOTE_TARGET="${REMOTE_USER}@${REMOTE_HOST}"

log "打包项目 → $LOCAL_ARCHIVE"
tar \
  --exclude='.git' \
  --exclude='node_modules' \
  --exclude='logs' \
  --exclude='dist' \
  --exclude='.npm-cache' \
  --exclude='server/data/tts-cache' \
  --exclude='server/data/tts-export' \
  --exclude='server/tmp' \
  --exclude='tts-service/.venv' \
  --exclude='test-results' \
  --exclude='playwright-report' \
  --exclude='backups' \
  --exclude='server/.env' \
  --exclude='.env' \
  --exclude='.env.prod' \
  --exclude='server/data/sources/mse/*.txt' \
  --exclude='server/data/sources/downloads' \
  --exclude='server/data/kb/downloads' \
  --exclude='server/data/kb/md' \
  -czf "$LOCAL_ARCHIVE" .

log "包大小：$(du -h "$LOCAL_ARCHIVE" | awk '{print $1}')"

if [ "$PACKAGE_ONLY" = "1" ]; then
  log "PACKAGE_ONLY=1，已停止（未上传）"
  exit 0
fi

log "上传到 ${REMOTE_TARGET}:${REMOTE_TMP}/"
scp "${SCP_OPTS[@]}" "$LOCAL_ARCHIVE" "${REMOTE_TARGET}:${REMOTE_TMP}/"

log "远程解压到 ${REMOTE_DIR}（保留 .env.prod / backups / volumes）"
ssh "${SSH_OPTS[@]}" "$REMOTE_TARGET" "
  set -e
  mkdir -p '$REMOTE_DIR'
  tar -xzf '$REMOTE_TMP/$ARCHIVE_NAME' -C '$REMOTE_DIR'
  chmod +x '$REMOTE_DIR/release.sh' '$REMOTE_DIR/release_skip_git.sh' 2>/dev/null || true
  if [ '$KEEP_REMOTE_ARCHIVE' != '1' ]; then rm -f '$REMOTE_TMP/$ARCHIVE_NAME'; fi
  echo '解压完成: $REMOTE_DIR'
"

if [ "$KEEP_LOCAL_ARCHIVE" != "1" ]; then
  rm -f "$LOCAL_ARCHIVE"
fi

if [ "$RUN_RELEASE" = "1" ]; then
  log "执行远程发布"
  ssh "${SSH_OPTS[@]}" "$REMOTE_TARGET" "cd '$REMOTE_DIR' && ./release_skip_git.sh"
else
  log "代码已更新，下一步在服务器执行："
  printf "  ssh -p %s %s\n  cd %s && ./release_skip_git.sh\n" "$SSH_PORT" "$REMOTE_TARGET" "$REMOTE_DIR"
  printf "或下次直接 RUN_RELEASE=1 ./release_zip_scp.sh\n"
fi
