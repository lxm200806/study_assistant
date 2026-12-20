#!/bin/bash
# 执行数据库迁移
# 用法: ./scripts/db/db-migrate.sh

set -e
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR/../.."
source "$SCRIPT_DIR/node-env.sh"

if [ ! -f server/.env ]; then
  echo "请先复制 server/.env.example 为 server/.env" >&2
  exit 1
fi

cd server
node ./node_modules/prisma/build/index.js generate
node ./node_modules/prisma/build/index.js migrate deploy
echo "✓ 数据库迁移完成"
