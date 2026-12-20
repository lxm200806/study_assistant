#!/usr/bin/env bash
# 入口（按域名转发）。只换入口容器。
#
#   ./scripts/release/publish_gateway.sh
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "$ROOT/common.sh"
publish_init "$@"
publish_prepare_gateway
publish_ship
if [ "$STAGE_DEPLOY" = 1 ]; then
  printf '  入口容器已更新（默认不发布宿主机端口；域名转发需在 compose 的 gateway 服务加回 ports）\n'
fi
