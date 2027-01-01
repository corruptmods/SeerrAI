# What's new in Seerr AI

Newest first. The [guide](./docs/seerr-ai/README.md) explains each feature.

## 2027.1.1 (1 January 2027)

### Playlist songs that couldn't be had before

Far fewer playlist songs end as **Can't be requested** or **Not found**. What each kind does now ([guide](./docs/seerr-ai/music.md#songs-lidarr-cant-get)):

| The song | Before | Now |
| --- | --- | --- |
| Has words starred out ("Glass H****s") | Not found | Found by the letters left, the artist and the length |
| Is only on Various Artists compilations, and the artist has another recording of it on a release of their own | Can't be requested | Downloaded from Soulseek by its exact length, and imported by Lidarr as that release's track |
| Isn't on MusicBrainz, or has no release of the artist's own at all | Not found, or can't be requested | **New, off until you turn it on:** downloaded from Soulseek and saved into your music library by Seerr AI itself, with the right artist and title in the file |

All three go into the music library you have. Nothing in it is ever replaced.

**What to do after updating**

1. Have **Soulseek** set up (Settings → Services). The first kind needs nothing.
2. Set `remote_file_management: true` in slskd's configuration, or `SLSKD_REMOTE_FILE_MANAGEMENT=true` in its environment, so finished downloads can be removed.
3. For the last kind, give Seerr AI's container the music folder and slskd's downloads folder, at the same paths Lidarr uses ([how](./docs/seerr-ai/music.md#letting-seerr-ai-save-songs-itself)), then turn on **Settings → Music → Save Other Songs Directly**.
4. Press **Try again** on songs already listed as not found. Those refused for being only on compilations are asked for again by themselves.

### Added

- **Old shows that only exist in lower quality.** When the admin agent looks on its own and everything it finds for an older title is below the quality profile (an old show only on DVD, say), it no longer just leaves it: you get a notification, and **Download all** on its conversation starts what it found, as the daily limit allows. Turn on **Settings → Backfill → Let it take lower quality for older titles** to have it do so without asking. Only for what came out over a year ago, never cinema recordings or screeners, never over a file you have, and Sonarr and Radarr can still upgrade it.
- **More from its makers.** A series page has a row with what else its creators made, and a film's page what else its director (or, failing that, its writer) made. Titles of the page's own kind come first, and the arrow opens them all.
- **Its universe.** Where a film or series shares a universe with others, such as spin-offs by other people, its page has a row for that too, the best known first. TMDB only groups films, so this comes from Wikidata, which is sent the title's TMDB number and nothing else.
- **A home page row for a person.** Customize this page → **Add a row** → **By Creator, Director or Writer**: pick one or more people and give the row any name. New titles of theirs appear in it on their own.


### Changed

- **Windows and menus move better.** On a phone, windows slide up from the bottom and can be dragged back down to close, instead of appearing in the middle or from the side. Menus grow out of the button you press, frosted, with the page dimmed behind on a phone. On a computer, windows open and close more quickly and smoothly. A device set to reduce motion shows them without moving, and **Reduce see-through panels** keeps menus solid.
- A choice's description in a menu is no longer cut off.
- **Every page lines up** on phones, tablets and computers: titles keep the same distance from what is under them, buttons that belong together sit two to a row on a phone, and nothing is cut off at the edge. On a tablet, a profile's settings scroll to the tab that is open.
- **Lighter and faster.** After a restart the first page opens sooner, as checking each API request no longer goes through the whole API description. Posters already here aren't read again for every page. Cards still loading off the screen no longer keep animating, for smoother scrolling. The check for missed notifications, every two minutes, reads the database a few times instead of for each series request.

### Fixed

- **Play on Plex opens the Plex app on phones again**, now on Android too. New versions of the app use a different kind of link. Without the app, Android opens Plex's web page.
- An empty `settings.json`, left by a power cut or a full disk, is no longer replaced with the default settings. Seerr AI stops and says how to restore it, and now writes the file in a way that can't leave it empty.
- Sending a series request again no longer downloads seasons that had arrived and were deleted since. Those can be requested again.
- Two requests for one series at the same moment no longer undo each other's seasons in Sonarr.
- Declining a film request no longer shows the film as not requested while someone else's request for it is open.
- A 4K copy added next to a film or series Plex already has is seen by the recently added scan, not only by the nightly one.
- A page of results TMDB keeps failing on no longer stops Movies, Series and other lists from loading further.
- **Song downloads are cleaned up fully.** One that couldn't be removed, say because the download client or slskd didn't answer, is tried again each hour instead of staying for good. With slskd, the part that came of a given-up file and song folders left from before go too. **Settings → Health** says when slskd isn't set to allow it (`remote_file_management`).
- **Nothing on the page moves while a window opens or closes.** The Request button dropped over the one below it until the window had gone, and the title and its buttons shifted when a request's status appeared. This covers every window.
- **The request window opens at its full height,** with the quality profile and folder in place instead of "Loading". A window that does change size glides to it, and closing sets off gently.
- A window no longer vanishes in a single frame when it closes on a busy or slower phone.
- A poster TMDB sends without saying it is a picture is shown, instead of staying blank ("Not an image (no type)" in the log).
- Security update: tar 8.2.3 (a build tool's dependency).
- Security update: js-yaml 4.3.3, which reads Seerr AI's own API description at start.
- What you pick in the request window is no longer put back when its choices are read again.
- An issue with a long file name in it no longer makes the whole page scroll sideways on a phone.
- The buttons of a window with three choices fit on a phone.
- After the last episode of a season is imported, a series no longer reads **Partially Available** while your media server is still listing it: it shows **Adding to Plex** (or Jellyfin or Emby), and Seerr AI looks again each minute until the episode itself is there, not just the series.
- A season whose files are all in but not all listed yet says **Waiting for Plex** instead of **All here**, so it no longer disagrees with the top of the page.
- A request that is done shows **Available**, not **Downloading**, while Sonarr or Radarr fetches a better or second copy of something already there. The title's page still shows the download.

## 2026.12.27.1 (27 December 2026)

### Added

- **Thinking Room** (Settings → AI): how much a model may think before each answer. Automatic, the default, gives more when it runs out; a set amount limits the cost.
- **The admin agent takes Usenet posts of two to four episodes** packed in archives (S01E27-E28), when all of them are missing. Many children's shows are only posted in pairs, and it had to turn those down.

### Changed

- **A thinking model that runs out of room** is asked again with more, up to twice, and gets that room from then on, instead of stopping with "used up its answer length thinking". The admin agent did so on long jobs. What the thinking cost is now counted under Usage too.
- **Told to skip the specials,** the admin agent no longer goes back to look for them at the end.
- **Settings → Services** checks each service once when it opens, instead of again for every kind of service.
- **Notify Me** and the request buttons beside Play on a series or movie page show one label on a wide screen. The short and the long one showed together, both cut off.

## 2026.12.27 (27 December 2026)

### Security

- **Update soon.** Seerr AI now runs on Node.js 26.15.1, which fixes a critical flaw (CVE-2026-143945): anyone who can reach a server on Node.js 26, up to 26.15.0, could crash it, or possibly run code on it, without signing in.
- Next.js 16.5.3, with the security fixes of 16.5.2.

### Added

- **Whole seasons fixed in one go.** Report a Video or Audio problem on a whole season or on All Seasons, or ask for "all the seasons" or "seasons 1, 2 and 3" in AI Search, with Siri or from the admin agent, and every one is replaced, one season after another. The old files go only once new ones are grabbed. Reports from anyone but an admin wait for one approval that covers them all.
- **Replies on an issue are acted on:** "replace them all", "S02E05" or "try again" does it, and an admin can reply "yes" to approve what is waiting. Files are only replaced for a reply that says that and nothing else, so talking with whoever reported it changes nothing; "all except season 2" is asked about, and a report that calls some seasons fine waits for an admin. Before, the automatic fix asked which episode was broken but didn't read the answer.

### Changed

- **The admin agent** knows that "fix all the episodes" of a series that isn't missing any means replacing the files that are there, and reads the open issues on the title.
- **Going back to a page you opened from a link** shows it at once, and a movie or series page no longer goes blank after closing Manage when it had been open for half an hour. The home page's Request window keeps to the title you pressed while the list behind it changes. Covers that failed to load while the connection was gone show again once it is back.
- **Settings → Services** checks a service again after you change it, so a corrected API key shows as connected straight away.
- **Remove and find another** on a Backfill download always removes the old one, and for anyone but an admin follows Settings → Backfill on replacing failed downloads.
- **The report form** shows which kind of problem is chosen from the start. It began on Video without showing it.
- **Settings → AI** shows **Usage** near the top: the balance left, what was spent, the tokens used and a line for each model. They were at the bottom, with the tokens folded away under Prices. When the spending can't be read it says so, with Retry; before, the section disappeared. A model last used before this month, but since you entered your balance, is listed under Prices too: "Some models have no price" could show with none to fill in.
- **OpenAI's spending report** (with an admin key) is read whole again. More than a month of it failed with "The page token is invalid", and the estimate was shown instead.
- **Music pages open like the others.** The Music page shows its rows together and in place, nothing moves down or away once it shows, and going back to it shows it at once. A row with nothing in it, such as Your Music Requests for someone who hasn't asked for any, never shows, not even while it loads.
- **Album and artist pages** open with the cover, name and status from the card you pressed, with tracks and albums read alongside, instead of a spinner on an empty page.
- **Series and movie pages on a wide screen:** the buttons are now exactly as wide as the boxes under them, in two even rows, so everything on the right lines up. The ratings, Requested by and Catch new episodes line up with the rest too.
- **Top songs, trending, top albums and top artists** are read and matched soon after Seerr AI starts, and kept up to date, so the first visit after a restart no longer finds those rows empty. New releases, covers and artists' pictures are ready beforehand too.

## 2026.12.23 (23 December 2026)

### Added

- **Catch New Episodes** (Settings → Backfill, off to start): when a new episode airs, Seerr asks Sonarr to search for it. If Sonarr refuses what it finds, or nothing has arrived after 12 hours, the AI fetches it. Sonarr's own picks are grabbed by Sonarr; when nothing is out yet, it looks again at 3 and 6 hours. It covers requested shows, all monitored shows or only shows you tick, and each show's page has a **Catch new episodes** box to turn it on or off for that show (off always wins), with a line for each episode it's following. A name the AI finds an episode under is added to the show's search names. The timing can be changed under Advanced.

### Changed

- **The home page has a new look:** a big trending title at the top, with Request and Details, that fades to the next every few seconds, with a small timer, and can be swiped; the days left and Keep on each title in Deleting Soon; a progress bar on requests that are downloading; and slimmer genre, studio and network rows. Every row is still there.
- **Customize this page**, at the bottom of the home page, replaces the pencil: a list of the rows with a switch each, for your own page. The big title can be switched off there too, and it stays still for anyone whose device asks for less motion. Admins arrange the page for everyone in the same list.
- **Series and movie pages have a new look:** the main buttons in view and the others, named, in a ⋯ menu; each season shows how much of it you have, such as "12 of 24", "5 missing" or "3 to come", with Request on those you haven't asked for; and a shorter side panel, with the rest under "Show more details". On a phone the buttons take two even rows.
- **Settings have a new look:** every page is now made of short cards and rows, the pages are grouped in a menu at the side, and what is seldom changed sits in rows that open. Nothing was removed.
- **Settings → Services** lists what is connected, with whether each one answers, and what can still be added. Settings → Notifications and Media Servers do the same.
- **Permissions** have levels: Can request, Trusted, Manager and Admin. Pick one, then change any single permission below it, in a table for requesting and short lists for the rest.
- **The Users list** shows each person's level, requests and sign-in on one row, and works on a phone.
- **Settings → Jobs & Cache** groups the jobs with when each runs next. All service answers can be cleared at once, and the cached images too.
- **Settings → Backfill** says which field is wrong and what it accepts.
- **Slow Radarr or Sonarr:** a request no longer fails because Radarr or Sonarr took too long to answer. Seerr AI checks whether the title was added after all, and otherwise tries again after 15 seconds, 1 minute and 3 minutes, also after a restart. It fails at once only when the server says no, and the title's history says why. The same goes when TMDB does not answer while a request is being prepared, and the reason in a title's history now says what Radarr or Sonarr actually answered.
- **Pages open faster, and nothing moves once they show.** The home page arrives with its rows in place, Deleting Soon included, and the first rows start loading straight away. Rows, requests, watchlists and profiles come with their posters instead of asking for each title. Movies, Series and the other lists read every page your screen shows together. An empty row never shows, not even while it loads, and neither does one you turned off. In the installed app, the launch logo stays a moment longer (at most 0.7 seconds) so the page behind it opens complete.
- **Going back to a page shows it at once,** with its posters, instead of loading tiles again or showing grey cards, and no longer waits for a slow service, such as Plex's watchlist. The latest is asked for as you press the link, and the page opens with it; if the server is slow, what was there is shown until the answer is in. An installed app left open reads its rows again when you come back to it.
- **Series and movie pages** open with the poster, title and backdrop from the card you pressed, and those of the titles on the home page have their large pictures ready beforehand.
- **Less work for the database**, on PostgreSQL and SQLite: the home page needs about a quarter of the queries it did, and the other pages about half.
- **Recent Requests** on the home page are all the same height, however long a title is.
- **Backfill downloads** have a Cancel download button (it was "End backfill"), on their own page, in the Running list and on the title's page, which can also look for another release. "Remove and find another" on such a download now does look for one; before, it only removed it. The download's page says when nobody is sharing it, and reads properly on a phone.
- **Notices**, such as the one to turn on notifications, wait for the next page you open instead of pushing the page down.
- **Download details**, shown when you tap a downloading title, are easier to read: the time left beside the status, the explanation on its own line, and no empty bar for one that hasn't started.
- Pages with many posters do less work: long lists no longer redraw every card when you scroll, and a card's request and blocklist windows are only set up when opened.
- The admin agent no longer gives up for good on a download after three failed replacements in a day, or when its daily downloads run out: a day later, or once its downloads free up, it gets another round in the same conversation (2 later rounds a week).
- How many failed downloads Backfill replaces for a title in a day (6), and how many the admin agent replaces (3), can now be set in Settings → Backfill → Advanced.
- Clearing or deleting the admin agent's conversations no longer gives it a new day's worth of runs and downloads, and a go that ended because the AI account couldn't be used no longer counts as its one go on its own for a title.
- When one Sonarr or Radarr server doesn't answer, the library sync carries on with the others instead of stopping. Nothing is reset while a server is unread.
- **Quality presets:** the format that avoids upscaled releases also knows the tags AI upscalers use (AIUS, AIUP, AIUPS), and "upscaler", "re-graded", "uprez" and "AI enhanced" or "AI remastered" in a name, following TRaSH Guides.

### Security

- Three packages with security advisories are updated: parse5 and domutils, which read Seerr AI's own emails when styling them, and cron-parser, which reads the job schedules.

### Fixed

- The "No match found" box, when requesting a series, now closes with the Escape key.
- **Settings pages:** a person's General page no longer counts as unsaved as soon as an admin opens it, jobs that aren't scheduled no longer say they ran decades ago, and the Metadata page has its own browser title.
- **Requests:** those made without changing the profile, folder or tags follow later changes to the server's defaults and the title's anime setting. Editing a request's seasons keeps the folder a request manager picked. A series can't be requested twice by double-clicking, season limits count what's left, and a collection carries on when one film fails. With TheTVDB as the metadata source, seasons only it lists can be requested. Recent Requests updates right after a request.
- **Availability:** series partly available keep their other seasons when availability is checked, and nothing is marked removed because Sonarr or a media server is down, briefly lists a show without seasons, or fails to open a title it still lists. An offline library keeps its titles for the full 7 days. With several Radarr or Sonarr servers, a title is linked to the server that has it.
- **Backfill** no longer skips films and episodes whose own name contains a word like "Menu", "Extras" or "Bonus", finds titles with very short names, and places anime numbered within a season, files holding two episodes and multi-disc albums correctly. It reads NZB files with special letters in their names, recognises .mov and .webm, and imports Usenet downloads when Sonarr or Radarr runs on Windows. The approval window counts only the files you'd take.
- **Admin agent:** it treats a season pack as one download, says which other episodes a file holds before deleting it, and Auto-fix never replaces a file with one from a blocked group. A quality profile change can be undone when one of the profiles was deleted since.
- **Music:** names in Japanese, Korean or Hindi, or made only of symbols, are matched correctly; an album whose title is part of its artist's name no longer gets another album; and an artist or album on more than one Lidarr is found on each. Taking an album off a request keeps it while someone's song request needs it. Going back to a music list returns to where you were.
- **Downloads:** paused NZBGet downloads show their real progress, SABnzbd and NZBGet downloads are no longer taken for missing as they finish, and Deluge's show again by themselves after it restarts.
- **Notifications:** long issue text no longer stops Discord, Slack and Telegram, Slack and Telegram arrive without a poster that can't be fetched, Gotify sends without a saved priority, and shared list activity and Plex sign-in reminders are sent by email. Telegram's Approve and Decline buttons say when something went wrong. The Discord bot reconnects by itself.
- **AI Search** keeps the titles it can read when the model gets one wrong, and says when TMDB didn't answer. When a bulk request stops partway, it says what was requested.
- **Settings:** unsaved choices in Quality, Backfill and Discord Bot no longer disappear when the page refreshes, pages that can't load say so, and failed saves of Radarr and Sonarr servers show an error. Import Silo Users opens again. Testing a server fills in its URL Base the first time. A job schedule that can't be read is refused and the job keeps its old one. Settings are no longer reset when settings.json can't be read at startup.
- **Blocklist:** Process Blocklisted Tags no longer undoes changes made while it runs, and keeps a title's requests and issues when no tag matches it any more.
- **Searching** people, requests, the blocklist, logs, keywords and studios works with spaces, apostrophes, brackets and other symbols.
- **Pages:** going back to a long list returns to the right place, a click outside a window closes it once, a person's page shows a film and a series that share a TMDB number, and lists and settings that can't be loaded say so instead of loading for ever. An expired password link says it has expired.
- **Health** lists every quality profile change and unreadable secret, and doesn't tell you twice about the same problem.
- **Emby as the main media server:** Seerr AI could fail to start after its first restart, asking for a Jellyfin API key.
- **Requests for single episodes** complete once those episodes are here, instead of waiting for the whole season, and the season's other episodes (or all of it) can be requested meanwhile. For a series Sonarr didn't have yet, only the episodes asked for are searched for and monitored; before, Sonarr could take the whole season.
- A series request approved after one of its seasons arrived no longer waits for that season to arrive again. Declining a request for a film that's here no longer marks the film as missing. "Do not search" on the default Sonarr is respected for requests that name no server, and removing such a request stops Sonarr monitoring what nobody else asked for.
- Films and series are sent to Radarr and Sonarr only once their approval is saved, so one that fails at once shows as failed.
- **After an import,** the recently added scan stops as soon as your media server lists the title. With the same Sonarr or Radarr added twice, or a series in 4K, it ran four times over every time, and the title could show as being added for up to 30 minutes.
- **Backfill:** a file Sonarr, Radarr or Lidarr got while a pack was downloading is no longer imported over it, and shows as **Already there**. A title no longer stays on **Downloading** or **Searching** with nothing going on, one that's ignored stays ignored, and a scan carries on when one server can't be read.
- **Season replacement:** Download Check no longer removes the downloads Auto-fix chose to replace a season with, and takes up again a download that only left the queue while Sonarr or Radarr restarted.
- **Songs:** a song deleted since can be requested and fetched again, and MusicBrainz not answering no longer fails a song that another album has. Retrying a failed playlist song tells the playlist's owner how it ended.
- **Notifications:** with Telegram, Pushover, Pushbullet and email, one recipient that can't be reached no longer keeps the others from being told. A Leaving Soon notice is sent later when TMDB doesn't answer, instead of never.
- **Discover:** a region chosen for discovery is used again on the home page and lists (they went by the streaming region), "All Regions" shows release dates for the server's region, and a search row for something with & or # in it works.
- The watchlist button on a film changes only when the change was saved.
- **Settings → Plex:** an address that doesn't answer is no longer kept in use after the save fails.
- Jellyfin and Emby series that only have a TVDB ID are found when TheTVDB is the metadata source.
- **Users** can be searched and sorted by their Silo name.

## 2026.12.18 (18 December 2026)

### Changed

- A playlist import no longer sends a notification for every song: its owner gets one **Playlist Update** once the playlist is done (nothing still being found, requested or on its way), saying how many songs are available, couldn't be downloaded or aren't on MusicBrainz. Songs added later, or approved later and then downloaded, are told the same way. Admins' notice of the songs that couldn't be downloaded comes at the same time.
- A playlist's first tile now shows how many of its requested songs are in your library ("120 of 154 requested", with a bar), instead of only how many were requested.
- Backfill's **Awaiting approval** card lists what the admin agent is waiting for you to approve, beside the packs, with a **Review** button that opens the proposal; its count includes them. Until now these showed only in the agent's list of runs, as **Needs your answer**.
- Pages start faster: in English, the app no longer downloads a 460 KB file of its own text before starting (the text is built in); scripts and styles are compressed once when Seerr AI is built, at the strongest setting, so they're smaller and the server no longer compresses them for every visit; and when Seerr AI doesn't cache images, the browser connects to TMDB's image server before the first poster is asked for.
- The home page's **Recently Added** and **Recent Requests** rows open with their posters: each row now reads all its titles in one request (up to 25), instead of each card asking for its own after the row appears, and the cards don't read their titles again straight after.
- Every page downloads about 50 KB less (240 KB once unpacked) and has one large script less to run as it starts: a fill-in for a part of the browser's language support that current browsers all have was downloaded and run on every visit, because its check asked for newer extras Seerr AI doesn't use. It now loads only on a browser that lacks that support altogether.
- Film and series pages load about 155 KB less script (38 KB compressed): the **Report an Issue** form and its form libraries load the first time you open it, and the **Manage** panel loads the first time an admin opens it, instead of both coming with every title page. Manage no longer asks for plays and the Radarr and Sonarr server lists on every title page an admin opens, only when it's opened.
- **Settings → Jobs & Cache** loads 190 KB less script: the schedule in words, in every language, loads when you edit a job's schedule.
- A seasonal note on the home page no longer makes the browser fetch the appearance settings page (and its form libraries) in the background; it's fetched if you point at the link.
- Each API answer to an admin now says how long it took, and how long its database queries took, in a `Server-Timing` header that the browser's developer tools show under Timing. An API request that takes a second or more is logged as a warning with its route (never its query string, or IDs and tokens in its path).

### Security

- Only the owner sees the server's API key in **Settings → General**, and only the owner can regenerate it. The key acts as the owner, so other admins no longer see it; give them a personal API key instead.
- Signing in with single sign-on now checks, as a password does, that the media server still lets the person in.
- Permission values must be whole numbers of 0 or more; anything else is refused.
- A Silo profile picture stored outside Silo is fetched only from a public address or from Silo's own host.
- Asking for script and style files that don't exist no longer takes up server memory.
- People's Pushbullet and Pushover tokens no longer leave Seerr AI. A user manager could read the owner's or another admin's in that person's account details, though not on their notification settings. The notification settings now show saved tokens masked, even to their owner; leave a masked token as it is to keep it. Pushover's sound list is asked for with the saved token. (Upstream #3792, widened)

### Fixed

- A film or series whose request failed no longer goes back to unrequested at the next Radarr or Sonarr sync. It used to, and then asking for it again was refused as a duplicate of the failed request; now it keeps showing the failed request, which can be retried. (From upstream #3490)
- A request that fails as soon as it's sent (approved on creation) shows its title as requested, not as waiting for approval. (From upstream #3490)
- A series in your media server whose TVDB ID another title already holds (a remake and its original, say) is saved without the ID, instead of failing on every scan and never showing as available. (From upstream #3490)
- Requesting a series TMDB has no TVDB ID for now works when Seerr AI already knew the series (from an earlier request or a watchlist): the TVDB series picked for it is kept. When none was picked, Sonarr is asked for the series by its TMDB ID. Before, the request failed every time. (From upstream #3489 and #3490)
- Sonarr's sync finds a series by the title that was sent to it, so a title saved without its TVDB ID isn't mistaken for another title holding that ID, and shows as available once Sonarr has it.
- Searching for something with a % in it ("100% Glasswing") no longer breaks the search box when you open a result and come back. (From upstream #3494)
- A Pushover sound chosen in your notification settings is saved now; it wasn't, and saving any other notification settings cleared it.
- An imported playlist no longer stops after its first songs when MusicBrainz is busy or doesn't answer: it tries again by itself after 30 seconds, waiting longer each time it still can't (up to 15 minutes), instead of waiting for the hourly sync or **Check for New Songs**.
- A playlist song that's in your library now says **Available**, instead of **Here or on its way**. A song you already have isn't requested again; one on an album that's requested but not here yet says **Requested** until the album comes, instead of looking available.
- A playlist linked to Apple Music or Spotify no longer squeezes its name into a narrow column on a phone: **Check for New Songs** and **Unlink** sit on their own row below it.
- A Sonarr or Radarr server that can't be reached is no longer taken for one that no longer has a title, when its address happens to contain "404" (such as port 4040): the availability sync would mark its titles deleted and drop their links. Plex is checked the same way now, by the answer it gives rather than the words of the error.
- A show whose season was checked against another show's Sonarr series (two Sonarr servers using the same series id) is no longer kept available on that show's files.
- A series page no longer errors when TheTVDB fails partway through (with TheTVDB as the metadata source): TMDB's details are shown instead.
- Failed Jellyfin and Emby sign-ins log the server they went to, instead of a blank address, and errors from Jellyfin and Plex say what went wrong in the logs.
- A season the library has some or all of no longer shows every episode as **Requested** while Sonarr's episode list hasn't been read since the files came in (just after a request, or a library scan). The season page now reads Sonarr straight away; a season that's all in the library shows every episode as there; and if Sonarr can't say which episodes are there, the season says so instead of guessing.

## 2026.12.12 (12 December 2026)

### New

- Backfill removes the downloads it kept for importing by hand (when some files didn't import, or a job failed with its files all in) two weeks after the job finished, so they don't stay in the download client for good.

### Changed

- Clearer, simpler wording across the app: shorter explanations, plain button labels and friendlier messages in Settings, Backfill, sign-in and elsewhere.
- Buttons, progress messages and search boxes no longer end in “…”.
- Arranging your menu has moved from Discover's pencil button to the menu itself: a sidebar item's **⋯** button has **Reorder menu** and **Show or hide items**, which open a simpler editor in the sidebar (drag to reorder, switches to show or hide, then **Save Changes**), and can hide that item straight away. On a phone, it's **More**, then **Edit menu**. The pencil button now only edits the Discover page.
- Backfill's **Approve anyway** is now clearer: the main button says how many files it downloads, and a separate **Add … of lower quality** button adds the files below the quality profile. The buttons stack neatly on phones.

### Fixed

- The Add to List menu on a title's page no longer runs off the left edge of a phone's screen.
- Asking for a new season of a series you already have now sends it to Sonarr. When Sonarr had never had that season, the request was marked done as soon as it was approved, because the series counted as available.
- An override rule's tags now add to the Sonarr or Radarr server's own tags (its anime tags for anime) instead of replacing them.
- Music's chart rows keep showing the last chart from Apple Music while its feed fails (it sometimes answers with an error), instead of an error.
- Seerr AI now runs on Node.js 26.15.0, for its December 2026 security fixes, and css-what, used when styling notification emails, is on 8.1, which fixes three advisories.
- Building it yourself with `build.sh` no longer stops at the security check: tar, which only helps build the SQLite driver, is on 8.1.5, which fixes its advisories, and nothing is left listed as “not counted” except the deepmerge advisory Seerr AI patches. Compiling the SQLite driver yourself, on platforms without a ready-built one, now uses your Node.js’s own headers (the command in [Building from source](./docs/getting-started/buildfromsource.mdx) has changed).

## 2026.12.6 (6 December 2026)

### New

- **Encrypted passwords and keys** (optional, off until you give a key): the API keys, passwords and tokens Seerr AI stores, in `settings.json` and in the database, can be kept encrypted with a key you keep elsewhere, so a copied `config` folder or database backup doesn't give them away. **Settings → Health** says whether they are. See [Encrypting stored secrets](./docs/seerr-ai/install.md#encrypting-stored-secrets) for Docker, Kubernetes, Unraid, TrueNAS and installs from source.
- **The Internet Archive in Backfill** (off by default; Settings → Backfill → Internet Archive, with a switch for movies, TV episodes and music): when Backfill finds nothing usable, it can look on archive.org, match strictly, and offer what it finds for your approval, showing the item's licence, collections and why it's the title. Nothing downloads until you approve it; the admin agent can search there too. See [The Internet Archive](./docs/seerr-ai/backfill-and-agent.md#the-internet-archive).
- **Cancel a download** (for anyone who manages requests): a download that's stuck, such as one with no one to download from or still getting a torrent's details, can be cancelled from its download box, on a title's page, its Manage panel or the pop-up on a request. It's removed from the download client with its files; one from Radarr, Sonarr or Lidarr is blocklisted there, and you choose whether they look for another release. A Backfill download ends its job.

### Changed

- Seerr AI now runs on Node.js 26 LTS (26.14.0; [release notes](https://nodejs.org/en/blog/release/v26.14.0)), supported until April 2029, on Alpine 3.25. Building it yourself outside Docker now needs Node.js 26 and pnpm 12 (`npm install -g pnpm@12`, as Node.js 26 no longer comes with corepack).
- Its packages are on their latest releases, among them Next.js 16.5, React 19.3, TypeScript 6, Tailwind CSS 4, ESLint 10 and react-intl 12. Pages look as they did.
- SQLite databases are now read and written with better-sqlite3 (with TypeORM 1) in place of sqlite3. Existing databases keep working as they are, in the same file, with nothing to do.
- New in the guide: [post-quantum HTTPS](./docs/seerr-ai/install.md#post-quantum-https). Seerr AI's own connections already use it where the other end supports it; for connections to Seerr AI, it says which reverse proxies do and how to check.

### Fixed

- The admin agent's send button shows its arrow centred on phones.
- Notification emails stay readable in Gmail's dark mode, which used to turn their text dark on the dark background.
- A title is no longer counted as gone from Plex when Plex answers a check with nothing (as it can mid-scan); the availability sync keeps it, as when Plex doesn't answer.
- Building it yourself with `build.sh` no longer stops at the security check: glob, minimatch and cross-spawn are on fixed releases, and tar, which only unpacks files while the SQLite driver is built and is left out of the image, is listed as not counted until node-gyp can use a fixed tar.
- Titles whose item in Plex, Jellyfin, Emby or Silo changed (after a rescan, a re-match or files that were briefly missing) are no longer shown as "Removed from the library" for a few hours until the next scan: the availability sync now looks a missing title up by its own TMDB, TVDB and IMDb ids and links the item it finds. A title is marked removed at once only when every server and Radarr or Sonarr agree it is gone; otherwise, and when a library looks unavailable or many titles go missing at once, a later sync has to confirm it first; a removed season goes by the same rules. The log says why each title was marked removed. Sonarr or Radarr still listing a removed title also keeps its link there, so its page no longer says "Not in Sonarr yet".

## 2026.11.28 (28 November 2026)

### New

- **None** is a new choice under AI **Effort**, for no thinking at all: the cheapest and fastest with models that can turn thinking off, such as OpenAI's GPT-6 Luna. Claude, which always thinks a little, gets **Low**.
- **Silo** (new; Silo itself is pre-release): connect it beside Plex, Jellyfin and Emby, or set up with it. Titles, 4K and quality, Play, sign-in (with a password or a code approved in Silo), linked accounts with your household profile, watch history, library sharing and Match Check work as on the others; Silo has no music. See [Plex, Jellyfin, Emby and Silo together](./docs/seerr-ai/media-servers.md).
- **Hide What You've Watched** (on to start; each person can turn it off, and an admin for everyone): Suggested for You, Pick for the Room and AI Search's suggestions leave out what you've already watched, on Plex, Jellyfin, Emby or Silo: a film finished or played past a fifth, or a series with any such episode. A title you name or describe is still found.
- **Use What People Watched on Trakt** (Settings → Services → Trakt, off to start): what each person watched on their public Trakt profile counts as watched, and their recent Trakt titles join their recent watching for AI features. Their Trakt username is never sent to the AI provider.

### Changed

- Releases are now named by the day they come out, such as 2026.11.28 (2026.11.28.1 for a second one that day), after 2.5.0. The Docker image gets `:2026.11.28`, `:2026.11` for the newest release of the month, and `:latest`; the old `:2.5` and `:2` tags stay where they are and no longer move. Settings → About knows a release by date is newer than 2.5.0.
- Settings → AI lists only the efforts the chosen model takes: Low to High for Claude, from None for OpenAI's newer models, and none at all for models without an effort setting (the choice is then hidden). Each feature's effort follows its own model.
- AI features are told your 12 most recent titles instead of 8.
- Trakt requests share a limit of 2 a second.
- With OpenAI, the admin agent and AI chat now think at the effort you choose even when they use tools, on newer models such as GPT-6 Luna too: Seerr AI now uses OpenAI's newer Responses API. Other OpenAI-compatible servers (Ollama, LM Studio and the like) are used as before.
- Settings → Services → Trakt now says that the Trakt account owning your app needs a GitHub account linked: from 1 January 2027 Trakt stops approving apps without one, and the Client ID of an unapproved app stops working.
- Update checks and TRaSH Guides downloads now ask GitHub for a fixed version of its API (2026-03-10), so a change to GitHub's default can't break them.
- Seerr AI now uses version 2026-10-21 of the Claude API. With an Anthropic admin key, AI spending now includes today, as far as Anthropic has counted it (usually within about four hours); accounts where Anthropic's newer cost report isn't available keep the older one, which stops at the last midnight (UTC).
- Transmission 4.1 and newer are now spoken to in their own newer format (JSON-RPC 2.0), which the older format will give way to in a later Transmission. Older versions are spoken to as before; Seerr AI checks which one it's talking to and checks again after the client restarts or is upgraded.
- When Jellyfin won't list every library to Seerr AI (as for some LDAP users), the libraries the signed-in user can see are now read from Jellyfin's current address for them, with the older one kept for older Jellyfin versions. Emby is asked as before.
- Sonarr, Radarr and Lidarr API keys are now sent in a request header instead of in the address, so they no longer show up in reverse proxy or access logs. Every supported version accepts this; nothing needs changing.
- Plex sign-in and the Plex server list now read your account and servers from plex.tv's current routes, falling back to the older ones if plex.tv doesn't have them. What you see is the same.

### Fixed

- Rows on the home page (Trending, Popular Movies and the like) no longer stay grey and loading after going to another page and back: a row holding a title on its way was emptied while it was read again, and could stay empty.
- When a newer qBittorrent (5.2 and later) refuses a torrent Backfill sends, Backfill now says qBittorrent would not add it, instead of showing a bare request error.
- The admin agent and AI chat work again with OpenAI's newer models, such as GPT-6 Luna: every request with tools failed.
- Deleting a user and switching off their Emby account works again: Emby accounts were looked up by the wrong id, so Seerr AI always said they had none.
- **Remove Users Who Lose Access** now removes people deleted from Emby: Emby accounts were checked by the wrong id, so none was ever found missing.
- A title that arrived while the Movies or Series list, or a Discover row, was already open no longer keeps showing as downloading there: titles on their way are checked again when you come back to the list, and every so often while it's shown.
- A series split across libraries on Plex, Jellyfin or Emby (say seasons 1 and 2 in a 1080p library and season 3 in a 4K one) no longer has the other library's seasons marked as removed: the availability sync now checks every library the series is in. If it leaves one library, its Play button links to the copy in another.
- Reading a long Trakt list or watch history no longer asks Trakt for pages past its end.
- When Claude's safety checks stop an answer, AI features now say that Claude declined to answer, instead of showing an empty reply.

## 2.5.0 (24 November 2026)

An Effort setting for AI and AI Search that keeps to the genre you ask for, one switch for anime, subtitles fixed or transcribed for a whole title, wrong episodes re-numbered, TV films and Approve anyway in Backfill, and fixes from upstream.

### New

- **Playlist Imports** (Settings → Music, on to start): turn off importing Spotify and Apple Music playlists for everyone. Or turn it off for one person on their settings page. Playlists already imported stay, and aren't checked for new songs while it's off.
- **Check for New Songs** on a linked playlist reads it again straight away, instead of waiting for its daily read.
- Apps such as Pluet can tell whether playlist importing is on, and can check a linked playlist for new songs.
- **Allow Browser Apps** (Settings → Network, off to start): web apps on sites you allow, such as Pluet in the browser, can use Seerr AI. Each person links the app with a code at /link. Its key works only from those sites, and is listed and revoked under API Keys. Sign-ins and the server's API key never work from them.
- **Effort** for AI (Settings → AI, and per feature under Advanced): how hard the model thinks before answering, from Lowest (the default, as before) to High. Higher effort gives better answers from cheaper models, but costs more and takes longer.
- Subtitles of a whole series, season or movie can be replaced on request, existing ones included, from AI Search, issues, Siri and the admin agent. Asking to transcribe a series, season, episode or movie transcribes it even where subtitles exist, and asking to do it again redoes what Whisper made before.
- **Approve anyway** on Backfill: admins can take files Sonarr's, Radarr's or Lidarr's quality profile turned down. Backfill and the admin agent never take them by themselves.
- **Anime handling** (Settings → Services → Anime) is Auto, On or Off. Auto turns it on only when a Sonarr or Radarr server has an anime folder, profile, language profile or tags of its own, or an override rule routes anime; off, everything is requested as standard (series included, so set it to On to keep Sonarr's anime series type without any of those) and the anime choices are hidden. Anime Check has its own switch too.

### Changed

- A wrong episode reported by anyone is fixed: files that are fine but numbered wrong are re-numbered in place to match Sonarr, without downloading or deleting anything, and only files that are really wrong are replaced. Issues the AI reads as a wrong episode are acted on too.

### Faster

- Request lists and the Recent Requests row no longer fetch each request again when they open, when you come back to the app, or when you go back online.

### Fixed

- A finished download no longer flashes back to "Downloading" with a percentage between Importing and being added to the media server.
- Checkboxes in the request window's "Also add to" list are no longer cut off.
- AI Search keeps to the genre you ask for: titles of another genre, such as an anime among slasher films, are left out.
- Backfill picks up a film Radarr has no release date for, such as a TV movie, by TMDB's date after the usual wait. Radarr counts such films as never out, so neither it nor Backfill searched for them. A film searched by hand that isn't out yet also keeps the packs found for it.
- Retrying a request from the request list refreshes the list, so it leaves the Failed filter.
- Settings → Jobs & Cache no longer shows empty DNS cache tables while the DNS cache is off, and no longer breaks in Brazilian and European Portuguese, Mexican Spanish, Norwegian, Chinese, Luxembourgish and Kabyle once lookups are cached.
- Emails use nodemailer 10.6.0, which encodes some header text and addresses more correctly.

### Security

- http-cache-semantics is no longer in the build ([CVE-2026-93748](https://github.com/advisories/GHSA-ch52-4w7c-c8xp)): node-gyp 12.4.0, which only builds sqlite3, no longer uses it.
- Next.js 16.4.6, past two advisories about its `use cache` feature ([GHSA-mfr8-8qww-v76h](https://github.com/advisories/GHSA-mfr8-8qww-v76h), [GHSA-vc7v-qv4w-wrv8](https://github.com/advisories/GHSA-vc7v-qv4w-wrv8)). Seerr AI doesn't use that feature.
- picomatch is no longer in the image ([GHSA-fc5q-39xc-vjpf](https://github.com/advisories/GHSA-fc5q-39xc-vjpf), no fixed version yet). Only the tool that builds sqlite3 during install used it.

## 2.4.4 (15 November 2026)

Faster page loads, adding one song to a playlist from apps such as Pluet, and the November Node.js security release.

### New

- Apps such as Pluet can add one song at a time to a playlist. Its MusicBrainz ids, when the media server has them, find the exact recording; otherwise it's matched by title, artist, album and length. It's requested in the owner's name like the playlist's other songs, and stays on a linked playlist.

### Faster

- Movie, series and collection pages open straight away when you tap a card, and their details are downloaded once instead of twice.
- Pages start with fewer requests, with nothing asked for twice.
- The sidebar no longer re-checks the request and issue counts each time you scroll or change page.
- Each request to the server does less database work.
- Text shows in Inter from the start, rather than switching font as the page loads.

### Fixed

- **Request Season** no longer sits against the season's header.

### Security

- Node.js 22.23.5, the November 2026 security release ([release notes](https://nodejs.org/en/blog/release/v22.23.5)).
- With image caching off, the image proxy stores nothing at all.

## 2.4.3 (10 November 2026)

Plex Lists in Seerr AI, approving requests from Discord, ntfy and Telegram, Backfill without Prowlarr, new seasons as soon as they're announced, removing people who lose access, trailers in the page, and fixes from upstream Seerr.

### New

- **Plex Lists** on the Lists page, for people signed in with Plex: your own lists from Plex's **My Lists**, numbered when ranked. Start a new one (private to begin with), copy one into a Seerr AI list, or tick **Request titles added to this list on Plex** so what you add to it later is requested for you. **Add to List** on any title now includes your Plex lists too, and adding there puts the title on the list on Plex.
- Backfill can search through Sonarr, Radarr and Lidarr instead of Prowlarr, or both (Settings → Backfill → **Search with**), so it works without Prowlarr. Prowlarr searches under every name a title goes by and finds more for stuck titles; the *arrs search with their own ids. Setups with Prowlarr keep using it.
- Approve or decline requests from Discord with Seerr AI's own bot (Settings → Notifications → **Discord Bot**, off to start). It posts each request waiting for approval to a channel you pick, with Approve and Decline buttons; Decline asks for an optional reason. It needs no open port, and the page walks you through creating the bot, inviting it, picking the channel and linking approvers.
- Approve or decline straight from ntfy (Settings → Notifications → ntfy → **Approve and Decline Buttons**; needs the Application URL) and from Telegram (Settings → Notifications → Telegram → **Approve and Decline Buttons**; no port to open).
- Following a series now requests each new season as soon as it's announced and Sonarr has it, so the first episode is grabbed on air day; the premiere is still the fallback.
- **Remove Users Who Lose Access** (Settings → Users, off to start): every hour, deletes the Seerr AI account and requests of anyone no longer shared on your Plex server or deleted from Jellyfin or Emby. It waits for two checks in a row, removes nobody if a server can't be read or every user looks gone, and never removes admins.
- Deleting a user can now take them off their media server too (admins only): **Also remove them as a friend on Plex**, or **Also disable their Jellyfin account** (or Emby). If the server refuses, the user isn't deleted.
- Trailers play in a player on the title page instead of opening YouTube.
- **Also Known As** on movie and series pages: the other names a title goes by, with their countries.
- **Requests for Removed Titles** (Settings → Users, off to start): requests for titles removed from the library before can wait for an admin or be refused, after one or more removals.
- A **Priority** setting for Pushover: keep problems loud, or send everything at normal, low or high priority.
- **Followed Series** notifications: a followed series' new season was announced and requested for you, a season starts, or the series ended or was cancelled, which ends the follow. It starts on wherever you had Request Available on.

### Changed

- The Docker image no longer carries npm, npx, corepack or yarn, which Seerr AI never uses, and runs Node directly instead of through npm.
- Nightly **Database Maintenance** also clears the Discord bot's records of requests that were dealt with over a day ago.
- When Backfill gives up on a torrent that nobody sharing it has a complete copy of, it now says so in those words, and that it will try a different release.

### Fixed

- A finished series with a season TMDB never dated no longer stays followed forever.
- A season requested before Sonarr lists it is no longer declined as abandoned; it's monitored and searched once Sonarr lists it.
- Marking a requested title available (after downloading it another way) no longer sends the request to Radarr or Sonarr to download again.
- **Process Blocklisted Tags** no longer deletes and recreates its titles on every run, which brought them back into Recently Added, and leaves titles already in your library alone.
- Request managers can mark a title available from its Manage panel, as the API already allowed.
- Jellyfin specials that air within a season no longer count as that season's episodes.
- Seerr AI checks GitHub for updates every six hours, not every five minutes.
- Closing a title's Manage panel no longer reloads the page.
- Fresh installs on SQLite builds that don't accept double-quoted strings no longer stop on three old migrations.

## 2.4.2 (6 November 2026)

Requests over the limit that wait for an admin, default quality profiles, a view limited to what each person's libraries hold, requests from lists, quality badges on title pages, Network settings that apply without a restart, and tighter sign-in and account checks.

### New

- **Send Requests Over the Limit to Admins** (Settings → Users, off to start): a request past someone's limit waits for an admin, marked **Over Limit**, instead of being refused.
- **Default Quality Profiles** in Profile → General, for people who choose profiles: one per Radarr, Sonarr and Lidarr server, and one for anime.
- **Folders by Quality Profile** on each Radarr and Sonarr server: a request with one of those profiles goes to its folder.
- Override rules can match a title's **Production Countries**.
- **Show People Only What Their Libraries Hold** (Settings → General, off to start): a title only in libraries someone can't open is left out of their Recently Added and shown as **Not in your libraries**, with no Request or Play link. Run a full library scan once after turning it on. While it's on, an account linked to no media server sees nothing here as available.
- **Request What's Added to Lists** (on to start, off in Profile → Settings → Features or for everyone in Settings → Features): adding a title to a list requests it.
- Title pages show the resolutions and HDR formats a title is here in, such as 4K and Dolby Vision, from the next library scan on.
- **Select all** for streaming services, up to 100.
- Going back keeps a home row's sideways scroll, and a page's scroll and the titles it had loaded.

### Changed

- Backfill and the admin agent leave a new episode to Sonarr for 12 hours after it airs, and a new film to Radarr for 12 hours after the release its Minimum Availability waits for, even for a title just requested. Change it under Settings → Backfill → **Hours a new episode or film is left to Sonarr or Radarr once it’s out**.
- On its own, the admin agent no longer takes a release the title's quality profile turns down; it leaves it for you.
- Nightly **Database Maintenance** also clears which library held a title on a server or library that's gone, and quality applies older than the 50 that History lists.
- **Settings → Network** applies every change as soon as you save, with no restart, so its Restart Required badges and the restart reminder are gone.
- **Settings → Appearance** shows the default look, Server CSS and Personal CSS on your screen as you change them, and keeps them only when you save.
- The Requests page's search and filters line up in even columns of the same height.
- Music requests on the Requests page have the artist's picture behind them, as films and series do, or the cover blurred for an artist without one.
- **Pages load faster**: each page's HTML is about 400 KB smaller (49 KB for Discover, from about 450). Seerr AI's text comes as a file your browser keeps, instead of inside every page.
- **Home page rows** are fetched as you scroll near them, so the rows at the top, and their posters, aren't kept waiting behind ones further down. Going back to the page shows the ones already fetched at once.
- Radarr's Smaller files and Balanced sizes match what films are: Balanced takes a usual Blu-ray encode (12 GB for 1080p, from 20), Smaller files a web release (6 GB, from 8), and the other resolutions come down with them. Your own limit and Best quality are unchanged.
- With **Enable Proxy Support** on, a local proxy behind another one now needs adding under **Also Trust These Proxies**. The proxy that connects to Seerr AI itself is still trusted on its own.
- A blocklisted title must come off the blocklist before its status can be changed.
- An API key can no longer change an account's email. Change it while signed in.
- The API's Discover reset is now `POST /settings/discover/reset`.
- Settings files (`settings.json` and its backup) are readable only by the user Seerr AI runs as.
- The Docker image builds sqlite3 from its source instead of downloading a ready-built copy, so building it takes a minute or two longer.
- The Helm chart no longer gives the pod a Kubernetes API token (`serviceAccount.automount` is now off).
- **CSRF Protection** is on for new installs and now works over plain HTTP too. Existing installs keep their setting. Apps that sign in like a browser need an API key while it's on.
- Seerr AI's pages can only be framed by Seerr AI itself, so dashboards on another address (Organizr, Homarr, Home Assistant) can no longer embed them.
- Emails people set on their own account are confirmed by a link sent to them. See [Your email](./docs/seerr-ai/account.md#your-email).
- Studio, network, keyword and streaming-service lookups need a sign-in.
- Request and issue counts show only your own unless you may view everyone's.
- Linking a single sign-on account is now `POST /auth/oidc/{id}/link`, and `X-API-User` must be a user ID.
- With no accounts left and Plex set up, only the Plex server's owner becomes the owner here.
- The admin agent's proposals expire after 7 days, and AI Search asks before a fix you didn't clearly ask for.
- A Backfill category that Sonarr, Radarr or Lidarr already uses is refused, and Prowlarr download links may only lead to Prowlarr itself or a public address.
- Releases are built only from a commit on `main` that passed CI, after one approval when the `release` environment asks for it, and images carry build provenance.

### Fixed

- The admin agent counted an episode with no air date as aired.
- On iPhone, the bottom bar could sit partway up the screen after the app came back from the background.
- On Postgres, the first account made after every account was deleted is the owner again.
- A season on its way when its show is removed from Sonarr (or a film from Radarr) no longer stays Processing for good: it counts as deleted and can be requested again. A title removed and added back under a new Sonarr or Radarr id is found again.
- The first Jellyfin or Emby sign-in on a server set up in `settings.json` keeps the API key already there, as long as it works, instead of making a second one.
- A thin line no longer shows where a request's, issue's or blocklisted title's background picture ends, on screens scaled to 175% and the like.
- Settings → Logs no longer offers a next page on the last page.
- Plex scans finish anime films matched by HAMA before they report done, and a failure there is logged instead of lost.
- A TVDB season with no translation in your language falls back to its original language, as intended.
- Email to a user without a PGP key skips the encryption step instead of running it empty.
- A season pack still fetching its torrent's details no longer shows as downloading episodes that haven't aired yet (S1E1–E10 when four had aired), and the download list shows it once instead of once per episode.
- Sign-in attempt limits count every attempt, also hold across addresses for one account, and stay quick however many are kept.
- Someone the media server no longer lets in is signed out within minutes, and removing a single sign-on or media server link signs that account out elsewhere.
- Only the owner sees and manages the owner's and admins' notification settings and push devices.
- Sorting users by name no longer uses their email.
- Jellyfin and Emby sign-in no longer changes the saved server address after setup.
- An approved season replacement grabs only the release that was approved.
- The admin agent tells approvals from other replies by how they were made, not by their wording.
- Auto-fix no longer treats a music issue as a series.
- Issue and comment text in Pushover, Gotify, ntfy, Slack and Discord notifications shows as plain text.
- rTorrent cleanup keeps files that another torrent also uses.
- Soulseek settings reuse the saved API key only for the same address.
- Playlist songs wait while Music is turned off, instead of being requested.
- Very long download and file names no longer slow the server down.
- Jellyfin and Emby settings reuse the saved API key only for the same address.
- Quotas count a season or album added to an older request from when it was added, and a request keeps each season once, only those the series has.
- Removing a torrent with its files keeps files another torrent shares, in qBittorrent, Transmission and Deluge too, and Transmission no longer takes over a torrent it already has.
- Playlist song retries need the owner to be allowed to approve them.
- Large or slow images, and many visitors at once, no longer slow image conversion down.
- The update check runs only while version checks are on, or when an admin asks, and stops asking GitHub for a while after it fails.

## 2.4.1 (4 November 2026)

Songs Lidarr can't find taken from albums, discography packs and Soulseek, Backfill held to Sonarr's and Radarr's size limits, search on the Requests page, more notifications to choose, and posters that show sooner.

### New

- **Backfill and the admin agent hold to Sonarr's and Radarr's size limits**: a file over (or under) its quality's size for its runtime is passed over when a release within the limits has it. When none does, the best is offered for you to approve or skip, never taken by itself; the agent asks the same way.
- **Search on the Requests page**: a search box beside the filters finds requests by title (films and series as TMDB finds the words, music by artist, album or song), with the filters still applied.
- **A song whose single Lidarr can't find is taken from an album instead**: older singles are seldom posted on their own, while their albums are. As soon as Lidarr's search for the single grabs nothing, the song is taken from the artist's album with the same recording, through Backfill, and Lidarr stops looking for the single. A song on no album is looked for by Seerr AI itself, from the single, searched again on the same schedule as albums. Songs already waiting move over on update, a few singles a minute.
- **Soulseek, for songs no indexer has**: with slskd set up in Settings → Services → Soulseek, a song taken from an album whose album or single isn't on your indexers is searched for on Soulseek. Only the song's own file is asked of one sharer (never a live or remixed one, and as long as the track), and Lidarr imports it. A sharer offline, refusing or queueing it for over two hours is passed over for the next.
- **Playlist songs are matched by their recording code**: each song is looked up on Deezer for its ISRC, the code of the very recording, and matched on MusicBrainz by it when MusicBrainz has it, before matching by name and length. **Match Songs with Deezer** in Settings → Music turns it off.
- **Add to MusicBrainz** on a playlist song MusicBrainz doesn't have, when Deezer lists it: opens Harmony with its album filled in from Deezer, to add to MusicBrainz from your own account. Once Lidarr knows it, Try again requests it.
- **Songs from an artist's discography or collection**: when no release is named for a song's album or single, a pack of the artist's own releases ("Discography", "Collection", "20 Singles") is opened, and the song is taken from its album's folder there, never a live or remixed one's.
- **Backfill's second opinion names where a song might be**: with it on, when nothing names the album and no pack has the song, the model is shown releases the artist's name finds and names up to three likely to hold it as recorded, such as the album a single is on. It only says where to look: the song is still only taken from a file named as it, never another version.
- **Songs from singles Lidarr holds back are imported**: a single's download with just the song stops in Lidarr's queue with "Has missing tracks" when the single's edition also has a radio edit or an instrumental. Seerr AI now imports the requested song on its own, into its track. Health lists the downloads Lidarr still won't import, with its reason.
- **A playlist's page says what's happening to each requested song**: Lidarr searching for its single, Seerr AI searching for its album, nothing found yet and when it's searched again, waiting for a download slot, downloading with how far along, or importing, instead of just Requested.
- **Search again now** on a playlist's page: albums of its songs that found nothing yet, waiting hours to be searched again, are searched straight away.
- **More notifications you choose yourself**: **Request Failed** (your own requests, apart from the failures admins hear about), **Playlist Updates** (songs from your imported playlist that couldn't be got, or a playlist that can no longer be read) and **Leaving Soon** (something you requested that Maintainerr is about to delete). Each is on for whoever already got the notifications they come from.
- **Web push has every notification**: approvals, declines, issues and the rest can be turned on in your own settings. What you had stays as it was.
- **Backfill can search right after Sonarr, Radarr or Lidarr finds nothing**: a title requested in the last 3 days is searched about 20 minutes after their own search comes up empty, instead of a day or more later. Off to start, in Settings → Backfill.

### Changed

- **Posters show sooner**: Discover and the home page rows show their first page of posters as soon as it arrives, and load the next pages after, instead of waiting for all of them first.
- **Helm chart**: `replicaCount` can be set to 0 to stop Seerr AI and keep its volume, to move or restore it. It can't be more than 1.
- **A series' episodes show their downloads as they happen**: an episode marked Requested shows Queued, Downloading with how far along, or Importing while Sonarr, Backfill or the admin agent brings it, and updates by itself.
- **Settings → Music shows how fast songs move**: each limit songs are held to (playlist songs matched 40 at a time, single searches 3 a minute, the waits between album searches, download slots, Soulseek's tries) beside how much of it is in use now.
- **Backfill's downloads at once are set apart** for series, movies and music, each starting at what the one limit was.
- **Discord, in your notification settings**, shows the kinds an admin turned off for everyone greyed, instead of leaving them out.
- **Settings → Services**: Prowlarr, Soulseek and Trakt are tiles with Edit and Delete, like the other services, and every service is listed first, one after another. The anime settings and Anime Check sit together in a section of their own below.
- **Lists**: a playlist's card turns over its album covers as a watch list's turns over its posters, and watch lists and playlists are shown in sections of their own.
- **A playlist's page** shows its link, its song counts and the songs on their way as cards, with a bar of how many are downloading, being searched for and waiting to be searched again.

### Fixed

- A request can't be sent to a 4K server unless it's a 4K request, or the other way round, even through the API. Choosing a server that's been removed is refused at once, instead of the request failing later.
- Discover keeps loading as you scroll past a page that TMDB sends with fewer than 20 titles.
- Changing a series request to no seasons answers that seasons are missing, instead of an error.
- Web push settings could offer **Enable web push** on a device already getting notifications. It's now a checkbox at the top, ticked when this device gets them. Turning it off no longer brings up the banner asking to turn it on, and someone else's settings have no switch, as it would be your own device's.
- Opening a page soon after Seerr AI loads, on a slow connection, no longer sends you through the sign-in page or loses your settings for the rest of the visit. Before, posters then came straight from TMDB instead of through Seerr AI, music and AI were hidden, and the tab's title was blank. The first page you open from another also no longer downloads the English strings, which Seerr AI already has.
- Songs coming from Soulseek carry on when slskd restarts: what slskd hadn't finished is asked of the same sharer again, into the same folder, instead of that sharer being passed over. While slskd isn't answering, songs only Soulseek might have are looked for again every half hour, without counting it as a search that found nothing.
- A playlist song matched by its ISRC to a recording MusicBrainz has only on others' compilations ("Now That's…") is matched to the artist's own single or album with the song instead, when that one is as long, so it can be requested. Songs that failed with "only on compilations" are matched again on update.
- A music video posted under a single's name ("[1080p]", "x264") is no longer downloaded for a song, and a bootleg, rework, mash-up or clean edit of a song is no longer taken for it.
- A Soulseek search still running when Seerr AI is done waiting is stopped before it's cleared, so slskd no longer logs errors for it.
- A requested song whose single's download Lidarr holds back because its tags are too far from the edition ("album match is not close enough": a featured artist in the tags, another year or country) is imported on its own, as one missing tracks already was. Only when the download is named as the single, and the file is named as the song and, by its own tags, is the same take and as long as the track. When one can't be imported, the log says why.
- A song whose album Lidarr already has under another artist (a duet, kept under the singer credited first) is taken into that album, instead of failing again and again with "This album has already been added".
- When Lidarr refuses something (adding an album, say), the log says why, in Lidarr's words, not only "status code 400".
- A song asked for again starts within a minute or so, instead of waiting behind every album due a search (after an update, all of them): setting up albums, starting downloads and imports now come before searches.
- A song whose title has an apostrophe ("Ain't", "It's", "O'Clock") is found in a download that drops it ("Aint"), as many do, and so is an album whose release is named that way. Such songs failed with "None of the songs were in the finished download".
- A song Lidarr's edition of its album lacks, with no other album to take it from, is taken from its own single instead of failing.
- Playlists: a song is no longer matched to a live, acoustic, piano or remixed take, or a Dolby Atmos or 360 mix, unless its title says so; such a take could be nearer the playlist's length than the song itself. A song with only such takes on MusicBrainz is shown as not found. Try again on a song whose request was deleted looks it up again.
- A song taken from an album is no longer taken from a Dolby Atmos, 360 Reality Audio, piano, session or other mix of it.
- The database warning "Calling client.query() when the client is already executing a query" on Postgres is gone: the database library sent some queries side by side on one connection, and now sends them one after another.
- A song taken from an album is only taken from a release of that album by that artist, and only from that song's own file. Live, remixed, instrumental, karaoke, tribute and re-recorded releases and files no longer count, nor another album of the artist's for a self-titled one, nor a whole album in one file; a title track is found by its own name, and two songs never share a file. A Usenet post's file list is now read before downloading it, as a torrent's is. A download Lidarr holds back is imported by Seerr AI only when Lidarr held it for missing tracks and it is named as the single.
- Songs no longer get stuck: a song whose single Lidarr has part of, or took an edition of without it, is taken by Seerr AI; a single handed over no longer counts as on its way, so its other songs can be asked for; Lidarr's search for a single is asked for once, an hour apart when it couldn't run, and its songs are handed over only once Lidarr's queue would show a grab. A song asked for while its album downloads waits for that download instead of starting a second. A Usenet download the client keeps paused is given up like a stalled torrent. Lidarr not answering during an import no longer fails the songs, nor finishes a song on a single that is here. A song is no longer marked here by another take of the same name. Songs coming through singles fail with their request when Lidarr can't take it, so they can be tried again.
- Playlists: a big import waiting for an admin goes as one batch again (it was asked for 40 songs at a time, each too few to need approval); a song taken off while it was being found stays off; Try again and Search again now are the owner's, and Try again leaves a blocklisted artist's request alone; songs an admin approved are searched again with Search again now too; a song whose request was deleted can be tried again; a song held back because songs can't be asked for one at a time says so.
- A live take only on a live single can be requested.
- A song on an album someone has asked for whole is no longer asked for again, and downloaded twice.
- A song Lidarr's edition of its album lacks is taken from the artist's next album with it, instead of failing; a song missing from the release chosen for others of its album is searched for again on its own schedule, instead of failing at once; an album named with a sign ("÷") can be found.
- A Usenet post's song is downloaded on its own, as a torrent's is, and moved into the library: the rest of the album is no longer downloaded and left in the client's finished folder, which SABnzbd never empties.
- Playlists: one song that can't be asked for no longer splits its artist's other songs into a request each; a song already asked for by someone else follows that request, and is asked for afresh should it be declined; when Lidarr can't take a playlist's requests, their failures are told together, as the playlist's other failures are.
- A music request is no longer marked failed when the music sync added its album in Lidarr at the same moment.
- Node's own warnings are written to the server's log, with where they came from.
- Retrying a music request sends Lidarr only what it still lacks: albums that came, or were taken off it, are no longer monitored and searched again.
- An indexer waiting out its limit, or Prowlarr not answering, has the search tried again in a few minutes instead of every minute.
- A song taken from an album no longer fails when its download turns out not to have it: the next release is tried. A Usenet download that renamed its files has the song found by its name.
- Taking a song from an album asks only Prowlarr's indexers that carry music and aren't paused, instead of waiting on every indexer, so searches take seconds rather than a minute or more. An album that found nothing is searched again after 1, 3, 6, 12 and 24 hours, one more try than before over the same two days.
- A song taken from an album could sit for hours on a torrent nobody was sharing. It now goes by Lidarr's delay profile for the artist: the protocol it prefers first (Usenet, including packed posts, the song found once unpacked; or a torrent with seeders), then the other, and a torrent nobody shares only when there's nothing else. A download bringing nothing no longer holds up the songs behind it, and a search Prowlarr didn't answer is tried again soon instead of counting as nothing found. Albums waiting to be searched again are searched on update.

## 2.4.0 (2 November 2026)

Library sharing for Plex, Jellyfin and Emby, a Helm chart for Kubernetes, and playlist imports that find more songs, say where each one stands, and carry on after a restart.

### New

- **Library sharing** (Settings → Media Servers): see who has each library on Plex, Jellyfin and Emby, and take a library from everyone, or give it to everyone, in one go, with a preview first and Undo after. An admin can also tick one person's libraries on their settings page (**Libraries**). ([guide](./docs/seerr-ai/media-servers.md#library-sharing))
- **A Helm chart for Kubernetes**, as Seerr has: `helm install seerr-ai oci://ghcr.io/corruptmods/seerr-ai-chart`. It's signed like the images, and listed with its settings in its [README](./charts/seerr-ai-chart/README.md). ([guide](./docs/seerr-ai/install.md#kubernetes))

### Changed

- **Music has its own Recent Music Requests row**, with the music rows, so Recent Requests keeps to films and series. A playlist import shows there as one card, as tall as the others, with a status pill and how its songs are getting on, instead of a card per artist. The playlist's name stays on its page, in notifications too.
- **Music status pills update on their own**, as films' and series' do: on album and artist pages, in Recent Music Requests and on a playlist's page.
- **The Music page loads from cache**, as Discover does, and refreshes behind it. Your Music Requests still asks the server first.
- **Notifications that ask for an approval open at it**: a pack waiting for approval opens its title's Backfill page at the plan, with that pack on show; several titles' packs, at Backfill's Awaiting approval; the admin agent asking for approval, at its proposal; asking a question, at the conversation and the box to answer in.

### Fixed

- A playlist song could be matched to a version that's only on other artists' compilations, and then "couldn't be requested", though the artist's own album or single had it. Matching now picks a version that can be requested, and songs already refused this way are matched again.
- The Requests page showed nothing with more than one status, kind or person ticked in its filters.
- A song taken from an album whose search found no download is looked for again a few times over about two days, instead of failing at once: indexers come and go.
- Songs from a playlist that couldn't be downloaded are told in one notification for the playlist, once they've settled, instead of one for each artist. A failure now names only the songs that failed, not every song in the request.
- A playlist song that couldn't be downloaded says so ("Couldn't be downloaded", with why under it), and **Try again** tries its request again.
- Matching a playlist's songs asks MusicBrainz less: a song found is kept, so requesting it needs no second lookup.
- Playlist songs with a part in brackets, such as "Song (Tide Me Over)" or "Song [Remix]", were all "Not found", however well MusicBrainz knew them. They're found now, the version named included, and songs already marked are looked for again on update. "(duet with …)" and "and" where MusicBrainz has "&" are found too.
- A playlist song showed "Can't be requested" when another song in the same request failed; each now shows its own state.
- Recently Added Music left out albums with only some songs here, so songs taken from albums (a playlist import's, say) never showed. They show now, as partly here, and an album moves back to the front when more of it arrives.
- Your Music Requests on the Music page showed what it had last time until the page was reloaded.
- Finding and requesting a playlist's songs carries on straight after a restart, not at the next hourly sync.
- A season Sonarr stopped looking for, with nothing downloaded, no longer stays Processing. Its request drops that season, so it can be requested again, or is declined if every season it asked for was dropped. With several Sonarr servers, a season one of them still downloads is left alone. (From Seerr.)

## 2.3.1 (1 November 2026)

A file size for each quality preset, including your own, a series no longer switching between Available and Partially Available every hour, and the Health page without screens of empty space.

### New

- **File size for each preset** (Settings → Quality): each preset's row has its own: Smaller files, Balanced, Best quality, or your own limit, in MB a minute in Sonarr v5 and GB a film in Radarr. Each choice shows the limit it sets. ([guide](./docs/seerr-ai/quality.md#file-size))

### Changed

- Balanced takes bigger files: a usual 1080p WEB-DL fits. In Sonarr v5, 1080p goes from 45 to 80 MB a minute; in Radarr, from 15 to 20 GB. The other presets rise with them.
- In Radarr, a film over its preset's size is never taken, instead of taken as a last resort.

### Fixed

- With TV details from TheTVDB (Settings → Metadata), a series whose seasons TMDB splits differently went back and forth between Available and Partially Available every hour. The hourly availability check now counts seasons the way the scans do.
- The Health page had several screens of empty space below its last section, most noticeable on a phone: the CPU and memory charts' hidden tables, there for screen readers, made the page that much longer.
- Save on a settings page no longer turns into a bar across the screen when it's already in view, as on Appearance: it floats only when the page is scrolled away from it.

## 2.3.0 (31 October 2026)

Quality profiles for Radarr and Sonarr, wrong Plex matches fixed from Seerr AI, playlists from Spotify and Apple Music, whole collections on lists, and Backfill that gives up on torrents that can't finish.

### New

- **Add a collection to a list**: a collection's page has Add to List. Each list says how many of its films it has, and picking one adds the rest. Adding several at once, from a collection or an import, sends one List Activity notice instead of none. ([guide](./docs/seerr-ai/discover-and-lists.md#watch-lists))
- **Save stays in view in Settings**: once something is changed, a settings page's Save floats at the bottom of the screen, above a phone's tab bar, wherever you've scrolled; saved, it goes back to the end of the page. Your own settings too.
- **On a phone, long names wrap instead of being cut off**: titles, release names, list, playlist, song and user names, menus, the calendar, AI results, request dialogs, Backfill, and Settings' lists.
- **Fix wrong Plex matches from Seerr AI** (Settings → Health → Folders matched to another title): a **Fix match** button looks the title up in Plex by the id Radarr or Sonarr has, matches it, and checks Plex took it, putting the old match back if not. **Fix automatically**, off to start, does it as problems are found, up to 20 a night from the nightly check, and still tells admins. Each fix can be undone. ([guide](./docs/seerr-ai/health.md#fixing-them-from-here-plex))
- **Quality profiles** (Settings → Quality): Seerr AI can set up Radarr and Sonarr profiles for you, from its own presets (SD to 2160p Remux, and Anime) or from TRaSH Guides, with a few adjustments on top: prefer usenet, file size, languages, HDR, x265, AV1, dual audio. Each server has its own. **What it does** says in plain words what each profile takes and prefers, and lets you try a release name. Every server starts Not managed and nothing is sent until you preview and apply, which marks each format as one to avoid or prefer and shows its progress; it only changes what it creates, sets where new requests go to its profiles, and History has Undo. Backfill can also step a title down a preset when nothing turns up, off unless you turn it on. ([guide](./docs/seerr-ai/quality.md))
- **Backfill gives up on torrents that won't finish**: when part of what's wanted is on no one's computer, after the stall time, even while the rest trickles in; and when one is so slow it would take over 3 days, after four hours at that pace. Either is replaced like a stalled one. Change the 3 days, or turn it off, in Settings → Backfill. Songs taken from albums too.
- **Backfill trusts seeders less**: a torrent whose swarm never had all of it is given up within its first hour, since an indexer's count of seeders is often old. A torrent its indexer says nobody seeds is never taken by itself, and is offered after ones that are seeded.
- **Artist pictures from TheAudioDB without a key**: its free key is used for artists Lidarr has no picture of. A supporter's key still takes its place when entered.
- The list Import says when a Trakt link can be pasted, and Settings → Services says what Trakt's Client ID is for.
- **"AI searching"**: while the admin agent looks for a title, its request card, the requests list and the title page's Backfill box say so, instead of "Nothing found". For admins it opens the agent's conversation, which now has a link back to the title's page.
- A downloading pill opens the title's downloads, not Plex (Play is in its details), and fits on a request card, cutting its words short rather than running off the edge.
- **Prowlarr moved to Settings → Services**, beside the other services. Backfill's settings say whether it is set up, and Backfill can't be turned on without it. Nothing needs setting up again.
- **Lists and playlists**: Watch Lists are now **Lists**, and a list can be a playlist. Paste a Spotify or Apple Music playlist's share link and its songs come in, now and daily after, each requested for you as a song within your song limit. What's over the limit is requested as it frees up, or, if you choose in Settings → Music, a big import waits for an admin as one batch. Songs MusicBrainz doesn't know (often music only on Spotify or YouTube) are listed apart and looked for again each week. ([guide](./docs/seerr-ai/discover-and-lists.md#playlists))
- An album's tracks show open on a phone too; they can still be folded away.
- Album, song and artist cards show their name along the bottom of the artwork, since covers seldom carry it.
- Backfill shows a long wait in days: "31 d 2 h", not "746 h 0 min".
- **The admin agent rides out an AI outage**: when OpenAI, Claude or your own AI server can't be reached or is busy, it tries again for about 8 minutes, then picks the conversation up by itself once the service answers, for up to a day.
- **Foldable phones**: checked on the iPhone Duo and Galaxy Folds, folded and unfolded, upright and on their side, and folding or unfolding mid-page. A title page's buttons now wrap their words on a narrow screen instead of running past the edge, and the top bar keeps clear of the Dynamic Island when a phone is turned on its side.
- **Profile pictures from Plex load from Seerr AI**, which keeps them, instead of from plex.tv on every page, which didn't always answer; if neither plex.tv nor the stand-in picture can be reached, a plain silhouette shows instead of a broken image.
- A download's pill ("Getting details", "Downloading 40%") was hard to read with an accent like Halloween's orange: dark words on its grey. Its words are now light.
- **No more zooming in when you tap a text box** on an iPhone or iPad: on a touch screen every field's text is at least 16px, the size below which Safari zooms. Pinching to zoom still works.
- **"AI searching" takes the place of a request's status pill** while the admin agent looks, instead of sitting beside it.
- The Lists page's new-list row: on a phone the name gets a line of its own, so it isn't cut off as you type, and everything is the same height.
- **Get New Seasons shows on for everyone** once anyone follows a series, such as whoever requested all of it, and the request window stops offering it there. Admins see who follows in its tip and can stop it for everyone.

### Changed

- sqlite3 6.0.1 (SQLite 3.52), from Seerr. Nothing to do: databases open as before.
- axios 1.21.0, Nodemailer 10.2.1 and express-rate-limit 8.7.1, from Seerr.

### Fixed

- Removing a title's file went to the default Radarr or Sonarr server when the title was on the first one added.
- **Keep** on Deleting Soon no longer postpones the deletion on a Maintainerr server that doesn't allow Keep.
- Quality profiles: Undo works after a new format was added, an apply that stopped part way can be undone, and Stop managing during an apply is kept. An apply no longer stops on a format name Radarr or Sonarr already has.
- **Download Check no longer rejects the same release over and over**: one numbered another way (S03E02 that's really S03E04) isn't searched for again by its number, which found it again on the next indexer; Backfill looks for the episode by its title. Each reject now says why, and what came after.
- Match Check on import no longer misses an older import looked at in the same run.
- **A fast download no longer skips "Adding to Plex"**: one grabbed and imported between two looks at the queue showed Requested until the next regular scan, up to 5 minutes. It's now found in Radarr's or Sonarr's history, shows Adding to Plex, and the quick scan runs a minute later, which also checks its match.
- On an iPhone, a page that gets shorter (a long Health list closing) no longer leaves empty space to scroll past: it goes back to its new end.
- On a busy server, music searches no longer fail for no reason.
- The admin agent: an admin who replies while it works can approve its changes at once, and a reply to a run stopped before it began is kept.
- Paging through one Health list runs only that check, not every check in its group.
- Two records that grew for as long as the server ran (where each episode's subtitles came from, and which client holds each torrent Download Check saw) are now trimmed.
- Backfill reads an NZB with a bad character in it, names Lidarr when Lidarr doesn't answer, and waits at most a day when an indexer says to wait.
- Testing a qBittorrent or Deluge password that's wrong says it's wrong, even while the right one is signed in.
- A Trakt link with a stray `%` in it, a music page number like `1e300`, and a Wikipedia biography with an odd character no longer fail.
- Transcribe Episodes says why it couldn't start, instead of "Bazarr did not answer".

### Security

- [CVE-2026-93753](https://github.com/advisories/GHSA-gcqx-w48m-w2h4): deepmerge, which email templates use, has no fixed release yet, so Seerr AI carries its own fix.
- **Subtitles**: only a subtitle Bazarr itself offered for that title can be downloaded. A forged choice could have made Bazarr run code (it reads the choice back as a Python object).
- After an admin moves Seerr AI to another Plex server, a person's Plex token for the old server is no longer sent to the new one.
- A personal or server API key can't link a single sign-on, Plex, Jellyfin or Emby account, or set a password to sign in with: a key that leaked could have made itself a full sign-in.
- **Personal CSS** is checked the way the browser reads it, so a stylesheet can't load from another server by hiding an address in a comment; only an admin sets an admin's CSS.
- **The admin agent**: approving one of its proposals no longer counts as an admin joining the conversation, which gave a run started by a report the admin's tools.
- **Quality profiles**: Apply applies only what the preview showed, and automatic TRaSH Guides updates never change the delay profile or choices that weren't applied.
- Backfill never imports a torrent's file named outside its own folder, and rTorrent removes only what is inside the torrent's folder. Prowlarr's key isn't sent on when an indexer redirects elsewhere.
- Playlist links: at most 20 every 10 minutes a person, and a playlist page is read only from Spotify or Apple Music, up to 5 MB. Setting a series' Plex subtitle is limited too.
- A long problem report can't stall the server any more, and nor can sign-in attempts with very long account names.
- follow-redirects 1.16.2 ([GHSA-mrwp-f3q8-3g9p](https://github.com/advisories/GHSA-mrwp-f3q8-3g9p)) and glob 14 ([GHSA-3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4)).

## 2.2.1 (27 October 2026)

Fixes from Seerr for Plex sign-in, scheduled jobs and override rules.

### Fixed

- With settings started afresh over an existing database, the owner signing in with Plex left Seerr AI with no media server set up. Plex is now set up as the media server, and the scheduled jobs start. (Upstream #3652)
- Setting up Jellyfin or Emby on a Seerr AI that already had people scheduled every job twice.
- The request window's override rule preview didn't match as the request would be sent: ticking **Anime** didn't bring in a rule for anime, and a server that isn't one of yours didn't fall back to the default server's rules.

## 2.2.0 (27 October 2026)

Seerr AI can now fetch one song instead of a whole album, and Backfill and the admin agent go after music Lidarr couldn't find. Music gets real charts: top songs, trending songs, top albums and top artists. AI Search finds music too, subtitle searches and transcriptions show what Bazarr is doing, the installed app comes back where you left it, and Seerr AI is ready for Radarr 7.

### New

- **Song requests**: ask for one song, not the whole album, from music search, an album's track list or the charts. Each version (radio edit, club mix) is asked for on its own. Lidarr fetches the single that has it; with Take Songs from Albums on, a song only on albums is taken from its album through Backfill, and with it off, such a song says **Only on albums**. On to start; turn it off in Settings → Music. ([guide](./docs/seerr-ai/music.md))
- **Your own Music page**: rows from the music you've asked for: your requests, more from your artists, and artists like yours. Only your own requests count.
- **Faster music search**: a search you've typed past no longer holds up the one you want, and songs are looked up alongside artists and albums.
- **Song downloads show their progress**: a song taken from an album shows **Downloading** on its track, its request and its album while it comes, as Lidarr's downloads do.
- **Backfill and the admin agent find music**: requested albums Lidarr couldn't find are followed and filled like series, matched track by track. Start search… lists albums too, and the admin agent can look for them, or request one that isn't in Lidarr. Turn it off with Music too in Settings → Backfill. ([guide](./docs/seerr-ai/backfill-and-agent.md#music))
- **Music charts**: Music and Discover get **Top Songs**, **Trending Songs** (the chart's songs out in the last month), **Top Albums** and **Top Artists**, from Apple Music's charts for your Discover region. Top Albums and Top Artists take over from Popular Albums and Popular Artists, which only counted ListenBrainz's own listeners. Songs can be requested from their cards. A chart fills in over a few minutes the first time, as each entry is matched to MusicBrainz. ([guide](./docs/seerr-ai/music.md))
- **Music in AI Search**: with music on, AI Search finds albums and artists too, from a description or a photo of an album cover. Tell it an album is missing songs, or an artist is missing albums, and it has Lidarr (and Backfill) look for them again.
- **Radarr 7**: works as before. If Radarr's Allowed Hosts (which Radarr 7 asks for) leaves out the name Seerr AI uses for it, the connection test, Health and errors say what to add, instead of "Failed to connect". Sonarr and Lidarr too.
- **Subtitle searches and transcriptions show what Bazarr is doing**: how long they've waited or run, how many jobs are ahead of them in Bazarr, its count of what it has checked, and when Bazarr has been busy with other jobs for hours.
- **The installed app comes back where you left it**: when iOS closes Seerr AI while it's in the background, switching back goes to the page you were on, not the home page. Closed for good (swiped away), it starts fresh.
- **Shared lists** open their cards' moving posters somewhere new each visit, rather than on the same ones every time.
- **Music in All search results** is on to start once Lidarr is set up, and off without it. Your own choice in Settings → Music stays put.
- **Music request cards** match films' and series': the cover behind them, the artist above, the album or song as the title.

### Fixed

- On Postgres, Backfill couldn't save a SABnzbd download's progress while it downloaded.
- A Plex watchlist longer than one page could show a page's titles again in place of the next page's.
- AI Search couldn't fix a title newer than the AI: it renamed it or said it didn't exist. It now finds the title on the server from your own words.
- Search's All said "No results." above the music it found.
- Music arriving together was announced as "ready to watch"; it's now ready to listen to.
- An album's tracks now show **Available** when the whole album is here.
- Long titles on request cards were cut short; they now take a second line, and the year (or a song's artist) shows on phones too.
- The artist page's **Request** button sat out of line with **Play** on phones.
- Asking for an album Lidarr didn't list yet, by an artist Lidarr already had, failed a week later with "Lidarr couldn't look up". Lidarr now adds it.
- **Transcribe** said a transcription was done as soon as Bazarr queued it, and **Search for the Missing** then sent every episode still missing to Whisper at once, before Bazarr had searched. That could jam Bazarr's queue for hours. Now each transcription waits until Bazarr saves the subtitle, the page says when one is waiting in Bazarr, and one Bazarr loses by restarting is asked for again.
- With subtitle downloads for several titles running in Bazarr at once, Seerr AI could follow another title's download and call yours finished. It now follows its own.

## 2.1.0 (24 October 2026)

Seerr AI now stops bad downloads before they start, takes "fix this show" from Siri, and its admin agent remembers what it has tried. Every download client Seerr AI supports now works with its newest version, and this release has security updates.

### New

- **Download Check**: rejects fakes, other titles, wrong episodes and copies no better than yours before they download, and sorts out imports that get stuck, importing the right title when it's named another way. Start with Report only, in Settings → Backfill. ([guide](./docs/seerr-ai/download-check.md))
- **Fix this show with Siri**: say "Fix this show" or "Fix this movie" while something is playing, and say what's wrong. It's reported and fixed like an issue; anything that replaces files is asked about first. Set it up in Profile → Settings → Siri. ([guide](./docs/seerr-ai/siri.md))
- **Understand Reports**: when a report's words don't say what to fix, the AI model works it out, if AI is set up. On issues, fixes that replace files are left for an admin.
- **Backfill goes by episode titles**: a file whose title is another episode's is taken as that episode, specials named only by their title are placed by it, and episodes numbered differently elsewhere are searched for by title.
- **The admin agent remembers each title**: what it searched, started, and what failed or was turned down, so the next conversation doesn't repeat it. You can also correct it while it works, and Stop ends it there.
- **Health shows Download Check and the agent**: what's waiting for you, and what both did this week.

### Fixed

Download clients, now checked against the real, newest version of each before every release:

- qBittorrent 5.2 and later couldn't be connected ("did not accept the username or password").
- Deluge 2 couldn't be connected ("Deluge: Unknown method").
- NZBGet: a request could fail with "socket hang up".
- rTorrent: a Backfill download with files skipped (most season packs) never finished.
- SABnzbd: a finished Backfill download couldn't be removed from SABnzbd's history, so it and its files stayed there.

Requests:

- A request approved at once could show as pending until the page was reloaded, and a movie requested by a request manager without auto-approve stayed shown as pending.
- A request for something already in your library was marked failed, not completed, when its server had been removed.
- One failed tag lookup in Radarr, Sonarr or Lidarr failed the whole request. It's now sent without the requester's tag.
- A series Sonarr has under a different TVDB id (after TheTVDB merges one) was reset on every Sonarr scan, and its request declined while it downloaded.
- Pointing Plex, Jellyfin or Emby settings at another server kept the old server's library switches, which landed on the new server's libraries.

Music:

- Names with punctuation (AC/DC, !!!, brackets, colons) or a word like AND searched wrongly, or failed with "MusicBrainz did not answer".
- An artist's picture went missing for a week after one failed try at TheAudioDB, and an empty answer from ListenBrainz left its Discover row empty for six hours.

The admin agent:

- It found more missing episodes each time it was asked. It now searches each one by number and title, opens season packs instead of grabbing them blind, and is reminded of any it never looked for before it stops.
- It trusted episode numbers over titles, so a release numbered its own way could go in as the wrong episode, or be passed over.
- It could take a release's sample file for the episode.

### Security

Package updates for advisories published on 23 October:

- [GHSA-27r3-jxmh-p828](https://github.com/advisories/GHSA-27r3-jxmh-p828): body-parser 2.4.0, with Express 5.3.0: a compressed request with bytes after its body could tie the server up. Anyone who could reach Seerr AI could send one.
- [GHSA-xjj6-f33q-929c](https://github.com/advisories/GHSA-xjj6-f33q-929c), [GHSA-4qv8-2p9j-2685](https://github.com/advisories/GHSA-4qv8-2p9j-2685), [GHSA-f72v-6w45-q472](https://github.com/advisories/GHSA-f72v-6w45-q472): undici 8.12.3 and 6.29.1: a reply with too many encodings, or an endless event stream, could take the server down. Only a service Seerr AI connects to could send such a reply.
- [GHSA-q7qp-rjg7-q26m](https://github.com/advisories/GHSA-q7qp-rjg7-q26m): multer 2.5.0: an upload cut off at the wrong moment could leave a request hanging. Not reachable: Seerr AI's API takes no uploads of that kind.
- [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5): zod 4.6.7: an oversized list could use up memory while being checked. Only through a signed-in user's request or the AI model's answers.
- [GHSA-8c8m-p3m8-cjg8](https://github.com/advisories/GHSA-8c8m-p3m8-cjg8), [GHSA-m943-m63m-w62w](https://github.com/advisories/GHSA-m943-m63m-w62w), [GHSA-85x2-q946-cp5h](https://github.com/advisories/GHSA-85x2-q946-cp5h): Nodemailer 10.1.4: a crafted email address could send mail to someone it didn't name. Only through an email address saved in Seerr AI.
- [GHSA-w74x-v6f9-j3xg](https://github.com/advisories/GHSA-w74x-v6f9-j3xg), [GHSA-wjr9-j795-jxcr](https://github.com/advisories/GHSA-wjr9-j795-jxcr), [GHSA-xhq7-xmqj-769h](https://github.com/advisories/GHSA-xhq7-xmqj-769h), [GHSA-333x-w4r6-6crp](https://github.com/advisories/GHSA-333x-w4r6-6crp): fast-uri 3.1.9, which checks addresses in API requests: crafted addresses were read wrongly. Reachable through API requests.

## 2.0.2 (23 October 2026)

### Security

- Next.js 16.4.2 ([security update](https://nextjs.org/blog/nextjs-security-update-october-14-2026)): two critical remote code execution flaws and a denial of service. None could be reached in Seerr AI, which uses the Pages Router, has image optimization off and runs on Alpine, but they're fixed all the same.
- [GHSA-rxp7-6hxx-x8q5](https://github.com/advisories/GHSA-rxp7-6hxx-x8q5): ip-address 10.7.4, which rate limiting uses: a crafted IPv6 address took long to reject
- [GHSA-vpq2-c234-7xj6](https://github.com/advisories/GHSA-vpq2-c234-7xj6): @tootallnate/once 2.0.1; build only
- [GHSA-ch52-4w7c-c8xp](https://github.com/advisories/GHSA-ch52-4w7c-c8xp): node-gyp and its download cache are no longer in the image. They only build sqlite3, and the cache has an advisory with no fix yet
- The image takes Alpine's security fixes when it's built
- `build.sh` checks for security advisories first, and builds nothing while one stands

## 2.0.1 (21 October 2026)

### Security

- Node.js 22.23.4 ([release notes](https://nodejs.org/en/blog/release/v22.23.4)):
  - CVE-2026-111497: out-of-bounds write in the Brotli decoder, possible remote code execution
  - CVE-2026-106069, CVE-2026-106072: TLS hostname checks passed with a non-canonical IP address
  - CVE-2026-105482: `dns.resolve` cut names off at a NUL byte
  - CVE-2026-105481: a keep-alive socket could take a response written before its request
  - CVE-2026-106074, CVE-2026-106073: random values repeated after a snapshot, and a permission model gap; neither is used by Seerr AI
- [CVE-2026-111756](https://github.com/advisories/GHSA-q3jh-wrc6-jgq8), [CVE-2026-111755](https://github.com/advisories/GHSA-8r9p-f939-6h3c): follow-redirects 1.16.1, so API keys and passwords aren't passed on to another site after a redirect
- [CVE-2026-87776](https://github.com/advisories/GHSA-vc2v-76pw-4v95): compression 1.8.2, a memory leak when a response is closed early
- [CVE-2026-106446](https://github.com/advisories/GHSA-8r5x-fm3f-whwj), [CVE-2026-106445](https://github.com/advisories/GHSA-p8wg-vrv2-v86f), [CVE-2026-106444](https://github.com/advisories/GHSA-xw65-4hp5-5hc7): handlebars 4.7.10, template injection; never used, as Seerr AI's emails use Pug, and no longer in the image
- [CVE-2026-93749](https://github.com/advisories/GHSA-68fv-2mgg-jv7q): source-map-js 1.2.2, slow source maps; build only

## 2.0.0 (20 October 2026)

Themes, single sign-on, Plex, Jellyfin and Emby together, music, personal API keys and more. Back up your config folder, and your PostgreSQL database if you use one, before updating: 2.0 changes the database, and going back to 1.1.0 isn't supported. `:1` stays on 1.1.0; use `:latest` or `:2` to get 2.0.

### New

- **Themes**: light or dark, accent colours, dark backgrounds and extras, chosen by each person; seasonal themes, theme files and custom CSS. ([guide](./docs/seerr-ai/themes.md))
- **Single sign-on** with Authentik, Authelia, Keycloak, Pocket ID, Google or any OpenID Connect provider, with rules for who may sign in. ([guide](./docs/seerr-ai/single-sign-on.md))
- **Plex, Jellyfin and Emby together**, in any combination, from Settings → Media Servers, with Play on each server and one profile for accounts on all of them. ([guide](./docs/seerr-ai/media-servers.md))
- **Music**: request albums or a whole discography through Lidarr, as one request, and hear when it arrives. ([guide](./docs/seerr-ai/music.md))
- **Personal API keys** for apps and scripts, off until an admin turns them on. ([guide](./docs/seerr-ai/account.md#api-keys))
- **Replace a whole season** from AI Search, an issue or the admin agent: the new copy is found before the old files go.
- **Leave out streaming services** in Filters and in custom streaming rows.
- **Anime** on Discover: an Anime This Season row and an Anime page.
- **Wrong-match alerts**: admins hear within minutes when a server files a new request under the wrong title.
- **Recover failed requests**: a request whose Radarr, Sonarr or Lidarr server is gone says why, with Retry and Edit.
- **Requested by** on title pages.
- **Decline with a reason**, shown to whoever asked and in their notification.
- **Override rules by age rating.**
- **Leave out anime made in** chosen countries (Settings → Services → Anime).
- **Arrange your own menu**: reorder and hide sidebar items.
- **Search by kind**: All, Movies, Series and Music.
- **Signed images** with a list of what's inside. ([how to check](./docs/seerr-ai/install.md#checking-an-image))

### Changed

- The Docker image is about 400 MB smaller.
- Settings → Media Servers is where Plex, Jellyfin and Emby are connected; connecting one lists its libraries straight away. Emby has its own settings, apart from Jellyfin's.
- **Enable Proxy Support** trusts only proxies on your network or Tailscale; add **Trust Cloudflare** or **Also Trust These Proxies** for others. ([guide](./docs/using-seerr/settings/network.md#enable-proxy-support))
- Webhooks can include the decline reason and Emby ids; music requests send `media_type` "music".
- The sign-in pages show the Seerr AI logo, and the sign-in buttons line up.
- Posters load before you scroll to them.
- Backfill waits out an indexer's download limit instead of trying again and again. A failed download says what replaced it; when the agent started it, the agent looks for another.
- The admin agent describes its steps in plain words.
- Notifications: Gotify priority 0 to 10, List Activity off channel pages, a 15-second limit per service.
- Logs say once when Radarr, Sonarr or Lidarr stops answering, and once when a server skips titles in a scan.
- About 15,600 more bits of text translated.

### Fixed

- A Plex account using the owner's email can no longer take over the owner's account on a Jellyfin or Emby server.
- The installed app no longer gets stuck on a sign-in page when a sign-in proxy's session runs out, and iPads open it on its launch screen.
- Plex sign-in works when the browser blocks its window, and says what went wrong.
- Import Plex Users no longer changes other people's details or stops halfway.
- Anime override rules follow Seerr's own idea of anime.
- Series limits on SQLite count the first day of the period.
- Approve and Delete in the Manage panel say what went wrong.
- Declining several requests at once resets each title.
- On PostgreSQL, requests finishing together all get their "available" message.
- On PostgreSQL, list and notification times are right again.
- Who Watched no longer counts 4K plays twice.
- Jellyfin and Emby get the nightly Match Check, and a library still being set up no longer floods the log.
- With CSRF Protection on, API keys can make changes; a wrong key is always refused.
- Telegram messages too long for a poster's caption are sent as text.
- Emails show the logo in Gmail and Outlook.
- Pages scroll again after a dialog closes on a phone.
- Builds from the dev branch no longer always say they're out of date.
- A Backfill search cut short by a restart no longer shows "Searching…" for hours.
- The admin agent's reply box grows as you type; AI Search hints fit on a phone.
- Settings sections that fail to load say so, with Retry.
- Icon-only buttons have names for screen readers.

## 1.1.0 (13 October 2026)

### New

- **Jellyfin and Emby** get Suggested for You, Who Watched, Pick for the Room, Catch Me Up, "up next" and Match Check.
- **40 languages**, notification titles included.
- **Trakt**: import public lists; your Trakt watchlist is requested for you.
- **Sonarr v5** support.
- **NZBGet, Transmission, Deluge and rTorrent**, for live progress and Backfill.
- **The admin agent can fix what's there**: replace a file, block a release group and more, after you approve.
- **Blocked release groups** (Settings → Backfill).
- **Collections in search.**
- **Your own Networks row.**
- **Watchlist sync for new people** (Settings → Users).

### Changed

- Signing in takes you back to the page you were on.
- Radarr searches straight away only once a film is out by its Minimum Availability.
- Studio and network pages follow your Discover region and language.
- On a phone, tapping a download pill shows the download.
- Import Jellyfin or Emby Users lists only new people.
- Tautulli moved to Settings → Services.
- Real logos for download clients, Bazarr and Tautulli.

### Fixed

- Safer accounts: user managers can't change admins, password changes ask for the current one.
- Blocklisted titles stay out.
- Backfill keeps downloads while a service restarts.
- Shared lists ask before using what you watched.
- A media server not answering no longer marks seasons deleted.
- Fewer repeat notifications; Approve from a notification works.
- Telegram accepts backticks and backslashes.
- Many smaller fixes to the agent, AI Search, jobs, Health and Settings.

## 1.0.0 (11 October 2026)

The first release: AI Search, Backfill and the admin agent, Health, watch lists, the release calendar and live download status.
