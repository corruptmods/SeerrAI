# Seerr AI: developer notes

Seerr AI is an independent fork of [seerr-team/seerr](https://github.com/seerr-team/seerr),
branched at `59d5947b` and maintained independently. What it adds is
described for people using it in [seerr-ai/](./seerr-ai/README.md); this page
is for working on it. Upstream changes are not
merged back in.

`upstream` is kept as a git remote for reference — to read how something works
there, or to cherry-pick a fix worth having. Nothing is expected to merge
cleanly, and nothing has to.

Upstream `develop` has been read through `c2b60ff4` (1 January 2027).
Start the next read from that commit.

From `324893f7` to `c2b60ff4`:
- Taken: #3805 (seasons of a request that have come are not sent again, nor
  counted as requested once deleted; here through `seasonsToCome` and
  `seasonTaken`) and #3796 (an empty settings.json stops the start, and
  settings files are flushed to disk before they take the old one's place).
- Already here: #3810. Docs only: #3834, #3817.
- Taken from open pull requests: #3807 (one update at a time per Sonarr
  series), #3832 (Plex's new phone app links, Android included; albums keep
  the old link), #3763 (declining a film leaves it requested while another
  request for it is open), #3829 (the recently added scan reads again titles
  with an open request for the other quality), and from #3656 passing over a
  list page TMDB keeps failing on.
- Already here: #3830, #3808, #3800, and the rest of #3656.

Before that: From `a60e1da6`, only `c8d804c1`
(#3792, user notification tokens) landed. Its access check was already
here (`mayEditUser` on the notification settings route); taken: tokens are
masked (`maskedToken`) in that route's answers, sent back masked they keep
the stored value, and the Pushover sound list is asked per user with the
stored token. Widened: `User.filter` drops the token fields from `settings`
everywhere, since `/user/:id` showed them to user managers (owner's and
admins' included) and `/auth/me` to their owner; a form that doesn't send
`pushoverSound` keeps it, and the Pushover form's sound field is named so
it saves.

From `c8d804c1` to `324893f7`:
- Taken: #3797's fallback (a job whose saved schedule can't be read runs on
  its default one; node-schedule stays, only cron-parser is updated). #3477,
  adapted: a request that follows the server's defaults stores none of them,
  so it keeps following the title's anime folder, profile and tags.
- Already here, with gaps closed: #3741 (scroll and loaded pages come back
  after a reload; see `usePageReturn`, now on the music lists too).
- Already here: #3785, #3603, #3605, #3806, #3784, #3795, #3703 and #3794.

Open pull requests read on 16 December:
- Taken: from #3494, the search box no longer decodes a query the router
  already decoded (a literal `%` threw).
- Taken, from #3490: scanners keep a title whose request failed (it was
  reset to Unknown, then refused a new request as a duplicate); a request
  failing as it's first sent moves its title on from Pending; the scanner
  saves a show without a TVDB id another title holds; a picked TVDB id is
  stored on a known title that has none. From #3489, Sonarr's `tmdb:`
  lookup when TMDB has no TVDB id (not its TheTVDB search: the fork's
  TheTVDB client is for metadata). Widened: the Sonarr sync finds a title
  by the Sonarr series it was sent to before the TVDB id, the part of
  #3496's problem that applies here.
- Already here: #3635 (the watchlist request schema; the response schema's
  `type` now reads `mediaType`). #2261 not taken: missing-episode
  search already covers only monitored seasons.
- Not taken: #3493 (a failure-reason column; history events can hold it),
  #3495 and #3496 (season mapping and dropping the unique TVDB id: large,
  stacked, unmerged), and the features #3621, #2415 (parental controls)
  and #3570.

On 13 December there was still nothing
new on it; the open pull requests updated since were read instead:
- Taken: #3786 (availability sync read any Sonarr or Radarr error whose
  message held "404" as the title being gone, so a refused connection to a
  server on a port like 4040 counted as a deletion; and a show's season
  check could read another series cached under the same server and series
  id). Widened: `notFound` reads the response status for Sonarr, Radarr and
  Plex alike (Plex's check also dropped the item's link), and the relink
  lookup by TVDB or TMDB id no longer takes a message holding "404" for
  not found; Jellyfin's message checks, which never matched, are gone.
  #3785 (TheTVDB failing partway no longer errors the page before TMDB's
  data can be used), #3784 (failed Jellyfin and Emby sign-ins log the
  server they went to), #3787 (`ApiError` has a message: its code and
  status).
- Already here: #3603 (both versions of a multi-version Plex movie), and
  the dependency updates #3658 (pg 8.23.1), #3660 (TypeORM 1) and #3765
  (typescript-eslint 8.74).
- Not taken: #3771 (rewrite of the unsupported Apache subfolder example)
  and #3731 (upstream's workflows).

On 11 December there was nothing new on it, so two open pull requests were
read instead:
- Taken: from #3703, `52bced8e` (a Sonarr request only completes early
  when every requested season is available, not just the series, so a
  season Sonarr never had is still sent). From #3477, its fix for rule tags
  replacing the server's own: a rule's tags now add to the server's tags
  (its anime ones for anime), worked out with the send-time routing.
- Not taken from #3703: rejecting seasons TMDB doesn't list yet (it would
  refuse future seasons, which the fork requests early), its retry changes
  (the fork's `awaitingSonarr` covers them), its undispatchable-request
  handling (the fork's `markUndispatchable` already does this), and
  season checks against TVDB's numbering. Upstream merged it as `cd0e38cd`;
  since then the fork also accepts the seasons TheTVDB lists when series
  details come from there. The rest of #3477 rewrites
  rule matching in a way that doesn't fit the fork's rules.

From `3f3fee5e` to `a60e1da6`:
- Taken: #3766 (notification emails stay readable in Gmail's dark mode:
  `color-scheme` metas set to light only, `bgcolor` on the wrappers, and a
  solid card behind the request email's text instead of the poster
  gradient), applied to the fork's Backfill and confirmation emails too.
  From #3026, its rule that a successful but empty answer from Plex is no
  answer: the availability sync keeps the title, as for any Plex error.
- Already here: #3764 (deleting files from a server with id 0 uses that
  server), #3026 (shows split across 1080p and 4K Plex libraries: the
  fork's `MediaLibraryItem` rows do this, with a lookup by the title's own
  ids too), #3754's first half (`images.unoptimized`).
- Not taken: #3754's second half (removing sharp; the image proxy and AI
  photos use it), #3026's `plexRatingKeys` column (redundant), #3744
  (hardened base images need a Docker Hub login in CI and are on Node 22),
  #3746 (upstream's issue labeller), docs and blog (#3773, #3758), and
  translations for languages the fork doesn't ship.

From `e59ffce7` to `3f3fee5e`:
- Already here: #3461 (requests whose server was deleted are failed, with
  the reason; the fork also fails ones with no default server, and Lidarr's,
  and the reconciler sends the notification), #3659 (pending requests
  complete when the title becomes available, never sent to Radarr or
  Sonarr again), #3704 (no badge-only pushes; the unused `isAdmin` push
  field is now removed), #3720 (quota labels point at their fields, music
  and songs included), #3229 (studio and network sliders use the
  region and language client), #3714 (play buttons are built per server
  from play links, 4K ones labelled), #3732 (CI already typechecks).
