#!/usr/bin/env bash
# Packs the deployment tree for transfer to a server. Run on the workstation, never on the server.
#
#   ./bundle.sh                  everything needed for a first deployment or a full redeploy
#   ./bundle.sh --part backend   backend/ and compose.yaml (rebuild backend + migrator)
#   ./bundle.sh --part frontend  frontend/
#   ./bundle.sh --part config    compose.yaml, Caddyfile, scripts and docs (no rebuild)
#
# Secrets, .env, certs, logs and build output are never packed. The archive has one top-level
# directory, so the server extracts it with `tar xzf ... --strip-components=1 -C .`.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

usage() { sed -n '2,12p' "${BASH_SOURCE[0]}" | sed 's/^# \?//'; }

PART=full
while [ $# -gt 0 ]; do
  case "$1" in
    --part)
      [ $# -ge 2 ] || { echo "--part needs a value: backend, frontend or config" >&2; exit 1; }
      PART="$2"
      shift 2
      ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown argument: $1" >&2; usage >&2; exit 1 ;;
  esac
done

case "$PART" in
  full|backend|frontend|config) ;;
  *) echo "unknown part: $PART (use backend, frontend or config)" >&2; exit 1 ;;
esac

if [ ! -e compose.yaml ] || [ ! -d backend ]; then
  echo "this does not look like the leoclassrooms root: $ROOT" >&2
  exit 1
fi

case "$PART" in
  full)
    # The deployment root, minus what must stay on this machine. Paths are top-level entries so the
    # archive transform below can prefix every one with the same directory name.
    shopt -s dotglob nullglob
    PATHS=()
    for entry in *; do
      case "$entry" in
        .git|.env|secrets|certs|dist|logs|*.tar.gz) continue ;;
      esac
      PATHS+=("$entry")
    done
    shopt -u dotglob nullglob
    ;;
  backend)  PATHS=(backend compose.yaml) ;;
  frontend) PATHS=(frontend) ;;
  config)
    PATHS=(
      compose.yaml compose.dev.yaml Caddyfile .env.example
      init-secrets.sh select-auth.sh clean.sh bundle.sh
      AGENTS.md DEPLOY.md RESTORE.md SECRETS.md DECISIONS.md TROUBLESHOOTING.md
    )
    ;;
esac

# Output that any part may pick up at any depth. Not fatal if a pattern matches nothing on this host.
EXCLUDES=(
  --exclude='*/bin'
  --exclude='*/obj'
  --exclude='*/node_modules'
  --exclude='*/TestResults'
  --exclude='*/.angular'
  --exclude='*/.vs'
  --exclude='*/dist'
  --exclude='*/logs'
  --exclude='*.tar.gz'
  --exclude='backend/migration.sql'
)

mkdir -p dist
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$ROOT/dist/leoclassrooms-${PART}-${STAMP}.tar.gz"

tar -czf "$OUT" "${EXCLUDES[@]}" \
  --transform='s,^,leoclassrooms/,' \
  -- "${PATHS[@]}"

printf 'created %s\n' "${OUT#"$ROOT"/}"
printf 'contents: %s entry(ies)\n' "$(tar tzf "$OUT" | wc -l | tr -d ' ')"
echo
echo "on the server:"
echo "  tar xzf ~/$(basename "$OUT") --strip-components=1 -C ."
echo "  mkdir -p logs"
case "$PART" in
  full)     echo "  podman compose build && podman compose up -d" ;;
  backend)  echo "  podman compose build backend migrator && podman compose up -d" ;;
  frontend) echo "  podman compose build frontend && podman compose up -d" ;;
  config)   echo "  podman compose up -d && podman compose restart caddy" ;;
esac
echo
echo "The file also follows any new setting in .env: DEPLOY.md step 3a lists what yours is missing."
