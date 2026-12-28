# Discover and lists

[← Seerr AI guide](./README.md)

## Your own home page

Press **Customize this page** at the bottom of Discover.

- **Big trending title**: the large picture at the top, taking turns between five trending titles, six seconds each; the long dot in the corner fills up until the next one. Swipe it, or tap a dot, for another; it waits while the mouse is over it, and stays put if your device is set to reduce motion. Switch it off if you'd rather start with the rows.
- **Rows**: each has a switch. Your choice is yours alone; **Show All Rows** undoes it.
- **Admins** also arrange the page for everyone: drag rows or use their arrows, add rows of your own under **Add a row**, and choose **Hide from everyone** in a row's **⋯**. The switch still changes only your own page, except that switching on a row hidden from everyone shows it to everyone. Resetting to default clears what everyone hid.
- **Your networks**: press **Choose** in the **Networks** row to add networks by TMDB id, reorder or remove them (up to 50), or go back to the usual list.

Save keeps it all; leaving drops it.

### A row for a person

Under **Add a row**, choose **By Creator, Director or Writer**, search for one or more people and name the row as you like. It lists series they created and films they directed or wrote, series first, the newest first. Little-known titles are left out, except new and coming ones. As with any row of your own, switch it on in the list above to show it.

## Your menu

Point at an item in the sidebar and press its **⋯** button:

- **Reorder menu**: drag items into the order you like. You can also point at an item and use its arrows, or focus its handle and press the up or down arrow key.
- **Show or hide items**: switch off what you don't use. Hidden items stay in the list, so you can switch them back on.
- **Hide Movies** (or whichever item it is) hides that one item straight away.

The first two open the same editor in the sidebar; switch between **Reorder** and **Show or hide** at the top. Nothing changes until you press **Save Changes**. **Cancel** (or Esc) leaves your menu as it was, and **Reset** puts everything back in the usual order, all shown.

On a phone, press **More** on the bar at the bottom, then **Edit menu**. The first five items you show go on the bar (**On the bar**), the rest in its menu. On a tablet, **Edit menu** is at the end of the sidebar.

Discover and Settings can't be hidden. Items you can't use stay hidden, and new items appear in their usual place.

### Rows Seerr AI adds

