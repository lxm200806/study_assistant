#!/usr/bin/env bash
# 一次发布全部容器。平时用分组脚本，避免没改的容器被换掉：
#   ./publish_app.sh       学员网页 + 学员接口
#   ./publish_admin.sh     客户端后台 + 管理接口
#   ./publish_ops.sh       运维后台
#   ./publish_www.sh       官网
#   ./publish_gateway.sh   入口
#   ./publish_data.sh      数据库 + Redis
#
#   cli publish web --project appx
#   ./publish_remote.sh
#   REMOTE_HOST=192.168.31.42 ./publish_remote.sh
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "$ROOT/scripts/publish/common.sh"
publish_init
PUBLISH_NO_DEPS=0
publish_build_api
publish_add api "$API_TAG"
publish_add admin-api "$API_TAG"
publish_prepare_web
publish_prepare_admin_web
publish_prepare_ops
publish_prepare_www
publish_prepare_gateway
publish_prepare_postgres
publish_prepare_redis
publish_ship
printf '  学员 App: http://app.muxizhiyu.cn/  或 http://%s/\n' "$REMOTE_HOST"
printf '  客户端后台: http://admin.muxizhiyu.cn/  或 http://%s:5280/\n' "$REMOTE_HOST"
printf '  运维后台: http://ops.muxizhiyu.cn/  或 http://%s:5281/\n' "$REMOTE_HOST"
printf '  官网: http://muxizhiyu.cn/  或 http://%s:5282/\n' "$REMOTE_HOST"