- Taken: from #3727, nodemailer 10.6.0 and node-gyp 12.4.0 (Next.js was
  already 16.4.6). node-gyp now downloads with undici, so
  make-fetch-happen, cacache and http-cache-semantics left the tree, with
  that advisory's ignore entry and the `cacache>glob` override; node-gyp's
  undici is pinned like cheerio's. #3647, widened: a shared
  `useLiveRequest` hook stops film, series and music request rows and cards
  fetching their request again on mount, focus and reconnect (2.4.4's
  request trimming hadn't reached them); they poll only while in view and
  take each fresh copy from the list. #3715, in part: the DNS cache isn't
  sent while it's off, the stats table filters `cacheMaxEntries`, and ages
  use react-intl instead of humanize-duration, which threw in 8 of the
  fork's locales. Its restart prompt isn't needed: network settings apply
  live here.
- Not taken: #3564 (a refactor of server names that fixes nothing; names
  here come from play links and `SERVER_NAMES`), and the CI scorecard,
  git-cliff, AI-policy, Cypress and Helm commits, which don't apply.

From `a05a7978` to `e59ffce7`, only `e59ffce7` landed: newer GitHub Actions.
The fork's workflows take the same versions, pinned by commit as before.

From `3f7d5c3b` to `a05a7978`, three security fixes landed (`8828c519`,
`eeead16f`, `66d31daf`) and all three were already covered here:
- A password change accepted a wrong current password, because the check
  read a user loaded without the password: the fork's check was already on
  `userWithPassword`.
- A user manager could demote another admin, then delete them or reset
  their password: `mayManageUser` already lets only the owner change another
  admin, stops anyone changing their own permissions, and guards every
  route upstream patched plus the fork's own (devices, API keys, passkeys,
  linked accounts).
- The image cache grew without limit and kept dot-segment, encoded and
  repeated-slash copies of a path: each source here takes only its own file
  path shape, only signed-in users add images, and the admin's size limit
  removes the least recently used on every write. What upstream added that
  was missing: the proxy now refuses requests while image caching is off,
  as nothing in the app links to it then.
#3711 (Node.js 22.23.5, the November 2026 security release) is taken with
the same image digest. #3677 (allowing Node 24) isn't: CI here reads the
Node version from `engines`, so it would move CI onto Node 24. #3712 (the
Trivy step order) doesn't apply; the signing job here doesn't check out
the repository. The rest was translations.

From `b185621e` to `3f7d5c3b` (2.4.3): fixes taken, improved on: Jellyfin
specials inside a season, the SQLite migrations with double-quoted names
(and every SQLite migration replayed with that quoting off, which found no
others), GitHub caching for six hours, a shallow Manage panel close and
season-aware polling. The advanced-request permission fix, the Helm
scale-to-0 change and the label fixes were already here.

Before that, through `b185621e` (2 November 2026), the two security
advisories are covered: GHSA-xc6j-6p6h-p799 (other people's details and
issues in a title's media info) by `mediaForViewer`, done here before
upstream's fix; GHSA-8j73-j6rc-q8xh (notification credentials in every
embedded user) by `User.toJSON`.

From `c0759ce07` to `b185621e`: #3579 is taken (abandoned seasons settled
at the end of a Sonarr run). It keeps the fork's own rules: a series Sonarr
has under another TVDB id still counts as there, and one Sonarr lists no
seasons for never has its request declined. Its tests went into
`baseScanner.statusReset.test.ts`, where upstream's scanner tests live here.
Not taken: a new Indonesian server translation (the fork has no Indonesian).

From `84eae6727` to `c0759ce07`: dependency updates only. Taken: axios
1.21.0, express-rate-limit 8.7.1, nodemailer 10.2.1 and Cypress 16.2.0
(Next.js was already 16.4.2). Cypress pins a vulnerable systeminformation
and supertest an old qs, so both are overridden past their advisories.
sqlite3 v6 (#3662) is taken: it comes as a ready-built binary for Alpine
on x64 and arm64, and builds with node-gyp 12 where it doesn't, so the old
node-gyp 8 and its @tootallnate/once override are gone. Not taken yet: the
slimmer Docker image (#3615), whose Dockerfile and next.config differ here.

From `62ed636b0` to `84eae6727`: #3652 is taken, reworked for several
media servers: the owner signing in with Plex before any media server is
set up makes Plex the primary one (`connectAsPrimary`) and starts the jobs,
and the owner's email counts for that first Plex sign-in while none is set
up. `startJobs` replaces the jobs it already scheduled rather than adding
them again, which also fixes Jellyfin or Emby set up over an existing
database scheduling every job twice. #3573 (a series edit or request that
leaves no season to ask for answers 202), #3538 (rules matched against the
server the request goes to) and #3608 (Trending's filters kept in the
address) were already here. Beyond #3538, the request window's rule
preview now matches as the request will be sent: against the default
server for one that isn't among them, and as anime or not as ticked. The
rest was CI, Cypress, docs and devenv.

From `31b100dde` to `62ed636b0`: #3639 (Node.js 22.23.4) was done here
as 2.0.1, with the same image digest; #3425 is taken (the watchlist POST
body and its 201 answer in the API spec). The rest was CI, the Helm chart
and contributor docs.

From `8f2eceea` to `31b100dde`, #3630 is taken: when a title arrives,
the requests it completes are saved one at a time, because saved together
their save hooks ran at once on one Postgres transaction and their
savepoints undid each other, failing the whole save. Beyond upstream,
`withNestedTransaction` makes nested transactions on one connection take
turns by itself, so no other caller can trip over this again. The rest of
that range was already here (#3593, #3533, the fork's Radarr fix covering
all three ways a film is added) or was translations.

