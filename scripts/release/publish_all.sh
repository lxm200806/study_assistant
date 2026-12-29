#!/usr/bin/env bash
# 一次发布全部容器。平时用分组脚本，避免没改的容器被换掉：
#   ./scripts/release/publish_app_web.sh           学员网页（HBuilderX 重新构建）+ 学员接口
#   ./scripts/release/publish_app_web_nobuild.sh   学员网页（使用已有产物）+ 学员接口
#   ./scripts/release/publish_admin.sh             客户端后台 + 管理接口
#   ./scripts/release/publish_ops.sh               运维后台
#   ./scripts/release/publish_www.sh               官网
#   ./scripts/release/publish_gateway.sh           入口
#   ./scripts/release/publish_bot.sh               学习机器人（测试账号定时学习）
#   ./scripts/release/publish_data.sh              数据库 + Redis
#
# 全量发布前如需更新学员端网页，先执行 cli publish web --project appx
# 或 ./scripts/release/publish_app_web.sh --build-only。
#   ./scripts/release/publish_all.sh
#   REMOTE_HOST=tx.muxizhiyu.cn ./scripts/release/publish_all.sh
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "$ROOT/common.sh"
publish_init "$@"
PUBLISH_NO_DEPS=0
publish_build_api
if [ "$STAGE_BUILD" = 1 ]; then
  docker tag "$API_TAG" "$ADMIN_API_TAG"
fi
publish_add api "$API_TAG"
publish_add admin-api "$ADMIN_API_TAG"
publish_prepare_web
publish_prepare_admin_web
publish_prepare_ops
publish_prepare_www
publish_prepare_gateway
publish_prepare_bot
publish_prepare_postgres
publish_prepare_redis
publish_ship
if [ "$STAGE_DEPLOY" = 1 ]; then
  printf '  学员端（对外）: http://%s:8088/\n' "$REMOTE_HOST"
  printf '  官网（对外）: http://%s:8089/\n' "$REMOTE_HOST"
  printf '  客户端后台（仅内网）: http://%s:5081/\n' "$REMOTE_HOST"
  printf '  运维后台（仅内网）: http://%s:5082/\n' "$REMOTE_HOST"
fi
