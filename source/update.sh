#!/usr/bin/env bash
# Rebuilds and restarts the stack, then removes the untagged (<none>) images that builds leave behind.
# Run as the user that owns the stack: rootless Podman keeps images and volumes per user.
#
#   bash update.sh
#
# The prune covers untagged, unused images of every project on this host. It never touches volumes, and
# it is skipped when the build or start fails.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

ENGINE=podman
command -v podman >/dev/null 2>&1 || ENGINE=docker

"$ENGINE" compose up -d --build
"$ENGINE" image prune -f