Unmerged upstream pull requests taken: #3571 (choosing the networks in the
Networks row), reworked: each person chooses their own (kept in their user
settings, saved with the rows they hide) where upstream has one list an
admin sets; the page carries no validation library; the editor loads only
while customizing. #3600 (no blur behind the top bar), reworked: the blur
is dropped only where the bar is solid (light mode or solid panels, and
the phone's tab bar with solid panels), where it showed nothing but cost
scrolling; see-through bars keep it.

## Building

```bash
git clone <your-remote> seerr
cd seerr
docker build --build-arg COMMIT_TAG="$(git rev-parse --short HEAD)" -t seerr-custom:latest .
```

`COMMIT_TAG` matters: it is the service worker's script URL, so a stale value
means clients keep an old worker after a deploy. Using the commit hash makes
that automatic.

Then recreate the container. The image is `seerr-custom:latest`; in Compose,
use `pull_policy: never` so it isn't looked for in a registry.

### Before every build: quality presets

`build.sh` runs `./quality-check.sh` first. It compares Seerr AI's own
quality presets (`server/lib/quality/presets.ts`) with TRaSH Guides as it
is now, against the TRaSH Guides commit they were last reviewed with
(`server/lib/quality/trash-reviewed.json`), and says:

- **Must fix**: a TRaSH Guides profile or format Seerr AI relies on is gone
  or renamed (`TRASH_PROFILES` in `trashData.ts`, `TRASH_EQUIVALENTS` in
  `presets.ts`), so TRaSH Guides presets would stop working.
- **Changed since the last review**: new or removed profiles and qualities,
  formats TRaSH Guides now refuses, formats Seerr AI mirrors that match
  differently, and size changes.
- What TRaSH Guides never takes that Seerr AI's own presets have nothing
  like.

It is a report and never stops the build. When it lists something, decide
what Seerr AI's presets should take from it, change them (with tests), and
record the review with `QUALITY_CHECK_HERE=1 ./quality-check.sh --accept`.
The app itself checks TRaSH Guides once every 24 hours, so servers on
TRaSH Guides presets don't wait for a build.

### Applying patches

Patches exported with `bin/export-patches.sh BASE FIRST_NUMBER OUT_DIR` carry
the tree they were made against and the tree they produce. Apply them with

```bash
./apply-patches.sh /path/to/00*.patch
```

It refuses to start if the working copy is not the tree the first patch was
made against, or has uncommitted changes, and undoes everything if any patch
fails, so a half-applied series never reaches a build. After the last patch
it checks the result is exactly the tree that was exported.

### Before a deploy that changes the schema

```bash
pg_dump -h <db-host> -U <db-user> -d <db-name> > ~/seerr-pre-$(date +%F).sql
```

Check for new files under `server/migration/` since the last deploy. Every
migration needs both a `postgres/` and a `sqlite/` variant.

To write one, let TypeORM generate it rather than hand-writing constraint
names: bring a scratch database up to date with `pnpm migration:run`
(`DB_TYPE=postgres` for Postgres; `NODE_ENV=production` with a scratch
`CONFIG_DIRECTORY` for SQLite, after `pnpm build:server`), then
`pnpm migration:generate`. Keep only the statements for your change: the
output also lists older naming differences in the fork's schema, which are
harmless and not worth a migration. Number it after the newest one.

## Tests

```bash
pnpm test                      # everything
NODE_ENV=test node server/test/index.mts server/routes/list.test.ts
```

Tests run on `node:test` with an in-memory SQLite database. Outbound network
is blocked, so any API client a test touches has to be stubbed. A run with
any failing test exits with 1.

### On GitHub

`.github/workflows/ci.yml` runs on every push and pull request to `dev` and
`main`: lint, formatting, types, translations in sync with the code
(`node bin/check-i18n.js`), a build, and the whole suite on SQLite, in
two jobs side by side. On
pushes it also runs the suite on Postgres, one file at a time, split into
three jobs side by side (`pnpm test --shard 1/3` runs the first third). A red cross on a commit links to the log of what failed.

`real-clients.yml` runs alongside it: the download client code against the
real clients, not stand-ins (Deluge, qBittorrent, Transmission, SABnzbd and
NZBGet in their latest linuxserver.io images, rTorrent behind nginx), each
given a torrent or Usenet job to add, stop, finish and delete
(`server/api/downloadclients/realClients.test.ts`, skipped unless
`REAL_CLIENTS` is set). To run it by hand against clients of your own, see
the variables at the top of that file.

### Against Postgres

Production runs Postgres; the default test run is in-memory SQLite. That gap
has let real bugs through — a `datetime` column Postgres rejects, a watchlist
loop that only reproduced on Postgres, and a helper that inserted a duplicate
row because it wrote through a second connection. Run the suite against
Postgres before deploying anything that touches entities, transactions or
subscribers:

```bash
docker run -d --name seerr-test-pg -e POSTGRES_USER=seerr \
  -e POSTGRES_PASSWORD=seerr -e POSTGRES_DB=seerr_test -p 5433:5432 postgres:16

NODE_ENV=test DB_TYPE=postgres DB_HOST=127.0.0.1 DB_PORT=5433 \
  DB_USER=seerr DB_PASS=seerr DB_NAME=seerr_test pnpm test --concurrency 1
```

`--concurrency 1` runs one test file at a time: they all share the one
database, and two at once reset it under each other.

Use a throwaway database. The schema is dropped on every run — never point
this at your real database.

Three things the harness does that are easy to trip over:

- **The database resets between every test.** Seed in `beforeEach`, not
  `before`.
- **API clients assign their methods as instance properties** in the
  constructor, so a prototype stub needs a setter that swallows the write:

  ```ts
  Object.defineProperty(TheMovieDb.prototype, 'getMovie', {
    configurable: true,
    set() {},
    get() {
      return async () => ({ id: 1, title: 'Test' });
    },
  });
  ```
- **Faked timers and the Postgres pool.** `runWithMockTimers` replaces
  `setTimeout` and `clearTimeout`, which the database pool uses to close
  idle connections. The Postgres test config turns that reaping off
  (`idleTimeoutMillis: 0`); with it on, a connection checked out under a
  faked clock was closed ten seconds later mid-test, about one run in three.

## Tailwind CSS

The web client is on Tailwind CSS 4 (`tailwindcss`, built by
`@tailwindcss/postcss` in `postcss.config.js`), set up to draw exactly as
it did on Tailwind 3. There is no `tailwind.config.js`: the theme, plugins,
variants and the app's own utilities are in `src/styles/globals.css`, and
the Tailwind 3 colour palette in `src/styles/palette.css`.

- **Layers.** Only the theme and the base styles (Preflight, the forms
  plugin, the app's base rules) are in cascade layers. The component rules
  and the utilities are not, as in Tailwind 3's single stylesheet, so
  specificity decides between them, and both outweigh the inline styles of
  libraries such as react-select. The forms plugin's focused and ticked
  states are repeated outside the layers, or a tick box's own `bg-*` class
  would hide its tick.
- **Theme colours** read the variables `src/utils/theme` writes, through
  `@theme inline`, so a variable set further down the page (the date
  picker's greys) still counts. Named opacities (`bg-surface/fill`,
  `/panel`, `/bar`, `/accent-fill`) are `--opacity-*` percentages built
  from those variables. Every other colour (`red-600`, `yellow-200`, …) is
  Tailwind 3's hex value, not Tailwind 4's OKLCH one.
- **Tailwind 3 behaviour kept:** borders without a colour class are
  `gray-200`, placeholders `gray-400`, buttons show a pointer, table cells
  keep their 1px padding, a ring without a colour class is blue at 50%,
  and `text-xs` … `text-4xl` keep fixed line heights. `space-*` and `divide-*`
  are redefined as `@utility` to put the gap before every child but the
  first, skipping `[hidden]` ones, as Tailwind 3 did; Tailwind 4's own rules
  for them are undone with `revert-layer` right after `@tailwind utilities`.
  Component rules write line heights out (`line-height: 1.25rem`), since a
  `leading-*` there would also set the line height of a `text-*` class on
  the same element.
- **Class names are Tailwind 4's:** `rounded-sm` is the old `rounded`,
  `rounded-xs` the old `rounded-sm`, and likewise `shadow-xs`/`shadow-sm`,
  `blur-sm`, `drop-shadow-sm`, `backdrop-blur-sm`; `outline-hidden` is the
  old `outline-none`; `ring-3` the old `ring`; an important modifier goes
  at the end (`flex-col!`). Gradients are `bg-linear-to-*/srgb`: Tailwind 4
  mixes in OKLab by default, which shifts the middle of the accent
  gradients. `wrap-break-word` replaces `break-words`.
- **`opacity-1`**, which the date picker adds to its open calendar, is kept
  out of the build (`@source not inline`): it was no class in Tailwind 3
  and would be 1% opacity in Tailwind 4.
- **tailwind-merge 3** merges the Tailwind 4 names (Button, LabeledCheckbox).
  **prettier-plugin-tailwindcss** reads the theme from `globals.css`
  (`tailwindStylesheet` in `.prettierrc.js`) to sort classes.

## Rules learned the hard way

Each of these came from a bug that reached a running server.

1. **A new route must be declared in `seerr-api.yml`.** The OpenAPI validator
   runs before the router and answers undeclared paths with
   `{"message":"not found"}`. This silently disabled two finished features.
   `server/routes/apiSpec.test.ts` now fails for any route the app serves
   that the spec does not declare.
2. **Never build a Tailwind class name at runtime.** `list-cycle-${n}` was
   stripped from the production CSS and every list card rendered blank.
   Tailwind generates a utility (its own or an `@utility`) only for class
   names it finds whole in the source. Set the value inline, or write a
   plain CSS rule in `globals.css`, which is always kept.
3. **Check the compiled CSS, not just the component.** jsdom renders without
   the stylesheet, so a purged rule is invisible to component tests.
4. **`datetime` is SQLite-only.** Use `DbAwareColumn` for date columns or
   Postgres refuses to start — and the SQLite tests will not catch it.
5. **Any floating panel goes through the app's `Modal`.** A hand-rolled
   overlay inherits whatever clipping and stacking its parent happens to
   have. This was got wrong twice.
6. **Anything that waits on the network needs a timeout.** Three separate
   hangs — the image proxy, the service worker, Tautulli — were all an
   unbounded `await`.
7. **Do not save an entity loaded with relations** just to touch a column.
   Cascading relations get re-persisted from stale in-memory arrays; this
   made sharing a list fail for its entire life. Use `.update(id, {...})`.
8. **Test through the real scaffolding.** The OpenAPI validator and a missing
   `<Transition>` parent only showed up when the code ran inside the app.
9. **Keep heavy libraries off the pages everyone opens.** Import one
   function (`lodash/sortBy`, `validator/lib/isEmail`), never the whole
   package, and keep server-only code (zod schemas, address parsing) out of
   files the pages import. Something only used on demand (a dialog, an edit
   mode) loads with `useLazyModule`, not `next/dynamic`: a failed download
   under `next/dynamic` stays failed until the page reloads, which an
   installed app has no button for. A build's per-page weight is in
   `.next/build-manifest.json`; check it after adding a dependency.
10. **Decide what each viewer may see, on the server.** A title page once
    sent every requester's email and Plex id to anyone signed in, and issue
    reports to people without issue access. Send other people through
    `User.filter()` (see `server/lib/mediaForViewer.ts`), and check the
    permission in the route, not only by hiding the button.
11. **Sign-in starts a new session.** Use `startSession()` from
    `server/lib/signIn.ts`; setting `userId` on the existing session lets
    whoever planted that session id ride along.
12. **Every control needs a name.** An icon-only button or link is silent to
    a screen reader. Give it an `aria-label`; one wrapped in a `Tooltip` with
    plain text is named from the tooltip automatically. A second link to the
    same place (a poster beside its title) is `aria-hidden` and untabbable.
13. **A feature switch is enforced on the server.** Hiding a button is not
    turning a feature off: every route a switch covers checks
    `featureEnabled()` too.
14. **A new stored secret is marked as one.** A password, API key or token
    kept in settings goes in `SECRET_SETTINGS`
    (`server/lib/settings/secretFields.ts`); one kept in a database column
    gets `transformer: secretColumn('table.column')`. Both are then stored
    encrypted when the admin gives a key, and Health and the startup pass
    pick them up. A secret sent to a server also gets its entry in
    `SECRET_TARGETS`, so one that couldn't be read is dropped, not sent,
    once its server changes. Never look a row up by such a column: its
    stored text changes every time it's written. A database value is bound
    to its column, not its row (the associated data is `db:table.column`),
    so copying a value to another row of the same column still opens; a
    settings value is bound to its full path. A settings migration that
    reads a secret checks `context.unreadable` (its second argument): an
    unreadable secret reads as empty but is set, and the migration must not
    replace it or decide from it that the service isn't set up.

## What's new

[CHANGELOG.md](https://github.com/corruptmods/SeerrAI/blob/main/CHANGELOG.md)
is for the people running Seerr AI, not developers. A change they would
notice gets one short line under **Coming next** (added at the top when
the first unreleased change lands), in plain words, in
**New**, **Changed** or **Fixed**; details go in the guide (docs/seerr-ai),
linked once where useful. No code names, file names or jargon. Changes
nobody would notice (tests, refactors, the build) are left out.

A release renames **Coming next** to its version, `## 2026.11.28 (date)`;
`release.yml` uses that section as the release notes. No empty section is
left behind: the changelog lists only what has been released, and **Coming
next** comes back with the next change. A pre-release does the same with
its own version, such as `## 2026.11.28-beta.2 (date)`, listing what changed
since the last one; the first starts with one line saying what it
previews. The release after its betas has one section covering
everything since the last release, in place of the betas' sections, as
that is what people updating from it read.

A release that fixes a security problem says so under **Security**, as
upstream does: each fix with its CVE ID (or GHSA ID when it has no CVE),
linked to the advisory, and one short line on what it was and whether
Seerr AI could be reached through it.

## Security pins

`package.json` can't hold comments, so each override that holds a package
past an advisory is recorded here. Raise a pin when a newer advisory
covers the version it allows; drop it once nothing in the tree resolves
below it on its own (`pnpm why <package>`).

| Override | Keeps out | Notes |
|---|---|---|
| `handlebars >=4.7.10` | [CVE-2026-106446](https://github.com/advisories/GHSA-8r5x-fm3f-whwj), [CVE-2026-106445](https://github.com/advisories/GHSA-p8wg-vrv2-v86f), [CVE-2026-106444](https://github.com/advisories/GHSA-xw65-4hp5-5hc7), and the 4.7.8 advisories ([GHSA-2w6w-674q-4c4q](https://github.com/advisories/GHSA-2w6w-674q-4c4q) and others) | Only through eslint-plugin-formatjs (ts-jest), a development tool; nothing in the image uses it |
| `follow-redirects >=1.16.2` | [GHSA-mrwp-f3q8-3g9p](https://github.com/advisories/GHSA-mrwp-f3q8-3g9p), and before it [CVE-2026-111756](https://github.com/advisories/GHSA-q3jh-wrc6-jgq8), [CVE-2026-111755](https://github.com/advisories/GHSA-8r9p-f939-6h3c) | Through axios: credential headers sent on after a cross-origin redirect |
| `@typescript-eslint/typescript-estree>minimatch >=11.0.25 <12`, `nodemon>minimatch >=11.0.25 <12` | [GHSA-p9q2-3w37-w9wr](https://github.com/advisories/GHSA-p9q2-3w37-w9wr), [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249), [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4) | Development tools only: the TypeScript ESLint parser and nodemon (`pnpm dev`). copyfiles and commitizen, which brought glob 7, are gone: `bin/copy-server-assets.mjs` copies the server's templates and translations |
| `source-map-js >=1.2.2` | [CVE-2026-93749](https://github.com/advisories/GHSA-68fv-2mgg-jv7q) | Through Next's PostCSS; build only |
| `tar >=8.2.1 <9` | [GHSA-q375-c72j-q2hj](https://github.com/advisories/GHSA-q375-c72j-q2hj), [GHSA-5qxq-cgm8-6j7r](https://github.com/advisories/GHSA-5qxq-cgm8-6j7r), [GHSA-343g-5v7x-x325](https://github.com/advisories/GHSA-343g-5v7x-x325) and the earlier tar advisories fixed only in 8 | Through node-gyp, which builds better-sqlite3. node-gyp 13.1.0 asks for tar 7, and with tar 8 its download of Node.js headers fails ("extract needs input or file"), so better-sqlite3 is always built with `--nodedir` against the headers that come with Node.js and tar is never used: the Dockerfile and the build-from-source guide both do. The image deletes node-gyp and tar |
| `js-yaml@4 >=4.3.3 <5` | [GHSA-2xrw-5p2q-h55j](https://github.com/advisories/GHSA-2xrw-5p2q-h55j) | Through express-openapi-validator, which reads Seerr AI's own API description at start, and build tools. Seerr AI itself uses 5 |
| `ws@7 >=7.5.16 <8` | [GHSA-rx28-c24h-x234](https://github.com/advisories/GHSA-rx28-c24h-x234), [GHSA-w7p6-25gg-jppr](https://github.com/advisories/GHSA-w7p6-25gg-jppr), [GHSA-8862-65x6-997w](https://github.com/advisories/GHSA-8862-65x6-997w), [GHSA-25qv-j4h4-x525](https://github.com/advisories/GHSA-25qv-j4h4-x525) | Through Cypress, for browser tests only |
| `execa>cross-spawn` `>=7.1.0 <8` | [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) | Through email-templates' preview-email, which only opens email previews in development |
| `nodemailer 10.1.4` | [GHSA-8c8m-p3m8-cjg8](https://github.com/advisories/GHSA-8c8m-p3m8-cjg8), [GHSA-m943-m63m-w62w](https://github.com/advisories/GHSA-m943-m63m-w62w), [GHSA-85x2-q946-cp5h](https://github.com/advisories/GHSA-85x2-q946-cp5h), and before them [GHSA-v53p-9fqp-m79j](https://github.com/advisories/GHSA-v53p-9fqp-m79j), [GHSA-6vj9-mwq6-2f5v](https://github.com/advisories/GHSA-6vj9-mwq6-2f5v), [GHSA-8vvx-rff5-p5rq](https://github.com/advisories/GHSA-8vvx-rff5-p5rq) and the 9.x advisories | Sends every email |
| `body-parser >=2.4.0` | [GHSA-27r3-jxmh-p828](https://github.com/advisories/GHSA-27r3-jxmh-p828) | Through Express: reads every request body |
| `multer >=2.5.0` | [GHSA-q7qp-rjg7-q26m](https://github.com/advisories/GHSA-q7qp-rjg7-q26m) | Through express-openapi-validator, for uploads |
| `fast-uri >=3.1.9 <4` | [GHSA-w74x-v6f9-j3xg](https://github.com/advisories/GHSA-w74x-v6f9-j3xg), [GHSA-wjr9-j795-jxcr](https://github.com/advisories/GHSA-wjr9-j795-jxcr), [GHSA-xhq7-xmqj-769h](https://github.com/advisories/GHSA-xhq7-xmqj-769h), [GHSA-333x-w4r6-6crp](https://github.com/advisories/GHSA-333x-w4r6-6crp) | Through express-openapi-validator's ajv, which checks addresses in API requests; ajv wants 3.x |
| `cheerio>undici`, `node-gyp>undici` `>=6.29.1 <7` | [GHSA-xjj6-f33q-929c](https://github.com/advisories/GHSA-xjj6-f33q-929c), [GHSA-4qv8-2p9j-2685](https://github.com/advisories/GHSA-4qv8-2p9j-2685) | Through email-templates' juice, which inlines email styles, and node-gyp's downloads (from 12.4) while better-sqlite3 is built outside Docker; Seerr AI's own undici is a direct dependency, at 8.12.3 |
| `css-what` `>=8.1.0 <9` | [GHSA-4x64-245j-54h4](https://github.com/advisories/GHSA-4x64-245j-54h4), [GHSA-2xp8-p559-r942](https://github.com/advisories/GHSA-2xp8-p559-r942), [GHSA-9j36-46c5-8qff](https://github.com/advisories/GHSA-9j36-46c5-8qff) | Through email-templates' juice and cheerio, which only parse Seerr AI's own email styles. cheerio-select still asks for 6; 8 is ESM-only, which Node.js 26 loads from CommonJS, and both juice versions inline styles as before |
| `parse5@7` `8.1.1` | [GHSA-wp8c-jm64-5g84](https://github.com/advisories/GHSA-wp8c-jm64-5g84) | Through email-templates' juice and cheerio, which only parse Seerr AI's own emails. They ask for 7, which has no fix; 8 is ESM-only, which Node.js 26 loads from CommonJS, and every email template comes out the same |
| `domutils` `4.1.2` | [GHSA-42h4-gpjh-8xhf](https://github.com/advisories/GHSA-42h4-gpjh-8xhf) and four more on deeply nested documents | Through email-templates, which only reads Seerr AI's own emails. Its packages ask for 2 and 3, which have no fix; 4 leaves out six small checks they call, which a patch puts back (below), and every email comes out the same |
| `node-schedule>cron-parser` `5.10.7` | [GHSA-r9w7-75q6-r884](https://github.com/advisories/GHSA-r9w7-75q6-r884) | Reads every job's schedule. node-schedule asks for 4, which has no fix, and is patched for 5's names (below) |
| `ip-address >=10.7.4` | The ip-address advisories up to 10.7.0 (subnet checks across address families, leading-zero octets) | A direct dependency, and through express-rate-limit |

`compression` is a direct dependency, held at 1.8.2 for
[CVE-2026-87776](https://github.com/advisories/GHSA-vc2v-76pw-4v95). Some advisories are knowingly
left: only deepmerge's, below.

deepmerge has no fixed release for
[CVE-2026-93753](https://github.com/advisories/GHSA-gcqx-w48m-w2h4) (a `__proto__` key in what is
merged sets the result's prototype). Seerr AI patches it instead
(`patches/`, applied by pnpm on install): 4.3.1, which email templates use
through html-to-text, and 2.2.1, which Formik uses, both skip that key. The
audit can't see a patch, so the advisory is listed in `auditConfig` as
handled. Drop the patch and that line once deepmerge releases a fix.

domutils is patched (`patches/domutils@4.1.2.patch`) to export domhandler's
`isTag`, `hasChildren` and four like them again, as 3 did: css-select and
cheerio call them there, and without them no email is sent. Drop it once
email-templates' packages use domutils 4.
node-schedule is patched too (`patches/node-schedule@2.1.2.patch`): it
calls cron-parser 5 by its new names. It also tells a repeating job
from a one-time one by its schedule's class: node-schedule looks at a field
cron-parser 5 hides, and without this every job runs only once. Schedules run at the same times as with
4; only a list that names a value twice (`1,1,2`) is now refused. Drop the
patch and the override once node-schedule moves to cron-parser 5.

express-openapi-validator is patched
(`patches/express-openapi-validator@5.6.2.patch`) for speed only: each route's
matcher is made once instead of for every request, and the document's paths are
left out of a route's schema unless something in it points to them, which made
each route's first request slow. 5.9 does both, but rewrites much of the
checking; drop the patch when moving to it.

TypeORM is 1.1, patched too (`patches/typeorm@1.1.4.patch`): its Postgres
query runner runs one query at a time on its connection
(`whenClientIdle`, streams included). pg 8.19 deprecates queueing a query on
a busy connection (pg 9 refuses it). TypeORM 1 runs most of a query runner's
queries one after another (typeorm#12421), but its query runner still sends
each straight to the connection, so the patch keeps any left from queueing.
Port the patch when TypeORM is updated. TypeORM 1 has no `sqlite` driver:
SQLite goes through better-sqlite3 (`type: 'better-sqlite3'`), on the same
`config/db/db.sqlite3` file, with WAL as before; its unique-violation error
code is `SQLITE_CONSTRAINT_UNIQUE` (`server/utils/isUniqueViolation.ts`).
TypeORM 1 also throws on a `null` or `undefined` value in find and write
criteria; `server/datasource.ts` sets `invalidWhereValuesBehavior` to
`ignore` for both, as 0.3 behaved, so use `IsNull()` to match NULL.

better-sqlite3 has no install script: its package carries prebuilt binaries
for x64 and arm64, which local installs use. The Dockerfile instead compiles
it from the SQLite source in the package (`node-gyp rebuild --force_build=1`
against the image's Node.js headers) and deletes the prebuilt binaries, so the
image only holds what it built. Other platforms build it the same way
(docs/getting-started/buildfromsource.mdx).

The Node.js version is pinned by digest in the Dockerfiles;
2.0.1 moved it to 22.23.4 for the October 2026 security release, and it is
then Node.js 24 LTS (24.23.0), and is now Node.js 26 LTS (26.15.1, Alpine
3.25: 26.15.0 for its December 2026 security fixes, 26.15.1 for a critical
one in `JSON.parse`, CVE-2026-143945), with `engines` at `^26.15.1`,
so CI runs on 26 too. Node.js 26 comes
without corepack, so the Dockerfile installs pnpm with npm at the version
`packageManager` names.

pnpm is 12. From pnpm 11, its settings (`overrides`, `patchedDependencies`,
`auditConfig`, and `allowBuilds`, which replaced `onlyBuiltDependencies`) are
read from `pnpm-workspace.yaml`, not from `package.json`. `allowBuilds` also
lists the two packages whose install scripts stay blocked (`@scarf/scarf`,
install telemetry, and `unrs-resolver`, a fallback for a prebuilt binary).

TypeScript is 6.0, the newest that typescript-eslint, ts-node and Next.js can
use: TypeScript 7 has no JavaScript API yet. The configs drop `baseUrl` and
`downlevelIteration`, which 7 removes; the server compiles to CommonJS with
`moduleResolution: bundler`, which TypeScript 6 allows, so packages that are
ES modules only (the proxy agents, web-push 4) resolve, and Node.js 26 loads
them with `require()`. web-push goes through
`server/lib/notifications/pushService.ts`, as an ES module's exports can't be
stubbed in tests.

## Layout of the fork's own code

| Path | What |
|---|---|
| `server/routes/list/` | lists, items, import — split by concern |
| `server/lib/list*.ts` | access rules, activity notifications, watch sync |
| `server/lib/notificationReconciler.ts` | dedup and catch-up delivery |
| `server/lib/requestDispatch.ts` | marking undispatchable requests failed |
| `server/lib/watched.ts` | what each person has watched (media server history plus optional public Trakt history), cached in memory for 30 minutes, served stale while it refreshes, never throws; used by Suggested for You, Pick for the Room and AI Search |
| `server/lib/requestServers.ts` | which Radarr, Sonarr or Lidarr a request goes to, and why it has none (`serverIssue` on a pending or failed request) |
| `server/constants/lists.ts`, `src/constants/lists.ts` | tuning knobs |
| `src/components/MediaLists/` | list UI |
| `src/hooks/useListDetail.ts`, `useMediaMarkers.ts` | list data and poster badges |
| `public/sw.js` | service worker |
| `server/lib/mediaServers.ts` | which media servers are connected, their settings, ids and clients |
| `src/utils/mediaServerAccounts.ts`, `src/utils/playLinks.ts` | people's server accounts, and which play link to offer them |
| `server/lib/oidc.ts`, `server/routes/oidc.ts` | single sign-on: talking to providers, the correlation cookie, finding or making the account |
| `server/lib/ai/` | AI: providers, limit and cache, credit, each feature's prompt |
| `src/components/Ai/`, `src/components/AiChat/` | AI panels and the AI button |
| `server/api/musicbrainz/`, `server/api/servarr/lidarr.ts` | MusicBrainz (its one shared queue) and Lidarr |
| `server/lib/music/`, `server/lib/scanners/music/` | music: matching albums, availability, completing requests; the music scans |
| `src/components/Music/` | music pages, cards, request cards and the artist's manage panel |
| `server/lib/quality/`, `server/routes/settings/quality.ts` | quality profiles: presets, TRaSH Guides, building and applying them, What it does, step-down |
| `src/components/Settings/SettingsQuality/` | the Quality settings page, its preview and What it does |
| `server/api/silo/` | the Silo client: the only code that builds Silo URLs or reads Silo's JSON (`client.ts`), the hand-written part of Silo's contract it reads (`types.ts`), and the API version gate (`compat.ts`) |
| `server/lib/silo.ts`, `siloConnect.ts`, `siloAccounts.ts`, `siloUserImport.ts`, `siloAvailability.ts` | Silo's settings and client with the saved key, connecting (key or administrator sign-in, scope probes, a different Silo at the same address), sign-in and device codes, user import, availability |
| `server/lib/siloHistory.ts`, `server/lib/watchHistory/silo.ts` | Seerr AI's copy of Silo's play history (`silo_play`) and the watch source that reads it |
| `server/lib/scanners/silo/` | Silo's full and recently added scans, and its episode list (`silo_episode`) |
| `server/lib/libraryAccess/silo.ts` | Silo library sharing (needs the `admin:users` scope) |
| `server/lib/secrets.ts`, `server/lib/settings/secretFields.ts`, `server/lib/storedSecrets.ts` | encrypting stored secrets: keys and AES-256-GCM, which settings are secrets, and the startup pass over the database columns ([guide](./seerr-ai/install.md#encrypting-stored-secrets)) |
| `server/test/fakeSilo.ts` | an in-process stand-in Silo for tests: scopes (403), cursor paging and its 200 limit, account tags (If-Match), sign-in and device codes |

## Deliberate decisions

Do not undo these without reading why first — each was tried the other way.

- **No app shell caching.** Caching HTML caused a reload loop, a stale-build
  stall and a blank list card. Static assets, images and discover data are
  still cached.
- **No custom SWR cache provider.** A bounded LRU provider silently broke
  `mutate` in fifteen components, because the global `mutate` addresses swr's
  default cache and a provider takes the app out of it.
- **Roulette and list sections only offer watchable titles.** A partially
  available series counts; something still downloading does not.
- **Quality profiles are never pushed on their own.** A server is Not
  managed until an admin turns it on, and nothing is sent until they press
  Apply after a preview; TRaSH Guides updates wait unless Apply updates
  automatically is on. Only what Seerr AI created (named `Seerr AI · …`)
  is changed, apart from the default delay profile, which the preview marks
  as shared. Titles move onto its profiles only when the admin picks it.
- **Import never adds without review.** Automatic title matching gets things
  wrong, and silently adding the wrong film is worse than no feature.
- **Passkeys belong to the Application URL.** With it set (Settings →
  General), passkeys work only at that address and no Host header is trusted;
  a passkey made there cannot be used from a LAN IP. Changing the URL's host
  strands every passkey, so people sign in with a media server (or a
  password) once and add a new one.
- **Several media servers, one of each kind.** Plex, Jellyfin and Emby can
  be connected at once (Settings → Media Servers), at most one of each.
  `main.mediaServerType` is kept and means the primary server: the one
  whose links fill `mediaUrl`, `iOSPlexUrl` and `tautulliUrl` exactly as
  before, for API readers; `playLinks` has every server's. Every other
  question about servers goes through `server/lib/mediaServers.ts`, not
  `mediaServerType`. Emby has its own settings and columns rather than
  sharing Jellyfin's, so both can be connected. Accounts are matched only
  by each server's own id, never by email across servers: an email match
  let a Plex account take over the owner's account on a Jellyfin-first
  install. A new account whose email or name is taken is refused, not
  merged. Plex is reached through the owner's Plex token, so the owner
  links Plex to connect it. Episodes are counted per server, so a season
  split across two servers shows as partly available; that is a known
  limitation, told to admins in the guide.
- **Silo is reached only through `server/api/silo/`, behind an API version
  gate.** Silo (pre-release; its API v2 is fixed from Silo 1.0) is the
  fourth kind. Nothing outside `server/api/silo/` builds a Silo URL or
  parses Silo's JSON. `compat.ts` checks `api_major === 2` from the public
  `/system/info` on connect, in Health and at the start of every scan and
  history read; another major stops Silo's scans and history without
  touching availability, and leaves the other servers running. The
  contract digest is kept and a change is logged once. The key needs only
  `admin:monitor:read` and `libraries:read`; `admin:users` (library sharing,
  switching an account off) and `admin:catalog:paths` (Match Check, Match
  Watch) are optional and probed at connect (`optionalScopes`), and the
  features needing them leave Silo out with a plain note when they're
  missing. Silo's account ids are small numbers reused by a rebuilt server,
  so sign-in, codes and links check `/system/identity` against the saved
  `serverId` (cached a minute), and connecting a different Silo asks first
  (`confirmReset`) and then forgets everything of the old one. Silo's play
  history is copied into `silo_play` (its mark, `historyCopiedTo`, moves only
  when a read finishes) rather than read live; plays are never pruned for
  age, only when Silo no longer has them. `MediaServerType.SILO` and
  `UserType.SILO` are 5, after `NOT_CONFIGURED = 4` and `EMBY = 4`, so stored
  values never shift. Silo's own Seerr plugin uses `/api/v1/request`, which
  stays unchanged; `seerr-api.yml` changes for Silo are additive only.
- **Pages pick a play link for the viewer.** A title's page shows Play on
  each server; badges, request cards and issues show one, on a server the
  viewer has an account on (the primary one first), else the first that
  has it (`pickPlayLink` in `src/utils/playLinks.ts`). Notifications link
  to Seerr's own page, which is the same for everyone.
- **GitHub Actions: checks and images.** `ci.yml` and `real-clients.yml`
  check every push and pull request to `dev` and `main` (see Tests).
  `release.yml` builds and publishes the image for an `ai-v*` tag,
  `:preview-<name>` for a `preview-<name>` tag, and `:develop` when run by
  hand from `dev` (pushes to `dev` publish nothing; run by hand from any
  other branch it builds `:preview-<branch>`), so Seerr AI can be installed
  like Seerr, on its own. It builds the way upstream does: amd64 and arm64
  (the platforms upstream ships) each on their own runner, arm64 on
  GitHub's arm64 runner rather than under emulation, pushed by digest and
  joined into one multi-arch image; to GHCR, and to Docker Hub only when
  the `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` secrets are set (as
  `<username>/seerr-ai`, or the `DOCKERHUB_IMAGE` repository variable);
  signed with cosign (keyless) with a CycloneDX SBOM attestation from
  Trivy, both verified before a release is published. Unlike upstream,
  every image is signed, not only releases, and the version comes from the
  tag (written into `package.json` for the build), not a release commit.
  The `ai-` prefix keeps releases apart from Seerr's own `v1.0.0`…`v3.x`
  tags, which arrive whenever Seerr is fetched as `upstream`; never
  `git push --tags`, which would send those too. It builds only when asked,
  and doesn't run the tests itself: they are `ci.yml`'s. An `ai-v*` tag is
  built only once its commit is on `main` and has a passing `ci.yml` run
  (the gate job waits for one still going); previews and runs by hand
  aren't held to that. For a release, that check runs in the `release`
  environment, so the owner can require one approval there before anything
  is built or published.
  Upstream's other workflows (docs, issue triage, Helm, its weekly Trivy
  scan to code scanning, Discord notices, `create-tag`) and its Helm chart
  aren't carried. Anyone can still build their own image with `build.sh`.
- **Update checks are against this repository.** `server/constants/project.ts`
  names it; Settings → About and the update check read its releases and
  commits. Change it if the repository is renamed. Both pick the latest
  release with `server/utils/releases.ts`: never a draft, a pre-release
  only for an install running one, matched to the version by its tag.
- **Two branches: `dev` and `main`.** Work and patches go onto `dev`, which
  a self-built server runs. `main` only moves for a release, fast-forwarded
  to `dev`, then tagged `ai-v…`. Releases are named by date
  (`ai-v2026.11.28`, `ai-v2026.11.28.1` for a second that day; up to 2.5.0
  they were 1.2.3 style), and `releases.ts` compares them as numbers itself,
  not with `semver`, which takes neither four parts nor knows a date beats
  2.5.0. A release build checks for newer releases;
  any other build (version `develop-<commit>`) checks `dev`'s commits,
  matching the short hash build.sh uses as well as the full one.
- **A notice waits its turn.** Banners and pop-ups that ask something go
  through `NoticeQueue`, one at a time, most important first. A new one must
  report there rather than render on its own, or two will stack again.
- **The server compresses; the proxy passes it through.** Seerr sends
  brotli (gzip for older clients) for everything, API JSON included, which
  Nginx Proxy Manager never compressed. Hashed assets are immutable for a
  year; the service worker and `sw-precache.json` are never cached.
- **Per-person data is never shared between sign-ins.** The service worker
  empties its Discover cache whenever a sign-in or sign-out passes through
  it, and whenever a page load (`X-Seerr-User`) shows the signed-in person
  is not the one the rows belong to. Anything a device remembers for a
  person (a snoozed prompt) is keyed by their id.
- **Deleting a Plex user keeps them deleted.** The account's Plex id is
  recorded (`RemovedPlexAccount`) so the automatic import does not bring it
  back. Importing it by hand, or the person signing in with Plex while new
  Plex sign-ins are on, still does.
- **AI sends as little as it can.** Each feature sends a short instruction,
  titles as "Name (year)" and list positions rather than records, asks for
  compact JSON, and caps the answer. Thinking models are asked for their
  lowest effort, learned per model from their first refusal. Answers are
  cached, and a repeat costs nothing and does not count.
- **The AI key only goes where it was saved for.** It is never sent back to a
  browser, and changing the provider or address needs it typed again, so
  it cannot be sent to a server it was not meant for.
- **An AI answer is paid for before it is asked.** The daily limit is taken
  in one conditional update, so requests made together cannot run past it,
  and handed back when nothing usable came of it.
- **AI credit is worked out, not read.** Neither provider lets a program
  read an account's balance, so Settings → AI shows the balance an admin
  last entered less what has been spent since: from the provider's own
  spending report when an admin key is saved (the whole account, counted in
  whole UTC days), otherwise estimated from the tokens Seerr's own requests
  used (`ai_spend`) at prices the admin enters. The admin key is write-only
  like the API key, and a new provider starts the balance and key afresh.
  When the provider says the account is out of credit, that is shown there
  and to the person asking, and clears on the next answer.
- **Picks only include people who share a watch list with you.** What
  someone watches is otherwise only theirs and admins' to see. Admins can
  include anyone. People appear to the model as Viewer1, Viewer2.
- **AI never acts.** Every answer is text or titles found through TMDB.
  AI Search can set up putting titles on a list or requesting them, but only
  opens a window the person confirms, with every title shown and each one
  able to be left out; requests then follow the usual rules, one at a time.
  A model that gets something wrong can only mislead, never change anything.
- **Music is kept by artist, with albums as its parts.** An artist is a
  `Media` row (`mediaType` music, `tmdbId` 0, the MusicBrainz id in
  `foreignId`, the name in `foreignTitle`); each album is a `MusicAlbum`,
  as a season is a `Season`; a request is a `MediaRequest` holding
  `AlbumRequest`s. Lidarr keeps folders, profiles and tags on the artist,
  so one request for a whole discography is one approval and one set of
  choices; one row per album (as SeerrNG does) made a discography a pile
  of approvals fighting over the same artist. Requests, approvals, quotas,
  watchers and notifications came for free. Albums are completed and
  announced by the music scans (`lib/music/completion`), not the save
  hooks: they change through `update()`, which the hooks never see, and an
  artist's status says nothing about which albums one request asked for.
  For the same reason an artist becoming available never approves a
  pending music request. Lidarr is only ever told to monitor and search:
  `albumsToMonitor` unmonitors everything else, so it is used only for an
  artist being added, and an artist Lidarr has keeps its own settings.
- **Film and series code only ever sees films and series.** Everything that
  goes through titles in bulk (availability sync, Health, catch-up,
  watch history, Recently Added, the AI) is scoped with `VIDEO_MEDIA_TYPES`,
  and `server/lib/musicScope.test.ts` fails if a music row reaches any of
  it. Music's `tmdbId` of 0 never goes into a table keyed by `tmdbId`
  (Blocklist, MediaDeletion, Watchlist, list items): an artist's history
  is kept by `foreignId`, and clearing an artist records no deletion.
- **Permissions are a bigint.** Auto-Approve Music is 2^31, past what an
  integer column holds and past JavaScript's 32-bit `&`. `user.permissions`
  is a bigint read back as a number, and `hasPermission` uses arithmetic,
  not bitwise operators. Bit 0 and 2^29 were the only free ones below.
- **One MusicBrainz line for the whole server.** MusicBrainz allows one
  request a second from an address, and limits per instance of the client
  (upstream's way) let several run at once. Every request goes through one
  queue, people on a page ahead of scans; someone who would wait too long
  is told it is busy instead. Answers are kept in the database too, so a
  restart asks nothing again. Health judges MusicBrainz from how that
  queue has fared rather than spending a request on a check. A mirror
  (Settings → Music) is not limited.
- **Single sign-on finds people by provider account only.** A provider
  (Settings → Users → Single Sign-On) signs someone in only through a
  link of the provider's id and its own id for them (`sub`, in
  `oidc_link`), made at the issuer the provider still has (a `sub` only
  means someone at the issuer that gave it, so changing the issuer URL
  leaves old links unusable; links from before issuers were recorded take
  the current one when used, or the old one when it changes), never by
  email: some providers let anyone put any email
  on an account, and an email match is how a Plex account could once take
  over the owner's. A new person is refused, unless the provider lets new
  people sign up; then they get an account, with the provider's email
  only when it is verified and nobody here has it, else a stand-in that
  isn't an email. An email someone here already has is refused with the
  usual "sign in and link it" message. A provider's id is made from its
  name once and never reused, even after it is removed, so its old links
  can never start matching another provider's people. Starting and
  finishing are pages the browser goes to, not calls: the callback is a
  link from the provider's site, so the state, PKCE verifier, nonce and
  return path ride in a signed, httpOnly, SameSite=Lax cookie (Strict
  would not come back), cleared on use. The callback answers with a page
  that moves on rather than a redirect, so CSRF protection's Strict
  cookies are sent with the page it lands on. Everything is built
  from the Application URL, never the request's Host. A provider sign-in
  is proof enough on its own (no `maySignIn`), and signing out ends only
  Seerr's session. A provider's rules for who may sign in
  (`requiredClaims`, upstream's idea, kept as `{ claim, value? }` and read
  from upstream's space-separated string too) are checked in the callback
  before anything else happens, so signing in, a new account and linking
  are all refused alike; they fail closed: a rule that can't be read, or
  userinfo that can't be, lets nobody in. Failed callbacks count toward
  the sign-in limit only with a genuine correlation cookie for that
  provider, so made-up callbacks can't lock out an address.
- **Enable Proxy Support trusts only known proxies.** With it on, Express
  takes `req.ip` through a connecting hop on loopback, link-local, private
  or `100.64.0.0/10` (Tailscale) addresses (`LOCAL_PROXIES` in
  `server/utils/trustedProxies.ts`), further hops only on loopback, plus
  Cloudflare's published ranges with **Trust Cloudflare** and any listed
  under **Also Trust These Proxies** at any hop (`proxyTrust`); never every
  hop: with every hop trusted the address is whatever the sender wrote
  first in X-Forwarded-For, and the sign-in limits count by address. A
  local address a proxy passes on is a visitor's, not another proxy's.
- **Network settings apply when saved.** `applyNetworkSettings`
  (`server/lib/networkSettings.ts`) runs at startup and after each save:
  proxy trust is swapped behind Express's `trust proxy` function
  (`liveProxyTrust`), the DNS cache is started, stopped or restarted with
  Node's own lookups put back, and the outbound proxy's agents are replaced,
  the old ones finishing their requests. CSRF protection (`csrfWhileOn`) and
  the *arr API timeout read the setting on each request. A page opened
  before CSRF protection came on is refused its next change once; the
  client fetches a token and sends it again (`src/utils/csrfRetry.ts`).
- **Sign-in limits count an attempt when it starts.** `SignInLimiter.take`
  checks and counts in one step before anything is awaited; outcomes that
  aren't failures are given back (`refund`, or `clear` on success). Password, Jellyfin/Emby and
  reset-email limits also cap one account from all addresses together
  (50 in 15 minutes, `capAccount`). Expired counts are pruned oldest first,
  and the counts kept are capped.
- **Personal API keys act as their owner, and only through the header.**
  Keys (`sai_…`, `server/lib/personalApiKeys.ts`) are stored as hashes,
  checked against the owner's current permissions on every request (and
  their right to sign in every few minutes), and never take `X-API-User`. A request with an
  `X-Api-Key` header never uses the session cookie, so a wrong key is a
  401 even from a signed-in browser, and CSRF protection skips such
  requests (`server/middleware/csrf.ts`): another site can't make a
  browser send that header. A key can't make keys.
- **Admins can remove someone's passkeys, not add or rename them.** For a
  lost device. The owner's and other admins' passkeys are the owner's to
  manage, as with passwords.
