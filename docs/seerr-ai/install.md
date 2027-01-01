# Installing and updating

[← Seerr AI guide](./README.md)

Seerr AI runs the same way Seerr does: as a Docker container, on its own. Nothing from Seerr needs to be installed first.

## Install

The image is published for amd64 (PCs, servers, most NAS boxes) and arm64 (Raspberry Pi 4 and later, Apple Silicon):

| Tag | What |
|---|---|
| `ghcr.io/corruptmods/seerr-ai:latest` | The latest release |
| `ghcr.io/corruptmods/seerr-ai:2026.11.28`, `:2026.11` | A release, or the newest release of a month. Releases are named by the day they came out (a second one that day is `2026.11.28.1`); up to 2.5.0 they were numbered, and those tags stay |
| `ghcr.io/corruptmods/seerr-ai:develop` | A build of the `dev` branch, published when the maintainer chooses: newer than the latest release, and less tried |
| `ghcr.io/corruptmods/seerr-ai:preview-<name>` | Something being tried out before it reaches `dev`. Only run one if you've been asked to |

With Docker Compose:

```yaml
services:
  seerr-ai:
    image: ghcr.io/corruptmods/seerr-ai:latest
    init: true
    environment:
      - TZ=America/New_York
      - LOG_LEVEL=info
      # PostgreSQL instead of SQLite (see docs.seerr.dev → Database configuration):
      # - DB_TYPE=postgres
      # - DB_HOST=postgres
      # - DB_NAME=seerr
      # - DB_USER=seerr
      # - DB_PASS=change-me
    ports:
      - 5055:5055
    volumes:
      - ./config:/app/config
    restart: unless-stopped
```

Or with `docker run`:

```bash
docker run -d --name seerr-ai --init \
  -e TZ=America/New_York \
  -p 5055:5055 \
  -v /path/to/config:/app/config \
  --restart unless-stopped \
  ghcr.io/corruptmods/seerr-ai:latest
```

The container runs as user and group 1000, so the `config` folder must be writable by them.

