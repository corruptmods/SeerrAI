# Your account

[← Seerr AI guide](./README.md)

Everything here is in **Profile → Settings** (your picture, top right → **Settings**).

## Your email

An email you set on your own account (**Profile → Settings → General**) counts as confirmed once you open the link sent to it. The link is sent when email notifications are set up and the Application URL is set, and it works for 7 days. Emails set by an admin, brought by Plex or single sign-on, or that are your Jellyfin or Emby username, count as confirmed straight away. An email typed in when signing up with Jellyfin or Emby gets a link too.

Until it's confirmed, the address isn't kept for you: if someone later signs in with Plex or single sign-on using that email, it moves to their account, and you lose password sign-in until an admin sets an email for you. Without email notifications set up, ask an admin to set your email instead.

## Default quality profiles

If you may choose advanced request options, **Profile → Settings → General** has **Default Quality Profiles**: for each server, the quality profile your requests use, and one for anime where the server has an anime profile. It's picked first in the request window, and used for requests you make elsewhere, such as Siri or AI Search. **Server default** leaves it to the server. See [Quality profiles and folders](./requests-and-downloads.md#quality-profiles-and-folders).

## Passkeys

Sign in with Face ID, Touch ID, Windows Hello or a security key instead of a password.

1. Open **Profile → Settings → Passkeys**.
2. Press **Add a Passkey** and follow your device.
3. Next time, press **Passkey** (or **Sign in with a passkey**) on the sign-in page.

Add one on each device you use; a passkey saved in a password manager works on your other devices too. **Rename** or delete them on the same page. If you sign in without one on a device that could make one, a banner offers it; **Not now** puts it off for two weeks.

Passkeys belong to the server's address (Settings → General → Application URL): one made there doesn't work from another address. Admins who manage users can remove someone's passkey (for a lost device) but can't add one.

## Linked accounts

