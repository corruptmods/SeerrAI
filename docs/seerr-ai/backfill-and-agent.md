# Backfill and the admin agent

[← Seerr AI guide](./README.md)

Sonarr and Radarr search their indexers and give up quietly when nothing matches their rules: an episode missing from a season, a show listed under another name, a pack they won't take because one file is wrong. Backfill picks up from there. Admins only.

## What Backfill does

1. Every 6 hours (the **Backfill Scan** job) it finds series and movies that Sonarr or Radarr searched for and didn't grab, once their last search is older than **Stuck after** (24 hours by default).
   - A new episode or film is left to Sonarr or Radarr for **Hours a new episode or film is left to Sonarr or Radarr once it’s out** (12 by default; 0 doesn't wait), however recently it was requested, so the *arr's own feeds get the first go. An episode counts from when it airs, a film from the release its Minimum Availability waits for (in cinemas, or digital or physical). Backfill and the admin agent count it as missing only after that.
   - Radarr counts a film as out only once it has a cinema, digital or physical release date. A film made for TV often has none, so Radarr never searches for it; Backfill and the admin agent go by TMDB's date for it instead (its TV, digital or physical release, else, for a released TV movie or a film TMDB has no typed dates for, its release date; a film only shown at festivals doesn't count), after the same wait, and the film's Backfill page says so.
   - With **Search right after Sonarr, Radarr or Lidarr finds nothing** on (off to start), a title requested in the last 3 days doesn't wait: about 20 minutes after Sonarr's or Radarr's own search comes up empty, with nothing in their queue, Backfill searches it (looked at every 15 minutes). An album counts once its request is 20 minutes old with nothing in Lidarr's queue, since Lidarr doesn't say when it searched. Each title is searched this way once; after that it waits its turn like the rest.
