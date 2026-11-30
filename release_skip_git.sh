#!/usr/bin/env bash
# Convenience wrapper for snapshot deployments without a git checkout:
#   ./release_skip_git.sh  ==  SKIP_GIT=1 ./release.sh
# Other release.sh environment variables (RELEASE_MODE, HEALTH_TIMEOUT, ...) pass through.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec env SKIP_GIT=1 "$REPO_DIR/release.sh" "$@"