**Profile → Settings → Linked Accounts** lists your accounts on Plex, Jellyfin and Emby, and any single sign-on providers. **Link Account** adds one, so you can sign in with it. See [several media servers](./media-servers.md#linking-your-other-accounts) and [single sign-on](./single-sign-on.md#linking-a-provider-to-your-account).

## API keys

Let an app or script, such as Home Assistant or a phone app, use Seerr AI as you. The **API Keys** page appears once an admin turns keys on.

1. Open **Profile → Settings → API Keys** and press **Make an API Key**.
2. Give it a **Name** (what it's for) and choose when it **Expires**: 30 days, 90 days, a year, or **Never**.
3. Press **Make Key**, then **Copy**. Put it straight into the app: nobody can see it again, not even an admin.

The app sends it in the `X-Api-Key` header. A key can do exactly what you can, nothing more, so keep it like a password.

The list shows when each key was made, last used and expires. **Revoke** stops one at once; revoke a key when you stop using its app. You can have 10. An expired key stays listed as **Expired**, so you can see which app stopped; it's cleared once it has been expired a month and you make another.

Keys also stop working while an admin has keys turned off, and when you can no longer sign in (for example, no longer shared on Plex). Deleting your account deletes them.

### Linking a browser app

When an admin allows browser apps, a web app such as Pluet in the browser can use Seerr AI as you. The app shows a code: open **/link** on Seerr AI (or the link the app gives you), enter the code, check the app and site it names, and press **Allow**. Only allow a code you just started yourself on that site. The app's key shows on your **API Keys** page, named after the app and site, and **Revoke** unlinks it. It lasts a year.

## Siri

**Profile → Settings → Siri** sets up "Fix this show": add the shortcut, then give it the server address and a Siri key, which can only report problems with what you're watching. See [Reporting with Siri](./siri.md).

## Notifications

**Profile → Settings → Notifications** sets what reaches you and where: **Email**, **Web Push** (your phone or browser) and **Telegram** when an admin has set them up, and **Discord**, **Pushbullet** or **Pushover** with your own details. Tick the kinds you want on each. Saved Pushbullet and Pushover tokens show as `****************`: leave them so to keep them, or type a new one.

What Seerr AI adds:

- **Bursts become one**: eight titles arriving together send "8 titles are ready to watch". Approvals, declines and watchlist requests are gathered the same way.
- **Nothing missed**: a notification that didn't go out (a restart, say) is sent later, once.
- **Series still airing**: you're told once everything that had aired when you asked is here.
- **When it should arrive**: approval notifications say when.
- **List Activity**: changes on a watch list shared with you.
- **Request Failed**: one of your own requests failed. Admins choose this apart from **Request Processing Failed**, which is about everyone else's.
- **Playlist Updates**: a playlist you imported is done (how many of its songs are available, couldn't be downloaded or aren't on MusicBrainz), or the playlist can no longer be read from its service. Songs from a playlist don't send their own notifications.
- **Leaving Soon**: something you requested is about to be deleted by Maintainerr, with how many days are left. You're told once for each date; a title kept and set to go later is told again.
- **Followed Series**: a series you follow with **Get New Seasons** had a new season announced (and requested for you), started a season, or ended, after which you no longer follow it. On wherever you had **Request Available**.
- **Web Push** has every kind. Until you choose, it sends what it always has: availability, failures and what's only yours. Approvals, declines and issues are yours to turn on.
- On **Discord**, kinds the admin turned off for everyone are shown greyed, so you can see what's missing.
- **Declined with a reason**: the reason is in the notification.
- **Approve and Decline from the notification**: on web push, on ntfy and Telegram when an admin turns the buttons on ([ntfy](../using-seerr/notifications/ntfy.md#approve-and-decline-buttons-optional), [Telegram](../using-seerr/notifications/telegram.md#approve-and-decline-buttons-optional)), and in Discord when an admin sets up the [Discord Bot](../using-seerr/notifications/discord-bot.md). For Discord, add your Discord user ID under **Discord** here; the page says when it lets you approve.
- Admins also get **Backfill**, **Health** and **Wrong Match**.

Admins set up the services themselves in Settings → Notifications; see [Notifications](../using-seerr/notifications/).

## Turning features off for yourself

**Profile → Settings → Features** lists every optional feature, music included. Turning one off hides it for you everywhere. One an admin turned off for everyone stays off. See the [list](./configuration.md#feature-switches).

## How it looks

**Profile → Settings → Appearance**: light or dark, accent colour and more. See [Themes](./themes.md).

## Your home page and menu

**Customize this page**, at the bottom of Discover. See [Discover and lists](./discover-and-lists.md#your-own-home-page).

## Trakt

Once an admin has set up Trakt, anyone allowed to auto-request can enter their Trakt username in **Profile → Settings → General**. Titles added to your public Trakt watchlist are then requested for you every few minutes, with **Auto-Request Movies** and **Auto-Request Series**, on any media server. Only the 20 most recently added are looked at. Removing a title and adding it back requests it again; something deleted isn't requested again just because it's still listed.

If an admin has turned on **Use What People Watched on Trakt**, your username is also used to count what you've watched on Trakt as watched, and your recent Trakt titles join your recent watching for AI features. Your Trakt profile must be public; nobody signs in to Trakt. If your profile is private or the name is wrong, Seerr AI tries again every six hours.

## Hide What You've Watched

On to start, and in your settings with the other feature switches (an admin can turn it off for everyone). Suggested for You, Pick for the Room and AI Search's suggestions leave out what you've already watched: a film finished or played past a fifth, or a series with any such episode, on any of the media servers, plus what you watched on Trakt when that's on. You can still find a title you've watched by describing it or naming it, and lists, requests, whole sets and pictures are never filtered.

## Plex sign-in

If Plex stops accepting your sign-in, your Plex watchlist stops syncing. You get a notification and a banner; signing out and back in with Plex fixes it.

Admins can give everyone the Plex server is shared with an account automatically (**Settings → Users → Add Plex users**, hourly). Someone an admin deletes isn't imported again.

**Settings → Users → Remove people who lose access** (off to start) works the other way: every hour it deletes the account, with its requests, of anyone no longer shared on the Plex server or deleted from Jellyfin or Emby. Someone has to be missing on two checks in a row, so it takes about an hour; if a server can't be read, or every one of its users looks gone at once, nobody is removed. The owner and admins are never removed, and someone removed this way is imported again if the Plex server is shared with them again.

When an admin deletes a user (**Users → Delete**), the dialog can also take them off their media server: **Also remove them as a friend on Plex** ends the Plex friendship, which stops sharing all of the owner's Plex servers with them, and **Also disable their Jellyfin account** (or Emby) disables the account there, keeping it and its watch history. This is done first; if the server refuses, the user isn't deleted. Plex Home members and Jellyfin or Emby administrators are left alone, with a message saying so. Only admins see this option.
