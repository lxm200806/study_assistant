#!/usr/bin/env bash
# 学习机器人（bot/）：200 个测试学生账号按天定时学习。只换机器人容器，不重启学员端、管理端等其它容器。
# 机器人走 compose 内网访问 api:3004；账号需先在服务器上执行 seed-test-accounts（见 bot/README.md）。
#
#   ./scripts/release/publish_bot.sh
#   REMOTE_HOST=tx.muxizhiyu.cn ./scripts/release/publish_bot.sh
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "$ROOT/common.sh"
publish_init "$@"
publish_prepare_bot
publish_ship
if [ "$STAGE_DEPLOY" = 1 ]; then
  printf '  学习机器人容器已启动（容器名默认 prod-zhiyu-bot），日志：docker logs -f prod-zhiyu-bot\n'
fi