That is all it needs: Seerr AI asks Sonarr, Radarr, Lidarr and your media server to handle files. Only to [save songs Lidarr can't get](./music.md#letting-seerr-ai-save-songs-itself) does it need two more folders.

Open port 5055 and follow the setup: sign in with Plex, Jellyfin, Emby or Silo, then connect Radarr and Sonarr. For Silo, enter its address (port 8090 by default) and sign in as a Silo administrator, or paste an API key with the `admin:monitor:read` and `libraries:read` scopes (see [Connecting Silo](./media-servers.md#connecting-silo)). Seerr's own [getting started](https://docs.seerr.dev/getting-started/) describes the setup screens, which are the same.

Sonarr v4 and the Sonarr v5 beta both work. On v5, a series you set to another language in Sonarr shows there under its translated title; Backfill also searches under its original title, which is what most releases use. If you switch a series to another episode order in Sonarr v5 (DVD order, say), its season numbers no longer match TMDB's, so requests for single seasons of that series may pick the wrong season.

### Kubernetes

A Helm chart, signed like the images, installs Seerr AI on Kubernetes:

```bash
helm install seerr-ai oci://ghcr.io/corruptmods/seerr-ai-chart
```

It runs one pod (a StatefulSet: the database is in its `config` volume, 5 Gi to start; `replicaCount: 0` stops it and keeps the volume), reached through its service on port 80, or an ingress or Gateway API route you turn on. Set the time zone, or a PostgreSQL database, with `extraEnv` (`TZ`, `DB_TYPE`, `DB_HOST` and so on, as above). Every setting is in the [chart's README](../../charts/seerr-ai-chart/README.md). To check a chart before installing it:

```bash
cosign verify ghcr.io/corruptmods/seerr-ai-chart:1.2.4 \
  --certificate-identity https://github.com/corruptmods/SeerrAI/.github/workflows/charts.yml@refs/heads/main \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

Charts are only published from `main`, so a signature from any other branch fails this.

### Checking an image

Every published image is signed, and carries a list of everything inside it (an SBOM). With [cosign](https://docs.sigstore.dev/cosign/system_config/installation/) you can check that an image was built by this project's own workflow before you run it:

```bash
cosign verify ghcr.io/corruptmods/seerr-ai:2026.11.28 \
  --certificate-identity https://github.com/corruptmods/SeerrAI/.github/workflows/release.yml@refs/tags/ai-v2026.11.28 \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-github-workflow-trigger push \
  --certificate-github-workflow-sha <commit>
```

Use the version you run in both places, and for `<commit>` the commit the release's notes on GitHub name ("Built from commit …"). The identity accepts only the release workflow run for that tag, and the commit check only that tag's own commit, so a preview or a build run by hand from a branch fails it. `verify-attestation --type cyclonedx`, with the same options, checks the SBOM.

### Trying a beta

A beta is a preview of the next version, for people happy to try new things. When there is one, it's on the [releases page](https://github.com/corruptmods/SeerrAI/releases) as a pre-release, named like `2026.11.28-beta.1`:

1. Back up the `config` folder, and your PostgreSQL database if you use one (see [backups](#before-an-update-that-changes-the-database)). A beta can change the database, and going back to an older version can't undo that.
2. Change the image to `ghcr.io/corruptmods/seerr-ai:` followed by the beta's version, and recreate the container.

`:latest` and the month's tag don't move to a beta. A server running a beta is told about the next beta or release. Report problems in the [issues](https://github.com/corruptmods/SeerrAI/issues), saying which beta you run.

### Coming from Seerr

Point Seerr AI at the same `config` folder (or the same PostgreSQL database) and start it: it adds its own tables and columns. **Back the database up first**, since going back to Seerr afterwards isn't supported.

## Build it yourself

```bash
git clone <this repository> seerr-ai
cd seerr-ai
docker build --build-arg COMMIT_TAG="$(git rev-parse --short HEAD)" -t seerr-custom:latest .
```

`COMMIT_TAG` matters: it names the service worker, so a stale value keeps phones and installed apps on an old version after an update. Using the commit hash takes care of it. Use `image: seerr-custom:latest` with `pull_policy: never` in Compose. (The `compose.yaml` files in this repository are for development, not for running it.)

## Updating

With the published image, pull the new one and recreate the container:

```bash
docker compose pull && docker compose up -d
```

If you build it yourself, `build.sh` pulls the latest code and builds the image:

```bash
./build.sh
```

Then restart the container (or redeploy the stack).

Before building, it checks for security advisories (`security-check.sh`, run in the image's own Node.js, so the host needs only Docker): every package that goes in the image, and whether the image's Node.js line (24) has a newer release with security fixes. If it finds anything, or can't check, nothing is built and it says what to fix. An advisory with no fix yet, for a package the server never loads, can be left out under `pnpm.auditConfig.ignoreGhsas` in `package.json`; the check still names it each time. Alpine's own security fixes are applied to the image on the first build of each day.

### Updating with patches

Changes can also arrive as numbered patch files (`0154-….patch`). They go onto the `dev` branch (see [Branches](#branches)). Apply them in order with:

```bash
./apply-patches.sh /path/to/0154-*.patch /path/to/0155-*.patch
git push && ./build.sh
```

Each patch records the exact code it was made for and the code it must leave behind. `apply-patches.sh` refuses to start if your copy isn't the one the first patch expects (or has uncommitted changes), and undoes everything if any patch fails, so a half-applied update never reaches a build. If one stopped part-way, `git am --abort` clears it.

## Before an update that changes the database

Updates that add tables or columns carry migrations under `server/migration/`; they run when the new version starts. Back up first:

```bash
pg_dump -h <db-host> -U <db-user> -d <db-name> > ~/seerr-pre-$(date +%F).sql
```

For SQLite, copy `config/db/db.sqlite3` while the container is stopped.

## What to set up after installing

None of these is required; each feature finds what it needs once it's connected.

| Connect | For |
|---|---|
| **Other media servers** (Settings → Media Servers) | Plex, Jellyfin, Emby and Silo together. See [the guide](./media-servers.md) |
| **Tautulli** (Settings → Services, Plex only) | Suggested for You, "up next", Who Watched, Pick for the Room, Catch Me Up. Jellyfin, Emby and Silo need nothing |
| **Lidarr** (Settings → Services) | [Music](./music.md) |
| **Download clients** (Settings → Services → Download Clients) | Live progress, and Backfill |
| **Prowlarr** (Settings → Services) | Backfill, and songs taken from albums |
| **Bazarr** (Settings → Services) | Subtitles and transcription |
| **Maintainerr** (Settings → Services) | Deleting Soon and Keep |
| **An AI provider** (Settings → AI) | The AI features and the admin agent |
| **A single sign-on provider** (Settings → Users → Single Sign-On) | [Single sign-on](./single-sign-on.md) |
| **Web push** (Settings → Notifications) | Notifications on phones, including Backfill, Health and Wrong Match |

Then read **Settings → How It Works** in the app, and check **Settings → Health**.

## Post-quantum HTTPS

HTTPS connections can use a post-quantum key exchange, X25519MLKEM768 (classic X25519 combined with ML-KEM), so traffic recorded today stays protected from a future quantum computer.

**Outgoing** (Seerr AI to TMDB, your media servers, Radarr and Sonarr, AI providers…): already on. The image's Node.js offers X25519MLKEM768 to every HTTPS server and uses it wherever the server supports it, falling back to X25519 elsewhere. Nothing to set.

**Incoming** (browsers and apps to Seerr AI): Seerr AI itself serves plain HTTP on port 5055, so this is up to the reverse proxy in front of it:

| Proxy | Post-quantum |
|---|---|
| Caddy | On by default from 2.10. Leave `curves` unset |
| Traefik | On by default from v3.5 (the first built for Go 1.24). Leave `curvePreferences` unset: Traefik's list doesn't include it, so setting one turns it off |
| Nginx | Needs Nginx built with OpenSSL 3.5 or later (`nginx -V` shows it). Then it's on unless your config sets `ssl_ecdh_curve`; if it does, use `ssl_ecdh_curve X25519MLKEM768:X25519:prime256v1;` |
| Nginx Proxy Manager | Follows its Nginx's OpenSSL. Recent images are built on Debian 13 (OpenSSL 3.5) and set no `ssl_ecdh_curve`, so it should be on; check, as below |

To check, open Seerr AI over HTTPS in Chrome or Edge, then DevTools → Security (or Privacy and security): the connection's key exchange shows `X25519MLKEM768`. Or, with OpenSSL 3.5 or later: `openssl s_client -connect your.host:443 </dev/null | grep Negotiated` prints `Negotiated TLS1.3 group: X25519MLKEM768`.

## Encrypting stored secrets

Seerr AI can keep the passwords, API keys and tokens it stores encrypted, so a copy of the `config` folder or the database (a backup, an old disk) doesn't give them away. It's optional, and off until you give it a key. Without a key everything works as before.

It uses AES-256-GCM. AES-256 is already safe against quantum computers: nothing needs to change for them.

### What is encrypted

In `settings.json`:

- Seerr AI's own API key, its session secret and its web push private key.
- API keys for Radarr, Sonarr, Lidarr, Prowlarr, Bazarr, Tautulli, Maintainerr, TheAudioDB and slskd, and the Trakt Client ID.
- Jellyfin, Emby and Silo API keys.
- Download client API keys and passwords, and the outgoing proxy's password.
- The AI provider's key and admin key.
- Single sign-on client secrets.
- Notification passwords, tokens and webhook addresses: Discord (webhook and bot token), Slack, email (SMTP password, PGP key and its password), Telegram, Pushbullet, Pushover, webhook (address, Authorization header and custom header values), Gotify and ntfy (topic, password, token).

In the database: each person's Plex, Jellyfin and Emby sign-in tokens, and their own Pushbullet and Pushover tokens.

Not encrypted:

- Everything else in `settings.json` (addresses, names, choices) and in the database (titles, requests, people's names and emails). They stay readable, so you can still check and edit settings by hand.
- Passwords, personal API keys and passkeys. They were never stored in a form that could be read back: passwords and API keys are hashed, passkeys are public keys.
- Password reset links and browser notification subscriptions, which are short-lived or useless on their own.
- Variables you set yourself, such as `DB_PASS`, and the PostgreSQL database as a whole.

Encryption protects copies. It can't protect against someone who can read the key, such as an administrator of the machine Seerr AI runs on.

### Make a key

A key is 32 random bytes, written as base64 (hex works too). Make it once and keep it.

On Linux or macOS:

```bash
openssl rand -base64 32 > seerr-secrets.key
chmod 600 seerr-secrets.key
```

On Windows, in PowerShell:

```powershell
$bytes = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
[Convert]::ToBase64String($bytes) | Set-Content -NoNewline seerr-secrets.key
```

On Linux or macOS without openssl, where Node.js is installed (on Windows, use the PowerShell lines above: `>` there doesn't write a file Seerr AI can read):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))" > seerr-secrets.key
```

**Keep the key out of the `config` folder**, and back it up somewhere else (a password manager is a good place). A key stored beside what it protects protects nothing.

**If you lose the key**, the secrets can't be read back: you would enter every API key and password again, and people would sign in again. A backup of the `config` folder or the database needs the key that was in use when the backup was made.

### Give Seerr AI the key

Seerr AI reads the key at startup from one of these variables:

| Variable | What |
|---|---|
| `SEERR_SECRETS_KEY_FILE` | The path of a file holding the key. Preferred |
| `SEERR_SECRETS_KEY` | The key itself |
| `SEERR_SECRETS_PREVIOUS_KEY_FILE`, `SEERR_SECRETS_PREVIOUS_KEY` | The old key, only while [changing the key](#changing-the-key) or [turning encryption off](#turning-encryption-off) |

If both are set, the file wins. A key that isn't 32 bytes, or a file that can't be read, stops Seerr AI from starting, with a message saying why. The key itself is never logged.

On the first start with a key, Seerr AI encrypts everything it has already stored and logs how many. Then check **Settings → Health**: under **Security**, **Stored passwords and keys** says **Encrypted**, with the key's id. The id is a fingerprint, not the key.

**A file or a variable?** Use a file where you can. A variable shows up in `docker inspect`, on the container settings page of most NAS apps, in process listings and in crash reports, and it often ends up in a Compose file that gets copied or shared. A file can be readable by Seerr AI alone, and Docker, Kubernetes and systemd all have a way to hand one over.

The container runs as user and group 1000, so with Docker the key file must be readable by them: `sudo chown 1000:1000 seerr-secrets.key`.

#### Docker Compose

Keep the key next to `compose.yaml`, not in `./config`, and hand it over as a Compose secret:

```yaml
services:
  seerr-ai:
    image: ghcr.io/corruptmods/seerr-ai:latest
    init: true
    environment:
      - TZ=America/New_York
      - SEERR_SECRETS_KEY_FILE=/run/secrets/seerr_secrets_key
    secrets:
      - seerr_secrets_key
    ports:
      - 5055:5055
    volumes:
      - ./config:/app/config
    restart: unless-stopped

secrets:
  seerr_secrets_key:
    file: ./seerr-secrets.key
```

Then:

```bash
sudo chown 1000:1000 seerr-secrets.key
docker compose up -d
docker compose logs seerr-ai | grep Secrets
```

Or, with a variable instead (less private, see above), put the key in a `.env` file beside `compose.yaml` (`SEERR_SECRETS_KEY=...`, then `chmod 600 .env`) and use:

```yaml
    environment:
      - SEERR_SECRETS_KEY=${SEERR_SECRETS_KEY}
```

#### docker run

Mount the key file read-only and point the variable at it:

```bash
docker run -d --name seerr-ai --init \
  -e TZ=America/New_York \
  -e SEERR_SECRETS_KEY_FILE=/run/secrets/seerr-secrets.key \
  -v /path/to/seerr-secrets.key:/run/secrets/seerr-secrets.key:ro \
  -p 5055:5055 \
  -v /path/to/config:/app/config \
  --restart unless-stopped \
  ghcr.io/corruptmods/seerr-ai:latest
```

To add it to a running install, remove the container (`docker rm -f seerr-ai`; the `config` folder stays) and start it again with the two new lines.

#### Kubernetes and Helm

Put the key in a Secret, then point the chart at it:

```bash
kubectl create secret generic seerr-ai-secrets-key \
  --from-file=seerr-secrets.key=./seerr-secrets.key
helm upgrade seerr-ai oci://ghcr.io/corruptmods/seerr-ai-chart \
  --reset-then-reuse-values --set secretsKey.existingSecret=seerr-ai-secrets-key
```

`--reset-then-reuse-values` needs Helm 3.14 or later; with an older Helm, pass your values file again (`-f values.yaml`) instead. Don't use `--reuse-values`: it keeps only the old chart's values, without the new chart's defaults.

The chart (1.4.0 and later) mounts it read-only and sets `SEERR_SECRETS_KEY_FILE`. If the key in the Secret isn't named `seerr-secrets.key`, set `secretsKey.secretKey` to its name. Without the chart, mount the Secret as a volume and set `SEERR_SECRETS_KEY_FILE` to the file's path. Kubernetes Secrets are only base64-encoded, not encrypted, unless your cluster encrypts them at rest: limit who can read them.

#### From source, with systemd

Keep the key where only root can read it, and let systemd hand it to the service:

```bash
sudo mkdir -p /etc/seerr-ai
sudo mv seerr-secrets.key /etc/seerr-ai/
sudo chown root:root /etc/seerr-ai/seerr-secrets.key
sudo chmod 600 /etc/seerr-ai/seerr-secrets.key
sudo systemctl edit seerr-ai
```

In the editor that opens (a drop-in, so your unit file stays as it is), add:

```ini
[Service]
LoadCredential=seerr-secrets.key:/etc/seerr-ai/seerr-secrets.key
Environment=SEERR_SECRETS_KEY_FILE=%d/seerr-secrets.key
```

`%d` is the folder systemd puts the service's credentials in, readable only by the service. Then:

```bash
sudo systemctl restart seerr-ai
journalctl -u seerr-ai | grep Secrets
```

Use your unit's name if it isn't `seerr-ai`.

#### From source, with PM2

Keep the key outside the Seerr AI folder, readable only by the user PM2 runs as (`chmod 600`), and set the variable in an ecosystem file in the Seerr AI folder. It keeps the name `seerr` from [building from source](../getting-started/buildfromsource.mdx):

```js
// ecosystem.config.js
module.exports = {
  apps: [
    {
      name: 'seerr',
      cwd: '/opt/seerr-ai',
      script: 'dist/index.js',
      env: {
        NODE_ENV: 'production',
        SEERR_SECRETS_KEY_FILE: '/home/seerr/.config/seerr-ai/seerr-secrets.key',
      },
    },
  ],
};
```

Then replace the process started without it, and check the log:

```bash
pm2 delete seerr
pm2 start ecosystem.config.js
pm2 save
pm2 logs seerr --lines 50 --nostream | grep Secrets
```

#### From source, on Windows

Make the key (see [Make a key](#make-a-key)) in a folder outside Seerr AI's, such as `C:\SeerrAI-key`, and let only the account that runs Seerr AI read it. In PowerShell:

```powershell
icacls C:\SeerrAI-key\seerr-secrets.key /inheritance:r /grant:r "$($env:USERNAME):(R)"
[Environment]::SetEnvironmentVariable('SEERR_SECRETS_KEY_FILE', 'C:\SeerrAI-key\seerr-secrets.key', 'User')
```

Open a new terminal (so it sees the variable) and start Seerr AI as usual.

If Seerr AI runs as a Windows service (through NSSM or a similar wrapper), grant read access to the service's account instead of your own, and set `SEERR_SECRETS_KEY_FILE` in the service's own environment (with NSSM: `nssm set <service> AppEnvironmentExtra SEERR_SECRETS_KEY_FILE=C:\SeerrAI-key\seerr-secrets.key`), or as a system variable (`'Machine'` instead of `'User'`, from an administrator PowerShell). Then restart the service.

#### Unraid and TrueNAS

Put the key file in a folder of its own, not in Seerr AI's appdata folder, for example `/mnt/user/system/seerr-ai/seerr-secrets.key`, owned by user 1000.

- **Unraid**: edit the container. **Add another Path, Port, Variable, Label or Device** → **Path**: container path `/run/secrets/seerr-secrets.key`, host path the key file, access mode **Read Only**. Then add a **Variable**: key `SEERR_SECRETS_KEY_FILE`, value `/run/secrets/seerr-secrets.key`. Apply.
- **TrueNAS apps**: edit the app. Under storage, add a host path mount of the key's folder at `/run/secrets/seerr-ai`, read-only. Under environment variables, add `SEERR_SECRETS_KEY_FILE` with the value `/run/secrets/seerr-ai/seerr-secrets.key`. Save.

Both also take `SEERR_SECRETS_KEY` with the key itself. That's easier, but the key then shows on the app's settings page, and in any copy of the template or app configuration.

Check **Settings → Health** once it has restarted.

#### Packages made by others

Packages for the AUR, Synology, Nix and the like are made by their own maintainers, not this project. They keep working without encryption. Where they let you set environment variables (an override file, a service setting, a module option), the same variables apply.

### What Settings → Health shows

| It says | Means | What to do |
|---|---|---|
| **Encrypted** | A key is given and every stored secret is encrypted with it | Nothing. Keep the key backed up |
| **Not encrypted** | No key is given; secrets are stored as plain text | Nothing, or follow the steps above to turn it on |
| **Unreadable** | Some secrets are encrypted with a key Seerr AI wasn't given: the variable is missing, or holds a different key | See below |

**Unreadable** lists where each one is (a setting, or a database column and how many rows), never the value. Seerr AI still starts, and those secrets act as unset: whatever they belong to stops working until it's fixed. **Nothing is deleted.** Saving a settings page keeps the stored value as it was, unless you type a new one.

To fix it, give Seerr AI the key the secrets were encrypted with and restart. Health and the log name that key's id (`They were encrypted with key 3f9c…`), and the log names the id of the key you gave at startup, so you can tell which key file is the right one.

If that key is lost, type each listed secret again on its settings page, and ask people to sign in again with Plex, Jellyfin or Emby, and to enter their Pushbullet or Pushover tokens again in their profile.

### Changing the key

1. Make a new key (see [Make a key](#make-a-key)).
2. Point `SEERR_SECRETS_KEY_FILE` at the new key, and `SEERR_SECRETS_PREVIOUS_KEY_FILE` at the old one. With Docker Compose, add a second secret for the old key; with the chart, put the old key in a second Secret and set `secretsKey.previousExistingSecret`.
3. Restart. Everything is encrypted again with the new key; the log says so, and that the previous key can now be removed.
4. Remove `SEERR_SECRETS_PREVIOUS_KEY_FILE` (and the old secret) and restart. Health shows the new key's id.

Keep the old key as long as you keep backups made with it.

### Turning encryption off

1. Rename `SEERR_SECRETS_KEY_FILE` to `SEERR_SECRETS_PREVIOUS_KEY_FILE` (or `SEERR_SECRETS_KEY` to `SEERR_SECRETS_PREVIOUS_KEY`), so the key is only the previous one. With the chart, move it from `secretsKey.existingSecret` to `secretsKey.previousExistingSecret`.
2. Restart. Everything is written back as plain text, and the log says so.
3. Remove the variable and restart. Health shows **Not encrypted**.

### Going back to an older version

A version of Seerr AI from before this feature can't read encrypted secrets: it would send them to your services as they are stored. Before going back to one, [turn encryption off](#turning-encryption-off) and start once with only the previous key, then go back.

### Moving to a new server

Move the `config` folder (and the PostgreSQL database, if you use one) as usual, and the key separately. Give the new install the same key, the same way as above, before its first start. Started without it, the new install shows **Unreadable** until you add the key and restart; nothing is lost meanwhile.

## For developers

Building outside Docker, running the tests (SQLite and PostgreSQL), writing migrations, and the rules this fork learned the hard way are in [docs/FORK.md](../FORK.md).

## Branches

- **`dev`**: where changes land first, and what a self-built server runs. Its update check (Settings → About) compares against `dev`'s newest commits.
- **`main`**: releases only. It moves forward to `dev` when a release is cut, and is what GitHub shows first.

Day to day, stay on `dev` (`git switch dev`): `build.sh` pulls and builds whichever branch is checked out.

What `dev` has that the last release doesn't is listed under **Coming next** in [What's new](https://github.com/corruptmods/SeerrAI/blob/dev/CHANGELOG.md), when there is anything.

## Publishing a release (maintainers)

Bring `main` up to `dev`, then tag it:

```bash
git switch main && git merge --ff-only dev && git push
git tag ai-v2026.11.28 && git push origin ai-v2026.11.28
git switch dev
```

`--ff-only` refuses if `main` has anything `dev` doesn't, so `main` never gets ahead of `dev`.

An `ai-v` tag is only built once its commit is on `main` and **Seerr AI CI** has passed for it there; the workflow waits for a run that is still going, so tagging straight after the push is fine. A pre-release (`ai-v2026.11.28-beta.1`) is tagged on `main` the same way.

The **Seerr AI Release** workflow (`.github/workflows/release.yml`) builds the image for amd64 and arm64, each on its own machine (arm64 on GitHub's arm64 runner), joins them into one image and publishes it to `ghcr.io/<owner>/seerr-ai` (and Docker Hub, below). Every image is then signed and given its SBOM, and both are checked; a release's page is only published once they pass.

- **A release** is named by the day it's cut, as year.month.day without leading zeros: `2026.11.28`, `2027.1.5`. A second release the same day adds a number from 1: `2026.11.28.1`, then `2026.11.28.2`. `git tag ai-v2026.11.28 && git push origin ai-v2026.11.28` publishes `:2026.11.28`, `:2026.11` (the newest release of the month) and `:latest`, and creates the GitHub release that **Settings → About** checks for updates against. A release cut again after a newer one gets only its own tag. A version with a hyphen (`ai-v2026.11.28-beta.1`) is a pre-release: it gets only `:2026.11.28-beta.1`, and leaves `:2026.11` and `:latest` alone. Name a beta for the day it's cut, so the release after it, that day or later, counts as newer. Only installs already running a pre-release are told about one; everyone else is told only of a newer stable release. The release notes are the CHANGELOG.md section whose heading is the version (`## 2026.11.28`, a date in brackets after it is fine, as in `## 2026.11.28 (28 November 2026)`); a pre-release without one uses **Coming next**. Tags in the old style (`ai-v2.5.1`) are refused: releases up to 2.5.0 had those, and any date counts as newer than them.
- **Why `ai-v`:** Seerr's own tags (`v1.0.0` to `v3.x`) arrive in a copy that fetches Seerr as `upstream`, so Seerr AI's releases are tagged apart from them. Push one tag at a time; `git push --tags` would send Seerr's too.
- **`:develop`:** pushing to `dev` publishes nothing. When `dev` is ready to share: Actions → Seerr AI Release → Run workflow, with **Use workflow from** set to `dev`.
- **A preview:** to let someone try work that isn't on `dev` yet, push a tag `preview-<name>` (`git tag preview-music-fix && git push origin preview-music-fix`) for `:preview-music-fix`, or run the workflow by hand from that branch for `:preview-<branch>` (a `/` in its name becomes `-`). A preview never moves `:latest` or `:develop`, and creates no release. Started by hand from `main`, the workflow stops without publishing: `main` only moves for a release.
- **The Helm chart** (`charts/seerr-ai-chart`) goes out on its own: the **Seerr AI Charts** workflow (`.github/workflows/charts.yml`) publishes a chart version that isn't in the registry yet whenever `main` gets a change under `charts/`, signs it, and pushes its Artifact Hub metadata beside it. For a release, set `appVersion` in its `Chart.yaml` to the new release (`'2026.11.28'`, quoted; it is the image tag the chart installs) and raise its own `version` by one (the chart keeps 1.2.3-style versions), and update the two version badges at the top of its README (or run helm-docs); on `dev`, the workflow lints it (it refuses a chart change without a new `version`) and installs it in a throwaway Kubernetes cluster. Make the `seerr-ai-chart` package public, as for the image.
- **Cutting a release again:** move the tag (`git tag -f ai-v2026.11.28 && git push -f origin ai-v2026.11.28`); the images are rebuilt, and the existing release page is kept and published again (GitHub turns it into a draft while its tag is gone).

Every image is also tagged `:sha-<commit>`. Building the two platforms side by side, natively, should be much quicker than the half hour arm64 used to take under emulation. GitHub's standard runners, the arm64 ones included, cost nothing for a public repository; a private copy uses its account's Actions minutes.

To let anyone pull the image, make the package public: GitHub → your profile → Packages → seerr-ai → Package settings → Change visibility.

#### Settings on GitHub

Nothing has to be set for GHCR: the workflow publishes with its own token. The rest is optional, under Settings → Secrets and variables → Actions:

| Name | Kind | What |
|---|---|---|
| `DOCKERHUB_USERNAME` | Secret | Your Docker Hub user. With the token, every image also goes to Docker Hub, signed the same way; without both, Docker Hub is skipped. |
| `DOCKERHUB_TOKEN` | Secret | A Docker Hub personal access token with **Read & Write** access (Docker Hub → Account settings → Personal access tokens). |
| `DOCKERHUB_IMAGE` | Variable | Where on Docker Hub, if not `<username>/seerr-ai` (an organisation's repository, say). |

For a release, the first check runs in the `release` environment, which GitHub creates on the first release. Unprotected, it changes nothing; to approve each release first, add required reviewers to it under Settings → Environments → release. Building, signing and publishing then wait for that one approval. Develop builds don't use the environment. Keep the Docker Hub secrets as repository secrets, not environment secrets, since the jobs that use them run outside the environment.

Create the Docker Hub repository yourself first, public so anyone can pull it; otherwise the first push creates it with your account's default visibility. Signing is keyless: each signature is recorded in Sigstore's public transparency log, naming this repository and the tag or branch it was built from.