- **Deleting Soon** (first by default): what Maintainerr is about to delete, each with **Keep**. Hidden when nothing is due. Switch: `deletingSoon`.
- **Suggested for You**: from what you finished watching recently and TMDB's recommendations. Leaves out what you've started or is blocklisted, and with **Hide What You've Watched** on, anything you've watched since (on Trakt too, when that's on). Hidden when there's nothing to go on. Switch: `suggestedForYou`.
- **Anime This Season**: anime series airing now. Open it for the **Anime** page: **This Season**, **Next Season**, **Last Season**, **Popular Series** and **Films**, narrowed with **Made in** (Japan, South Korea, China, the United States or anywhere else). Anime is what Seerr AI counts as anime everywhere (see [Anime](./requests-and-downloads.md#anime)), whatever your Discover language.
- **Music** rows, once music is set up. See [Music](./music.md).

## Leaving out streaming services

On the **Movies** or **Series** page, open **Filters** and find **Streaming Services**. Each logo has three states:

1. Pick it once: only what's on that service (**Only on**).
2. Pick it again: everything on it is left out (**Not on**); the logo is dimmed with a red ring.
3. Pick it a third time: cleared.

The chosen services are listed under **Only on** and **Not on** with a button to clear each. So "popular films not on the services I pay for" is a few taps. The choice stays in the page's address, so Back and shared links keep it.

**Select all** shows what's on any service listed for the region (up to 100), leaving the ones you marked **Not on** as they are; pick the few you don't want to change them. **Deselect all** clears every choice.

Admins' custom streaming service rows on Discover (Customize this page → **Add a row**) can leave services out, and select or deselect all, the same way.

## Coming back where you were

Open a title and go back (the browser's back, or the app's), and the page is as you left it:

- **Home page rows** stay scrolled sideways where you left them, each one, for as long as the tab (or the app) stays open. A fresh visit to the home page starts every row at the beginning.
- **Trending and the other poster pages** (Movies, Series, Upcoming, genres, studios, networks, Anime, search, recommendations, watchlists) keep their filters, the pages you had loaded (up to 10) and where you had scrolled. This also holds after the page reloaded or the installed app was closed by the phone and opened again; the titles load once more, then the page scrolls back. Scrolling yourself first stops it.

## Searching

Search results start with **All**, **Movies**, **Series**, **People** and, when music is on for you, **Music**. All is films, series, collections and people. The one you pick stays in the address. Filtering the Movies or Series page offers a link to search everything for the same words.

The order is **Best match** to start, as TMDB ranks it. **Newest first**, **Oldest first**, **Highest rated** and **Most popular** sort the results loaded so far, since TMDB's search can't sort: picking one loads the first five pages (about 100 results) and sorts those (people have only Best match and Most popular). The page then says how many it sorted, and **Load more and sort again** adds the next page. Highest rated puts titles with fewer than 10 votes after the rest; people, collections and undated titles go after the others, in TMDB's order. The order stays in the address.

## Filter any page of posters

Every grid of posters (Discover pages, search, watchlists, recommendations, Suggested) has a filter box: **Filter by title, cast, character, director, studio**. It also matches networks, genres and keywords, and keeps loading more titles until it has found enough, or offers **Keep looking**.

## Your Watchlist

**Your Watchlist** (and someone's watchlist on their profile) can be sorted: **Default order**, **Newest added**, **Oldest added** or **Title A–Z** ("The" and "A" left out, as Plex files them). Default order is the one it always had: Plex's own order for a Plex watchlist, the order added for one kept here (Jellyfin, Emby and local accounts). Plex sorts a Plex watchlist itself. The order stays in the address. A Trakt watchlist isn't shown here; it only has its titles requested (see [Trakt](./account.md#trakt)).

## Request several at once

**Select** on a poster grid or a person's page lets you tick titles (or **Select all shown**), then **Request N**. After you confirm, they are requested one at a time; series with every season. Titles you can't request are dimmed. 4K isn't offered this way.

## Lists

**Lists** in the sidebar holds watch lists and, while music is set up, playlists. A new list is one or the other.

### Watch lists

Anyone signed in can make lists of movies and series and add to them from **Add to List** on posters and title pages, or from **Also add to** when requesting. A collection's page has its own **Add to List**: each list says how many of the films it has, and picking one adds the rest.

- **Requested as you add:** a title you add to a list is also requested for you, in non-4K, a series with every season, with your own permissions and request limits. Anything already in the library, requested or blocklisted is skipped, and nothing is requested twice. If it can't be requested (say, you're at your limit), it stays on the list and you're told why. **Also add to** doesn't request again: you've just chosen what to request. A collection's **Add to List** requests its films too, at most 20 at a time, like an import. People who can't request just add. Turn it off for yourself with **Request What's Added to Lists** in **Profile → Settings → Features** (an admin can turn it off for everyone). Switch: `listRequests`.

- **Sharing:** the owner shares a list with people (and can change who later). Each is invited first: **Accept** lets the list tell when everyone has finished a title and include them in Pick for the Room; **Leave List** turns it down. People on a list can add, remove and mark watched, or leave it. Only the owner renames, shares or deletes it. The list's page offers **Import** to the owner, but anyone on the list may add titles in bulk through the API, as they may add them one at a time. A list is seen only by its owner and the people it is shared with.
- **Sections:** **To watch** (here now), **Not Available Yet**, and **Watched**.
- **Where you are in each series:** series show "Up next S2E4 · 6 to catch up", "Not started" or "Caught up", from your own watch history (with Plex this needs Tautulli and a linked Plex account; with Jellyfin or Emby, a linked account on the server).
- **Sorting:** recently added, oldest added, title, newest or oldest release. Remembered on each device.
- **Activity:** people on a list are notified when someone adds, removes or marks something watched (the **List Activity** notification). Several added at once, as from a collection or an import, make one notice. Private lists send nothing.
- **Import:** the owner can paste a list of titles, one per line (bullets, numbers and years are fine). Each line is matched to TMDB and **you review every match** before anything is added; nothing is added on a guess. A collection adds all its films. Optionally, anything not already in the library is requested (at most 20 per import, with your usual permissions); the option starts ticked unless you turned off **Request What's Added to Lists**.
- **Import from Trakt:** paste the link to a public Trakt list, or to someone's public Trakt watchlist, instead (once an admin has set up Trakt in Settings → Services; from 1 January 2027 the Trakt app needs a GitHub account linked to its owner, or Trakt stops answering). Its titles come matched by their ids, up to 500, for you to review the same way.
- **Finished watching?** If the owner ticks the option on a list, Seerr AI notices when everyone on the list has watched a title, and offers to remove it. Nothing is removed on its own, and **Keep** stops it asking about that title. Switch: `watchSuggestions`.

### Plex Lists

People signed in with Plex see a third section, **Plex Lists**: their own lists from Plex's **My Lists**, read from Plex with their Plex sign-in. Plex's lists don't come through an official API, so if Plex changes how they work the section says so instead of guessing.

- **A list's page** shows its titles in Plex's order, numbered when the list is ranked, as poster cards you can request from. Titles Plex can't match to TMDB are counted, not shown. **Open in Plex** goes to it on watch.plex.tv.
- **Start a Plex list:** type a name (and tick **Ranked** for a numbered one) and **Start Plex List**. It's private on Plex until you change that in Plex. **Add to List** on any title can start one too, with that title on it (if Plex has the title).
- **Adding from Seerr AI:** **Add to List** lists your Plex lists under your own; ticking one adds the title to that list on Plex, unticking takes it off. A title Plex doesn't have can't go on a Plex list.
- **Copy to a Seerr AI List** makes a watch list with the same name and titles, in the same order, so you can share it, track watching and use Pick for the Room. Copying requests nothing.
- **Request titles added to this list on Plex** (off to start; for people allowed to auto-request): what's on the list when you tick it is left alone, and anything added later, on Plex or from Seerr AI, is requested for you, in non-4K, a series with every season, within your request limits. Each list is checked about every 10 minutes, with **Watchlist Sync**; if a check fails, the list's page says why. A title over your limit, or one Plex can't match to TMDB yet, is tried again at a later check. A list deleted on Plex stops being checked; a renamed one carries on.

### Playlists

A playlist holds songs. Its owner imports a Spotify or Apple Music playlist by pasting its share link. No account or key is needed: Seerr AI reads the playlist's public page.

- **What comes in:** the songs on it now, and each day, songs added to it since (**Playlist Sync**, hourly, reads each linked playlist once a day). Spotify links bring in up to 100 songs. A private playlist has to be shared or made public first. Its songs are found on MusicBrainz and requested straight away; when MusicBrainz is busy or doesn't answer, it tries again by itself after 30 seconds, then waits longer each time (up to 15 minutes), so an import never waits for **Check for New Songs**.
- **Requested for you:** each song is found on MusicBrainz (by its ISRC, the code of the very recording, when Deezer lists the song and MusicBrainz has the code, unless MusicBrainz has that recording only on others' compilations and the artist's own single or album has the song at the same length; else the version nearest its length, never a live, acoustic, piano or remixed take, or a Dolby Atmos or 360 mix, unless the playlist's title says so) and requested as a song in the owner's name, one request per artist, with their usual permissions and song limit. Songs already here or on their way are skipped.
- **Over the limit:** by default, what the limit can't take waits and is requested as it frees up, the next day and after. Or, under Settings → Music → **Big Playlist Imports**, an import of more songs than you set waits for an admin to approve, as one batch that doesn't count against the limit.
- **Not found:** a song MusicBrainz doesn't know can't be requested. Music that's only on Spotify or YouTube often isn't there. These are listed apart, looked for again each week, or now with **Try again**. One Deezer lists has **Add to MusicBrainz**: it opens [Harmony](https://harmony.pulsewidth.org.uk) with the song's album filled in from Deezer, to add to MusicBrainz from your own MusicBrainz account (nothing is sent for you). Once Lidarr knows it, **Try again** requests it.
- **Each song says where it is:** finding it, about to be requested, waiting for your limit, waiting for approval, requested, available (in your library), declined, can't be requested, couldn't be downloaded, or not found. Each follows its own song, not the rest of its request.
- **A requested song says what's happening to it:** Lidarr searching for its single, Seerr AI searching for its album, nothing found yet and when it's searched again, found and waiting for a download slot, downloading (with how far along), or importing. A line above the songs counts how many are downloading, being searched for, or waiting to be searched again.
- **Couldn't be downloaded:** when no download of a song's album with it turns up, it's looked for again after 1, 3, 6, 12 and 24 hours before it's given up on. **Search again now**, above the songs, looks for every album still waiting straight away; **Try again** on a song that couldn't be downloaded looks once more, and on a song whose request was deleted looks the song up again before asking for it.
- **Told once, when it's done:** instead of a notification for each song, you get one **Playlist Update** once nothing on the playlist is still being found, requested or on its way, saying how its songs came out ("250 songs available · 3 couldn't be downloaded · 5 not on MusicBrainz") and opening the playlist. Songs waiting for your limit or an admin's approval count as done. Songs added to the playlist later, and songs that were waiting and then come (approved, or your limit freed up), are told the same way once they're done. Admins get the songs that couldn't be downloaded as one notification, at the same time.
- **On the home page:** an import shows as one card, **Playlist import**, in **Recent Music Requests**, with a status pill and how its songs are getting on. Both update by themselves while songs are on their way.
- **Finding songs takes time:** each is looked up on MusicBrainz, which answers one request a second, after anything you're browsing. It carries on in the background and after a restart, so you can leave the page.
- **Check for New Songs**, on a linked playlist, reads it again now instead of waiting for its daily read. Apps do the same with `POST /api/v1/list/{id}/sync`.
- **Unlink** stops new songs coming in; the songs stay. A song taken off a linked playlist isn't read back in.
- **Turning importing off:** an admin can stop it for everyone with Settings → Music → **Playlist Imports**, or for one person with **Playlist Imports** on that person's settings page (only those who manage users see it). While it's off, nobody it covers can import or check for new songs, and their linked playlists aren't read each day; they pick up again when it's turned back on. Playlists and their songs stay, songs already imported are still requested, **Unlink** still works, and songs can still be added one at a time. Apps read whether importing is on from `playlistLink` in the public settings, and for the signed-in person from `playlistLink` on `/api/v1/auth/me`.
- **Adding one song:** apps such as Pluet add a song at a time through the API (`POST /api/v1/list/{id}/song`), with its title and artist, and its album, length and MusicBrainz ids when the media server has them. Those ids find the very recording; the album picks the version on it. It goes at the end and is requested in the owner's name like the rest, and it stays on a linked playlist. A song already on the playlist isn't added again, and one taken off is put back. The owner and people who accepted the playlist may add.

### Roulette

On a list with two or more titles: **Movie Roulette**, **Show Roulette** or **Surprise Me** spins through what is ready to watch and you haven't watched, and lands on one. **Spin again** avoids the last pick.

## Title pages

- **The buttons:** Play, Request, **Get New Seasons** and **Add to List** are in view. The **⋯** beside them holds the rest: the watchlist (for accounts without Plex), Catch Me Up, Report an Issue, Backfill, the Manage panel and the blocklist, each only for those who may use it. A red dot on it means the title has an open issue.
- **Seasons** show how much of each is in the library without opening it, such as **12 of 24** or **5 missing** (episodes still to air don't count as missing), and whether it's downloading, requested or waiting for approval. One that isn't there or requested has its own **Request** button. Open a season for its episodes.
- **The side panel** starts with what is looked up most; **Show more details** has the rest, such as the original title and the countries.
- **Trailers play in the page:** **Watch Trailer** opens the trailer in a player over the page (YouTube's privacy-enhanced player, which stores nothing until it plays). Esc or a click outside closes it and stops it; **Open on YouTube** is there too, and opening the button in a new tab still goes to YouTube. With a self-hosted YouTube set in Settings → General, the trailer opens there as before.
- **Also Known As:** the other names a movie or series goes by on TMDB, with each one's country flags; the first three, then **Show More**. Under **Show more details**.

### More from its makers, and its universe

- **More from …** lists what else a series' creators, or a film's directors, made. Without any (or when more than three directed it), it goes by who wrote it. Its arrow opens the full list, where you can request several at once.
- **… Universe** lists the other films and series of the same franchise, the best known first, whoever made them. It comes from [Wikidata](https://www.wikidata.org), which is sent only the title's TMDB number; answers are kept for three days. A title in no universe there has no such row, and neither does any for ten minutes after Wikidata can't be reached.

## Release calendar

**Calendar** in the sidebar: upcoming cinema, digital and physical releases and episode air dates for everything Radarr and Sonarr monitor, whether requested here or not. Four weeks at a time, up to twelve, filtered by movies or series. Switch: `releaseCalendar`.

## Search by voice or photo

- **Voice:** the microphone in the search box and in AI Search uses the browser's own speech recognition; nothing is recorded by Seerr AI. Shown on computers over HTTPS.
- **Photo:** in AI Search, **Send a Photo** of a poster, a cover, a screen or a message to find the titles in it. The photo is shrunk and stripped of location and camera details first. Needs AI ([AI](./ai.md)).

## The installed app

- **Startup screen** that matches the phone's splash screen.
- **Offline page that says what failed:** "You're offline", or "Can't reach Seerr" with **What happened**: no connection at all (this device's network, DNS or VPN), no answer in time, a Cloudflare error explained in words (521 nothing answered, 522 couldn't connect, 524 too slow…), or the proxy's error. It retries by itself and reloads once Seerr AI answers.
- **One notice at a time:** app updated, sign-in warnings, "Finished watching?", turning on notifications, adding a passkey, most important first.
- Pages are never served from a stale copy; images and Discover rows are cached, and one person's rows are never shown to the next person on the same device.
