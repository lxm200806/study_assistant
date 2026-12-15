#!/usr/bin/env bash
# 公司官网。不重启学员端和管理端。
#
#   ./publish_www.sh
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "$ROOT/scripts/publish/common.sh"
publish_init
publish_prepare_www
publish_ship
printf '  官网: http://muxizhiyu.cn/  或 http://%s:5282/\n' "$REMOTE_HOST"
