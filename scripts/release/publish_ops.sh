#!/usr/bin/env bash
# 运维后台页面。不重启接口和学员网页。
#
#   ./scripts/release/publish_ops.sh
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "$ROOT/common.sh"
publish_init "$@"
publish_prepare_ops
publish_ship
if [ "$STAGE_DEPLOY" = 1 ]; then
  printf '  运维后台（仅内网）: http://%s:5082/  （默认端口，以服务器 .env.prod 的 OPS_HTTP_PORT 为准）\n' "$REMOTE_HOST"
fi
