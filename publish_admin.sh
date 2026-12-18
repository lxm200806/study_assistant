#!/usr/bin/env bash
# 管理端一组：客户端后台网页 + 管理接口。不重启学员网页和学员接口。
#
#   ./publish_admin.sh
#   REMOTE_HOST=192.168.31.42 ./publish_admin.sh
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "$ROOT/scripts/publish/common.sh"
publish_init
publish_prepare_admin_api
publish_prepare_admin_web
publish_ship
printf '  客户端后台: http://admin.muxizhiyu.cn/  或 http://%s:5280/\n' "$REMOTE_HOST"
printf '  管理接口与学员接口共用镜像，这次只换管理接口容器。\n'
