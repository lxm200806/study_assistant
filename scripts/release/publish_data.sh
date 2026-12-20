#!/usr/bin/env bash
# 数据库和 Redis。镜像没变时一般不用发。会先备份已有数据库。
#
#   ./scripts/release/publish_data.sh
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "$ROOT/common.sh"
publish_init "$@"
publish_prepare_postgres
publish_prepare_redis
publish_ship
if [ "$STAGE_DEPLOY" = 1 ]; then
  printf '  数据库与 Redis 已按 compose 启动，不换学员端和管理端。\n'
fi
