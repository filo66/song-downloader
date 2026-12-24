# Song Library

Paste a Spotify, YouTube or YouTube Music link and get MP3 files with the tags filled in: title,
artists, album artist, album, year, track number, genre, cover art and lyrics.

Everything runs in the browser, plus one small Cloudflare Pages Function (`functions/proxy.js`).
There is no server, no account, no API key and no database.

Live site: <https://master-song-downloader.pages.dev/>

## What it does

1. **Reads the link.** Spotify song, album and playlist links, YouTube and YouTube Music video and
   playlist links.
2. **Builds the song information.** Title, artists, duration and the 30-second preview come from
   Spotify's public embed page; album, year, track number, genre and the 600 px cover come from the
   iTunes catalogue (MusicBrainz and the Cover Art Archive as a fallback); lyrics come from LRCLIB,
   both plain and synced (`.lrc`).
3. **Finds the audio** in catalogues that allow free downloads, and matches it to the song with the
   same scoring rules spotDL uses (title, artists, album, length, with penalties for "live",
   "remix", "cover" and similar).
4. **Tags the file** in the browser: the cover is cropped to a square JPEG and written into the
   file together with the text frames and the lyrics. Files that are not MP3 are converted with
   ffmpeg.wasm first.
5. **Organises the library.** One song downloads as `Artist - Title.mp3`. A playlist downloads as a
   ZIP laid out for a music player:

   ```
   Artist/Album/01 - Title.mp3
   Artist/Album/cover.jpg
   Artist/Album/lyrics.lrc
   playlist.m3u
   library.json
   ```

## What it does not do

**It does not download audio from YouTube.** YouTube's terms do not allow it, and a tool that does
it puts the person running it at risk. The same applies to the many copies of commercial music that
users upload to Archive.org, so those are never offered either.

Audio comes only from:

| Source | What it is | Needs a key |
| --- | --- | --- |
| Archive.org `netlabels` | Creative Commons netlabel releases | no |
| Archive.org `78rpm` | public domain 78 rpm records | no |
| Archive.org `etree` | Live Music Archive, where artists allow recording and sharing | no |
| Jamendo | Creative Commons catalogue | free client id |
| Your own file | anything you already own | no |

Most commercial songs will therefore not have audio in the app. Those songs still get their
information, cover and lyrics, and the row offers **Choose a file**: attach a file you own and the
same tagging runs on it.

## Tags written

| Frame | Contents |
| --- | --- |
| `TIT2` | title |
| `TPE1` | artists |
| `TPE2` | album artist |
| `TALB` | album |
| `TYER` | year |
| `TRCK` | track number, `n/total` when known |
| `TCON` | genre |
| `APIC` | cover art, square JPEG, 600 px |
| `USLT` | lyrics |
| `TXXX` | where the song came from |

## Settings

The settings are at the top of `app.js`:

```js
const JAMENDO_CLIENT_ID = "";  // free key from https://devportal.jamendo.com
const ITUNES_COUNTRY = "US";   // storefront used for album and cover lookups
const COVER_SIZE = 600;        // cover art size written into the MP3
```

## Running it locally

Any static server works, but the `/proxy` function has to be served too. The simplest way is the
Cloudflare tool:

```bash
npm install -g wrangler
wrangler pages dev .
```

Then open <http://localhost:8788>.

## Deploying

Cloudflare Pages, connected to this repository:

* Build command: none
* Output directory: `/`
* `functions/proxy.js` is picked up automatically as a Pages Function.

## The proxy, and what it is for

`functions/proxy.js` fetches the two sites that refuse cross-origin requests: Spotify's embed pages
and YouTube's oEmbed and playlist pages. Everything else (iTunes, LRCLIB, MusicBrainz, Archive.org,
Jamendo) allows cross-origin requests itself and is called by the browser directly.

It is deliberately narrow:

* **GET only**, `https` only, standard port only, no credentials in the address.
* **One entry per host**, each with the exact paths the app uses. A host is not allowed to reach
  anything else: `open.spotify.com/embed/…` works, `open.spotify.com/track/…` does not;
  `www.youtube.com/oembed` and `/playlist` work, `/watch` does not.
* **Redirects are checked hop by hop.** A permitted host cannot bounce the request to another one:
  every hop must be on the host list, over https, at most three hops.
* **Only the caller's `user-agent` is forwarded.** Every other header is set inside the function,
  per site. Responses over 25 MB are refused.
* **No audio from YouTube.** `googlevideo.com` and the player endpoints are not in the list at all,
  so the function cannot be used for that even by hand.

The same-origin check (`Sec-Fetch-Site`, or an `Origin` that matches the site) is there to stop
ordinary cross-origin browser use. It is **not authentication**: a scripted client can send those
headers itself. What actually limits such a client is the host/path/method list above, which makes
`/proxy` a narrow read-only fetcher for a fixed set of public pages rather than an open proxy.

Stopping bulk use needs a Cloudflare rate-limiting rule on `/proxy` (dashboard: Security → WAF →
Rate limiting rules). That is the one remaining step, and it lives in the dashboard, not in this
repository.

## Known limits

* Commercial songs usually have no free recording, so they end up in the "choose a file" state.
* Spotify's public pages give no cover for albums; the cover comes from iTunes.
* iTunes allows about twenty lookups a minute from one address. Requests are spaced out and retried,
  so a long playlist takes a while to fill in.
* The first conversion loads ffmpeg.wasm (about 30 MB) from a CDN.
* `main.py` is the old Flask + yt-dlp version of this project. The site does not use it; it can be
  deleted whenever you like.

## Licence

The matching code in `app.js` is a JavaScript port of spotDL's matching
(`spotdl/utils/matching.py` and `spotdl/providers/audio/base.py`, MIT).
