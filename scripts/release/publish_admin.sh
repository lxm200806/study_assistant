#!/usr/bin/env bash
# 管理端一组：客户端后台网页 + 管理接口。不重启学员网页和学员接口。
#
#   ./scripts/release/publish_admin.sh
#   REMOTE_HOST=tx.muxizhiyu.cn ./scripts/release/publish_admin.sh
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "$ROOT/common.sh"
publish_init "$@"
publish_prepare_admin_api
publish_prepare_admin_web
publish_ship
if [ "$STAGE_DEPLOY" = 1 ]; then
  printf '  客户端后台（仅内网）: http://%s:5081/  （默认端口，以服务器 .env.prod 的 ADMIN_HTTP_PORT 为准）\n' "$REMOTE_HOST"
  printf '  管理接口镜像 %s，这次只换管理接口容器（学员接口镜像不变）。\n' "$ADMIN_API_TAG"
fi
