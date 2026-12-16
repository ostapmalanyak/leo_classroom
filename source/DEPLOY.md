# First deployment

Bringing the stack up on a fresh server, in order. Nothing here is idempotent-by-accident: steps 6 and 7
bootstrap credentials that cannot exist before the services they belong to are running, so the order matters.

`TROUBLESHOOTING.md` covers what to do when a step misbehaves, and lists every problem already hit and
solved. `RESTORE.md` covers restoring from backup and PostgreSQL major upgrades; `SECRETS.md` covers the
secret inventory and rotation; `DECISIONS.md` covers why things are the way they are.

The examples use Podman. Every compose command works the same with `docker compose`; only the volume and
sysctl prerequisites in steps 3b and 4 are Podman-specific.

## 0. Prerequisites

The stack does **not** contain Keycloak, LDAP, SMTP or Moodle. Those are external and, except Keycloak, all
optional.

- **Podman** with `podman compose` (or `docker compose`).
- **Keycloak**: the school's shared instance at `https://auth.htl-leonding.ac.at`, realm `htlleonding`,
  client `htlleonding-service`. You do not create or administer it, which means **one thing has to be
  requested from whoever does**: the redirect URI and web origin of this deployment
  (`http://<server-ip>/*` and `http://<server-ip>`) added to that client. Without it Keycloak refuses the
  login with `Invalid parameter: redirect_uri` and nothing else in this runbook matters.
  - That realm carries **no roles claim**; a caller's group is read from `ldap_entry_dn`
    (`OU=Students` / `OU=Teachers` / `OU=TestUsers`), which is what the school's own demos key on.
  - It also sets **no `aud`** on access tokens, so `KEYCLOAK_VALIDATE_AUDIENCE=false`.
  - It has **no administrator role at all**, so administrators are named by username in `ADMIN_USER_*`.
- **Nothing else.** Forgejo accounts and their passwords are managed by the backend itself - see
  `DECISIONS.md`, "Forgejo accounts get an app-managed password instead of SSO". Step 7 is optional and only
  applies if you later get an LDAP source or a second Keycloak client.
- **LDAP is the one thing worth asking for.** It is not configured today (`LDAP_HOST` is empty), and that
  single gap costs two things at once: the nightly sync never runs, so user data and class rosters never
  arrive on their own; and Forgejo has to keep a **second account per user**, with a password this
  application generates and shows once. A bind DN and password fix both - the sync populates rosters, and
  step 7's `forgejo admin auth add-ldap` lets users sign in to Forgejo and push over git with their ordinary
  school password, after which the generated credential stops being issued at all. Until then, class rosters
  fill in as users sign in (`DECISIONS.md`, "Class rosters are built from sign-ins").
- **Reachability**: the server must be able to reach *itself* at `APP_DOMAIN` / `FORGEJO_DOMAIN`. The
  backend clones student repositories over the public URLs Forgejo generates, so a server that cannot reach
  its own public address provisions repositories fine and then fails to export them. With a bare IP this is
  automatic; with a hostname it needs split-horizon DNS or NAT hairpinning.
- **Ports**: 80 (and 443 if `PUBLIC_SCHEME=https`), `FORGEJO_PORT`, and `FORGEJO_SSH_PORT` reachable inbound.
  SSH is published directly by Forgejo because it is a TCP protocol, not HTTP traffic for Caddy to proxy.

## 1. Copy the project

`./bundle.sh` packs the tree into `dist/leoclassrooms-full-<stamp>.tar.gz` and prints the commands for the
other end. It never touches the server itself, so any transport works — `scp` through a jump host, a proxy,
a USB stick. Build output is left out; the images compile from source inside the container.

```sh
# workstation
./bundle.sh
scp -J jumpuser@jumphost dist/leoclassrooms-full-*.tar.gz perfadmin@<server>:~/

# server
mkdir -p ~/leoclassrooms && cd ~/leoclassrooms
tar xzf ~/leoclassrooms-full-*.tar.gz --strip-components=1 -C .
mkdir -p logs                       # the backend's Serilog files land here
```

