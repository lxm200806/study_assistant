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
  printf '  入口容器已更新（Caddy：宿主机 80/443 HTTPS，app → 学员端，www → 官网；证书首次启动自动申请）\n'
fi
