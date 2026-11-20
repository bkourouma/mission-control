#!/usr/bin/env bash
# One bounded batch. The OS releases flock even after SIGKILL or a server restart.
set -euo pipefail
cd "$(dirname "$0")/.."
config="${MC_ROBOTS_ENV_FILE:-/etc/mission-control/robot-logs.env}"
if [ ! -r "$config" ]; then
  echo "Robot log configuration is missing or unreadable." >&2
  exit 1
fi
set -a
# shellcheck disable=SC1090
. "$config"
set +a
: "${MC_ROBOTS_CURSOR_FILE:?Set MC_ROBOTS_CURSOR_FILE in the robot log configuration}"
mkdir -p "$(dirname "$MC_ROBOTS_CURSOR_FILE")"
umask 077
exec 9>"$MC_ROBOTS_CURSOR_FILE.lock"
flock -n 9 || exit 0
exec node scripts/seo/forward-robot-logs.mjs
