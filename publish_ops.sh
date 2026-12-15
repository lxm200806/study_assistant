#!/usr/bin/env bash
# 运维后台页面。不重启接口和学员网页。
#
#   ./publish_ops.sh
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "$ROOT/scripts/publish/common.sh"
publish_init
publish_prepare_ops
publish_ship
printf '  运维后台: http://ops.muxizhiyu.cn/  或 http://%s:5281/\n' "$REMOTE_HOST"
