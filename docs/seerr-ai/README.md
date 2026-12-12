# Seerr AI guide

Seerr AI is a fork of [Seerr](https://github.com/seerr-team/seerr). These pages cover what it adds. For what Seerr already did (setting up a media server, Radarr, Sonarr, users), see [docs.seerr.dev](https://docs.seerr.dev).

## For everyone

- **[Your account](./account.md)**: passkeys, linked accounts, API keys, notifications, turning features off for yourself.
- **[Themes](./themes.md)**: light or dark, accent colours, seasonal themes, theme files.
- **[Requests and downloads](./requests-and-downloads.md)**: when a request should arrive, what each status means, failed requests, single episodes, anime.
- **[Discover and lists](./discover-and-lists.md)**: your home page and menu, the Anime page, leaving out streaming services, coming back where you were, sorting search results and your watchlist, watch lists and playlists, the calendar.
- **[Music](./music.md)**: finding and requesting albums and songs, and the charts.
- **[Plex, Jellyfin, Emby and Silo together](./media-servers.md)**: Play on each server, linking your accounts. Silo support is new.
- **[Single sign-on](./single-sign-on.md)**: signing in with Authentik, Google and the like.
- **[AI](./ai.md)**: AI Search, Pick for the Room, Catch Me Up.
- **[Subtitles and fixing problems](./subtitles-and-autofix.md)**: subtitles from Bazarr, and problems fixed from a report.
- **[Reporting with Siri](./siri.md)**: "Fix this show" while something is playing.

## For admins

- **[Installing and updating](./install.md)**: the image, updates, backups, trying a beta, post-quantum HTTPS, [encrypting stored secrets](./install.md#encrypting-stored-secrets).
- **[Plex, Jellyfin, Emby and Silo together](./media-servers.md#for-admins)**: connecting servers (Silo's API key and its scopes), the primary one, library sharing, showing people only what their libraries hold, removing one.
- **[Single sign-on](./single-sign-on.md#setting-it-up-admins)**: adding providers, sign-ups, who can sign in.
- **[Music](./music.md#setting-it-up-admins)**: Lidarr, music libraries, limits.
- **[Backfill and the admin agent](./backfill-and-agent.md)**: getting what Sonarr, Radarr and Lidarr can't find.
- **[Quality profiles](./quality.md)**: Radarr and Sonarr profiles from Seerr AI's presets or TRaSH Guides, with your adjustments, and what each does.
- **[Download Check](./download-check.md)**: fakes, wrong titles and stuck imports, sorted out.
- **[Keeping it healthy](./health.md)**: the Health page, alerts, Match Check and fixing Plex matches, Anime Check.
- **[Notifications](../using-seerr/notifications/)**: each notification service and its settings.
- **[Configuration reference](./configuration.md)**: every setting the fork adds, its default, the jobs and the feature switches.

In the app, **Settings → How It Works** gives admins the same overview on one page.

## Turning things off

Almost everything here is optional. Admins turn a feature off for everyone in **Settings → Features** (music in **Settings → Music**); anyone can turn one off for themselves in **Profile → Settings → Features**. Off means off on the server too. The [list of switches](./configuration.md#feature-switches) has them all.

## At a glance

| | |
|---|---|
| **Themes** | Light or dark, accent colours, dark backgrounds, seasonal themes, theme files, custom CSS. |
| **Several media servers** | Plex, Jellyfin, Emby and Silo (new) at once: available on any, sign in with any, Play on each; who has each library, changed for everyone at once. |
| **Music** | Albums, whole discographies or single songs through Lidarr, a song taken from its album when it was never a single; playlists brought in from Spotify or Apple Music; Top Songs, Trending, Top Albums and Top Artists from Apple Music's charts; rows of your own. |
| **Single sign-on** | Authentik, Authelia, Keycloak, Pocket ID, Google or any OpenID Connect provider. |
| **Passkeys and API keys** | Sign in without a password; personal keys for apps and scripts. |
| **Status that says why** | Waiting on a delay profile, queued, stalled, unpacking, importing, adding to Plex; live progress from six download clients. |
| **Arrival estimates** | "Digital release expected 3 Nov", or time left while downloading. |
| **Failed requests** | Say why, with Retry and Edit. |
| **Backfill and the admin agent** | Find what Sonarr, Radarr and Lidarr can't; nothing changes without approval. |
| **Quality profiles** | Radarr and Sonarr profiles from Seerr AI or TRaSH Guides, per server, with what each does in plain words; off until you apply. |
| **Health and Match Check** | Every service checked, alerts when something breaks, wrong matches caught and, on Plex, fixed. |
| **AI** | Claude, OpenAI or your own model: search for films, series and music, group picks, recaps, fixes for problems you describe, log explanations. |
| **Your home page** | Hide rows, arrange your menu (each item's ⋯ button), Suggested for You, Anime, leave out streaming services. |
| **Lists** | Shared watch lists with "up next" per series, activity, import, whole collections, Roulette; playlists from a Spotify or Apple Music link, their songs requested within each person's limit. |
| **Series and anime** | Request one episode; get new seasons as soon as they're announced; one rule for what's anime. |
| **Subtitles** | See, replace or transcribe subtitles through Bazarr, with what Bazarr is doing shown as it works. |
| **Maintainerr** | "Deleting in N days" badges, a Deleting Soon row and Keep. |
| **Notifications** | Bursts gathered into one, missed ones caught up, decline reasons, Approve and Decline on ntfy, Telegram and Seerr AI's own Discord bot, Backfill, Health and Wrong Match. |
