# Troubleshooting

Problems already hit while deploying, and what fixed them. Read the first line of the failing service's log
before anything else - the backend and migrator both name the exact setting they are unhappy about.

```sh
podman compose ps
podman compose logs --tail 50 <service>
```

## Nothing starts

**`volume ... declared as external, but could not be found`** - the persistent volumes from step 3b do not
exist yet, or `VOLUME_PREFIX` does not match their names. Create them; do not remove the ones that do exist.
This failure is deliberate, so a mistyped name cannot come up as an empty database.

**`rootlessport cannot expose privileged port 80`** - the sysctl from step 4 is missing. Apply it, or run the
whole stack rootful and use `sudo` for every later command.

**A port is already in use** - usually an older checkout of this stack. Stop it with `compose down` (never
`down -v`) in the directory that started it, then start the current one.

## The backend exits immediately

The first log line names the blank or malformed secret. The three it refuses to start without outside
development are `Forgejo__AdminToken`, `Forgejo__WebhookSecret` and `DataProtection__MasterKey`; the master
key must be a base64 128/192/256-bit value.

**Do not delete `secrets/` to fix this.** The database passwords in it are the ones the existing databases
were initialised with, and the master key decrypts data already stored. `init-secrets.sh` only fills in files
that are missing; running it is safe, deleting and re-scaffolding is not. If a secret file was lost, the
running container still has the copy it was created with:

```sh
podman cp <container>:/run/secrets/<name> secrets/<name>
```

## Forgejo

**`Forgejo is not supposed to be run as root`** - every `forgejo admin ...` command goes through
`-u git`:

```sh
podman compose exec -u git forgejo forgejo admin user list
```

**Every API call answers `403 You must change your password`** - the bot was created without
`--must-change-password=false`, and Forgejo checks the flag on token requests too. Clear it; it applies on the
next request:

```sh
podman compose exec -u git forgejo forgejo admin user must-change-password --unset leo-classroom-bot
```

**Backend logs `access token does not exist`** - `Forgejo__AdminToken` is still the scaffolded placeholder.
Generate a token (step 6), write it with `printf` so there is no trailing newline, and recreate the backend.

**The token name is already used** - `generate-access-token` refuses a duplicate name. Use another name, or
revoke the old token in Forgejo under **Settings -> Applications**.

**Browser login ends at Keycloak with `Client not found` or `Invalid parameter: redirect_uri`** - the
Keycloak client named by `KEYCLOAK_FORGEJO_CLIENT_ID` does not exist, or its redirect URI
`<PUBLIC_SCHEME>://<FORGEJO_DOMAIN>/oauth2/callback` is not registered. Until that client exists, leave
`secrets/Keycloak__ForgejoClientSecret` empty (or at its placeholder): Caddy then uses Forgejo's own login
form. `FORGEJO_AUTH_MODE=forgejo_sso` forces the SSO path and is only valid once the secret is real.

**A Caddyfile edit has no effect** - Caddy reads it at start. Recreate or restart that one service:

```sh
podman compose up -d --force-recreate caddy
```

## Configuration drift

`.env` is never overwritten by a release, so a new setting is simply absent after a copy. Step 3a lists what
`.env.example` has that yours does not. `podman compose config --quiet` proves the compose file still parses
before you restart anything.