`secrets/`, `.env` and `certs/` are excluded from every bundle, so extracting over a directory that already
holds them leaves them alone. That is the intended way to redeploy: wipe the server directory except for
those, extract, rebuild.

For a change to one part, a smaller bundle saves the transfer and says which images to rebuild:

| Command | Carries | Server rebuilds |
|---|---|---|
| `./bundle.sh --part backend` | `backend/`, `compose.yaml` | `podman compose build backend migrator` |
| `./bundle.sh --part frontend` | `frontend/`, `cli/`, `.dockerignore` | `podman compose build frontend` |
| `./bundle.sh --part config` | `compose.yaml`, `Caddyfile`, scripts, docs | nothing; `up -d`, plus `restart caddy` for a Caddyfile edit |

`migrator` is in the backend row because it builds from the same `./backend` context — a new migration
reaches the database only if that image is rebuilt too.

### Updating a running deployment

Once the new files are on the server, rebuild and restart from the directory holding `compose.yaml`, as the
user that owns the stack:

```sh
bash update.sh
```

It runs `podman compose up -d --build` and, if that succeeds, `podman image prune -f`. Every rebuild leaves
the previous images and build layers behind untagged (`<none>` in `podman images`), and nothing else removes
them. The prune covers every project of that user on the host, but never touches volumes. A `Caddyfile` edit
still needs `podman compose restart caddy`.

## 2. Configure

```sh
cd ~/leoclassrooms
cp .env.example .env
$EDITOR .env
```

Every variable is commented in `.env.example`. The ones with no sensible default and no secret behind them:
`APP_DOMAIN`, `FORGEJO_DOMAIN`, `ACME_EMAIL`, and the five `KEYCLOAK_*` values. Leave `LDAP_HOST` and
`SMTP_HOST` empty for now if you like — the stack runs without them.

Leave `FORGEJO_AUTH_SOURCE_ID=0`; step 7 sets it.

## 3. Create the secrets

```sh

./init-secrets.sh --scaffold     # generates ./secrets/ with random values where it can
./init-secrets.sh                # verifies the set is complete and fixes permissions
```

If you are getting permission denied:

```sh
chmod +x init-secrets.sh
```

These are plain files that compose mounts at `/run/secrets`; there is no `podman secret create` step. On the
default setup you do not have to edit any of them — the LDAP and mail secrets are created empty on purpose,
because nothing reads them until you enable those features, and the Forgejo OIDC client gets a placeholder
(see below).

`Keycloak__ForgejoClientSecret` stays at its `REPLACE_ME` placeholder unless you have a secret for the
confidential Keycloak client named by `KEYCLOAK_FORGEJO_CLIENT_ID`; Forgejo then uses its own login form.
Once the file contains a real secret, `select-auth.sh` puts
oauth2-proxy in front of the browser pages on the next `caddy` start. `FORGEJO_AUTH_MODE` in `.env`
overrides that detection (`forgejo_native` or `forgejo_sso`).

Three scaffolded values need a decision:

- `Forgejo__AdminToken` — `REPLACE_ME_AFTER_FORGEJO_STARTS` until Forgejo exists to issue a real token
  (step 6).
- `Keycloak__ForgejoClientSecret` — a placeholder until a Keycloak administrator provides the confidential
  client's secret; leave it if you do not have one.
- `Forgejo__WebhookSecret` — genuinely just a shared random string; keep it, and give the same value to
  Forgejo when you create the webhook.

`ConnectionStrings__Postgres` is scaffolded to point at `backend-db` with the generated database password —
check it matches `BACKEND_DB_NAME` / `BACKEND_DB_USER` in `.env`.

The backend refuses to start outside development if `Forgejo__AdminToken`, `Forgejo__WebhookSecret` or
`DataProtection__MasterKey` is blank, or if the master key is not a base64 128/192/256-bit value.

## 3a. After any later copy: check for new settings

`.env` is never overwritten by a copy, so a release that introduces a variable leaves yours missing it. List
what `.env.example` has that yours does not:

```sh
comm -23 <(grep -oE '^[A-Z_]+' .env.example | sort -u) <(grep -oE '^[A-Z_]+' .env | sort -u)
```

