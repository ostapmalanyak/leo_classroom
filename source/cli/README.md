# LEO Classroom Teacher CLI (`leoclassroom`)

Does from a terminal what the web app does for teachers: courses, rosters, lessons, assignments, submissions,
and repositories. It adds **no new privileged capability**. Every command calls the endpoint the
web app calls, and the backend authorizes it the same way.

## Install

Download it from the **Teacher CLI** page in the web app. It is one file and needs no .NET. So far only Linux
x64 and Windows x64 are offered there; the project also builds for macOS, but nobody has tested that yet.

```sh
install -D -m 755 ~/Downloads/leoclassroom ~/.local/bin/leoclassroom
leoclassroom login http://localhost        # the address of the web app
```

On Windows, in PowerShell:

```powershell
$dir = "$env:LOCALAPPDATA\Programs\leoclassroom"
New-Item -ItemType Directory -Force $dir | Out-Null
Move-Item -Force "$HOME\Downloads\leoclassroom.exe" $dir
[Environment]::SetEnvironmentVariable("Path", [Environment]::GetEnvironmentVariable("Path", "User") + ";$dir", "User")
# open a new terminal, then:
leoclassroom login http://localhost
```

The login opens the browser, so it needs one on the same computer. The address and the token are stored in
`~/.config/leo/token.json` (on Windows `%USERPROFILE%\.config\leo\token.json`), readable only by you. When the token expires, the next command opens the browser
again. `leoclassroom logout` deletes the file.

## Use

```sh
leoclassroom help                          # all commands
leoclassroom help assign new        # what one command takes
leoclassroom course ls
leoclassroom assign new --course "Web 5AHIF" --title "Loops" --folder . --deadline "2027-01-10 23:59"
leoclassroom assign subs 12
leoclassroom assign dl 12
```

- Leave a value out and the command asks for it. In a script, where nobody can answer, it stops with an error.
- Courses, rosters and people can be named by id or by a part of their name. If several match, it asks.
- Dates are in the school's time zone, like `"2027-01-10 23:59"`.
- A long text can come from a file: `--description @task.md`.
- Creating, publishing and deleting ask first. `--yes` skips the question.
- `--folder` shows which files students get before it uploads them. In a git folder, everything in `.gitignore`
  stays out. Links are never followed. The limit is 50 MB as a ZIP.
- Creating an assignment needs a Forgejo account. `leoclassroom me git` creates one.

It ends with 0 on success and 1 on an error.

## Git credentials

Adding a Forgejo credential cannot disturb the ones you already have, including GitHub over SSH. The two
are unrelated mechanisms: SSH authenticates with a key pair from `~/.ssh`, HTTPS asks a **credential
helper** for a username and password. Nothing you configure here is read when you push to an SSH remote.

Helpers are keyed by **protocol, host and port**, so one helper holds many credentials and git picks the
matching one per remote. GitHub over HTTPS and Forgejo can sit side by side with no ambiguity.

`leoclassroom` itself never logs in to git. For work in the repositories, Forgejo also supports SSH: add a public key to the Forgejo account and choose the SSH clone URL. SSH uses the key,
not the generated HTTPS password.

### Sign in with the browser (no password to copy)

Install [git-credential-oauth](https://github.com/hickford/git-credential-oauth), then run once per device
(host and port exactly as in the clone URL, `client_id` from `DEPLOY.md` step 7b):

```sh
cli/setup-git-auth.sh http://10.191.18.44:3000 <client_id>
cli/setup-git-auth.sh http://localhost:3000     # local stack, id built in
cli/setup-git-auth.sh https://vm123.htl-leonding.ac.at:3000   # the VM, id built in
```

It stores the token with the OS keychain (`git-credential-libsecret` on Linux, install it so the login
survives a reboot) and falls back to an 8 h memory cache.

The first clone or push opens your browser; after that git reuses the token. The generated password below
still works if you would rather not do this.

### Store it in the OS keychain

Set a helper once, globally, and let it hold every host:

```sh
# Fedora / RHEL
sudo dnf install git-credential-libsecret
git config --global credential.helper /usr/libexec/git-core/git-credential-libsecret

# Debian / Ubuntu
sudo apt install libsecret-1-0 libsecret-1-dev
git config --global credential.helper /usr/share/doc/git/contrib/credential/libsecret/git-credential-libsecret

# macOS
git config --global credential.helper osxkeychain

# Windows
git config --global credential.helper manager
```

The next clone or push over HTTPS asks once and stores the answer, encrypted, under that host. Saving the
Forgejo password there does not touch a GitHub entry, and vice versa.

Prefer `libsecret`, `osxkeychain` or `manager` over `credential.helper store`, which writes the password in
plain text to `~/.git-credentials`. On a shared or backed-up machine that file is a liability.

### Pin the helper and username to Forgejo only

If you would rather not change your global helper, scope it to this host. The config key is the remote's
protocol, host **and port**, exactly as it appears in the clone URL:

```sh
git config --global credential.http://10.191.18.44:3000.helper \
  /usr/libexec/git-core/git-credential-libsecret
git config --global credential.http://10.191.18.44:3000.username EDUFS-USER
```

The `username` line means git only ever prompts for the password.

### Two accounts on the same host

Host-level keying is not enough when one host holds two identities. Make git include the repository path in
the lookup:

```sh
git config --global credential.https://git.example.com.useHttpPath true
```

Credentials are then stored per repository path rather than per host. Putting the user in the remote URL —
`https://someone@git.example.com/org/repo.git` — works too and is the more explicit option for a single
repository.

### While the deployment is on plain HTTP

`http://` means the password crosses the network unencrypted. That is accepted for the pilot on the school
LAN and is why `DECISIONS.md` treats the missing hostname as the thing to fix before real use. Some helpers
warn when asked to store a credential for an `http://` remote; that warning is correct.

## Build

```sh
dotnet build cli
dotnet publish cli -c Release -r linux-x64   # one self-contained file, for any of the RIDs in the csproj
```

The frontend image builds the files it offers for download (`frontend/Dockerfile`). To offer another platform,
add its RID there and a card in `frontend/src/app/cli-download/cli-download.ts`.
