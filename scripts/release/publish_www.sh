#!/usr/bin/env bash
# 公司官网。不重启学员端和管理端。
#
#   ./scripts/release/publish_www.sh
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "$ROOT/common.sh"
publish_init "$@"
publish_prepare_www
publish_ship
if [ "$STAGE_DEPLOY" = 1 ]; then
  printf '  官网: http://%s:8089/  （默认端口，以服务器 .env.prod 的 WWW_HTTP_PORT 为准）\n' "$REMOTE_HOST"
fi
