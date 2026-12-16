#!/bin/sh
# Chooses how browsers sign in to Forgejo, then starts Caddy.
#
# Keycloak SSO for Forgejo needs a second, confidential client and its secret. The scaffold writes a
# REPLACE_ME placeholder when that client does not exist yet, and a deployment that has only the
# placeholder must still let people sign in - Forgejo's own login form does that. So the mode follows the
# secret unless FORGEJO_AUTH_MODE names one explicitly.
set -eu

secret=/run/secrets/Keycloak__ForgejoClientSecret
mode=forgejo_native
if [ -s "$secret" ] && ! grep -q REPLACE_ME "$secret" 2>/dev/null; then
	mode=forgejo_sso
fi

export FORGEJO_AUTH_MODE="${FORGEJO_AUTH_MODE:-$mode}"

exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