2. It searches again, a few titles per scan (requested titles first), with what **Search with** in Settings → Backfill says:
   - **Prowlarr**: Prowlarr itself, under every name the title goes by, and for the seasons missing most ("Show S03"). Missing specials, and episodes the scene numbers another way, are also searched for by their titles. This finds the most for stuck titles: packs under other names, and releases Sonarr or Radarr can't read.
   - **Sonarr, Radarr and Lidarr**: the title's own *arr runs its interactive search by the title's ids, across its own indexers. A season missing more than 2 episodes is searched as a season, which returns its packs; one missing 1 or 2, episode by episode; specials one by one. At most 4 searches per series, the seasons missing most first. A film or an album is one search. No Prowlarr is needed.
   - **Both**: both, with each release kept once (by its hash, or its name and size); if one side fails, what the other found is still used and the problem shown on the title's page.

   Releases found through an *arr are opened, judged and downloaded exactly as Prowlarr's: what the *arr said about them (its rejections, which episode it mapped) isn't used, since Backfill reads every file itself. An *arr's search marks what it searched as searched; Backfill notes when its own searches (and the admin agent's) ran, from before the first is asked, so **Sonarr last searched** on the Backfill page still shows the *arr's own search, not Backfill's, even for a scan that reads it mid-search. A release skipped from one source isn't offered again when the other finds it (matched by its hash, or its name and size).

   When a source stops answering during a scan or **Search All**: one whose every search failed for 3 titles in a row while another still answered is left out for the rest of that run, and the titles searched after say so; once every source used has failed for 3 titles in a row (a *arr that can't even be read counts), the run stops.
3. It opens the likeliest packs (reading the torrent or NZB, without downloading it) and asks Sonarr or Radarr how they would import each file and whether it meets the quality profile. A file whose name carries another episode's title than its number is taken as the episode its title is (**By title**), and one Sonarr won't read that way is turned down; a file named only by its title, as specials often are, is placed by it too.
4. It offers the packs that fill what is missing, with a score and a plan for each file, and sends a **Backfill** notification; tap it to review Torrents with seeders come first. One its indexer says nobody seeds is listed after them and never approved by itself, and a torrent whose swarm has never had all of what's wanted is given up within its first hour, since an indexer's count of seeders is often old.
5. When a pack is approved, it downloads only the chosen files to its own category, imports them through Sonarr or Radarr, and cleans up. Torrents aren't seeded afterwards.

**Size limits**: each file is checked against Sonarr's or Radarr's size limits for its quality (the profile's own in Sonarr v5, otherwise Settings → Quality in Sonarr or Radarr), by the title's runtime, a file of several episodes allowed that many times one's. A pack outside them is passed over when another within them is found. When none is, the best is offered with what is outside, for you to approve or skip; it is never approved automatically or taken to replace a failed download. The admin agent asks for your approval the same way before a grab outside the limits. What it waits on is listed in Backfill's **Awaiting approval** card with the packs, and sent as a **Backfill** notification.

Approval can be **Missing episodes only** (recommended), or **Missing and upgrades**, which replaces files on disk and asks you to type the title's name to confirm.

**Lower quality**: sometimes files are left out only because they're below the title's quality profile in Sonarr, Radarr or Lidarr (the quality or score is too low). The plan then says so, and **Add … of lower quality** adds them, if lower quality is better than nothing. On a pack turned down for that reason alone, it's **Download … of lower quality**. Sonarr, Radarr or Lidarr may swap them for a better copy later. It isn't offered when files were turned down for any other reason, such as size, and Backfill and the admin agent never do it on their own.

### Music

With music set up, Backfill follows albums too: those someone requested that Lidarr lists as missing (**Music too** in Settings → Backfill turns this off). Lidarr lists an artist's other albums as missing too, so those are left alone, unless you start a search for one yourself.

- Lidarr doesn't say when it last searched for an album, so an album counts as stuck once its release date, the day its artist was added, and its approved request are all older than **Stuck after**, and nothing for it is in Lidarr's queue.
- Prowlarr is searched under "Artist Album" and the album's name, in its audio categories; Lidarr, by the album.
- Each file of a release is matched to a track by its title, or by its number when the release has one file per track. Lidarr imports into one edition of an album: the one already on disk, or, for an album with nothing yet, the edition most of the files are from.
- Approval is **Missing tracks only** or **Missing and upgrades**, as for series.
- An album's page shows admins its Backfill box, and the Backfill button there starts a search. **Start search…** lists the albums Lidarr monitors too; type the album or the artist.

### Setting it up

**Settings → Backfill**:

- **Searching**: **Search with** Prowlarr, Sonarr, Radarr and Lidarr, or both (see above). Prowlarr finds more for stuck titles; the *arrs search by their own ids and say what each release is; both does both and uses more of your indexers' daily searches. Prowlarr's address and API key are set in **Settings → Services**; it is needed only when the choice includes it. Servers from before this setting keep Prowlarr if it was set up, and otherwise search the *arrs; new servers start on the *arrs.
- **Downloads**: the client for torrent packs (qBittorrent, Transmission, Deluge or rTorrent) and for Usenet packs (SABnzbd or NZBGet), from **Settings → Services → Download Clients**, and the **category** Backfill uses, kept apart so Sonarr, Radarr and Lidarr don't import on their own.
- **When a title is stuck**: hours since the last search, movies too, music too, and whether files below the cutoff count as gaps (packs that fill gaps still show their upgrades either way).
- **Approval**: approve some packs automatically (only ones that fill what is missing and replace nothing on disk, score at least 700 and are at most 25 GB, by default), and **Replace failed downloads** (on by default): when a download fails or stalls, the next good pack is taken, searching again if need be until none is left; anything outside the limits waits for you. After 6 failed downloads for a title in a day (**Failed downloads per title in a day**, under Advanced), the next is left for you. Episodes, films and tracks that Sonarr, Radarr or Lidarr got in the meantime are left out of the import and marked **Already there**.
- **Advanced**: titles per scan, days before searching again, specials, downloads at once, space to keep free, when to give up on a stalled torrent (also when nobody sharing it has had a complete copy for that long, so it can't finish), and on one too slow (by default, one that would take more than 72 hours at its speed over the last four; time paused, queued or "checking" doesn't count; either is then replaced or offered like a failed one), how long to keep history (removed by the nightly **Database Maintenance** job, with the packs it came from), and the agent's limits. The defaults suit most servers.

### The Backfill pages

- **Backfill** in the sidebar: what is stuck, packs found, ignored and complete, with a search box. **Scan now**, **Start search…** and **Search All Stuck**.
  - **Start search…** searches one title now; Prowlarr, when searched, is always searched under the title and the aliases Sonarr or Radarr has, plus any names you add.
  - **Search All Stuck** searches every stuck title once, one query per title to every indexer, with a pause between titles. Titles Sonarr or Radarr searched today are included; ones Backfill searched in the last day aren't. Packs that pass auto-approve start downloading as they're found.
- **A title's Backfill page**: what is missing and why Sonarr or Radarr didn't get it (often their own search passed a release over because it couldn't match its title), each pack found with its file plan, approve or skip, history, Ignore, and **Get it with AI**.
- **Approving a pack**: only the chosen files download; the torrent client skips the rest, and a Usenet job is removed from the client afterwards. **Include the files the AI placed** adds files whose names didn't say which episode they are: the AI matched them and Sonarr agreed; check them under **Show files** first. If the pack was approved, skipped or dropped while the window was open, it says so instead.
- **A download's page**: progress, pause, resume or end. A failed one says what became of it, linked: **Replaced by #66**, **Backfill is searching for another release**, **The admin agent is looking for another release**, **Backfill offered the next pack**, or **Nothing else was found**. The title's list of downloads says the same under each failed one.
- **On a title's own page**, admins see a Backfill box with what is missing, packs waiting and downloads running.

### Usenet posts it can't open

A Usenet post packed in RAR archives, or with scrambled file names (only its PAR2 repair files named), can't be listed before it is downloaded. Backfill marks it as one it couldn't check. The admin agent can take such a post whole when its name is exactly the movie, one missing episode, or two to four in a row that are all missing (many children's shows are posted two episodes to a file). Once the Usenet client has it, its one video is imported as all of them, or, when there is a video for each, each as its own.

### When an indexer limits you

Many indexers allow only so many searches or downloads a day, then answer "too many requests" until they reset. Backfill doesn't count that as a failure:

- The download stays queued, saying when it will try again ("Tabula Rasa has reached its download limit; trying again at 5:10 PM").
- It waits as long as the indexer says, or 15 minutes, then 30, an hour and so on, at most 6 hours between tries. Other downloads from that indexer wait too; other indexers carry on. Waits survive a restart.
- When Prowlarr is at its own search limit, a search stops at the first name and says so.
- Searches through Sonarr, Radarr or Lidarr spend their indexers' searches too, so they are held to the same limits, one per *arr server: one that answers "too many requests" isn't asked again by Backfill until it has had time to reset.
- After a day, Backfill gives up on that download; the pack stays on the title's page to approve by hand later, and the notification says so.

A download that can't start for another reason (a refused API key, a client not answering) is tried each minute, ten times. After any download fails to start, Backfill won't take that pack by itself for a day: it waits on the title's page, with the reason.

A download's activity counts repeats ("tried 9 times, last at 3:53 PM"), puts known problems in plain words ("SABnzbd did not answer"), and says who approved it: an admin (with "(API key)" if through the API), "AI agent", or Backfill itself. The exact error is in the server log.

### What each download client does

Backfill adds a pack with only the chosen files picked, follows it, has Sonarr or Radarr import them, and removes the download with what is left of it. Every client does that; what differs:

| Client | Category | Magnet links | Removing |
|---|---|---|---|
| qBittorrent | A category | Stop by themselves once their file list is in | With its files, unless another torrent shares them |
| Transmission | A label (3.0 and newer) | Held at 1 KB/s until the files are chosen, seconds later | With its files, unless another torrent shares them |
| Deluge | A label, when the Label plugin is on | Held at 1 KiB/s until the files are chosen, seconds later | With its files, unless another torrent shares them |
| rTorrent / ruTorrent | ruTorrent's label | Watched every few seconds until the files are chosen | Its files deleted one by one, then empty folders, through rTorrent's `execute` command |
| SABnzbd | A category | | With its files |
| NZBGet (16 and newer) | A category | | From the queue with what it downloaded, or from the history; the finished folder's leftovers (an .nfo, a sample) stay, as the videos were moved out by the import |

A download is kept when some of its files didn't import, or when a job fails with all its files in, so they can be imported by hand. Two weeks after the job finished, Backfill removes it the same way, unless a running job or song fetch is using it.

Without a category or label, a magnet link Backfill was reading when Seerr AI stopped is not cleared away by it. The Health page says when a client is missing something Backfill uses.

### The Internet Archive

**Settings → Backfill → Internet Archive** (off by default). When Backfill's search finds nothing usable for a title, it can also look on the Internet Archive (archive.org), where people upload old films, TV episodes, concert recordings and albums. Each kind has its own switch: **Movies**, **TV episodes** and **Music** (music only while Backfill does music).

**Nothing from archive.org downloads by itself.** Whatever it finds waits on the title's Backfill page until an admin presses **Download**, even with **Approve some packs automatically** on. Before you approve, the pack shows:

- **archive.org** as its source, linking to the item's page;
- the item's **licence** (linked when it is on creativecommons.org, rightsstatements.org or archive.org, shown as text otherwise, "None given" when there is none) and any rights statement, so you can decide whether you may download it;
- its **collections**;
- how sure the match is (**High** or **Medium**) and **why it's this title**: for example "Year matches (1931)", "IMDb id matches (tt0000000)" or "Runs 72 min (Radarr: 72 min)";
- the resolution and format of the files it would take.

Matching is strict, and anything unsure is left out rather than offered:

- **Films**: the title must match, the year be within one (a year in the title, "Glasswing (1931)", counts before the item's date, which is often when it was uploaded: a date that disagrees is not taken as its year), the IMDb or TMDB id agree when the item gives one, and the video's running time be within 5 minutes (or 8%) of Radarr's. An id the uploader gave can stand in for one of title, year or running time, never more, as trailers and clips carry the film's id too; a find whose running time wasn't checked is never **High**. With no year at all, the exact title and a running time within 3 minutes will do, at **Medium**. Trailers, clips, samples, reels, featurettes and other extras are never taken. A wrong year or running time is shown as turned down, with the reason; an item about something else isn't shown at all.
- **TV episodes**: the item's title must be the series' name (what comes before its season or episode, so "Lost in Space" is not "Lost"), the name and only general words ("Lost: The Complete First Season", "Lost (TV Series 2004)"), or the name and one episode's exact title. Each file must name a missing episode (S01E02, 1x02, its air date or its exact title) and run within 5 minutes (or a quarter) of an episode's length; files numbered for another series are left out. An item holding a whole season offers only the episodes you're missing; a file holding two episodes is left out. A find is **High** only when every file is numbered and its length checked.
- **Music**: the album and artist must match, and the item's tracks are matched to the album's by number, title and length; tracks the album doesn't have are left out. A find is **High** only when every track is matched and every length compared. FLAC is preferred, then the highest-bitrate MP3; live recordings in the etree collection are searched too. Only missing tracks are taken.

Search results are screened by their title, year, ids and artist before any item is opened, so the right one is reached even when talk shows and clips come first; those that agree on most, then the most downloaded, are opened first.

**Quality** is judged from the picture size archive.org gives, never better than it is: HD sizes as web releases at their resolution, standard definition (400 to 576 lines) as the lowest standard-definition quality above SDTV (DVD in Radarr, WEBRip-480p in Sonarr), fewer lines as SDTV, and Unknown when archive.org gives no size, so a low-resolution find doesn't stop Radarr or Sonarr upgrading later. If your quality profile doesn't allow it, the pack shows as turned down by the profile, and you can still download it with **Download … of lower quality**.

Items that can't be downloaded freely are skipped: lending-library and print-disabled items, stream-only items, items with restricted access, and files the uploader marked private.

**How it downloads**: through archive.org's own torrent for the item, which the Internet Archive seeds from its servers, so it needs Backfill's torrent client (qBittorrent, Transmission or Deluge; not rTorrent, which can't download from web seeds). Only the chosen files are downloaded, then imported by Radarr, Sonarr or Lidarr as usual, so no extra path mappings are needed beyond the ones Backfill already uses. Searches are spaced out and slow down when archive.org asks; if it stays busy or out of reach, it is left alone for 30 minutes and Backfill carries on without it. They send only a generic "Seerr AI" user agent, nothing about you or your server. The server log says what was searched, which items were checked and why each was taken or passed over.

The admin agent can search archive.org too (below), only while this setting is on, and only with your approval.

## The admin agent

An AI with tools that looks further when Backfill finds nothing usable for a requested title. It needs AI set up, with **Admin Agent** on.

**It can:** read why Sonarr, Radarr and Lidarr turned releases down; find a title and see what it has; run Sonarr's, Radarr's or Lidarr's own search; search Prowlarr with any words (only when Backfill searches with Prowlarr and it is set up; otherwise it uses the *arrs' search alone); list a release's files and check its language; download what is missing; relink a file that holds two episodes; ask you a question; stop its own download; request a title that isn't in the library yet; fix, replace or transcribe the subtitles of a movie, an episode, a season or a whole series (through Auto-fix and Bazarr, with nothing to approve).

**The Internet Archive**, while it's on for that kind of title ([above](#the-internet-archive)): the agent can search archive.org for a film, the missing episodes or an album, and propose a find. The proposal shows the item's page, licence, collections and why it's the title, and nothing downloads until you approve it on the conversation's page.

**Albums**, while Backfill does music: it finds an album in Lidarr by its name or its artist, sees which tracks are missing, and searches Lidarr and Prowlarr's music. An album that isn't in Lidarr it finds on MusicBrainz, and requests when you ask it to. When it takes a release, Backfill matches the files to the album's tracks, as it does for its own finds, and only missing tracks are downloaded. To replace a track, or block a release group, it asks you first, as for films and series.

**It can't, on its own:** take a release the title's quality profile turns down (see [Only in lower quality](#only-in-lower-quality)); fetch an episode or film out more recently than that wait; replace or touch a file already on disk; download a language other than English or the title's original language; go past its size or daily limits.

- **On its own** (on by default; **Let the AI step in** in Settings → Backfill): when Backfill finds nothing for a requested title, or someone reports a title missing and Sonarr, Radarr and Backfill find nothing. Once per title; after that Sonarr, Radarr and Backfill keep searching without it. [Catch New Episodes](#catch-new-episodes), if on, can also hand it a show's new episodes, each time some are missing.
- **When asked:** from **Backfill → Agent**, or **Get it with AI** on a title's Backfill page.
- **While it looks**, the title's request card, the requests list and its Backfill box show **AI searching** in place of the status. For admins it opens the conversation, which links back to the title's page.
- **Limits** (Settings → Backfill → Advanced): 12 runs a day on its own, 10 downloads a day, 40 GB at most, 30 steps per go (searches run at once count as one), carrying on by itself with a fresh go up to 3 times, as long as its last go started a download. Clearing or deleting conversations doesn't give a day's runs or downloads back. A change waiting for your approval, a replaced season being followed, and looking again after a failed download (below) aren't runs of its own: they don't count towards the 12, and don't keep it from looking into a title someone reports.
- **Standing instructions**: what it should always do, in your words ("always check it's English before downloading", "prefer Usenet", "nothing under 720p for new shows").
- **When the AI service is down** (unreachable, busy or too slow), it tries the same step again after 15 seconds, then 30, 1, 2 and 4 minutes; a failed try costs nothing. Still down after that, the conversation stops with the reason and is picked up again by itself once the service answers, checked every 5 minutes (without spending anything) for up to a day. Replying to it tries again at once.
- **While it works**, you can tell it something ("that's the wrong show", "skip the specials"): it reads it before its next step. **Stop** stops it before its next step; downloads it already started carry on, and replying later picks up where it was.
- **Episode numbering**: releases often number episodes their own way (a special counted as episode 1, or the scene's seasons, which Sonarr goes by for some series). The agent goes by each episode's title: search results say which library episode each release is, a file whose title is another episode is never taken for this one, and a release named by the library's numbers is taken when its title agrees, even if Sonarr reads it as another episode.
- **Asked for everything missing**, it doesn't stop while there are missing episodes it never searched for: it's told which, once, and looks for each. Specials are searched for by the show's name and their titles first.
- **It remembers each title**: its searches and what they found, the releases it started, those that failed and those it turned down for being in another language. The next conversation about the title is told, so it doesn't repeat searches that found nothing or take what failed. Kept as long as Backfill waits before searching a title again.
- Every conversation is kept, step by step, with what it cost; you can reply to it or answer its questions. Finished ones are removed after 30 days; ones waiting for your answer are kept. **Clear finished** removes them now, except those whose downloads are still going, and never touches what they downloaded.

What it does shows in each title's history and in Backfill notifications.

### When a download it started fails

Backfill first takes a good pack it already found for the same episodes. If there's none, the agent gets the failure in the same conversation ("Download #63 failed … Find another release for S06E03; do not pick the same release or group again") and looks again, with the same say as before: a missing episode is just downloaded, while replacing a file still on disk waits for you. A release that failed is never taken again for that title.

- If the conversation is busy or waiting on you, it hears once that go is over.
- It stops after three failed replacements for the same episodes in a day (**Failed downloads it replaces for a title in a day**, under Advanced), or when its daily downloads are used up, and sends a Backfill notification.
- It isn't left there: a day after it stopped, or once its daily downloads free up, it gets a later round in the same conversation, told of the download it gave up on. A title gets 2 later rounds a week; after that Backfill's own scans carry on. A title with nothing missing any more is left alone.
- If it finds nothing, you're told.
- With **Replace failed downloads** off, nothing is replaced: the next pack is offered to you.

### Only in lower quality

Some old shows and films only exist below what your quality profile takes, such as DVD under a 1080p profile. When the agent looks on its own and finds nothing better with Sonarr's or Radarr's search or Prowlarr's:

- **By default it asks.** Admins get a **Backfill** notification saying how many episodes it found and in what quality. Its conversation then has **Download all** and **Leave them**. What you take starts by itself, without using the AI again, and what the daily download limit holds back follows as the limit frees up.
- **With "Let it take lower quality for older titles" on** (Settings → Backfill, under **Let the AI step in**), it downloads them without asking, the rest following on later days.

Either way it only counts what came out over a year ago: newer titles may still get a proper release. It only fills what is missing, never replaces a file, and never takes cinema recordings, screeners, a release your custom formats score below the profile's minimum, or one outside the size limits. Sonarr and Radarr can swap them for better copies later, as far as the profile allows upgrades. What was found over two weeks ago is not started any more; ask the agent to look again.

An agent you ask yourself takes lower quality when nothing better exists, as before.

### Catch New Episodes

For newly aired episodes Sonarr doesn't grab by itself. Off to start: **Settings → Backfill → Catch New Episodes**.

When a new episode airs, Seerr asks Sonarr to search for it. If Sonarr refuses what it finds, or nothing has arrived after 12 hours, the AI fetches it.

1. **1 hour after it airs**, Seerr gets Sonarr's list of releases for the episode (as Interactive Search shows it, with the reasons for each refusal).
   - Sonarr accepts one: Sonarr grabs it, as if you'd clicked it in Interactive Search. No AI.
   - Releases exist but Sonarr refuses them all: the admin agent is handed the episode at once, told how many Sonarr refused and why ("Sonarr refused 4 releases (Not English)").
   - Nothing is out yet: it looks again at **3 hours** and **6 hours**.
2. **12 hours after it airs**, still missing: the agent is handed it anyway.
3. An episode already downloading (in Sonarr's queue, or a Backfill download) is left alone. Once it's in the library, it's done.

A show's new episodes go to the agent together, in one conversation that's told to get just those and leave the rest of the series alone. For those episodes the agent doesn't wait the hours it otherwise leaves a new episode to Sonarr, since Sonarr has had its turn. Unlike the agent's other automatic runs, it can look into the same show again for each new batch of episodes, within its daily runs. When it's busy or its runs for the day are used up, it's tried again 15 minutes later. If the agent doesn't get an episode, it tries again the next day, up to 3 times; after that Backfill's own scans keep looking.

When the agent finds an episode under another name (its original name, a fansub's spelling), that name is added to the show's **Search names** in Backfill, so Backfill searches for it too.

**Which shows**: **Requested shows** (the default; ones with a request that was approved, or has since completed), **All monitored shows**, or **Only shows ticked**. Each show's page has a **Catch new episodes** box for admins: **Follow Settings**, **On** or **Off**. It says what applies ("On: it was requested") and lists the episodes it's following, such as "S03E07: Sonarr refused 4 releases (quality) · AI fetching". **Off** always wins, even with **All monitored shows**.

**Timing** (under Advanced): the first check (1 hour), the checks after it (3 and 6 hours) and when the AI steps in (12 hours), all counted from when the episode aired. Episodes aired more than about a day and a half ago aren't taken on; they're Backfill's. Specials are left out. Each Sonarr search counts against the indexer limits Backfill keeps for Sonarr. It needs Backfill on, and Admin Agent for the AI part; without the agent, Sonarr's part still runs.

### Changes you approve

When you ask it to, the agent can also change what's already there. It never does any of these by itself: it works out exactly what would happen, shows you, and waits. Nothing changes until you press **Approve** on the conversation's page.

- **Replace a file** with a release it found (a better copy, or the right one). The old file stays, and keeps playing, until the new one has imported.
- **Replace a whole season, or several** ("season 6 is bad, replace it all", "fix all the episodes"): the card says what it will download and how many files go after, for example "Replace season 6 of Quiet Ravens: download … and then remove the 5 current files". Approved, the new release is grabbed first; only then are the old releases marked failed in Sonarr and the old files removed so the new ones import. If nothing can be grabbed, nothing is removed. Asked to replace or fix something, the agent never proposes deleting the files first; deleting is only offered when deleting is what you asked for. Asked to fix all of a series that isn't missing anything, it proposes replacing every season in one go; it also reads the open issues on the title, so it knows what was reported.
- **Search for a better release**: Radarr or Sonarr searches and takes one only if your quality profile prefers it. (This one just runs; it's what they'd do anyway.)
- **Block or unblock a release group** (see below).
- **Mark a download as failed**: it's removed from the download client and blocklisted, and Radarr or Sonarr looks for another.
- **Delete a title's files**: a movie's file, or a series' files (all, a season, or some episodes), and optionally stop them being downloaded again. If Radarr or Sonarr has no recycle bin set, the card says the file is gone for good, and Approve takes a second click.
- **Move a title to another quality profile**, and search again if you like.

Each change is checked again when you approve it. If things have moved on (a new file arrived, the download already finished), it's left alone and the agent tells you. You'll get a notification when something is waiting for you. Answering in the chat instead of approving drops the proposal; declining ends the conversation without changing anything.

Admins can ask for all of this from **AI Search** too ("this copy of The Driftwood is a cam, delete it and block the group"). AI Search hands it to the agent and links you to the conversation. Nobody else can, with one exception: anyone who can report issues can ask for a whole season to be replaced (see [Auto-fix](./subtitles-and-autofix.md#auto-fix)), and that waits here for an admin to approve or decline, like any other change. When Auto-fix finds no other release for a season, the agent looks further and can only propose replacing it.

### Blocked release groups

**Settings → Backfill → Blocked release groups.** Releases from a blocked group are never taken:

- Backfill and the agent pass over them.
- Radarr and Sonarr get a custom format called **Seerr AI: blocked release groups**. It matches the group by name (and in the release title, for torrents that only mention it there), and every quality profile scores it low enough that nothing carrying it can be grabbed.
- A file already in your library from a blocked group then counts as not good enough, so the next acceptable release replaces it, once it has imported.

Changes apply straight away. Seerr AI only ever touches that one format; your own custom formats are left as they are. If a server can't be reached, the list is still saved and you're told which server to check; it's brought in line the next time the list changes. Unblocking the last group removes the format.

