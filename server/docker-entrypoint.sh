#!/bin/sh
set -e

echo "→ Running database migrations..."
node ./node_modules/prisma/build/index.js migrate deploy

if [ "$ZHIYU_PROCESS" = "admin" ]; then
  echo "→ Starting admin API on port ${PORT:-3004}..."
  exec node dist/admin-server.js
fi

echo "→ Starting API on port ${PORT:-3004}..."
exec node dist/server.js
