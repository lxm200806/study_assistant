#!/usr/bin/env bash
# 知语客户端一组：学员网页 + 学员接口。不重启后台、官网和入口。
#
#   ./publish_appx_web.sh          # 先由 HBuilderX 打网页包，再调用本脚本
#   ./publish_app.sh               # 网页包已经打好时
#   REMOTE_HOST=192.168.31.42 ./publish_app.sh
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "$ROOT/scripts/publish/common.sh"
publish_init
publish_prepare_api
publish_prepare_web
publish_ship
printf '  学员 App: http://app.muxizhiyu.cn/  或 http://%s/\n' "$REMOTE_HOST"
printf '  学员接口容器会换掉；管理接口不换。\n'
