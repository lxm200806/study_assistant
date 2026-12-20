#!/usr/bin/env bash
# 知语客户端一组：学员网页 + 学员接口。不重启后台、官网和入口。
#
#   ./scripts/release/publish_appx_web.sh          # 先由 HBuilderX 打网页包，再调用本脚本
#   ./scripts/release/publish_app.sh               # 网页包已经打好时
#   REMOTE_HOST=tx.muxizhiyu.cn ./scripts/release/publish_app.sh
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
  printf '  学员接口容器会换掉；管理接口不换。\n'
fi