Anything printed should be copied across with its comment. Then re-run the preflight:

```sh
podman compose config >/dev/null && echo "compose file OK"
```

## 3b. Create the persistent volumes

`forgejo_data`, `forgejo_db_data`, `backend_db_data`, `backend_starter_archives` and `caddy_data` are
declared `external: true`, so compose will not create them — and, more to the point, no compose command can
delete them. Create them once:

```sh
for v in forgejo_data forgejo_db_data backend_db_data backend_starter_archives caddy_data; do
  podman volume create "${VOLUME_PREFIX:-leoclassrooms}_$v"
done
podman volume ls
```

If one is missing, compose refuses to start with `volume … declared as external, but could not be found`.
That is the point: the alternative is a database silently coming up empty.

### On a deployment that already has data

The names default to exactly what compose created for you before — `<project>_<volume>`, where the project
name is the directory name. So there is nothing to migrate: the existing volumes already carry these names
and the stack picks them straight back up. Confirm before the first `up` with the new file:

```sh
podman volume ls --format '{{.Name}}' | grep -E '_(forgejo_data|forgejo_db_data|backend_db_data|backend_starter_archives|caddy_data)$'
```

Five names, all sharing one prefix. If that prefix is not `leoclassrooms`, put it in `.env` as
`VOLUME_PREFIX=` before starting; if you skip that, compose looks for volumes that do not exist and stops —
loudly, without touching the ones you have.

---

## 4. First start

Rootless Podman cannot bind ports below 1024, and `caddy` publishes 80 and 443. Allow it once, before the
first `up`:

```sh
echo 'net.ipv4.ip_unprivileged_port_start=80' | sudo tee /etc/sysctl.d/99-leo-unprivileged-ports.conf
sudo sysctl --system
sysctl net.ipv4.ip_unprivileged_port_start          # must print 80
```

Without it the stack comes up except for `caddy`, which fails with
`rootlessport cannot expose privileged port 80`. The alternative is running the whole stack rootful with
`sudo podman compose`, which puts the images and volumes under root and means every later command needs
`sudo` too.

```sh
podman compose build
podman compose up -d
```

Startup order is enforced by healthchecks: databases → `migrator` (applies the EF bundle, exits 0) →
`forgejo` + `backend` → `frontend` + `caddy`.

```sh
podman compose ps                    # everything healthy, migrator "exited (0)"
podman compose logs -f backend       # "Database schema verified up to date", "Now listening"
curl -fsS http://APP_DOMAIN/api/version    # use https once PUBLIC_SCHEME=https
```

If the backend exits immediately, read the first line of its log — the secret guard names exactly which
value is missing.

`migrator` builds its own `DbContext` through `DesignTimeDatabaseContextFactory` rather than by starting the
web application, so it needs nothing but the connection string. If it ever fails with
`Unable to create a 'DbContext'`, that factory is missing from the image — rebuild with
`podman compose build --no-cache migrator`.

## 5. Create the Forgejo admin

Forgejo ships with `INSTALL_LOCK=true` and registration disabled, so there is no web setup wizard and no
first user. Create one:

```sh
podman compose exec -u git forgejo forgejo admin user create \
  --admin --username leo-admin --email admin@school.example --random-password
```

Note the password it prints.

> **Never give an operator account a real person's e-mail address.** Forgejo enforces unique e-mails in the
> schema (`EmailAddress.Email` and `.LowerEmail` are `UNIQUE NOT NULL`) and no setting relaxes it. The
> backend creates each app user's Forgejo account from the `email` claim in their token, so any address held
> by `leo-admin` or the bot is an address **no user of the app can ever be created with** — and that person
> gets a 422 on their first git-credential reset, for a reason that points nowhere near this step. Use role
> addresses: `admin@…`, `bot@…`.

This account is a **break-glass login**, not a dependency. Step 6's bot is created by the same CLI command
and does not need it, and day-to-day Forgejo administration can be done from your own account once you
promote it (Site Administration → User Accounts → *you* → Administrator). What `leo-admin` buys is a way
into Forgejo that does not go through Keycloak or through this application — worth keeping for the day one
of those is broken. Skip it only if you are content to have no such route.

