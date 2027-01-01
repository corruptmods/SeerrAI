# Music

[← Seerr AI guide](./README.md)

Seerr AI takes requests for music too. Music goes through Lidarr, as films go through Radarr, and shows as here once your media server's music library has it.

Music appears once an admin adds Lidarr. Anyone who can request films and series can then request music.

## Finding music

- **Music** in the sidebar: new music, the charts (top songs, trending songs, top albums and top artists), and a search box for artists and albums. Above them, rows of your own, from the music you've asked for: **Your Music Requests**, **More from Your Artists** (their other albums and EPs) and **Artists Like Yours** (from ListenBrainz). Only your own requests count, and each row shows once there's something in it.
- **Search**: pick **Music** above the results for artists and albums. **All** keeps to films, series, collections and people, unless an admin adds music below them.
- **AI Search** finds albums and artists too: describe them, or send a photo of an album cover. Each is requested from its own tile.
- **Discover** gains **Recently Added Music**, **New Music**, **Top Songs**, **Trending Songs**, **Top Albums** and **Top Artists** rows. New Music comes from ListenBrainz; the rest from Apple Music's charts for your Discover region (the United States when none is set). Trending Songs are the chart's songs out in the last 30 days. Each chart entry is matched to MusicBrainz once, behind the scenes, so a chart fills in over a few minutes the first time. Recently Added Music includes albums with only some songs here, such as songs taken from an album.

Album and artist tiles say what they are (Album, EP, Single, Artist) and their status; hover or tap for the name, year and **Request**.

An artist's page lists their releases as albums, EPs and singles, with live albums, compilations and the rest folded away. An album's page has its tracks and a **Play on …** button for each server that has it.

Details come from MusicBrainz, which answers one request a second for each server. If a page would wait too long, it says MusicBrainz is busy and offers to try again.

A search shows up to 8 artists and 12 albums, the one you most likely mean first, and with **Song Requests** on, up to 8 songs by the artists it found.

## Requesting music

**A whole artist, or several albums:**

1. Open the artist and press **Request**.
2. Tick the releases you want. What starts ticked follows Lidarr's metadata profile; **All albums** (or **All EPs**, **All singles**) ticks a group.
3. Press **Request N Albums**.

**One album:** press **Request Album** on its page, or **Request** on its tile.

However many albums you tick, it's **one request**, approved once. Albums already here or already requested are left out. Various Artists compilations can't be requested (Lidarr can't add Various Artists).

While Lidarr downloads, the status shows how far along it is, then **Adding to Plex** (or Jellyfin, or Emby) until your library lists it. When every album in the request is here, you're told once, on your usual notification channels.

An artist shows **Partially Available** once any album is here, and **Available** once every album asked for (or monitored in Lidarr) is.

**One song** (once an admin turns on **Song Requests**): search for it and look under **Songs**, or press **Request Song** on a track of an album's page. Each version is listed and asked for on its own: the album take, the radio edit, a club mix, each with where it's from and its length. A song already asked for, or on an album that's here or on its way, says so instead. Songs take the same approval and limits as albums. Once approved, a song comes through a single or EP of the artist's that has that very version: Lidarr fetches it like any album, and the song is here once the single is (or once Lidarr has the song's own track, when only part of the single came). The rest of that single comes with it. If Lidarr takes an edition of the single without that version, the request fails and says so. When **Take Songs from Albums** is on and Lidarr's search for the single grabs nothing (older singles are seldom posted on their own), the song is taken from the artist's album with the same recording instead, straight away, and Lidarr stops looking for the single. A song on no album is looked for by Seerr AI itself, from the single, searched again after 1, 3, 6, 12 and 24 hours like an album. A song that's only on albums says **Only on albums**: request its album instead, unless an admin turns on **Take Songs from Albums**. Then the song is taken from the artist's album: Backfill finds a release of the album (Usenet or a torrent someone is sharing, whichever Lidarr's delay profile for the artist prefers, then the other, then a torrent nobody seems to share), downloads only the song's file where it can (when no release is named for the album: from a Soulseek sharer, when Soulseek is set up; else from a discography or collection of the artist's; and with Backfill's second opinion on, from a release it names as likely to hold the song: always only from a file named as the song), Lidarr imports just that track, into an edition of the album that has it (the album stays unmonitored, so Lidarr doesn't fetch the rest), and the download is removed. A song that's only on other artists' compilations, which Lidarr can't add, is imported as the same song on a release of the artist's own, when they have one in another recording: with Soulseek set up, Seerr AI looks there for a file as long as the song asked for (within 3 seconds), and Lidarr shows it under that release, so its credits can differ slightly. It is never put where Lidarr already has a file. Its request shows how far along it is. An album you have songs from shows **Partially Available**, and **Request More** asks for the rest of it.

