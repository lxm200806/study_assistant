#!/usr/bin/env bash
# 发布学员网页 + 学员接口（不重新构建 HBuilderX Web 包）。
# 网页包必须已经存在；需要重新打 Web 包请用 publish_app_web.sh。
# 不重启管理后台、官网和入口。
#
#   ./scripts/release/publish_app_web_nobuild.sh   # 网页包已经打好时
#   REMOTE_HOST=tx.muxizhiyu.cn ./scripts/release/publish_app_web_nobuild.sh
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "$ROOT/common.sh"
publish_init "$@"
publish_prepare_api
publish_prepare_web
publish_ship
if [ "$STAGE_DEPLOY" = 1 ]; then
  printf '  学员端: http://%s:8088/  （默认端口，以服务器 .env.prod 的 WEB_HTTP_PORT 为准）\n' "$REMOTE_HOST"
  printf '  学员接口镜像 %s，这次只换学员端网页和学员接口（管理接口镜像不变）。\n' "$API_TAG"
fi