## 6. Create the bot account and its token

The backend acts as a bot account. Its token is what `Forgejo__AdminToken` must contain — the random value
from step 3 is a placeholder that Forgejo has never seen.

```sh
# the account named by FORGEJO_BOT_NAME in .env
# --must-change-password=false is NOT optional: see the warning below.
podman compose exec -u git forgejo forgejo admin user create \
  --admin --username leo-classroom-bot --email bot@school.example \
  --random-password --must-change-password=false

# a token for it, with the scopes the backend needs
podman compose exec -u git forgejo forgejo admin user generate-access-token \
  --username leo-classroom-bot --token-name leo-backend \
  --scopes write:organization,write:repository,write:user,write:admin
```

> **`--must-change-password=false` or every API call fails.** `admin user create` sets the
> must-change-password flag by default — it assumes a human will be handed the password and log in. Forgejo
> checks that flag on **every authenticated request, tokens included**, and answers
> `403 {"message":"You must change your password. …"}` until it is cleared. The token is valid; the account
> is simply not allowed to do anything yet. A bot account never logs into the web UI, so it would sit there
> forever. To clear it on an account that already has the flag:
>
> ```sh
> podman compose exec -u git forgejo forgejo admin user must-change-password --unset leo-classroom-bot
> ```
>
> It takes effect on the next request — nothing to restart.

Put the printed token into the secret and restart what reads it:

```sh
printf '%s' '<token>' > secrets/Forgejo__AdminToken     # printf, so there is no trailing newline
podman compose up -d --force-recreate backend
```

## 7. Use school credentials for Git over HTTPS (LDAP)

Forgejo's reverse-proxy setting signs users into its website; Git clients do not use that browser session.
To let Git authenticate with the same username and password as Keycloak/Moodle, add an LDAP authentication
source to Forgejo. The LDAP server, bind DN, bind-password secret and search bases already configured for the
backend must also be reachable from the Forgejo container.

Use the Forgejo **web administration page over HTTPS** to add one LDAP (Bind DN) source. Do not pass its
bind password to `forgejo admin auth add-ldap`: command-line arguments can be read from the process list.
Set the source fields from `.env` and `secrets/Ldap__BindPassword`:

| Forgejo field | Value |
|---|---|
| Name | `school-ldap` |
| Security protocol | `LDAPS` (or the matching `LDAP_TLS_MODE`) |
| Host / port | `LDAP_HOST` / `LDAP_PORT` |
| Bind DN / password | `LDAP_BIND_DN` / contents of `secrets/Ldap__BindPassword` |
| User search base | `LDAP_BASE_DN` |
| User filter | `(uid=%s)` |
| Username attribute | `uid` |
| First name / surname / email attributes | `givenName` / `sn` / `mail` |

Use the shared `LDAP_BASE_DN`, not only the student or teacher search base, so both students and teachers can
authenticate through this one source. Keep the admin filter empty; Forgejo access does not grant app or Forgejo
administrator rights. Save the source and verify it is enabled.

Get its numeric id from Forgejo's Authentication Sources page or `forgejo admin auth list`. Set that id as
`FORGEJO_AUTH_SOURCE_ID` in `.env`, then recreate the backend:

```sh
podman compose up -d --force-recreate backend
```

In Leo Classroom, go to **Rosters** and click **Test LDAP sync / update rosters**. The sync creates or updates
the Forgejo users and binds existing accounts to the LDAP source. Their generated Git passwords stop working
after they are rebound; Git-over-HTTPS prompts then accept their school credentials. The account page changes
to explain this mode and no longer offers a generated Git password.

Verify with a real student account using `git -c credential.helper= ls-remote <HTTPS-repository-URL>`. Enter
the IF number and school password only at Git's prompts; do not put the password in the URL or share it.
This tests read access. Push access can be checked with a temporary branch in a disposable repository.

To switch back to app-managed Git passwords, set `FORGEJO_AUTH_SOURCE_ID=0`, recreate the backend and run the
LDAP sync again. Existing accounts are rebound to local authentication by that sync.

