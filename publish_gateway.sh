#!/usr/bin/env bash
# 入口（按域名转发）。只换入口容器。
#
#   ./publish_gateway.sh
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "$ROOT/scripts/publish/common.sh"
publish_init
publish_prepare_gateway
publish_ship
printf '  入口: http://%s/  （80 端口，按域名转发）\n' "$REMOTE_HOST"