Don't want music? Turn it off for yourself in **Profile → Settings → Features**.

## Songs Lidarr can't get

Lidarr only knows what MusicBrainz lists, and can't add Various Artists. A playlist song that runs into that goes through these in turn, and always ends up in the music library you have:

1. **Words starred out** ("Glass H****s"): found by the letters left, the artist and the length. When more than one of the artist's songs fits, none is guessed at.
2. **Only on other artists' compilations:** when the artist has the same song on a release of their own in another recording, a file as long as the playlist's song (within 3 seconds) is taken from Soulseek, and Lidarr imports it as that release's track. It shows under that release, so its credits can differ slightly. Where Lidarr already has a file, the song fails and says so. Needs Soulseek and **Take Songs from Albums**.
3. **Not on MusicBrainz, or nowhere for Lidarr to put it:** with **Save Other Songs Directly** on, Seerr AI downloads it from Soulseek by its length and saves it itself (below). Without it, the song stays under **Not found on MusicBrainz**, with **Add to MusicBrainz** when Deezer has it.

In the last case, a song nobody shares shows **Not found yet** and is looked for again after 1, 2 and 4 days, then every week. **Try again** looks right away.

### Letting Seerr AI save songs itself

Seerr AI normally never touches your media: Sonarr, Radarr and Lidarr do. For this it needs the music folder and slskd's downloads folder in its own container, **at the same paths Lidarr has them**, so there is nothing to fill in:

- the music folder is the default Lidarr's root folder (Settings → Services → Lidarr);
- the downloads folder is the one entered for Soulseek (Settings → Services → Soulseek).

If Lidarr's container has `/mnt/music:/music` and `/mnt/downloads/soulseek:/data/soulseek/complete`, give Seerr AI the same two lines:

```yaml
services:
  seerr-ai:
    volumes:
      - ./config:/app/config
      - /mnt/music:/music
      - /mnt/downloads/soulseek:/data/soulseek/complete
```

The container runs as user and group 1000 unless you changed it, and that user must be able to write to the music folder. `ls -ldn /mnt/music` shows the folder's user and group as numbers. If its group may write (`rwxrwx`), let Seerr AI join it rather than change the folder or the container's user:

```yaml
    group_add:
      - "3000" # the music folder's group
```

What Seerr AI adds gets that group too, so Lidarr can still manage it. The downloads folder is only read, so it can be mounted read-only (`:ro` at the end of its line). A path with spaces goes in quotes.

Then turn on **Settings → Music → Save Other Songs Directly**. It is saved only once Seerr AI can open both folders and write to the music folder; otherwise it says which one it can't use.

What it does, and doesn't:

- Songs are saved as `Artist/Album/Title`, in the artist's folder when there is one. Files are only added: one already there by that name is left as it is, and nothing is renamed, replaced or removed.
- The title, artist and album are written into the file, since media servers go by those. Its cover, year and genre are kept. Only FLAC and MP3 files are taken, and one that turns out not to be, or to be another length, is thrown away and another sharer tried.
- Plex is asked to look for new music right after. Jellyfin and Emby find it on their own schedule.
- Lidarr doesn't know these songs: it won't upgrade them, and may list them under **Unmapped Files**.
- There is no request for an admin to approve, so it is only for people whose music requests are approved automatically. Each song counts against their song (or music) limit.

## Setting it up (admins)

