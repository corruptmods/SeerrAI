<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./public/logo_ai_dark.svg">
    <img src="./public/logo_ai_light.svg" alt="Seerr AI" width="400">
  </picture>
</p>

**Seerr AI** is a request manager for Plex, Jellyfin, Emby and Silo: people find films, series and music and ask for them, and it gets them through Radarr, Sonarr and Lidarr. It is a fork of [Seerr](https://github.com/seerr-team/seerr) and keeps everything Seerr does.

## Highlights

- **Bring in a playlist**: paste a Spotify or Apple Music share link and every song is found and requested, then kept up to date each day. Songs that were never a single are taken from their album, so you get the song, not the whole album; ones Lidarr can't get at all can come from Soulseek, straight into your music library.
- **AI Search and the admin agent**: describe a title or show a photo; report a problem in plain words and it gets fixed; an agent that finds what Sonarr, Radarr and Lidarr can't, with nothing changed until you approve.
- **Backfill and Download Check**: stuck titles and albums found through Prowlarr, and fake or wrong downloads turned away before they land.
- **Catch New Episodes**: when a new episode airs and Sonarr can't get it, the AI goes and finds it.
- **Plex, Jellyfin, Emby and Silo together**, with sign-in through any of them or single sign-on, and who has which library managed from one page.
- **Hide What You've Watched**: suggestions leave out what each person has already seen, on any server or on Trakt.
- **Quality profiles** for Radarr and Sonarr from Seerr AI's presets or TRaSH Guides, explained in plain words.
- **Status that says why**: what each download is doing, when it should arrive, live as it happens, for films, series and music alike.

## What it does

**Requests and discovery**
- Request films, series, single seasons or single episodes; get new seasons as they premiere. Each season shows how much of it is here.
- A request waits for a slow Radarr or Sonarr and tries again, instead of failing.
- Status that says what a download is doing and when it should arrive.
- A home page that opens with what's trending, one big title at a time, over rows each person arranges: Suggested for You, an Anime page, filters that can leave out streaming services.
- Hide What You've Watched: Suggested for You, Pick for the Room and AI suggestions leave out what you've seen, from your media server's watch history or your public Trakt profile.
- Trakt: import a public Trakt list, and have what you add to your Trakt watchlist requested for you.
- Shared lists with "up next" for each series, that take a film or a whole collection at once; a release calendar, Roulette.

**Media servers**
- Plex, Jellyfin, Emby and [Silo](./docs/seerr-ai/media-servers.md), any mix at once. Available on any counts; Play on each.
- Watch history from every server (Silo's kept in a local copy), and who's watching now.
- Library sharing: see who has each library on Plex, Jellyfin, Emby and Silo, and give or take one from everyone at once, with a preview first and Undo after.
- Match Check finds titles a server matched wrongly, nightly and as requests arrive, on every server, and puts them right in Plex: at the press of a button, or by itself if you turn that on. Every fix can be undone.

**Music**
- Playlist import from Spotify or Apple Music: each song matched on MusicBrainz and requested within your limit (or as one batch for an admin to approve), with where every song stands, Try again for those that couldn't be found or downloaded, and one notification for the whole playlist. It carries on in the background and after a restart.
- Request albums, a whole discography, or just one song (the radio edit or the club mix) through Lidarr; a song only on an album can be taken from it on its own.
- Recent Music Requests and Recently Added Music rows, with status that updates by itself.
- Top Songs, Trending Songs, Top Albums and Top Artists from Apple Music's charts, and rows of your own from the music you ask for.
- Backfill and the admin agent go after albums Lidarr couldn't find.

**Sign-in**
- Plex, Jellyfin, Emby, Silo (a password, or a code approved in Silo), a Seerr AI password, passkeys, or single sign-on (Authentik, Authelia, Keycloak, Pocket ID, Google).
- Personal API keys for apps and scripts.

**AI** (optional: Claude, OpenAI or a model on your own hardware)
- AI Search for films, series and music, from a description or a photo; Pick for the Room; spoiler-free Catch Me Up.
- Tell it what's wrong ("missing episodes", "no subtitles", "this album is missing songs") and it sets about fixing it. Siri can report what's playing.
- An admin agent that finds what Sonarr, Radarr and Lidarr can't, and changes nothing without approval.
- A model and an effort for each feature: a cheap one for small jobs, a stronger one where it counts, with only the efforts the chosen model takes on offer.

**Admin tools**
- Backfill: searches Prowlarr for stuck titles and albums, imports only what's missing, and replaces a torrent that can't finish.
- Catch New Episodes: asks Sonarr for each new episode as it airs, and hands it to the AI when Sonarr refuses what it finds or nothing arrives. For requested shows, every monitored show or the ones you pick.
- Download Check: catches fake and wrong downloads and stuck imports, and says why it turned each one down.
- Quality profiles for Radarr and Sonarr, from Seerr AI's presets or TRaSH Guides, with your own adjustments and a plain-words view of what each one takes. Off until you apply it.
- A Health page with alerts, and live progress from six download clients.
- Subtitles through Bazarr, transcribed with Whisper when none can be found, showing what Bazarr is doing as it works.
- Works with Radarr 7.

**Everywhere**
- Installs as an app on a phone, and comes back to the page you were on.
- Light and dark themes, accent colours and custom CSS; 40 languages.

Every extra can be turned off for everyone, or by each person for themselves.

## Screenshots

The library, the people and the music are made up. Film and series posters and details come from [TMDB](https://www.themoviedb.org); Seerr AI uses the TMDB API but is not endorsed or certified by TMDB.

| | |
|---|---|
| ![The AI panel over Discover: a request for something hopeful with beautiful scenery, answered with films and series to request](./docs/seerr-ai/screenshots/ai-search.jpg)<br>**AI**: describe a title, report a problem, or Pick for the Room | ![Backfill: stuck and missing counts, a download running, a pack awaiting approval and the admin agent's work](./docs/seerr-ai/screenshots/backfill.jpg)<br>**Backfill**: finds what Sonarr, Radarr and Lidarr can't |
| ![Discover: a big trending title at the top, then titles deleting soon and recently added](./docs/seerr-ai/screenshots/discover.jpg)<br>**Discover**: what's trending, then your own rows | ![Calendar: episodes and releases for today, tomorrow and the days ahead](./docs/seerr-ai/screenshots/calendar.jpg)<br>**Calendar**: what's coming, and what's already here |
| ![A film's page: available, Play on Plex, ratings, who asked for it and crew](./docs/seerr-ai/screenshots/title-page.jpg)<br>**A film's page**: where it stands and who asked | ![A series page: Catch new episodes, and seasons with how many episodes are here and how many are missing](./docs/seerr-ai/screenshots/series-page.jpg)<br>**A series page**: how much of each season you have |
| ![The Music page: your music requests and more from the artists you ask for](./docs/seerr-ai/screenshots/music.jpg)<br>**Music**: requested through Lidarr, with rows from what you ask for | ![On a phone: Discover, a series page, and the sign-in page with a password, Plex and a passkey](./docs/seerr-ai/screenshots/phones.jpg)<br>**On a phone**, installed as an app |
| ![Settings, Services: Radarr, Sonarr, Lidarr and the other connected apps, each with its status, and what can still be added](./docs/seerr-ai/screenshots/services.jpg)<br>**Services**: everything connected, and whether it answers | ![Settings, Media Servers: Plex and Jellyfin connected, Emby and Silo ready to connect, and library sharing below](./docs/seerr-ai/screenshots/media-servers.jpg)<br>**Media Servers**: Plex, Jellyfin, Emby and Silo, in any mix |
| ![Settings, Quality: two Radarr servers and a Sonarr server, and the presets for one of them](./docs/seerr-ai/screenshots/quality.jpg)<br>**Quality profiles**: presets from Seerr AI or TRaSH Guides, per server | ![What it does: a 1080p profile's goal, what it prefers and what it never takes, in plain words](./docs/seerr-ai/screenshots/quality-what-it-does.jpg)<br>**What it does**: every profile in plain words |
| ![Health: every connected service with how fast it answers, and one thing that needs attention](./docs/seerr-ai/screenshots/health.jpg)<br>**Health**: every service, and what needs attention | ![Profile, Settings, Appearance: mode, accent colour and a live preview](./docs/seerr-ai/screenshots/appearance.jpg)<br>**Appearance**: everyone picks their own look |

## Install

```yaml
services:
  seerr-ai:
    image: ghcr.io/corruptmods/seerr-ai:latest
    init: true
    environment:
      - TZ=America/New_York
    ports:
      - 5055:5055
    volumes:
      - ./config:/app/config
    restart: unless-stopped
```

Open port 5055 and follow the setup. Images are for amd64 and arm64. Releases are named by date (`:2026.11.28`); `:latest` is the newest release and `:develop` the work in progress; on Kubernetes, `helm install seerr-ai oci://ghcr.io/corruptmods/seerr-ai-chart`. It can also take over an existing Seerr database: back it up first. [Installing and updating](./docs/seerr-ai/install.md) covers PostgreSQL, updates and building it yourself.

## Documentation

- **[Seerr AI guide](./docs/seerr-ai/README.md)**: every feature, for people using it and for admins.
- **[What's new](./CHANGELOG.md)**: each release.
- **[Developer notes](./docs/FORK.md)**: building, testing and the fork's rules.
- **API**: [seerr-api.yml](./seerr-api.yml), also served at `/api-docs`.
- What Seerr already does: [docs.seerr.dev](https://docs.seerr.dev).

## Credits and licence

Seerr AI is built on [Seerr](https://github.com/seerr-team/seerr) and the Overseerr and Jellyseerr projects before it. It is released under the same [MIT licence](./LICENSE). Please report its problems [here](https://github.com/corruptmods/SeerrAI/issues), not to the Seerr project.