## 7b. (Optional) Browser sign-in for git, no password and no school IT

Forgejo is its own OAuth2 provider. `git-credential-oauth` opens the browser (already signed in through
Keycloak), gets a token and hands it to git as the password. Needs only the Caddy rule for
`/login/oauth/access_token` (already in the `Caddyfile`) and one OAuth app. The following creates a public
client and reads the admin token from its secret file inside Python, so the token is not in the command line.
It refuses to send the token over plain HTTP.

```sh
python3 - <<'PY'
import json
from pathlib import Path
from urllib.request import Request, urlopen

settings = dict(
    line.split("=", 1) for line in Path(".env").read_text().splitlines()
    if line and not line.startswith("#") and "=" in line
)
if settings["PUBLIC_SCHEME"] != "https":
    raise SystemExit("Set up HTTPS before creating the OAuth app.")
token = Path("secrets/Forgejo__AdminToken").read_text().strip()
request = Request(
    f'https://{settings["FORGEJO_DOMAIN"]}/api/v1/user/applications/oauth2',
    data=json.dumps({
        "name": "git-credential-oauth",
        "redirect_uris": ["http://127.0.0.1"],
        "confidential_client": False,
    }).encode(),
    headers={"Authorization": f"token {token}", "Content-Type": "application/json"},
    method="POST",
)
with urlopen(request, timeout=30) as response:
    print(json.load(response)["client_id"])
PY
```

Hand the public `client_id` to students (see `cli/README.md`, "Sign in with the browser").
The generated password from the account page keeps working as a fallback. Untested end to end: if git
rejects the token, check the redirect URI first (loopback port matching needs a current Forgejo).

## 8. The webhook registers itself

Nothing to do. When the backend provisions a course's Forgejo organisation it calls
`EnsureOrgWebhookAsync`, which creates the org webhook pointing at `Forgejo__WebhookTargetUrl` with
`Forgejo__WebhookSecret` — both from configuration, so they cannot drift from what the backend verifies
signatures against. A pre-existing hook comes back 422 and is treated as success, so it is safe to re-run.

Confirm after creating your first course:

```sh
podman compose logs backend | grep -i webhook
```

Then push to any student repository; the event should appear in the backend log. A mismatch would show as
`Rejected Forgejo webhook with missing or invalid signature`, which at this point could only mean the
secret file changed without recreating the backend.

## 9. Verify

- [ ] `PUBLIC_SCHEME://APP_DOMAIN` loads the SPA and redirects to Keycloak.
- [ ] A teacher logs in and reaches the dashboard. (`GET /api/courses` returning 401 means the token's
      issuer or audience does not match `KEYCLOAK_AUTHORITY` / `KEYCLOAK_AUDIENCE`; 403 means the `roles`
      claim is missing or empty.)
- [ ] `https://FORGEJO_DOMAIN` loads. With a real `Keycloak__ForgejoClientSecret`, "Sign in with keycloak"
      works; without it, Forgejo's own login form works.
- [ ] Forgejo shows SSH clone URLs using `FORGEJO_SSH_PORT`; a user can add a public key under
      **Settings → SSH / GPG Keys** and clone with that URL.
- [ ] With the LDAP source enabled and `FORGEJO_AUTH_SOURCE_ID` set, a test user can clone over HTTPS using
      their school username and password at Git's credential prompt.
- [ ] Creating a course creates a Forgejo organisation.
- [ ] A student accepts an assignment and can clone over HTTPS or SSH after adding a public SSH key in Forgejo.
- [ ] `podman compose logs backup` shows the cron installed; force one run and confirm a restic snapshot:
      `podman compose exec backup /opt/backup/backup.sh`.
- [ ] Then exercise `RESTORE.md` once, before there is data you care about.

## Enabling LDAP and mail later

Fill in the `LDAP_*` / `SMTP_*` values in `.env`, put the passwords into the `Ldap__BindPassword` /
`Smtp__Password` secrets, and recreate the backend. Until then the nightly LDAP job logs a failed read and
skips — including the destructive pass, so it cannot mass-disable anyone by accident — and notification mail
stays queued rather than being lost.