1. **Settings → Services → Lidarr**: add Lidarr with its address and API key, then the quality profile, metadata profile (which kinds of release Lidarr lists: albums, EPs, singles, live albums), root folder and tags new artists get. Make it the default; you can add more than one Lidarr. **Enable Scan** brings in what Lidarr already has, so those albums show as here.
2. **Music libraries**: tick them when connecting a server, or later under **Settings → Media Servers → Edit → Music Libraries** (press **Sync Libraries** if the list is empty). An album counts as here once any server's music library lists it. With none switched on anywhere, Lidarr's files decide.
3. **Settings → Music** (optional): **Include Music in All Search Results** (on once Lidarr is set up), and under **Where Music Comes From**: a **MusicBrainz Address** (your own mirror has no limit), a **Contact Email** (so MusicBrainz can reach you instead of slowing every Seerr AI down), **New and Popular Music** (the New Music and chart rows), **Match Songs with Deezer** (on; playlist songs are matched by their ISRC, and ones MusicBrainz lacks can be added to it; sends song titles and artists to Deezer), a **TheAudioDB API Key** for artist pictures (optional: its free key is used without one), **Most Albums in One Request** (100 to start), and **Song Requests** (on to start) with **Take Songs from Albums** (on; does nothing until Prowlarr, in Settings → Services, and Backfill's download client are set up) **Save Other Songs Directly** (off; see [Songs Lidarr can't get](#songs-lidarr-cant-get)) and a **Song Limit**. The page links to the rest of music's settings.
4. **Settings → Services → Soulseek** (optional): for songs taken from albums whose album or single isn't on your indexers, Seerr AI searches Soulseek through [slskd](https://github.com/slskd/slskd) (0.26 or newer), asks one sharer for only the song's file, and Lidarr imports it. **Add Soulseek** asks for slskd's address, an slskd API key with the ReadWrite role, and slskd's downloads folder as Lidarr sees it (give Lidarr the same folder slskd downloads to). It is tested, and saved only once Lidarr sees that folder; the tile's Delete disconnects it. Set `remote_file_management: true` in slskd's configuration (or `SLSKD_REMOTE_FILE_MANAGEMENT=true` in its environment) so Seerr AI can also remove each song's download folder, what came of a file it gave up on, and song folders left behind (Settings → Health says when it's off). It only ever removes its own, under `seerr-ai`, and the files it asked for. If slskd restarts during a download, the same sharer is asked again for what wasn't finished; while slskd is down, songs that only Soulseek might have wait and are looked for again every 30 minutes.

In Lidarr, turn on **Settings → Metadata → Write Audio Tags**: Jellyfin and Emby match albums by the MusicBrainz ids in the tags; without them, by folder name and then title and year.

With Backfill set up, it also follows albums Lidarr couldn't find, and the admin agent can look for them too ([how](./backfill-and-agent.md#music)).

### Who can ask, and how much

- **Request** covers music. For music only, give someone **Request Music** instead (Users → a person → Permissions).
- **Auto-Approve** covers music; **Auto-Approve Music** approves only music.
- Album limits work like season limits: **Global Album Request Limit** in **Settings → Users**, and a limit on each person. With **Over the limit** on, music past the limit waits for an admin too (see [Request limits](./requests-and-downloads.md#request-limits)).
- Each song counts as one album against that limit, unless **Settings → Music** gives songs a **Song Limit** of their own.

### What Lidarr is told

- **A new artist** is added with only the requested albums monitored, using the request's profile and folder.
- **An artist Lidarr has** keeps its own settings. Requested albums are monitored and searched for; nothing anyone else asked for is unmonitored.

Lidarr sometimes takes days to learn about a new album. Seerr AI keeps trying for a week, then marks the request failed with the reason; it can be retried.

### Keeping track

- **The Manage panel** (the cog on an artist's page) shows what Lidarr is downloading, every request (approve, decline, edit, delete), and the history. Admins also get **Open in Lidarr**, **Search Lidarr for Missing Albums** and **Clear Data** (removes Seerr AI's own record; Lidarr is left alone).
- **Health** checks Lidarr, lists albums Lidarr has that no server lists after a day, requested albums with no release after a week (with **Search now**), whether MusicBrainz is answering, and under **Soulseek** whether slskd lets finished downloads be removed and songs can be saved into the music library.
- **How Fast Songs Move** (Settings → Music) lists each limit songs are held to, beside how much of it is in use now: playlist songs matched 40 at a time until none are left (those that match nothing are tried again after 7 days), Lidarr single searches up to 3 a minute, album searches waiting 1, 3, 6, 12 and 24 hours after each that finds nothing, song downloads at once (Backfill's music limit), and Soulseek's 3 songs searched and 5 sharers tried. Songs Seerr AI saves itself are searched one a minute, 3 downloading at once.
- **Music Sync** runs every five minutes and a minute after Lidarr imports; **Music Full Scan** reads every music library and all of Lidarr nightly (03:40).
- **Webhooks** get `media_type` `music`, the artist's MusicBrainz id as `media_mbid`, the albums as `music_albums`, the songs as `music_songs`, and `media_tmdbid` 0.

### Turning it off

Switch **Music** off for everyone in **Settings → Music**: the Music page, music in search and on Discover, requests and the music settings go, and the server refuses music.

## Not for music yet

Pick for the Room, watch lists (music has playlists), Suggested for You, Who Watched, the blocklist, issues, the calendar, override rules and following an artist's new releases are for films and series only.
